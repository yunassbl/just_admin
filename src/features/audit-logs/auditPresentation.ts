import type { AuditLog } from '../../api/contracts';
import { labels as l } from '../../config/labels';
import { isAuditErrorCode } from '../../shared/auditLogs';
import { auditLabels as a } from './auditLabels';

const SECRET_KEY =
  /password|passwd|passcode|token|authorization|cookie|otp|secret|salt|hash|apikey|privatekey/i;
const PAYLOAD_KEYS = new Set([
  'file',
  'filebody',
  'rawbody',
  'requestbody',
  'body',
  'content',
  'dataurl',
  'base64',
  'raw',
  'rawparams',
  'preview',
]);

type AuditParamLabel = { key: string; label: string; value: string };
type ResourceParams = {
  path: RegExp;
  fields: Readonly<Record<string, string>>;
  enums?: readonly {
    key: string;
    label: string;
    labels: Readonly<Record<string, string>>;
  }[];
};

const RESOURCE_PARAMS: readonly ResourceParams[] = [
  {
    path: /^\/admins(?:\/[1-9]\d*)?$/,
    fields: { name: l.name, role: l.role, status: l.state },
    enums: [
      { key: 'role', label: l.role, labels: l.roles },
      { key: 'status', label: l.state, labels: l.adminStatus },
    ],
  },
  {
    path: /^\/items(?:\/(?:[1-9]\d*|bulk-status))?$/,
    fields: {
      name: l.itemName,
      categoryId: l.item.category,
      status: l.state,
      ownerName: l.item.ownerName,
      ownerEmail: l.item.ownerEmail,
      ownerPhone: l.item.ownerPhone,
      amount: l.item.amount,
      limit: l.item.limit,
      startDate: l.item.startDate,
      memo: l.memo,
    },
    enums: [{ key: 'status', label: l.state, labels: l.status }],
  },
  {
    path: /^\/posts(?:\/[1-9]\d*)?$/,
    fields: {
      title: l.post.title,
      type: l.post.type,
      body: l.post.body,
      imageUploadId: l.post.image,
      linkUrl: l.post.linkUrl,
      startAt: l.post.startAt,
      endAt: l.post.endAt,
      isActive: l.post.isActive,
    },
    enums: [{ key: 'type', label: l.post.type, labels: l.postType }],
  },
  {
    path: /^\/categories\/[1-9]\d*$/,
    fields: {
      code: l.catalog.code,
      name: l.catalog.name,
      sortOrder: l.catalog.sortOrder,
      isActive: l.catalog.isActive,
      description: l.catalog.description,
    },
  },
  {
    path: /^\/plans\/[1-9]\d*$/,
    fields: {
      name: l.catalog.name,
      unitPrice: l.catalog.unitPrice,
      unitCost: l.catalog.unitCost,
    },
  },
  {
    path: /^\/items\/[1-9]\d*\/notes\/[1-9]\d*$/,
    fields: { content: l.notes.editContent },
  },
];

function knownLabel(labels: Readonly<Record<string, string>>, value: unknown) {
  return typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(labels, value)
    ? labels[value]
    : undefined;
}

/** Interpret only recognized fields and enum values from the sanitized record. */
function summarizeAuditParams(
  value: unknown,
  path?: string
): AuditParamLabel[] {
  if (!path || !value || typeof value !== 'object' || Array.isArray(value))
    return [];
  const resource = RESOURCE_PARAMS.find((entry) => entry.path.test(path));
  if (!resource) return [];
  const params = value as Record<string, unknown>;
  const summary: AuditParamLabel[] = [];
  if (Array.isArray(params.changedFields)) {
    const fields = new Set<string>();
    for (const field of params.changedFields) {
      const label = knownLabel(resource.fields, field);
      if (label) fields.add(label);
    }
    if (fields.size)
      summary.push({
        key: 'changedFields',
        label: a.changedFields,
        value: Array.from(fields).join(', '),
      });
  }
  for (const entry of resource.enums ?? []) {
    const label = knownLabel(entry.labels, params[entry.key]);
    if (label)
      summary.push({ key: entry.key, label: entry.label, value: label });
  }
  return summary;
}

/** The API allowlist is primary; this also protects stale or foreign responses. */
export function formatAuditParams(
  params: unknown,
  path?: string
): {
  text: string;
  empty: boolean;
  malformed: boolean;
  truncated: boolean;
  summary: AuditParamLabel[];
} {
  const invalid = {
    text: a.invalidParams,
    empty: false,
    malformed: true,
    truncated: false,
    summary: [],
  };
  if (params === null || params === undefined)
    return {
      text: a.noParams,
      empty: true,
      malformed: false,
      truncated: false,
      summary: [],
    };
  if (typeof params !== 'string' || params.length > 2048) return invalid;
  let value: unknown;
  try {
    value = JSON.parse(params);
  } catch {
    return invalid;
  }
  if (!value || typeof value !== 'object') return invalid;
  let nodes = 0;
  const sanitize = (input: unknown, depth: number): unknown => {
    if (++nodes > 2048 || depth > 12) return '***';
    if (typeof input === 'string')
      return /data:|\bBearer\s+\S+/i.test(input) ? '***' : input;
    if (Array.isArray(input))
      return input.map((entry) => sanitize(entry, depth + 1));
    if (input && typeof input === 'object')
      return Object.fromEntries(
        Object.entries(input).map(([key, entry]) => [
          key,
          SECRET_KEY.test(key.replace(/[^a-z]/gi, '')) ||
          PAYLOAD_KEYS.has(key.replace(/[^a-z]/gi, '').toLowerCase())
            ? '***'
            : sanitize(entry, depth + 1),
        ])
      );
    return input;
  };
  const sanitized = sanitize(value, 0);
  return {
    text: JSON.stringify(sanitized, null, 2),
    empty: false,
    malformed: false,
    truncated:
      Object.prototype.hasOwnProperty.call(value, 'truncated') &&
      (value as { truncated?: unknown }).truncated === true,
    summary: summarizeAuditParams(sanitized, path),
  };
}

export function auditOutcome(log: Pick<AuditLog, 'statusCode' | 'errorCode'>) {
  const succeeded = log.statusCode >= 200 && log.statusCode < 400;
  return {
    succeeded,
    summary: `${succeeded ? a.success : a.failure} · HTTP ${log.statusCode}`,
    errorCode:
      log.statusCode >= 400 && isAuditErrorCode(log.errorCode)
        ? log.errorCode
        : undefined,
  };
}
