import { DomainRefusal } from '@shearpath/platform';
import { describe, expect, it } from 'vitest';
import { checkPassword, hashPassword, verifyPassword } from '../src/passwords.ts';

const refusal = (run: () => void) => {
  try {
    run();
    return undefined;
  } catch (error) {
    return (error as DomainRefusal).refusal.code;
  }
};

describe('the password rule (ADR 0022)', () => {
  it('takes 12 to 128 characters with no composition rules', () => {
    expect(refusal(() => checkPassword('a'.repeat(11), 'dana'))).toBe('password-too-short');
    expect(refusal(() => checkPassword('a'.repeat(12), 'dana'))).toBeUndefined();
    expect(refusal(() => checkPassword('correct horse battery staple', 'dana'))).toBeUndefined();
    expect(refusal(() => checkPassword('a'.repeat(128), 'dana'))).toBeUndefined();
    expect(refusal(() => checkPassword('a'.repeat(129), 'dana'))).toBe('password-too-long');
  });

  it('counts characters as typed, not UTF-16 units', () => {
    // 12 emoji are 24 UTF-16 units; 11 are too short whatever their encoded length.
    expect(refusal(() => checkPassword('🔒'.repeat(12), 'dana'))).toBeUndefined();
    expect(refusal(() => checkPassword('🔒'.repeat(11), 'dana'))).toBe('password-too-short');
    expect(refusal(() => checkPassword('🔒'.repeat(65), 'dana'))).toBeUndefined();
  });

  it('refuses the username as the password, in any case', () => {
    expect(refusal(() => checkPassword('dana.planner', 'dana.planner'))).toBe('password-is-username');
    expect(refusal(() => checkPassword('Dana.Planner', 'dana.planner'))).toBe('password-is-username');
    expect(refusal(() => checkPassword('dana.planner!', 'dana.planner'))).toBeUndefined();
  });
});

describe('argon2id hashes', () => {
  it('stores a salted argon2id PHC string, and verifies only the right password', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    expect(await hashPassword('correct horse battery staple')).not.toBe(hash);
    expect(await verifyPassword(hash, 'correct horse battery staple')).toBe(true);
    expect(await verifyPassword(hash, 'correct horse battery stapl')).toBe(false);
    expect(await verifyPassword('not a hash', 'correct horse battery staple')).toBe(false);
  });
});
