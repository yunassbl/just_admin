import { useState } from 'react';
import type { PublicApiClient } from '../../api/client';
import type { AuditLog, DataResponse } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { DetailsList } from '../../shared/ui/DetailsList';
import { useDate } from '../../shared/ui/format';
import { Modal } from '../../shared/ui/Modal';
import { ReadState } from '../../shared/ui/ReadState';
import { useRead } from '../../shared/ui/useRead';
import { AuditResult } from './AuditResult';
import { auditLabels as a } from './auditLabels';
import { formatAuditParams } from './auditPresentation';

export function AuditLogDetailModal({
  api,
  id,
  onClose,
}: {
  api: PublicApiClient;
  id: number;
  onClose: () => void;
}) {
  const date = useDate();
  const [reload, setReload] = useState(0);
  const state = useRead<DataResponse<AuditLog>>(
    api,
    `/audit-logs/${id}`,
    '',
    reload
  );
  const log = state.data?.data;
  const params = log && formatAuditParams(log.params, log.path);
  return (
    <Modal title={a.detail} onClose={onClose}>
      <ReadState state={state} retry={() => setReload((value) => value + 1)} />
      {log && params && (
        <div className="ja-audit-sections">
          <section className="ja-audit-section">
            <h3>{a.requestInfo}</h3>
            <DetailsList
              fields={[
                [
                  l.datetime,
                  <time dateTime={log.createdAt}>{date(log.createdAt)}</time>,
                ],
                [
                  l.actor,
                  <div className="ja-audit-detail-actor">
                    <span>
                      {log.actorName || log.actorEmail || a.anonymous}
                    </span>
                    {log.actorName && log.actorEmail && (
                      <small>{log.actorEmail}</small>
                    )}
                  </div>,
                ],
                [a.ip, log.ip],
                [
                  a.request,
                  <div className="ja-audit-request">
                    <span className="ja-badge ja-audit-method">
                      {log.method}
                    </span>
                    <code>{log.path}</code>
                  </div>,
                ],
                [l.result, <AuditResult log={log} />],
              ]}
            />
          </section>
          <section className="ja-audit-section">
            <h3>{a.parameters}</h3>
            {params.summary.length > 0 && (
              <>
                <h4>{a.paramsSummary}</h4>
                <DetailsList
                  fields={params.summary.map(({ label, value }) => [
                    label,
                    value,
                  ])}
                />
              </>
            )}
            {params.empty ? (
              <p className="ja-muted">{params.text}</p>
            ) : (
              <>
                <h4>{a.sourceJson}</h4>
                {params.truncated && <p role="status">{a.truncatedParams}</p>}
                {params.malformed ? (
                  <p role="status">{params.text}</p>
                ) : (
                  <pre
                    className="ja-audit-params"
                    tabIndex={0}
                    aria-label={a.params}
                  >
                    {params.text}
                  </pre>
                )}
              </>
            )}
          </section>
        </div>
      )}
      <div className="ja-dialog-actions">
        <button type="button" onClick={onClose}>
          {l.close}
        </button>
      </div>
    </Modal>
  );
}
