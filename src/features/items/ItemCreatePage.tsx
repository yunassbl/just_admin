import {
  FormEvent,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate, useLocation } from 'react-router';
import { ApiError, PublicApiClient } from '../../api/client';
import type {
  Category,
  DataResponse,
  Item,
  ListResponse,
  SessionUser,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import { validateItem } from '../../shared/items';
import { UnsavedChangesPrompt } from '../../shared/routing/useUnsavedChangesGuard';
import { PageHeading } from '../../shared/ui/PageHeading';
import { BackToList } from '../../shared/ui/BackToList';
import { errorText, quiet } from '../../shared/ui/feedback';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ReadState } from '../../shared/ui/ReadState';
import { focusPageHeading, useNotify } from '../../shared/ui/Toast';
import { focusInvalid } from '../../shared/ui/form/focusInvalid';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { useRead } from '../../shared/ui/useRead';
import { ItemFields } from './ItemFields';
import {
  draftChanged,
  draftInput,
  itemDraft,
  itemListReturn,
} from './itemForm';
import type { ItemDraft } from './itemForm';
import { itemLabels as t } from './itemLabels';

export function ItemCreatePage({
  api,
  user,
}: {
  api: PublicApiClient;
  user: SessionUser;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const from = itemListReturn(
    new URLSearchParams(location.search).get('from') ?? location.state?.from
  );
  const paused = useContext(ReadPauseContext);
  const allowed = can(user, 'items.create');
  const scope = `${user.id}:${user.role}:${allowed}`;
  const current = useRef({ paused, scope });
  current.current = { paused, scope };
  const mounted = useMountedRef();
  const notify = useNotify();
  const operation = useRef(0);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(itemDraft);
  const [fields, setFields] = useState<Record<string, string>>({});
  const form = useRef<HTMLFormElement>(null);
  const focusAfterError = useRef(false);
  const [created, setCreated] = useState<{ item: Item; scope: string } | null>(
    null
  );
  const [reload, setReload] = useState(0);
  const categories = useRead<ListResponse<Category>>(
    api,
    '/categories',
    '',
    reload
  );
  const dirty = draftChanged(draft, itemDraft());
  const hasUnsavedChanges = dirty && allowed && !paused && !created;

  useEffect(() => {
    operation.current += 1;
    pending.current = false;
    setBusy(false);
    setDraft(itemDraft());
    setFields({});
    focusAfterError.current = false;
    notify.clear('item.create');
    setCreated(null);
  }, [paused, scope, notify]);
  useLayoutEffect(() => {
    if (!focusAfterError.current || busy || paused || !allowed) return;
    focusAfterError.current = false;
    if (
      !focusInvalid(form.current, fields, 'item-') &&
      document.activeElement === document.body
    )
      focusPageHeading();
  }, [busy, paused, allowed, fields]);

  // Navigate only after the successful render has released the dirty guard.
  useEffect(() => {
    if (created && created.scope === scope && !paused && allowed)
      void navigate(
        `/items/${created.item.id}?from=${encodeURIComponent(from)}`,
        { replace: true }
      );
  }, [created, scope, paused, allowed, navigate, from]);

  const change = <K extends keyof ItemDraft>(key: K, value: ItemDraft[K]) => {
    if (pending.current || paused || !allowed) return;
    setDraft((previous) => ({ ...previous, [key]: value }));
    setFields((previous) => ({ ...previous, [key]: '' }));
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending.current || paused || !allowed || !categories.data) return;
    const validation = validateItem(draftInput(draft));
    setFields(validation.fields);
    if (!validation.value) {
      focusAfterError.current = true;
      return;
    }
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      operation.current === request &&
      !current.current.paused &&
      current.current.scope === scope;
    pending.current = true;
    setBusy(true);
    try {
      const response = await api.post<DataResponse<Item>>(
        '/items',
        validation.value
      );
      if (active()) {
        notify.success(t.saved, 'item.create');
        setCreated({ item: response.data, scope });
      }
    } catch (reason) {
      if (!active() || quiet(reason)) return;
      const serverFields =
        reason instanceof ApiError ? reason.fields ?? {} : {};
      setFields(serverFields);
      if (Object.keys(serverFields).some((key) => key in draft))
        notify.clear('item.create');
      else notify.error(errorText(reason), 'item.create');
      focusAfterError.current = true;
    } finally {
      if (active()) {
        pending.current = false;
        setBusy(false);
      }
    }
  };
  const available = categories.data?.data.some((category) => category.isActive);
  return (
    <>
      <UnsavedChangesPrompt
        when={hasUnsavedChanges}
        message={l.catalog.unsaved}
      />
      <PageHeading
        title={t.createTitle}
        visibleTitle={l.catalog.create}
        eyebrow={l.items}
        actions={<BackToList to={from} />}
      />
      <ReadState
        state={categories}
        retry={() => setReload((value) => value + 1)}
      />
      {categories.data && !available && (
        <p className="ja-error" role="alert">
          {t.noActiveCategory}
        </p>
      )}
      <form ref={form} className="ja-item-form" onSubmit={submit} noValidate>
        <ItemFields
          draft={draft}
          categories={categories.data?.data ?? []}
          fields={fields}
          disabled={busy || paused || !allowed || !categories.data || !!created}
          onChange={change}
        />
        <div className="ja-form-actions">
          <Link className="ja-button" to={from}>
            {l.cancel}
          </Link>
          {allowed && (
            <button
              type="submit"
              className="ja-primary"
              disabled={busy || paused || !available || !!created}
            >
              {l.save}
            </button>
          )}
        </div>
      </form>
    </>
  );
}
