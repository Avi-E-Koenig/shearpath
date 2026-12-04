// The Auth context (ADR 0022): accounts, memberships, sessions and the password rule, through the
// shearpath_auth role, which sees no business table. Its published API: other packages import
// only what this file exports (ADR 0016).
export {
  addMembership,
  createAccount,
  DisplayName,
  type Membership,
  MembershipRoles,
  membershipsOf,
  type NewAccount,
  rolesIn,
  Username,
  usernameTaken,
} from './accounts.ts';
export { bootstrapWorkspace, type BootstrapResult } from './bootstrap.ts';
export { checkPassword, hashPassword, PASSWORD_MAX, PASSWORD_MIN, verifyPassword } from './passwords.ts';
export { liveSessionIds, moveDemoSession, openSession, resolveSession, revokeAccountSessions, revokeSession, type Session, type SessionLimits, SessionToken } from './sessions.ts';
export { changePassword, type Replaced, switchWorkspace } from './self-service.ts';
export { type ActiveWorkspaces, signIn, type SignedIn } from './sign-in.ts';
export { accountDelayMs, addressDelayMs, attemptKey, beginAttempt, type Attempt, SignInThrottled, type Throttle, type ThrottleLimits } from './throttle.ts';
export { addExistingMember, type Administrator, changeRoles, createMember, listMembers, removeMember, resetPassword, type Revoking } from './administration.ts';
export { deleteAccount, disableAccount, type HostResult } from './host.ts';
