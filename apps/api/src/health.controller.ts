import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { type Database, sql } from '@shearpath/platform';
import { DATABASE } from './database.ts';

/** `200 {"status":"ok"}` while the database answers, `503 {"status":"unavailable"}` when it doesn't. */
@Controller('health')
export class HealthController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get()
  async health() {
    try {
      await this.db.query(sql`select 1`);
    } catch {
      throw new ServiceUnavailableException({ status: 'unavailable' });
    }
    return { status: 'ok' };
  }
}
