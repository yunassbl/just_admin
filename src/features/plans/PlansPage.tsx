import {
  FormEvent,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ApiError, PublicApiClient } from '../../api/client';
import type {
  DataResponse,
  ListResponse,
  Plan,
  PlanInput,
  SessionUser,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import { MOBILE_QUERY, useMediaQuery } from '../../shared/useMediaQuery';
import { PageHeading } from '../../shared/ui/PageHeading';
import { Modal } from '../../shared/ui/Modal';
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog';
import { errorText, quiet } from '../../shared/ui/feedback';
import { number } from '../../shared/ui/format';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ReadState } from '../../shared/ui/ReadState';
import { focusPageHeading, useNotify } from '../../shared/ui/Toast';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { useRead } from '../../shared/ui/useRead';
import { ResultsToolbar, TableRegion } from '../../shared/ui/ListLayout';
import { EmptyTableRow } from '../../shared/ui/EmptyTableRow';
import { validatePlan } from './validation';
import { UnsavedChangesPrompt } from '../../shared/routing/useUnsavedChangesGuard';

interface Draft {
  original: Plan;
  name: string;
  unitPrice: string;
  unitCost: string;
}

interface FocusRequest {
  scope: string;
  id: number;
  target: 'editor' | 'row' | 'invalid';
  after?: ListResponse<Plan>;
}

type EditorAction =
  | { type: 'cancel' }
  | { type: 'refresh' }
  | { type: 'edit'; planId: number };

interface DiscardRequest {
  action: EditorAction;
  draft: Draft;
}

function changed(draft: Draft): boolean {
  return (
    draft.name !== draft.original.name ||
    draft.unitPrice !== String(draft.original.unitPrice) ||
    draft.unitCost !== String(draft.original.unitCost)
  );
}

function numeric(value: string): number {
  return value.trim() ? Number(value) : NaN;
}

