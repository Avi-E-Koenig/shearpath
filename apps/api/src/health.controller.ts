import { Controller, Get, Inject, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { type Database, sql } from '@shearpath/platform';
import type { Response } from 'express';
import { DATABASE } from './database.ts';

/**
 * `200 {"status":"ok"}` while the database answers, `503 {"status":"unavailable"}` when it doesn't.
 * The status is set here, not thrown, so the problem-details filter leaves this probe's body alone.
 */
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get()
  async health(@Res({ passthrough: true }) response: Response) {
    try {
      await this.db.query(sql`select 1`);
      return { status: 'ok' };
    } catch {
      response.status(503);
      return { status: 'unavailable' };
    }
  }
}
