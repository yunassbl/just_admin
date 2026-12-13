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
  const input = await readDemoMultipart(request);
  expect(input).toMatchObject({
    purpose: 'item-attachment',
    file: { name: 'example.png', size: 8, mimeType: 'image/png' },
  });
  expect(input.fields).toBeUndefined();
  expect(source.arrayBuffer).not.toHaveBeenCalled();
  await expect(input.file?.arrayBuffer()).resolves.toEqual(new ArrayBuffer(8));
  expect(source.arrayBuffer).toHaveBeenCalledTimes(1);
  expect(request.formData).toHaveBeenCalledTimes(1);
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
