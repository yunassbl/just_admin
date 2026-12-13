import {
  FormEvent,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate, useLocation, useParams } from 'react-router';
import { ApiError, PublicApiClient } from '../../api/client';
import type {
  DataResponse,
  Post,
  SessionUser,
  Upload,
} from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { can } from '../../config/permissions';
import { UnsavedChangesPrompt } from '../../shared/routing/useUnsavedChangesGuard';
import { useNavigationNotice } from '../../shared/routing/NavigationNotice';
import { PageHeading } from '../../shared/ui/PageHeading';
import { BackToList } from '../../shared/ui/BackToList';
import { errorText, quiet } from '../../shared/ui/feedback';
import { focusPageHeading, useNotify } from '../../shared/ui/Toast';
import { focusInvalid } from '../../shared/ui/form/focusInvalid';
import { ReadPauseContext } from '../../shared/ui/ReadPauseContext';
import { ReadState } from '../../shared/ui/ReadState';
import { useMountedRef } from '../../shared/ui/useMountedRef';
import { useRead } from '../../shared/ui/useRead';
import { PostFields } from './PostFields';
import {
  checkPostFile,
  postChanged,
  postDraft,
  postListReturn,
  validatePostDraft,
} from './postForm';
import type { PostDraft } from './postForm';
import { postLabels as t } from './postLabels';

interface Props {
  api: PublicApiClient;
  user: SessionUser;
  edit?: boolean;
}

export function PostEditorPage({ edit = false, ...props }: Props) {
  const { id } = useParams<'id'>();
  const { user } = props;
  return (
    <PostEditorContent
      key={`${edit ? id : 'new'}:${user.id}:${user.role}:${user.status}:${
        user.mustChangePassword
      }`}
      {...props}
      edit={edit}
      id={id === undefined ? undefined : encodeURIComponent(id)}
    />
  );
}