export function PlansPage({
  api,
  user,
}: {
  api: PublicApiClient;
  user: SessionUser;
}) {
  const paused = useContext(ReadPauseContext);
  const notify = useNotify();
  const editable = can(user, 'plans.update');
  const mobile = useMediaQuery(MOBILE_QUERY);
  const mounted = useMountedRef();
  const [reload, setReload] = useState(0);
  const state = useRead<ListResponse<Plan>>(api, '/plans', '', reload);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [discardRequest, setDiscardRequest] = useState<DiscardRequest | null>(
    null
  );
  const draftRef = useRef<Draft | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const operation = useRef(0);
  const scope = `${user.id}:${user.role}:${user.status}:${user.mustChangePassword}`;
  const focus = useRef<FocusRequest | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const editButtons = useRef(new Map<number, HTMLButtonElement>());
  const dirty = !!draft && changed(draft) && !paused && editable;

  const clearEditor = useCallback(() => {
    draftRef.current = null;
    setDraft(null);
    setFields({});
    setSaveError('');
  }, []);

  useEffect(() => {
    // A reset or account change makes both the draft and a pending save obsolete.
    operation.current += 1;
    focus.current = null;
    saving.current = false;
    setBusy(false);
    clearEditor();
    setDiscardRequest(null);
    notify.clear('plan.save');
  }, [api, paused, editable, scope, clearEditor, notify]);

  // The editor can switch layouts while a save is in flight. A modal blocks toasts.
  useLayoutEffect(() => {
    if (!saveError || mobile || paused || !editable) return;
    notify.error(saveError, 'plan.save');
    setSaveError('');
    if (document.activeElement === document.body) focusPageHeading();
  }, [saveError, mobile, paused, editable, notify]);

  useLayoutEffect(() => {
    if (!mobile && document.activeElement === document.body)
      nameInput.current?.focus();
  }, [mobile]);

  useLayoutEffect(() => {
    const request = focus.current;
    if (!request) return;
    // The dialog chooses its own first focus.
    if (
      request.scope !== scope ||
      paused ||
      !editable ||
      (mobile && request.target === 'editor')
    ) {
      focus.current = null;
      return;
    }
    if (
      busy ||
      state.loading ||
      (request.after && state.data === request.after)
    )
      return;
    const target =
      request.target === 'editor'
        ? nameInput.current
        : request.target === 'invalid'
        ? form.current?.querySelector<HTMLInputElement>(
            'input[aria-invalid="true"]:not(:disabled)'
          )
        : editButtons.current.get(request.id);
    if (!target || target.disabled) return;
    target.focus();
    if (document.activeElement === target) focus.current = null;
  }, [
    scope,
    mobile,
    paused,
    editable,
    busy,
    state.loading,
    state.data,
    draft,
    fields,
  ]);

  const applyEditorAction = (action: EditorAction) => {
    if (saving.current || paused || (!editable && action.type !== 'refresh'))
      return;

    if (action.type === 'refresh') {
      focus.current = null;
      clearEditor();
      setReload((previous) => previous + 1);
      return;
    }

    const currentId = draftRef.current?.original.id;
    if (action.type === 'cancel') {
      if (currentId === undefined) return;
      focus.current = { scope, id: currentId, target: 'row' };
      clearEditor();
      return;
    }

    const plan = state.data?.data.find((entry) => entry.id === action.planId);
    if (!plan || plan.id === currentId) return;
    const next = {
      original: plan,
      name: plan.name,
      unitPrice: String(plan.unitPrice),
      unitCost: String(plan.unitCost),
    };
    draftRef.current = next;
    focus.current = { scope, id: plan.id, target: 'editor' };
    setDraft(next);
    setFields({});
    setSaveError('');
  };

  const requestEditorAction = (
    action: EditorAction,
    trigger?: HTMLButtonElement
  ) => {
    if (saving.current || paused || (!editable && action.type !== 'refresh'))
      return;
    const current = draftRef.current;
    if (editable && current && changed(current)) {
      trigger?.focus();
      setDiscardRequest({ action, draft: current });
      return;
    }
    applyEditorAction(action);
  };

  const update = (key: 'name' | 'unitPrice' | 'unitCost', value: string) => {
    const current = draftRef.current;
    if (!current || saving.current || paused) return;
    const next = { ...current, [key]: value };
    draftRef.current = next;
    setDraft(next);
    setFields((previous) => ({ ...previous, [key]: '' }));
    setSaveError('');
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const current = draftRef.current;
    if (!current || saving.current || paused || !editable) return;
    const input: PlanInput = {
      name: current.name.trim(),
      unitPrice: numeric(current.unitPrice),
      unitCost: numeric(current.unitCost),
    };
    const invalid = validatePlan(input);
    setSaveError('');
    setFields(invalid);
    if (Object.keys(invalid).length) {
      focus.current = { scope, id: current.original.id, target: 'invalid' };
      return;
    }
    saving.current = true;
    setBusy(true);
    const request = ++operation.current;
    try {
      await api.patch<DataResponse<Plan>>(
        `/plans/${current.original.id}`,
        input
      );
      if (!mounted.current || operation.current !== request) return;
      focus.current = {
        scope,
        id: current.original.id,
        target: 'row',
        after: state.data,
      };
      clearEditor();
      notify.success(l.catalog.saveSuccess, 'plan.save');
      setReload((previous) => previous + 1);
    } catch (reason) {
      if (!mounted.current || operation.current !== request) return;
      if (quiet(reason)) {
        clearEditor();
        return;
      }
      const fieldErrors = reason instanceof ApiError ? reason.fields ?? {} : {};
      setFields(fieldErrors);
      if (['name', 'unitPrice', 'unitCost'].some((key) => fieldErrors[key])) {
        focus.current = { scope, id: current.original.id, target: 'invalid' };
        notify.clear('plan.save');
      } else {
        setSaveError(errorText(reason));
      }
    } finally {
      if (mounted.current && operation.current === request) {
        saving.current = false;
        setBusy(false);
      }
    }
  };

  const field = (
    key: 'name' | 'unitPrice' | 'unitCost',
    label: string,
    type: 'text' | 'number'
  ) => {
    if (!draft) return null;
    const id = `plan-${draft.original.id}-${key}`;
    return (
      <label className="ja-edit-field" htmlFor={id}>
        <span className={mobile ? undefined : 'ja-sr-only'}>{label}</span>
        <input
          ref={key === 'name' ? nameInput : undefined}
          id={id}
          type={type}
          aria-label={label}
          value={draft[key]}
          disabled={busy || paused}
          maxLength={key === 'name' ? 30 : undefined}
          min={type === 'number' ? 0 : undefined}
          step={type === 'number' ? 1 : undefined}
          aria-invalid={!!fields[key]}
          aria-describedby={fields[key] ? `${id}-error` : undefined}
          onChange={(event) => update(key, event.target.value)}
        />
        {fields[key] && (
          <small className="ja-field-error" id={`${id}-error`} role="alert">
            {fields[key]}
          </small>
        )}
      </label>
    );
  };

  return (
    <>
      <UnsavedChangesPrompt when={dirty} message={l.catalog.unsaved} />
      <PageHeading
        title={l.plans}
        eyebrow="WORKSPACE"
        actions={
          <button
            type="button"
            disabled={busy || paused}
            onClick={(event) =>
              requestEditorAction({ type: 'refresh' }, event.currentTarget)
            }
          >
            {l.refresh}
          </button>
        }
      />
      <section className="ja-card">
        <ReadState
          state={state}
          retry={() => setReload((value) => value + 1)}
        />
        {state.data && (
          <form ref={mobile ? undefined : form} onSubmit={save} noValidate>
            <ResultsToolbar
              title={`${l.plans} ${l.itemList.list}`}
              total={state.data.data.length}
            />
            <TableRegion>
              <table className="ja-data-table ja-plan-table">
                <caption className="ja-sr-only">
                  {l.plans} {l.itemList.list}
                </caption>
                <thead>
                  <tr>
                    <th scope="col" className="ja-cell-center">
                      {l.catalog.code}
                    </th>
                    <th scope="col">{l.catalog.name}</th>
                    <th scope="col" className="ja-cell-number">
                      {l.catalog.unitPrice}
                    </th>
                    <th scope="col" className="ja-cell-number">
                      {l.catalog.unitCost}
                    </th>
                    {editable && (
                      <th scope="col" className="ja-table-actions">
                        {l.catalog.actions}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {!state.data.data.length && (
                    <EmptyTableRow columns={editable ? 5 : 4} />
                  )}
                  {state.data.data.map((plan) => {
                    const editing = !mobile && draft?.original.id === plan.id;
                    return (
                      <tr
                        key={plan.id}
                        className={editing ? 'is-editing' : undefined}
                      >
                        <th scope="row" className="ja-cell-center">
                          <span className="ja-plan-code">{plan.code}</span>
                        </th>
                        <td>
                          {editing
                            ? field('name', l.catalog.name, 'text')
                            : plan.name}
                        </td>
                        <td className="ja-cell-number">
                          {editing
                            ? field('unitPrice', l.catalog.unitPrice, 'number')
                            : number.format(plan.unitPrice)}
                        </td>
                        <td className="ja-cell-number">
                          {editing
                            ? field('unitCost', l.catalog.unitCost, 'number')
                            : number.format(plan.unitCost)}
                        </td>
                        {editable && (
                          <td className="ja-table-actions">
                            <div className="ja-row-actions">
                              {editing ? (
                                <>
                                  <button
                                    key="save"
                                    type="submit"
                                    className="ja-primary"
                                    disabled={busy || paused}
                                  >
                                    {l.save}
                                  </button>
                                  <button
                                    key="cancel"
                                    type="button"
                                    disabled={busy || paused}
                                    onClick={(event) =>
                                      requestEditorAction(
                                        { type: 'cancel' },
                                        event.currentTarget
                                      )
                                    }
                                  >
                                    {l.cancel}
                                  </button>
                                </>
                              ) : (
                                <button
                                  key="edit"
                                  ref={(node) => {
                                    if (node)
                                      editButtons.current.set(plan.id, node);
                                    else editButtons.current.delete(plan.id);
                                  }}
                                  type="button"
                                  disabled={busy || paused}
                                  aria-label={`${plan.name} ${l.catalog.edit}`}
                                  onClick={(event) =>
                                    requestEditorAction(
                                      { type: 'edit', planId: plan.id },
                                      event.currentTarget
                                    )
                                  }
                                >
                                  {l.catalog.edit}
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableRegion>
          </form>
        )}
      </section>
      {mobile && draft && editable && !paused && !discardRequest && (
        <Modal
          title={`${l.plans} ${l.catalog.edit}`}
          visibleTitle={l.catalog.edit}
          eyebrow={l.plans}
          busy={busy}
          onClose={() => requestEditorAction({ type: 'cancel' })}
        >
          <form ref={form} onSubmit={save} noValidate>
            <div className="ja-edit-field">
              <label htmlFor="plan-code">{l.catalog.code}</label>
              <input id="plan-code" value={draft.original.code} disabled />
            </div>
            {field('name', l.catalog.name, 'text')}
            {field('unitPrice', l.catalog.unitPrice, 'number')}
            {field('unitCost', l.catalog.unitCost, 'number')}
            {saveError && (
              <p className="ja-error" role="alert">
                {saveError}
              </p>
            )}
            <div className="ja-dialog-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => requestEditorAction({ type: 'cancel' })}
              >
                {l.cancel}
              </button>
              <button
                type="submit"
                className="ja-primary"
                disabled={busy || paused}
              >
                {l.save}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {discardRequest && discardRequest.draft === draft && dirty && !busy && (
        <ConfirmDialog
          title={l.catalog.discard}
          confirmLabel={l.catalog.discard}
          danger
          onClose={() => setDiscardRequest(null)}
          onConfirm={() => {
            setDiscardRequest(null);
            if (discardRequest.draft === draftRef.current)
              applyEditorAction(discardRequest.action);
          }}
        >
          <p>{l.catalog.unsaved}</p>
        </ConfirmDialog>
      )}
    </>
  );
}
