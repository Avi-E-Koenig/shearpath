import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { refuse } from '@shearpath/platform';

// Passwords (ADR 0022): a rule about length only, and argon2id hashes in their PHC string form.

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

/**
 * Refuses a password that breaks the rule: 12 to 128 characters (code points, so a passphrase in
 * any script counts as typed), no composition rules, and not the username in any case.
 */
export function checkPassword(password: string, username: string): void {
  const length = [...password].length;
  if (length < PASSWORD_MIN) refuse(422, 'password-too-short', `a password has at least ${PASSWORD_MIN} characters`);
  if (length > PASSWORD_MAX) refuse(422, 'password-too-long', `a password has at most ${PASSWORD_MAX} characters`);
  if (password.toLowerCase() === username.toLowerCase()) refuse(422, 'password-is-username', 'a password may not be the username');
}

/**
 * A temporary password the server chooses (#184): 20 random URL-safe characters, 120 bits. Shown
 * once to the administrator, kept only as its hash, and changed by its owner at their next sign-in.
 */
export const temporaryPassword = (): string => randomBytes(15).toString('base64url');

// OWASP's argon2id minimum: 19 MiB, 2 passes, 1 lane. Each hash records them, so they can be raised later.
const PARAMS = { memory: 19_456, passes: 2, parallelism: 1, tagLength: 32 };
const derive = promisify(argon2);
const b64 = (bytes: Buffer) => bytes.toString('base64').replace(/=+$/, '');

/** The password's argon2id hash, as a PHC string: `$argon2id$v=19$m=…,t=…,p=…$salt$hash`. */
export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16);
  const tag = await derive('argon2id', { message: password, nonce, ...PARAMS });
  return ['', 'argon2id', 'v=19', `m=${PARAMS.memory},t=${PARAMS.passes},p=${PARAMS.parallelism}`, b64(nonce), b64(tag)].join('$');
}

const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

/** Whether the password matches a hash from `hashPassword`, using the parameters the hash records. */
export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  const match = PHC.exec(stored);
  if (!match) return false;
  const [, memory, passes, parallelism, nonce, expected] = match;
  const want = Buffer.from(expected!, 'base64');
  const got = await derive('argon2id', {
    message: password,
    nonce: Buffer.from(nonce!, 'base64'),
    memory: Number(memory),
    passes: Number(passes),
    parallelism: Number(parallelism),
    tagLength: want.length,
  });
  return timingSafeEqual(got, want);
}
