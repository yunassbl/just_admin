import {
  bytesToDataUrl,
  detectFileMimeType,
  isUploadDataUrl,
  MAX_ATTACHMENT_BYTES,
  MAX_POST_IMAGE_BYTES,
  UPLOAD_ACCEPT,
  validateUpload,
} from './uploads';

const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const file = (overrides = {}) => ({
  name: 'example.png',
  size: png.length,
  mimeType: 'image/png',
  arrayBuffer: async () => png.buffer,
  ...overrides,
});

test('uses the same decimal byte limits and MIME allowlists for both upload purposes', () => {
  expect(MAX_ATTACHMENT_BYTES).toBe(1_000_000);
  expect(MAX_POST_IMAGE_BYTES).toBe(500_000);
  expect(UPLOAD_ACCEPT).toEqual({
    'item-attachment': 'image/png,image/jpeg,application/pdf',
    'post-image': 'image/png,image/jpeg,image/webp',
  });
  for (const [purpose, max] of [
    ['item-attachment', MAX_ATTACHMENT_BYTES],
    ['post-image', MAX_POST_IMAGE_BYTES],
  ] as const) {
    expect(
      validateUpload({ purpose, file: file({ size: max }) }).value
    ).toBeDefined();
    expect(
      validateUpload({ purpose, file: file({ size: max + 1 }) }).code
    ).toBe('FILE_TOO_LARGE');
  }
  expect(
    validateUpload({
      purpose: 'item-attachment',
      file: file({ mimeType: 'image/webp' }),
    }).code
  ).toBe('UNSUPPORTED_FILE_TYPE');
  expect(
    validateUpload({
      purpose: 'post-image',
      file: file({ mimeType: 'application/pdf' }),
    }).code
  ).toBe('UNSUPPORTED_FILE_TYPE');
});

test.each([
  undefined,
  [],
  { purpose: 'wrong', file: file() },
  { purpose: 'item-attachment' },
  ...[
    { name: '' },
    { name: '  ' },
    { name: 'x'.repeat(256) },
    { name: 'file\n.png' },
    { size: -1 },
    { size: 1.5 },
    { size: Number.MAX_SAFE_INTEGER + 1 },
    { arrayBuffer: undefined },
  ].map((overrides) => ({ purpose: 'item-attachment', file: file(overrides) })),
])('rejects malformed upload metadata %#', (input) => {
  const result = validateUpload(input);
  expect(Object.keys(result.fields).length).toBeGreaterThan(0);
  expect(result.value).toBeUndefined();
});

test('preserves multipart parser field errors before byte processing', () => {
  const input = {
    purpose: 'item-attachment',
    file: file(),
    fields: { file: '파일은 하나만 선택해 주세요.' },
  };
  expect(validateUpload(input)).toEqual({ fields: input.fields });
});

test.each([
  [png, 'image/png'],
  [new Uint8Array([255, 216, 255]), 'image/jpeg'],
  [new Uint8Array([37, 80, 68, 70, 45]), 'application/pdf'],
  [new Uint8Array([82, 73, 70, 70, 0, 0, 0, 0, 87, 69, 66, 80]), 'image/webp'],
] as const)(
  'recognizes short %s signatures and rejects truncated or changed bytes',
  (bytes, mimeType) => {
    expect(detectFileMimeType(bytes)).toBe(mimeType);
    expect(
      detectFileMimeType(bytes.slice(0, bytes.length - 1))
    ).toBeUndefined();
    const changed = bytes.slice();
    changed[0] ^= 1;
    expect(detectFileMimeType(changed)).toBeUndefined();
    const dataUrl = bytesToDataUrl(bytes, mimeType);
    expect(dataUrl).toBe(
      `data:${mimeType};base64,${Buffer.from(bytes).toString('base64')}`
    );
    expect(isUploadDataUrl(dataUrl, mimeType, bytes.length)).toBe(true);
    expect(isUploadDataUrl(dataUrl, mimeType, bytes.length + 1)).toBe(false);
    expect(isUploadDataUrl(dataUrl, 'text/plain', bytes.length)).toBe(false);
  }
);

test('encodes large binary payloads in bounded chunks with correct base64 padding', () => {
  for (const size of [0, 1, 2, 3, 16385, MAX_ATTACHMENT_BYTES]) {
    const bytes = new Uint8Array(size);
    bytes.forEach((_value, index) => {
      bytes[index] = index % 256;
    });
    expect(bytesToDataUrl(bytes, 'image/png')).toBe(
      `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`
    );
  }
});

test.each([
  'data:image/png;base64,',
  'data:image/png;base64,iVBORw0KGgo',
  'data:image/png;base64,iVBORw0KGgp=',
  'data:image/png;base64,iVBORw0KGgo=====',
  'data:image/png;base64,iVBORw0KGgo\n',
  'data:image/png;base64,AAAAAAAAAAA=',
  'https://example.com',
])('rejects malformed or noncanonical persisted data URLs %#', (value) => {
  expect(isUploadDataUrl(value, 'image/png', 8)).toBe(false);
});
