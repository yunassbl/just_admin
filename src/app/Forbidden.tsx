import { labels as l } from '../config/labels';
import { DocumentTitle } from './DocumentTitle';

export function Forbidden() {
  return (
    <section className="ja-card">
      <DocumentTitle title={l.forbiddenTitle} />
      <h1>403</h1>
      <p>{l.forbidden}</p>
    </section>
  );
}
