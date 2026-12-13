import type { UploadPurpose } from '../api/contracts';

export const MAX_ATTACHMENT_BYTES = 1_000_000;
export const MAX_POST_IMAGE_BYTES = 500_000;

export const UPLOAD_RULES: Record<
  UploadPurpose,
  { maxBytes: number; mimeTypes: readonly string[] }
> = {
  'item-attachment': {
    maxBytes: MAX_ATTACHMENT_BYTES,
    mimeTypes: ['image/png', 'image/jpeg', 'application/pdf'],
  },
  'post-image': {
    maxBytes: MAX_POST_IMAGE_BYTES,
    mimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
  },
};

export const UPLOAD_ACCEPT = {
  'item-attachment': UPLOAD_RULES['item-attachment'].mimeTypes.join(','),
  'post-image': UPLOAD_RULES['post-image'].mimeTypes.join(','),
} as const;

/** Structural file input keeps the demo API independent of DOM File classes. */
export interface DemoUploadFile {
  name: string;
  size: number;
  mimeType: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

export interface DemoUploadInput {
  purpose: unknown;
  file?: DemoUploadFile;
  fields?: Record<string, string>;
}

export function isValidUploadName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    !!name.trim() &&
    name.length <= 255 &&
    !Array.from(name).some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    })
  );
}

export function validateUpload(input: unknown): {
  value?: { purpose: UploadPurpose; file: DemoUploadFile };
  fields: Record<string, string>;
  code?: 'FILE_TOO_LARGE' | 'UNSUPPORTED_FILE_TYPE';
} {
  const fields: Record<string, string> = Object.create(null);
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return { fields: { file: '업로드할 파일을 선택해 주세요.' } };
  const body = input as DemoUploadInput;
  Object.entries(body.fields ?? {}).forEach(([key, message]) => {
    if (typeof message === 'string') fields[key] = message;
  });
  const rule =
    body.purpose === 'item-attachment' || body.purpose === 'post-image'
      ? UPLOAD_RULES[body.purpose]
      : undefined;
  if (!rule) fields.purpose = '업로드 용도를 선택해 주세요.';
  const file = body.file;
  if (
    !file ||
    !isValidUploadName(file.name) ||
    !Number.isSafeInteger(file.size) ||
    file.size < 0 ||
    typeof file.mimeType !== 'string' ||
    typeof file.arrayBuffer !== 'function'
  ) {
    fields.file = '업로드할 파일을 확인해 주세요.';
  }
  if (Object.keys(fields).length) return { fields };
  if (file!.size > rule!.maxBytes)
    return {
      fields: { file: '파일의 허용 크기를 초과했습니다.' },
      code: 'FILE_TOO_LARGE',
    };
  if (!rule!.mimeTypes.includes(file!.mimeType))
    return {
      fields: { file: '지원하지 않는 파일 형식입니다.' },
      code: 'UNSUPPORTED_FILE_TYPE',
    };
  return {
    fields,
    value: { purpose: body.purpose as UploadPurpose, file: file! },
  };
}

/** A short format signature check, not a complete file or malware inspection. */
export function detectFileMimeType(bytes: Uint8Array): string | undefined {
  const startsWith = (expected: number[], offset = 0) =>
    bytes.length >= offset + expected.length &&
    expected.every((value, index) => bytes[offset + index] === value);
  if (startsWith([137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png';
  if (startsWith([255, 216, 255])) return 'image/jpeg';
  if (startsWith([37, 80, 68, 70, 45])) return 'application/pdf';
  if (startsWith([82, 73, 70, 70]) && startsWith([87, 69, 66, 80], 8))
    return 'image/webp';
  return undefined;
}

const BASE64 =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Encode bytes without relying on Node Buffer or a browser FileReader. */
export function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  const parts: string[] = [];
  let part = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const left = bytes[index];
    const middle = bytes[index + 1];
    const right = bytes[index + 2];
    part +=
      BASE64[left >> 2] +
      BASE64[((left & 3) << 4) | ((middle ?? 0) >> 4)] +
      (index + 1 < bytes.length
        ? BASE64[((middle & 15) << 2) | ((right ?? 0) >> 6)]
        : '=') +
      (index + 2 < bytes.length ? BASE64[right & 63] : '=');
    if (part.length >= 16384) {
      parts.push(part);
      part = '';
    }
  }
  parts.push(part);
  return `data:${mimeType};base64,${parts.join('')}`;
}

/** Validate persisted byte length and signature without duplicating the payload. */
export function isUploadDataUrl(
  dataUrl: unknown,
  mimeType: string,
  size: number
): dataUrl is string {
  const prefix = `data:${mimeType};base64,`;
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix)) return false;
  const encoded = dataUrl.slice(prefix.length);
  if (!encoded.length || encoded.length % 4 !== 0) return false;
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  const content = encoded.slice(0, encoded.length - padding);
  if (/[^A-Za-z0-9+/]/.test(content)) return false;
  if ((encoded.length / 4) * 3 - padding !== size) return false;
  const last = BASE64.indexOf(content[content.length - 1]);
  if ((padding === 2 && last & 15) || (padding === 1 && last & 3)) return false;
  const head: number[] = [];
  for (let index = 0; index < Math.min(encoded.length, 16); index += 4) {
    const group = Array.from(encoded.slice(index, index + 4), (value) =>
      Math.max(0, BASE64.indexOf(value))
    );
    head.push(
      (group[0] << 2) | (group[1] >> 4),
      ((group[1] & 15) << 4) | (group[2] >> 2),
      ((group[2] & 3) << 6) | group[3]
    );
  }
  return detectFileMimeType(new Uint8Array(head.slice(0, size))) === mimeType;
}
