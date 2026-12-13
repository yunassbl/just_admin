import type { AuditLog } from '../../api/contracts';
import { auditOutcome } from './auditPresentation';

export function AuditResult({ log }: { log: AuditLog }) {
  const { succeeded, summary, errorCode } = auditOutcome(log);
  return (
    <div className="ja-audit-outcome">
      <span className={`ja-badge ${succeeded ? 'is-active' : 'is-inactive'}`}>
        {summary}
      </span>
      {errorCode && (
        <>
          {' '}
          <code>{errorCode}</code>
        </>
      )}
    </div>
  );
}
