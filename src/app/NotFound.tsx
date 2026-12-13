import { labels as l } from '../config/labels';
import { DocumentTitle } from './DocumentTitle';

export function NotFound() {
  return (
    <section className="ja-card">
      <DocumentTitle title={l.notFoundTitle} />
      <h1>404</h1>
      <p>{l.notFound}</p>
    </section>
  );
}
