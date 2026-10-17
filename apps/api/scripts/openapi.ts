// `pnpm --filter @shearpath/api openapi`: rewrites openapi.json from the controllers. The test
// `openapi.test.ts` fails while the committed file and the generated one differ (ADR 0012).
import 'reflect-metadata';
import { writeFile } from 'node:fs/promises';
import { generateOpenApi, openApiFile } from '../test/openapi.ts';

await writeFile(openApiFile, await generateOpenApi());
console.log(`wrote ${openApiFile}`);
