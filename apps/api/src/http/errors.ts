// The API's own refusals, before a command runs. Plain errors: the problem-details filter turns
// each into its status and code, as it does the packages' refusals.

export class WorkspaceRequired extends Error {
  constructor() {
    super('no workspace for this session: call GET /api/v1/session first');
    this.name = 'WorkspaceRequired';
  }
}

export class WorkspaceRetired extends Error {
  constructor() {
    super('this demo workspace has been replaced: call GET /api/v1/session to join the new one');
    this.name = 'WorkspaceRetired';
  }
}

export class NoDemoWorkspace extends Error {
  constructor() {
    super('there is no demo workspace yet: run the seed (pnpm db:seed <env>)');
    this.name = 'NoDemoWorkspace';
  }
}

export class IdempotencyKeyRequired extends Error {
  constructor() {
    super('commands need an Idempotency-Key header of 1 to 255 characters');
    this.name = 'IdempotencyKeyRequired';
  }
}

export class CrossOrigin extends Error {
  constructor() {
    super("a state-changing request must come from the app's own origin");
    this.name = 'CrossOrigin';
  }
}
