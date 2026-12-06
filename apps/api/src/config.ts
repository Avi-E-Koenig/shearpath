import { workerMemoryMb } from '@shearpath/planning';
import { z } from 'zod';

/**
 * One config for both commands, api and events, read only from the environment (ADR 0008).
 * Credentials never get defaults (ADR 0021).
 */
const flag = (fallback: 'true' | 'false') => z.enum(['true', 'false']).default(fallback).transform((value) => value === 'true');

const Config = z
  .object({
    PORT: z.coerce.number().int().default(3000),
    // The events command has no HTTP API of its own, only GET /health.
    HEALTH_PORT: z.coerce.number().int().default(8081),
    // How often the events command's outbox publisher looks for new events once it has drained them.
    OUTBOX_POLL_MS: z.coerce.number().int().positive().default(250),
    // Sessions (ADR 0022): every session ends this long after it was created.
    SESSION_MAX_AGE_HOURS: z.coerce.number().positive().default(12),
    // A shared device's session ends after this long unused; a personal device's has no idle limit.
    SESSION_IDLE_MINUTES: z.coerce.number().positive().default(15),
    // How often the gateway checks its open sockets' sessions, disconnecting expired ones.
    LIVE_SESSION_CHECK_SECONDS: z.coerce.number().positive().default(30),
    // The session cookie is Secure unless this is false: only local runs over plain http turn it off.
    SESSION_COOKIE_SECURE: flag('true'),
    // Sign-in throttling (ADR 0022, #181): failures for one username, and from one address, count
    // within this window. Past the account limit its attempts are refused for the base delay,
    // doubling with each further failure up to the longest; past the address limit, until enough of
    // its failures age out. Attempts are pruned after the retention.
    SIGN_IN_WINDOW_MINUTES: z.coerce.number().positive().default(15),
    SIGN_IN_ACCOUNT_FAILURES: z.coerce.number().int().positive().default(5),
    SIGN_IN_ADDRESS_FAILURES: z.coerce.number().int().positive().default(30),
    SIGN_IN_BASE_DELAY_SECONDS: z.coerce.number().positive().default(60),
    SIGN_IN_MAX_DELAY_MINUTES: z.coerce.number().positive().default(15),
    SIGN_IN_ATTEMPT_RETENTION_HOURS: z.coerce.number().positive().default(24),
    // How many proxies in front of the api to trust for the client's address (X-Forwarded-For): the
    // stack's nginx is one, and only it reaches the api. Each host-side proxy added in front adds one.
    TRUST_PROXY_HOPS: z.coerce.number().int().nonnegative().default(1),
    // Demo mode (ADR 0022): GET /session hands every visitor a session in the demo workspace, with
    // the role switch. Off unless turned on; staging and local runs turn it on; prod refuses it.
    DEMO_MODE: flag('false'),
    // The environment the command serves (ADR 0014), as Compose's SHEARPATH_ENV; its database is shearpath_<env>.
    SHEARPATH_ENV: z.string().default('dev'),
    // The solver workers' container limit and solves at once, as Compose gives them the workers:
    // a solve asking for more memory than they leave one solve is refused (#125).
    SOLVER_WORKER_MEMORY: z
      .string()
      .default('2560m')
      .refine((value) => workerMemoryMb(value) !== undefined, 'SOLVER_WORKER_MEMORY must look like 2560m, 2g or 2gb'),
    SOLVER_CONCURRENCY: z.coerce.number().int().positive().default(1),
    DB_NAME: z.string().optional(),
  })
  .superRefine((config, context) => {
    // Refused, never ignored: a prod api that came up in demo mode would hand anyone a session.
    // Checked against the database too, in case SHEARPATH_ENV was left out.
    if (config.DEMO_MODE && (config.SHEARPATH_ENV === 'prod' || config.DB_NAME === 'shearpath_prod')) {
      context.addIssue({ code: 'custom', path: ['DEMO_MODE'], message: 'prod refuses to start with DEMO_MODE on' });
    }
  });
export type Config = z.infer<typeof Config>;

export const loadConfig = (): Config => Config.parse(process.env);