function PostEditorContent({ api, user, edit, id }: Props & { id?: string }) {
  const allowed = can(user, 'posts.manage');
  const paused = useContext(ReadPauseContext);
  const navigate = useNavigate();
  const location = useLocation();
  const from = postListReturn(new URLSearchParams(location.search).get('from'));
  const routeNotice = useNavigationNotice();
  const notify = useNotify();
  const mounted = useMountedRef();
  const current = useRef({ api, paused });
  current.current = { api, paused };
  const operation = useRef(0);
  const pending = useRef(false);
  const [reload, setReload] = useState(0);
  const state = useRead<DataResponse<Post>>(
    api,
    `/posts/${id}`,
    '',
    reload,
    !!edit && allowed
  );
  const loaded = useRef<typeof state.data>(undefined);
  const original = useRef(postDraft());
  const [record, setRecord] = useState<Post | null>(null);
  const [draft, setDraft] = useState(postDraft);
  const [file, setFile] = useState<File | null>(null);
  const [stagedUpload, setStagedUpload] = useState<Upload | null>(null);
  const [preview, setPreview] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const focus = useRef<
    { kind: 'errors' } | { kind: 'saved'; after: typeof state.data } | null
  >(null);
  const dirty = !!file || postChanged(draft, original.current);
  const hasUnsavedChanges = dirty && allowed && !paused && !created;

  useEffect(() => {
    operation.current += 1;
    pending.current = false;
    focus.current = null;
    loaded.current = state.data;
    original.current = postDraft();
    setDraft(postDraft());
    setRecord(null);
    setFile(null);
    setStagedUpload(null);
    setFields({});
    notify.clear('post.save');
    setBusy(false);
    setCreated(false);
    if (input.current) input.current.value = '';
    // The current response belongs to the old API/reset lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, paused]);
  useEffect(() => {
    if (paused || !state.data || loaded.current === state.data) return;
    loaded.current = state.data;
    original.current = postDraft(state.data.data);
    setDraft(original.current);
    setRecord(state.data.data);
  }, [state.data, paused]);
  useEffect(() => {
    if (!file || !checkPostFile(file).value) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    if (created && allowed && !paused) void navigate(from, { replace: true });
  }, [created, allowed, paused, navigate, from]);
  useLayoutEffect(() => {
    const target = focus.current;
    if (!target || busy || paused || !allowed || created) return;
    if (target.kind === 'errors') {
      if (
        !focusInvalid(form.current, fields, 'post-') &&
        document.activeElement === document.body
      )
        focusPageHeading();
      focus.current = null;
    } else if (
      !state.loading &&
      state.data &&
      state.data !== target.after &&
      saveButton.current &&
      !saveButton.current.disabled
    ) {
      saveButton.current.focus();
      focus.current = null;
    }
  }, [fields, busy, paused, allowed, created, state.data, state.loading]);

  const disabled =
    busy ||
    paused ||
    !allowed ||
    created ||
    (!!edit && (!record || state.loading));
  const clearFeedback = () => {
    setFields({});
  };
  const change = <K extends keyof PostDraft>(key: K, value: PostDraft[K]) => {
    if (disabled || pending.current || (edit && key === 'type')) return;
    setDraft((prior) => ({
      ...prior,
      [key]: value,
      ...(key === 'type' ? { body: '', imageUploadId: null } : {}),
    }));
    if (key === 'type') {
      setFile(null);
      setStagedUpload(null);
      if (input.current) input.current.value = '';
    }
    setFields((prior) => (key === 'type' ? {} : { ...prior, [key]: '' }));
  };
  const selectFile = (next: File | null) => {
    if (disabled || pending.current) return;
    setFile(next);
    setStagedUpload(null);
    clearFeedback();
    if (next) {
      const checked = checkPostFile(next);
      if (!checked.value)
        setFields({
          imageUploadId: checked.fields.file || checked.fields.purpose,
        });
    }
  };
  const clearFile = () => {
    if (disabled || pending.current) return;
    selectFile(null);
    if (input.current) {
      input.current.value = '';
      input.current.focus();
    }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (disabled || pending.current) return;
    const checked = validatePostDraft(draft, file, record ?? undefined);
    clearFeedback();
    setFields(checked.fields);
    if (!checked.value) {
      focus.current = { kind: 'errors' };
      return;
    }
    const request = ++operation.current;
    const active = () =>
      mounted.current &&
      operation.current === request &&
      current.current.api === api &&
      !current.current.paused;
    let saving = false;
    pending.current = true;
    setBusy(true);
    try {
      let imageUploadId = checked.value.imageUploadId;
      if (file) {
        let upload = stagedUpload;
        if (!upload) {
          const body = new FormData();
          body.append('file', file);
          body.append('purpose', 'post-image');
          const response = await api.post<DataResponse<Upload>>(
            '/uploads',
            body
          );
          if (!active()) return;
          upload = response.data;
          setStagedUpload(upload);
        }
        imageUploadId = upload.id;
      }
      if (!active()) return;
      saving = true;
      const body = { ...checked.value, imageUploadId };
      const response = edit
        ? await api.patch<DataResponse<Post>>(`/posts/${id}`, body)
        : await api.post<DataResponse<Post>>('/posts', body);
      if (!active()) return;
      setFile(null);
      setStagedUpload(null);
      if (input.current) input.current.value = '';
      original.current = postDraft(response.data);
      setDraft(original.current);
      if (edit) {
        setRecord(response.data);
        focus.current = { kind: 'saved', after: state.data };
        notify.success(t.saved, 'post.save');
        setReload((value) => value + 1);
      } else {
        routeNotice.publish(from, t.created);
        setCreated(true);
      }
    } catch (reason) {
      if (!active() || quiet(reason)) return;
      if (
        saving &&
        file &&
        reason instanceof ApiError &&
        (reason.status === 404 || reason.code === 'CONFLICT')
      )
        setStagedUpload(null);
      const supplied = reason instanceof ApiError ? reason.fields ?? {} : {};
      const visible = {
        ...supplied,
        ...(supplied.file || supplied.purpose
          ? { imageUploadId: supplied.file || supplied.purpose }
          : {}),
      };
      setFields(visible);
      if (Object.keys(visible).some((key) => key in draft))
        notify.clear('post.save');
      else notify.error(errorText(reason), 'post.save');
      focus.current = { kind: 'errors' };
    } finally {
      if (active()) {
        pending.current = false;
        setBusy(false);
      }
    }
  };

  if (!allowed)
    return (
      <p className="ja-error" role="alert">
        {l.forbidden}
      </p>
    );
  return (
    <>
      <UnsavedChangesPrompt
        when={hasUnsavedChanges}
        message={l.catalog.unsaved}
      />
      <PageHeading
        title={edit ? t.editTitle : t.createTitle}
        visibleTitle={edit ? l.catalog.edit : l.catalog.create}
        eyebrow={l.posts}
        actions={<BackToList to={from} />}
      />
      {edit && (
        <ReadState
          state={state}
          retry={() => setReload((value) => value + 1)}
        />
      )}
      {(!edit || record) && (
        <form
          ref={form}
          className="ja-item-form ja-post-form"
          onSubmit={submit}
          noValidate
        >
          <PostFields
            draft={draft}
            fields={fields}
            disabled={disabled}
            edit={!!edit}
            file={file}
            preview={file ? preview : record?.imageUrl ?? ''}
            inputRef={input}
            onChange={change}
            onFileChange={selectFile}
            onClearFile={clearFile}
          />
          <div className="ja-form-actions">
            <Link className="ja-button" to={from}>
              {l.cancel}
            </Link>
            <button
              ref={saveButton}
              type="submit"
              className="ja-primary"
              disabled={disabled}
            >
              {l.save}
            </button>
          </div>
        </form>
      )}
    </>
  );
}
