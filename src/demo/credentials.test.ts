import { webcrypto } from 'node:crypto';
import { TextEncoder } from 'node:util';
import {
  createPasswordSalt,
  hashPassword,
  verifyPassword,
} from './credentials';

const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
const originalEncoder = Object.getOwnPropertyDescriptor(
  globalThis,
  'TextEncoder'
);

beforeAll(() => {
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: webcrypto,
  });
  Object.defineProperty(globalThis, 'TextEncoder', {
    configurable: true,
    value: TextEncoder,
  });
});

afterAll(() => {
  if (originalCrypto)
    Object.defineProperty(globalThis, 'crypto', originalCrypto);
  else Reflect.deleteProperty(globalThis, 'crypto');
  if (originalEncoder)
    Object.defineProperty(globalThis, 'TextEncoder', originalEncoder);
  else Reflect.deleteProperty(globalThis, 'TextEncoder');
});

test('hashes with SubtleCrypto SHA-256 and a per-account salt', async () => {
  const password = 'Example123!';
  const first = await hashPassword(
    password,
    '00000000000000000000000000000001'
  );
  const second = await hashPassword(
    password,
    '00000000000000000000000000000002'
  );

  expect(first).toMatch(/^[a-f0-9]{64}$/);
  expect(first).not.toBe(second);
  expect(first).toBe(
    await hashPassword(password, '00000000000000000000000000000001')
  );
  expect(first).not.toContain(password);
  await expect(
    verifyPassword(password, {
      salt: '00000000000000000000000000000001',
      passwordHash: first,
    })
  ).resolves.toBe(true);
  await expect(
    verifyPassword('Different123!', {
      salt: '00000000000000000000000000000001',
      passwordHash: first,
    })
  ).resolves.toBe(false);
});

test('creates random salts and rejects malformed credentials', async () => {
  const salt = createPasswordSalt();
  expect(salt).toMatch(/^[a-f0-9]{32}$/);
  expect(createPasswordSalt()).not.toBe(salt);
  await expect(
    verifyPassword('Example123!', { salt, passwordHash: 'plaintext' })
  ).resolves.toBe(false);
  await expect(
    verifyPassword('Example123!', { salt: '', passwordHash: 'a'.repeat(64) })
  ).resolves.toBe(false);
  await expect(hashPassword('Example123!', '')).rejects.toThrow(TypeError);
});
