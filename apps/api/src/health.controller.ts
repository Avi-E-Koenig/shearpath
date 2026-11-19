import { Controller, Get, Inject, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { type Database, sql } from '@shearpath/platform';
import type { Response } from 'express';
import { DATABASE } from './database.ts';
import { LiveLink } from './live/live-link.ts';

/**
 * `200 {"status":"ok"}` while the database answers and live updates can be served,
 * `503 {"status":"unavailable"}` otherwise: a replica whose live listener is down (starting, or
 * lost) refuses sockets, so the load balancer should send them elsewhere (ADR 0013).
 * The status is set here, not thrown, so the problem-details filter leaves this probe's body alone.
 */
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(LiveLink) private readonly link: LiveLink,
  ) {}

  @Get()
  async health(@Res({ passthrough: true }) response: Response) {
    try {
      await this.db.query(sql`select 1`);
      if (this.link.ready) return { status: 'ok' };
    } catch {
      // answered below
    }
    response.status(503);
    return { status: 'unavailable' };
  }
}
