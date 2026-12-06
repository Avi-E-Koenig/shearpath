// Agent slots on HOME-AEK (#226, #227): the slot number decides everything that keeps a slot apart
// from the others and from the user's demo stack (8420/8421/5420): its Compose project, which
// namespaces its containers, network and Postgres volume, and its ports: proxy 8420 + 10·N,
// web-next one above it, Postgres 5420 + 10·N. The demo stack is the rule's N = 0, which is never
// a slot: slot 1 is 8430/8431/5430, slot 2 8440/8441/5440, slot 3 8450/8451/5450.
// Since the cutover (#216) web-next is the proxy's only app and Compose ignores PROXY_NEXT_PORT, but
// the rule keeps emitting it, and keeps 8421 reserved for the main stack, until every branch from
// before the cutover is rebased: such a branch in a slot still publishes web-next on it, and must
// neither reach the user's 8421 nor collide with another slot.
// A pure rule, unit-tested in checks/agent-slots.test.ts; scripts/agents/slot.sh asks it through
// the CLI below:
//   node scripts/agents/slots.ts env <slot>   → KEY=value lines for the slot's .env and environment
//   node scripts/agents/slots.ts list         → the slot numbers, one per line

/** The slots, 1–3. The main stack is never a slot. */
export const SLOTS = [1, 2, 3] as const;
/** The user's demo stack, from the main checkout: no slot may use these. */
export const MAIN_STACK = { project: 'shearpath', ports: [8420, 8421, 5420] } as const;
export type Slot = (typeof SLOTS)[number];

export type SlotConfig = {
  slot: Slot;
  /** The Compose project, `shearpath-sN`: it overrides docker-compose.yml's fixed `name: shearpath`. */
  project: string;
  /** The proxy's web port, 8420 + 10·N. */
  proxyPort: number;
  /** The proxy's web-next port, one above the proxy's. */
  nextPort: number;
  /** Postgres on the host, 5420 + 10·N. */
  postgresPort: number;
  /** The slot's worktree, a sibling of the main checkout: `shearpath-sN`. */
  worktree: string;
};

/** Slot N's project and ports; anything but 1, 2 or 3 is refused. */
export function slotConfig(slot: unknown): SlotConfig {
  const n = typeof slot === 'string' && /^\d+$/.test(slot) ? Number(slot) : slot;
  if (!SLOTS.includes(n as Slot)) throw new Error(`no slot ${String(slot)}: the slots are ${SLOTS.join(', ')}`);
  const s = n as Slot;
  return {
    slot: s,
    project: `shearpath-s${s}`,
    proxyPort: 8420 + s * 10,
    nextPort: 8421 + s * 10,
    postgresPort: 5420 + s * 10,
    worktree: `shearpath-s${s}`,
  };
}

/** The variables that put a checkout's Compose commands, smoke and e2e on slot N. */
export function slotEnv(config: SlotConfig): Record<string, string> {
  return {
    COMPOSE_PROJECT_NAME: config.project,
    PROXY_PORT: String(config.proxyPort),
    PROXY_NEXT_PORT: String(config.nextPort),
    POSTGRES_PORT: String(config.postgresPort),
    // Three slots share HOME-AEK beside the main stack: each slot's solver worker keeps the old
    // 1536m cap, below Compose's 2560m default, so its solves get at most 1 GiB (#125).
    SOLVER_WORKER_MEMORY: '1536m',
  };
}

if (import.meta.main) {
  const [command, slot] = process.argv.slice(2);
  try {
    if (command === 'env') {
      for (const [name, value] of Object.entries(slotEnv(slotConfig(slot)))) console.log(`${name}=${value}`);
    } else if (command === 'list') {
      for (const s of SLOTS) console.log(s);
    } else {
      throw new Error('usage: node scripts/agents/slots.ts env <slot> | list');
    }
  } catch (error) {
    console.error((error as Error).message);
    process.exit(2);
  }
}
