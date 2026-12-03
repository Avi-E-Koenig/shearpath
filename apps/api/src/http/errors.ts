// The API's own refusals, before a command runs. Plain errors: the problem-details filter turns
// each into its status and code, as it does the packages' refusals.

export class WorkspaceRequired extends Error {
  constructor() {
    super('no workspace for this session: call GET /api/v1/session first');
    this.name = 'WorkspaceRequired';
  }
}

/** No live session out of demo mode, or a signed-in session whose workspace is gone: sign in. */
export class SessionRequired extends Error {
  constructor() {
    super('no live session: sign in with POST /api/v1/session/sign-in');
    this.name = 'SessionRequired';
  }
}

/** A temporary password not yet changed: the session may only change it (#182). */
export class PasswordChangeRequired extends Error {
  constructor() {
    super('change the temporary password first, with POST /api/v1/session/password');
    this.name = 'PasswordChangeRequired';
  }
}

/** A signed-in session that hasn't picked its workspace yet (#182). */
export class WorkspaceChoiceRequired extends Error {
  constructor() {
    super('pick a workspace first, with POST /api/v1/session/workspace');
    this.name = 'WorkspaceChoiceRequired';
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

/** No Acting-Role header, or one that names no role. */
export class RoleRequired extends Error {
  constructor() {
    super('every request names the role it acts in, in the Acting-Role header');
    this.name = 'RoleRequired';
  }
}

/** The acting role isn't one the session holds. */
export class RoleNotHeld extends Error {
  constructor(role: string) {
    super(`this session doesn't hold the ${role} role`);
    this.name = 'RoleNotHeld';
  }
}

/** The acting role may not call this endpoint, or not with what it asked for. */
export class RoleNotAllowed extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'RoleNotAllowed';
  }
}
