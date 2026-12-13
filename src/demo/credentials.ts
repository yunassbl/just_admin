import type { DemoCredential } from './models';

function cryptoProvider(): Crypto {
  const provider = globalThis.crypto;
  if (!provider?.subtle) {
    throw new Error(
      '데모 인증을 준비하려면 Web Crypto를 사용할 수 있어야 합니다.'
    );
  }
  return provider;
}

export function createPasswordSalt(): string {
  const bytes = cryptoProvider().getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    ''
  );
}

/** Demo hygiene only. Real password storage belongs to the application's server. */
export async function hashPassword(
  password: string,
  salt: string
): Promise<string> {
  if (!salt) throw new TypeError('비밀번호 salt가 필요합니다.');
  const bytes = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await cryptoProvider().subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

export async function verifyPassword(
  password: string,
  credential: Pick<DemoCredential, 'salt' | 'passwordHash'>
): Promise<boolean> {
  if (!credential.salt || !/^[a-f0-9]{64}$/.test(credential.passwordHash))
    return false;
  const candidate = await hashPassword(password, credential.salt);
  let difference = 0;
  for (let index = 0; index < candidate.length; index += 1) {
    difference |=
      candidate.charCodeAt(index) ^ credential.passwordHash.charCodeAt(index);
  }
  return difference === 0;
}
