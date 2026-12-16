import { vi } from 'vitest';
import { readDemoMultipart } from './multipart';

function requestWith(entries: [string, unknown][]) {
  const form = {
    forEach: (visit: (value: unknown, key: string) => void) =>
      entries.forEach(([key, value]) => visit(value, key)),
    getAll: (key: string) =>
      entries.filter(([name]) => name === key).map(([, value]) => value),
  } as unknown as FormData;
  return { formData: vi.fn().mockResolvedValue(form) };
}

function file() {
  return {
    name: 'example.png',
    size: 8,
    type: 'image/png',
    arrayBuffer: vi.fn(function (this: { name: string }) {
      expect(this.name).toBe('example.png');
      return Promise.resolve(new ArrayBuffer(8));
    }),
  };
}

test('adapts a structural file without relying on File identity or reading bytes early', async () => {
  const source = file();
  const request = requestWith([
    ['purpose', 'item-attachment'],
    ['file', source],
  ]);
  expect(source).not.toBeInstanceOf(File);
  const copy = new Request('https://example.com/uploads');
  const readCopy = vi.spyOn(copy, 'arrayBuffer');
  const input = await readDemoMultipart({ ...request, clone: () => copy });
  expect(input).toMatchObject({
    purpose: 'item-attachment',
    file: { name: 'example.png', size: 8, mimeType: 'image/png' },
  });
  expect(input.fields).toBeUndefined();
  expect(source.arrayBuffer).not.toHaveBeenCalled();
  await expect(input.file?.arrayBuffer()).resolves.toEqual(new ArrayBuffer(8));
  expect(source.arrayBuffer).toHaveBeenCalledTimes(1);
  expect(request.formData).toHaveBeenCalledTimes(1);
  expect(readCopy).not.toHaveBeenCalled();
});

function webkitRequest(filename: string, data: Uint8Array) {
  const encoder = new TextEncoder();
  const headers = [
    '--demo',
    'Content-Disposition: form-data; name="purpose"',
    '',
    'item-attachment',
    '--demo',
    'Content-Disposition: form-data; name="file"' + filename,
    'Content-Type: application/pdf',
    '',
    '',
  ].join('\r\n');
  const request = new Request('https://example.com/uploads', {
    method: 'POST',
    headers: { 'Content-Type': 'multipart/form-data; boundary="demo"' },
    body: new Uint8Array([
      ...encoder.encode(headers),
      ...data,
      ...encoder.encode('\r\n--demo--\r\n'),
    ]),
  });
  const form = new FormData();
  form.append('purpose', 'item-attachment');
  form.append('file', new TextDecoder().decode(data));
  vi.spyOn(request, 'formData').mockImplementation(async () => {
    await request.arrayBuffer();
    return form;
  });
  return request;
}

test('recovers the UTF-8 filename and exact binary bytes when WebKit returns text', async () => {
  const bytes = new Uint8Array([
    0,
    255,
    128,
    ...new TextEncoder().encode('\r\n--demo-extra\r\n'),
  ]);
  const input = await readDemoMultipart(
    webkitRequest('; filename="보고서📎.pdf"', bytes)
  );
  expect(input.fields).toBeUndefined();
  expect(input.purpose).toBe('item-attachment');
  expect(input.file).toMatchObject({
    name: '보고서📎.pdf',
    mimeType: 'application/pdf',
    size: bytes.length,
  });
  expect(new Uint8Array(await input.file!.arrayBuffer())).toEqual(bytes);
});

test('rejects a plain text field even if its content looks like a file header', async () => {
  const body = new TextEncoder().encode(
    'Content-Disposition: form-data; name="file"; filename="첨부.pdf"'
  );
  const input = await readDemoMultipart(webkitRequest('', body));
  expect(input.file).toBeUndefined();
  expect(input.fields?.file).toEqual(expect.any(String));
});

test('rejects a string upload if the multipart boundary is missing', async () => {
  const request = webkitRequest('; filename="보고서.pdf"', new Uint8Array(1));
  request.headers.set('content-type', 'multipart/form-data');
  const input = await readDemoMultipart(request);
  expect(input.file).toBeUndefined();
  expect(input.fields?.file).toEqual(expect.any(String));
});

test.each(['purpose', 'file'])(
  'rejects duplicate %s parts even when their values are identical',
  async (key) => {
    const entries: [string, unknown][] = [
      ['purpose', 'item-attachment'],
      ['file', file()],
    ];
    entries.push([key, key === 'purpose' ? 'item-attachment' : file()]);
    expect(
      (await readDemoMultipart(requestWith(entries))).fields
    ).toHaveProperty(key);
  }
);

test.each(['purpose', 'file'])(
  'returns field errors for a missing %s part',
  async (key) => {
    const entries: [string, unknown][] = [
      ['purpose', 'item-attachment'],
      ['file', file()],
    ];
    expect(
      (
        await readDemoMultipart(
          requestWith(entries.filter(([name]) => name !== key))
        )
      ).fields
    ).toHaveProperty(key);
  }
);

test('rejects a string file and a file-valued purpose rather than accepting metadata', async () => {
  const input = await readDemoMultipart(
    requestWith([
      ['file', '{"name":"not-a-file"}'],
      ['purpose', file()],
    ])
  );
  expect(input.purpose).toBeUndefined();
  expect(input.file).toBeUndefined();
  expect(input.fields).toMatchObject({
    file: expect.any(String),
    purpose: expect.any(String),
  });
});

test('rejects unknown fields without copying their contents into the adapter result', async () => {
  const input = await readDemoMultipart(
    requestWith([
      ['purpose', 'item-attachment'],
      ['file', file()],
      ['extra', 'private contents'],
    ])
  );
  expect(input.fields?.form).toEqual(expect.any(String));
  expect(JSON.stringify(input)).not.toContain('private contents');
});

test.each([
  { arrayBuffer: undefined },
  { size: -1 },
  { size: NaN },
  { type: undefined },
  { name: undefined },
])(
  'rejects file-shaped values with missing or invalid Blob members (%o)',
  async (changes) => {
    const input = await readDemoMultipart(
      requestWith([
        ['purpose', 'item-attachment'],
        ['file', { ...file(), ...changes }],
      ])
    );
    expect(input.file).toBeUndefined();
    expect(input.fields?.file).toEqual(expect.any(String));
  }
);

test('returns a validation DTO when the multipart boundary cannot be parsed', async () => {
  const request = {
    formData: vi.fn().mockRejectedValue(new TypeError('Invalid boundary')),
  };
  await expect(readDemoMultipart(request)).resolves.toMatchObject({
    purpose: undefined,
    fields: { file: expect.any(String) },
  });
});
