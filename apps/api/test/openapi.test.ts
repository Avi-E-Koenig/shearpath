import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { generateOpenApi, openApiFile } from './openapi.ts';

describe('the OpenAPI document (ADR 0012)', () => {
  it('matches the committed openapi.json; run `pnpm --filter @shearpath/api openapi` after changing a route or schema', async () => {
    expect(await generateOpenApi()).toBe(await readFile(openApiFile, 'utf8'));
  });
});
