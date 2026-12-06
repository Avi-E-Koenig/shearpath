// Screenshots of a slot's pages for a PR's Evidence section (#229), without the browser MCP tools:
//   bash scripts/agents/slot.sh run <slot> -- node e2e/scripts/screenshots.ts --out <dir> [--vue] <route>[@width]…
// e.g. `… --out /tmp/shots /planner /operator@820 /warehouse@390`. It opens web-next (PROXY_NEXT_PORT, or
// the Vue app on PROXY_PORT with --vue) in demo mode, waits for the page to settle, and saves one
// full-page PNG per route and width (1280 unless given). The ports come from the environment, which
// `slot.sh run` sets; outside a slot it refuses rather than shoot the user's demo stack.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
const vue = args.includes('--vue');
const routes = args.filter((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--out');
const port = vue ? process.env.PROXY_PORT : process.env.PROXY_NEXT_PORT;

if (!out || routes.length === 0) {
  console.error('usage: screenshots.ts --out <dir> [--vue] <route>[@width]…');
  process.exit(2);
}
if (!port || ['8420', '8421'].includes(port) || !process.env.COMPOSE_PROJECT_NAME?.startsWith('shearpath-s')) {
  console.error('screenshots: run it through `slot.sh run <slot> --`, so it shoots the slot, never the main stack');
  process.exit(2);
}

mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const errors: string[] = [];
try {
  for (const route of routes) {
    const [path, width] = route.split('@') as [string, string | undefined];
    const page = await browser.newPage({ viewport: { width: Number(width ?? 1280), height: 900 } });
    page.on('console', (message) => message.type() === 'error' && errors.push(`${route}: ${message.text()}`));
    await page.goto(`http://127.0.0.1:${port}${path}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    const file = join(out, `${(vue ? 'vue' : 'next') + path.replace(/[^a-z0-9]+/gi, '-').replace(/-$/, '')}-${width ?? 1280}.png`);
    await page.screenshot({ path: file, fullPage: true });
    console.log(file);
    await page.close();
  }
} finally {
  await browser.close();
}
if (errors.length) console.error(`console errors:\n${errors.join('\n')}`);
