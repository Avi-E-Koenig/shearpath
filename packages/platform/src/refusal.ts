/**
 * A domain refusal: the command was understood but the rules say no, for example not enough free
 * stock. It becomes a problem-details response with a stable code (architecture.md §6). Plain
 * data, so it can be stored under an idempotency key and returned again on a retry.
 */
export interface Refusal {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
}

/** Thrown by a command handler to refuse. The unit of work records nothing but the key. */
export class DomainRefusal extends Error {
  readonly refusal: Refusal;
  constructor(refusal: Refusal) {
    super(`${refusal.code}: ${refusal.detail}`);
    this.name = 'DomainRefusal';
    this.refusal = refusal;
  }
}

/** Refuses the command (throws a DomainRefusal): the one-line form application code uses. */
export const refuse = (status: number, code: string, detail: string): never => {
  throw new DomainRefusal({ status, code, detail });
};
