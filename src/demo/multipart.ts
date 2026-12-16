import type { DemoUploadFile, DemoUploadInput } from '../shared/uploads';

/** Recover the upload from a browser-generated multipart body without decoding the file. */
async function readFilePart(request: Request): Promise<File | undefined> {
  const boundary = /;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(
    request.headers.get('content-type') ?? ''
  );
  if (!boundary) return undefined;
  const delimiter = `--${boundary[1] ?? boundary[2]}`;
  const bytes = new Uint8Array(await request.arrayBuffer());
  // A single-byte encoding keeps delimiter offsets aligned with the original bytes.
  const raw = new TextDecoder('latin1').decode(bytes);
  let start = 0;
  while (raw.startsWith(`${delimiter}\r\n`, start)) {
    const head = start + delimiter.length + 2;
    const split = raw.indexOf('\r\n\r\n', head);
    let end = raw.indexOf(`\r\n${delimiter}`, head);
    while (end !== -1) {
      const after = end + 2 + delimiter.length;
      if (raw.startsWith('\r\n', after) || raw.startsWith('--', after)) break;
      end = raw.indexOf(`\r\n${delimiter}`, after);
    }
    if (split === -1 || end < split + 4) return undefined;
    const header = new TextDecoder('utf-8', { fatal: true }).decode(
      bytes.subarray(head, split)
    );
    const name =
      /^content-disposition: *form-data; *name="file"; *filename="([^"\r\n]+)"/im.exec(
        header
      );
    if (name)
      return new File([bytes.subarray(split + 4, end)], name[1], {
        type: /^content-type: *(.+)$/im.exec(header)?.[1].trim() ?? '',
      });
    start = end + 2;
  }
  return undefined;
}

/** Parse lazily so the API can reject credentials before consuming file bytes. */
export async function readDemoMultipart(
  request: Pick<Request, 'formData'> & Partial<Pick<Request, 'clone'>>
): Promise<DemoUploadInput> {
  const fields: Record<string, string> = Object.create(null);
  let form: FormData;
  let copy: Request | undefined;
  try {
    copy = request.clone?.();
    form = await request.formData();
  } catch {
    return {
      purpose: undefined,
      fields: { file: '업로드 요청 형식을 확인해 주세요.' },
    };
  }
  form.forEach((_value, key) => {
    if (key !== 'file' && key !== 'purpose')
      fields.form = '허용하지 않는 업로드 항목이 있습니다.';
  });
  const purposes = form.getAll('purpose');
  const files = form.getAll('file');
  const purpose =
    purposes.length === 1 && typeof purposes[0] === 'string'
      ? purposes[0]
      : undefined;
  if (purpose === undefined)
    fields.purpose = '업로드 용도를 하나만 지정해 주세요.';

  let candidate = files.length === 1 ? files[0] : undefined;
  // WebKit can return text for a file whose name contains non-Latin-1 characters.
  if (typeof candidate === 'string' && copy)
    candidate = await readFilePart(copy).catch(() => undefined);
  let file: DemoUploadFile | undefined;
  // FormData values can originate in another window; do not rely on File instanceof.
  if (
    candidate &&
    typeof candidate !== 'string' &&
    typeof candidate.name === 'string' &&
    Number.isSafeInteger(candidate.size) &&
    candidate.size >= 0 &&
    typeof candidate.type === 'string' &&
    typeof candidate.arrayBuffer === 'function'
  ) {
    file = {
      name: candidate.name,
      size: candidate.size,
      mimeType: candidate.type,
      arrayBuffer: () => candidate.arrayBuffer(),
    };
  } else fields.file = '업로드할 파일을 하나만 선택해 주세요.';

  return { purpose, file, ...(Object.keys(fields).length ? { fields } : {}) };
}
