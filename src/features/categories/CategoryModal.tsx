import { FormEvent, useContext, useRef, useState } from 'react';
import { ApiError, PublicApiClient } from '../../api/client';
import type {
  Category,
  CategoryInput,
  DataResponse,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { errorText, quiet } from '../../shared/ui/feedback';
import { BinaryChoice } from '../../shared/ui/form/BinaryChoice';
import { Modal } from '../../shared/ui/Modal';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { validateCategory } from './validation';

type Draft = Omit<CategoryInput, 'sortOrder'> & { sortOrder: string };

export function CategoryModal({
  api,
  category,
  onClose,
  onSaved,
}: {
  api: PublicApiClient;
  category: Category | null;
  onClose: () => void;
  onSaved: (category: Category) => void;
}) {
  const mounted = useMountedRef();
  const paused = useContext(ReadPauseContext);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => ({
    code: category?.code ?? '',
    name: category?.name ?? '',
    sortOrder: String(category?.sortOrder ?? 0),
    isActive: category?.isActive ?? true,
    description: category?.description ?? '',
  }));
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');

  const change = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setFields((current) => ({ ...current, [key]: '' }));
    setError('');
  };
  const close = () => {
    if (!submitting.current) onClose();
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting.current || pausedRef.current) return;
    const payload: CategoryInput = {
      code: category?.code ?? draft.code.trim(),
      name: draft.name.trim(),
      sortOrder: draft.sortOrder.trim() ? Number(draft.sortOrder) : NaN,
      isActive: draft.isActive,
      description: draft.description.trim(),
    };
    const validation = validateCategory(payload);
    setFields(validation);
    setError(Object.values(validation)[0] ?? '');
    if (Object.keys(validation).length) return;

    submitting.current = true;
    setSaving(true);
    try {
      let response: DataResponse<Category>;
      if (category) {
        const { code: _code, ...changes } = payload;
        response = await api.patch<DataResponse<Category>>(
          `/categories/${category.id}`,
          changes
        );
      } else {
        response = await api.post<DataResponse<Category>>(
          '/categories',
          payload
        );
      }
      if (mounted.current && !pausedRef.current) onSaved(response.data);
    } catch (reason) {
      if (mounted.current && !pausedRef.current && !quiet(reason)) {
        if (reason instanceof ApiError) setFields(reason.fields ?? {});
        setError(errorText(reason));
      }
    } finally {
      submitting.current = false;
      if (mounted.current && !pausedRef.current) setSaving(false);
    }
  };
  const fieldError = (key: keyof Draft) =>
    fields[key] ? (
      <small className="ja-field-error" id={`category-${key}-error`}>
        {fields[key]}
      </small>
    ) : null;

  return (
    <Modal
      title={category ? l.catalog.categoryEdit : l.catalog.categoryCreate}
      visibleTitle={category ? l.catalog.edit : l.catalog.create}
      eyebrow={l.categories}
      onClose={close}
      busy={saving}
    >
      <form onSubmit={submit} noValidate>
        <div className="ja-edit-field">
          <label htmlFor="category-code">{l.catalog.code}</label>
          <input
            id="category-code"
            value={draft.code}
            placeholder={l.formPlaceholder.categoryCode}
            required
            maxLength={20}
            disabled={Boolean(category) || saving}
            aria-invalid={Boolean(fields.code)}
            aria-describedby={fields.code ? 'category-code-error' : undefined}
            onChange={(event) => {
              if (!category) change('code', event.target.value);
            }}
          />
          {fieldError('code')}
        </div>
        <div className="ja-edit-field">
          <label htmlFor="category-name">{l.catalog.name}</label>
          <input
            id="category-name"
            value={draft.name}
            placeholder={l.formPlaceholder.name}
            required
            maxLength={30}
            disabled={saving}
            aria-invalid={Boolean(fields.name)}
            aria-describedby={fields.name ? 'category-name-error' : undefined}
            onChange={(event) => change('name', event.target.value)}
          />
          {fieldError('name')}
        </div>
        <div className="ja-edit-field">
          <label htmlFor="category-sortOrder">{l.catalog.sortOrder}</label>
          <input
            id="category-sortOrder"
            type="number"
            min={0}
            step={1}
            required
            value={draft.sortOrder}
            disabled={saving}
            aria-invalid={Boolean(fields.sortOrder)}
            aria-describedby={
              fields.sortOrder ? 'category-sortOrder-error' : undefined
            }
            onChange={(event) => change('sortOrder', event.target.value)}
          />
          {fieldError('sortOrder')}
        </div>
        <BinaryChoice
          id="category-isActive"
          legend={l.catalog.isActive}
          onLabel={l.enabled}
          offLabel={l.item.categoryInactive}
          value={draft.isActive}
          disabled={saving}
          error={fields.isActive}
          onChange={(value) => change('isActive', value)}
        />
        <div className="ja-edit-field">
          <label htmlFor="category-description">{l.catalog.description}</label>
          <textarea
            id="category-description"
            rows={3}
            placeholder={l.formPlaceholder.description}
            maxLength={200}
            value={draft.description}
            disabled={saving}
            aria-invalid={Boolean(fields.description)}
            aria-describedby={
              fields.description ? 'category-description-error' : undefined
            }
            onChange={(event) => change('description', event.target.value)}
          />
          {fieldError('description')}
        </div>
        {error && (
          <p className="ja-error" role="alert">
            {error}
          </p>
        )}
        <div className="ja-dialog-actions">
          <button type="button" onClick={close} disabled={saving}>
            {l.cancel}
          </button>
          <button
            type="submit"
            className="ja-primary"
            disabled={saving || paused}
          >
            {l.save}
          </button>
        </div>
      </form>
    </Modal>
  );
}
