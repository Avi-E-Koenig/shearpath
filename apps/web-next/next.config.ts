import type { NextConfig } from 'next';

// A static export (ADR 0023): `next build` writes plain files to out/, which nginx serves. No
// Next.js server runs anywhere, so nothing here may need one (no SSR, no route handlers, no
// server-side data). In development, scripts/dev.ts puts a proxy in front of `next dev` for /api
// and /socket.io; Next's own rewrites would change Host, which the api's origin check refuses.
const config: NextConfig = {
  output: 'export',
  images: { unoptimized: true },
  // Socket.IO's path ends in a slash (/socket.io/): no redirect may strip it.
  skipTrailingSlashRedirect: true,
  // Next writes agent instruction files into the app on `next dev` and `next build` unless told not to.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
