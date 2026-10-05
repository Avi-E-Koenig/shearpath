import { z } from 'zod';

/** Every command carries one (ADR 0012): a client-chosen key, unique per intended effect. */
export const IdempotencyKey = z.string().min(1).max(255);
