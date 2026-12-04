import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { CrossOrigin } from './errors.ts';

/**
 * Whether a request comes from the web app's own origin. The web app and the api share one origin
 * behind the proxy, which forwards the browser's Host, so the Origin's host must equal it. Browsers
 * send Origin on every WebSocket handshake and every cross-site POST; a client with none (no page to
 * attack from) is let through.
 */
export function sameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined) return true;
  try {
    return host !== undefined && new URL(origin).host === host.toLowerCase();
  } catch {
    return false; // "null" or a malformed Origin: not ours
  }
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Refuses a state-changing request from another site's page (403 cross-origin), the same check the
 * WebSocket handshake makes. SameSite=Lax already keeps the session cookie off cross-site POSTs,
 * but not off those from another site of the same registrable domain.
 */
@Injectable()
export class SameOriginGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true; // socket messages: the handshake checked the origin
    const request = context.switchToHttp().getRequest<Request>();
    if (SAFE.has(request.method)) return true;
    if (!sameOrigin(request.headers.origin, request.headers.host)) throw new CrossOrigin();
    return true;
  }
}
