import type { RefObject } from 'react';
import { labels as l } from '../../config/labels';
import { UPLOAD_ACCEPT } from '../../shared/uploads';
import { BinaryChoice } from '../../shared/ui/form/BinaryChoice';
import { FilePicker } from '../../shared/ui/form/FilePicker';
import { formatFileSize } from '../../shared/ui/format';
import type { PostDraft } from './postForm';
import { postLabels as t } from './postLabels';

export function PostFields({
  draft,
  fields,
  disabled,
  edit,
  file,
  preview,
  inputRef,
  onChange,
  onFileChange,
  onClearFile,
}: {
  draft: PostDraft;
  fields: Record<string, string>;
  disabled: boolean;
  edit: boolean;
  file: File | null;
  preview: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onChange: <K extends keyof PostDraft>(key: K, value: PostDraft[K]) => void;
  onFileChange: (file: File | null) => void;
  onClearFile: () => void;
}) {
  const error = (key: string) =>
    fields[key] ? (
      <small id={`post-${key}-error`} role="alert" className="ja-field-error">
        {fields[key]}
      </small>
    ) : null;
  const described = (key: string) =>
    fields[key] ? `post-${key}-error` : undefined;
  const input = (
    key: 'title' | 'startAt' | 'endAt' | 'linkUrl',
    label: string,
    type = 'text'
  ) => (
    <div className="ja-edit-field">
      <label htmlFor={`post-${key}`}>
        {label} {key !== 'linkUrl' && <span aria-hidden="true">*</span>}
      </label>
      <input
        id={`post-${key}`}
        type={type}
        placeholder={
          key === 'title' || key === 'linkUrl'
            ? l.formPlaceholder[key]
            : undefined
        }
        value={draft[key]}
        data-empty={
          type === 'datetime-local' && !draft[key]
            ? l.formPlaceholder.dateTime
            : undefined
        }
        disabled={disabled}
        required={key !== 'linkUrl'}
        maxLength={key === 'title' ? 50 : undefined}
        step={type === 'datetime-local' ? '60' : undefined}
        aria-invalid={!!fields[key]}
        aria-describedby={described(key)}
        onChange={(event) => onChange(key, event.target.value)}
      />
      {error(key)}
    </div>
  );
  return (
    <section className="ja-card">
      <div className="ja-form-grid">
        {input('title', t.title)}
        <div className="ja-edit-field">
          <label htmlFor="post-type">{t.type}</label>
          <select
            id="post-type"
            value={draft.type}
            disabled={disabled || edit}
            aria-invalid={!!fields.type}
            aria-describedby={described('type')}
            onChange={(event) =>
              onChange('type', event.target.value as PostDraft['type'])
            }
          >
            {Object.entries(t.types).map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </select>
          {error('type')}
        </div>
        {draft.type === 'text' ? (
          <div className="ja-edit-field ja-post-content">
            <label htmlFor="post-body">{t.body}</label>
            <textarea
              id="post-body"
              placeholder={l.formPlaceholder.body}
              value={draft.body}
              maxLength={500}
              disabled={disabled}
              aria-invalid={!!fields.body}
              aria-describedby={described('body')}
              onChange={(event) => onChange('body', event.target.value)}
            />
            {error('body')}
          </div>
        ) : (
          <div className="ja-edit-field ja-post-content">
            <label htmlFor="post-imageUploadId">
              {t.image} <span aria-hidden="true">*</span>
            </label>
            <FilePicker
              ref={inputRef}
              id="post-imageUploadId"
              accept={UPLOAD_ACCEPT['post-image']}
              disabled={disabled}
              aria-invalid={!!fields.imageUploadId}
              aria-describedby={[
                described('imageUploadId') ?? 'post-image-hint',
                file ? 'post-image-selection' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onFileChange={onFileChange}
            />
            <small id="post-image-hint" className="ja-muted">
              {t.imageHint} {edit && t.replaceImageHint}
            </small>
            {error('imageUploadId')}
            {file && (
              <div id="post-image-selection" className="ja-post-file-meta">
                <span>
                  {file.name} · {formatFileSize(file.size, true)}
                </span>
                <button type="button" disabled={disabled} onClick={onClearFile}>
                  {t.clearImage}
                </button>
              </div>
            )}
            {preview && (
              <img className="ja-post-preview" src={preview} alt={t.preview} />
            )}
          </div>
        )}
        {input('startAt', t.startAt, 'datetime-local')}
        {input('endAt', t.endAt, 'datetime-local')}
        {input('linkUrl', t.linkUrl, 'url')}
        <BinaryChoice
          id="post-isActive"
          legend={t.isActive}
          onLabel={t.publish}
          offLabel={t.states.paused}
          value={draft.isActive}
          disabled={disabled}
          hint={t.publishHint}
          error={fields.isActive}
          onChange={(value) => onChange('isActive', value)}
        />
      </div>
    </section>
  );
}
