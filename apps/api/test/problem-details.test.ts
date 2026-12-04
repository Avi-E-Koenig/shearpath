import { Logger } from '@nestjs/common';
import { SerializationRetriesExhausted } from '@shearpath/platform';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loggable } from '../src/http/problem-details.filter.ts';

// What of an unexpected error reaches the log (#184, #198): the error and its cause chain, by name
// and message, never a PostgreSQL error's `detail`, which can quote a row holding a password hash.

const postgresError = () =>
  Object.assign(new Error('could not serialize access due to read/write dependencies among transactions'), {
    name: 'PostgresError',
    code: '40001',
    detail: 'Key (password_hash)=($argon2id$secret) already exists.',
  });

afterEach(() => vi.restoreAllMocks());

describe('loggable', () => {
  it('keeps the cause chain by name and message, without the PostgreSQL detail', () => {
    const logged = loggable(new SerializationRetriesExhausted(5, { cause: postgresError() })) as Error;
    expect(logged.name).toBe('SerializationRetriesExhausted');
    expect(logged.stack).toContain('gave up after 5 attempts');
    const cause = logged.cause as Error;
    expect(cause).toBeInstanceOf(Error);
    expect([cause.name, cause.message]).toEqual(['PostgresError', 'could not serialize access due to read/write dependencies among transactions']);
    expect(cause).not.toHaveProperty('detail');
    expect(JSON.stringify(cause)).not.toContain('argon2id');
  });

  it('shows the cause in what the Nest logger writes, and not the detail', () => {
    let written = '';
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      written += String(chunk);
      return true;
    }) as typeof process.stderr.write);
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string | Uint8Array) => {
      written += String(chunk);
      return true;
    }) as typeof process.stdout.write);
    new Logger('Probe').error(loggable(new SerializationRetriesExhausted(5, { cause: postgresError() })));
    expect(written).toContain('SerializationRetriesExhausted');
    expect(written).toContain('could not serialize access');
    expect(written).not.toContain('argon2id');
  });

  it('stops a cause chain that loops, and leaves a non-Error cause out', () => {
    const looping = new Error('a');
    looping.cause = looping;
    expect(() => loggable(looping)).not.toThrow();
    expect((loggable(new Error('b', { cause: { detail: 'secret' } })) as Error).cause).toBe('(not an Error)');
  });
});
