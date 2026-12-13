import type { DemoUploadFile, DemoUploadInput } from '../shared/uploads';

/** Parse lazily so the API can reject credentials before consuming file bytes. */
export async function readDemoMultipart(
  request: Pick<Request, 'formData'>
): Promise<DemoUploadInput> {
  const fields: Record<string, string> = Object.create(null);
  let form: FormData;
  try {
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

  const candidate = files.length === 1 ? files[0] : undefined;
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
