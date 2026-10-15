import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import type { Sql } from '@shearpath/platform';
import { SQL } from './database.ts';

/** `200 {"status":"ok"}` while the database answers, `503 {"status":"unavailable"}` when it doesn't. */
@Controller('health')
export class HealthController {
  constructor(@Inject(SQL) private readonly sql: Sql) {}

  @Get()
  async health() {
    try {
      await this.sql`select 1`;
    } catch {
      throw new ServiceUnavailableException({ status: 'unavailable' });
    }
    return { status: 'ok' };
  }
}
