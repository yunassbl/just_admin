import { labels as l } from '../../config/labels';

export function ReadState({
  state,
  retry,
}: {
  state: { loading: boolean; error?: string };
  retry?: () => void;
}) {
  return state.loading ? (
    <p role="status">{l.loading}</p>
  ) : state.error ? (
    <div className="ja-error" role="alert">
      {state.error}
      {retry && (
        <>
          {' '}
          <button type="button" onClick={retry}>
            {l.retry}
          </button>
        </>
      )}
    </div>
  ) : null;
}
