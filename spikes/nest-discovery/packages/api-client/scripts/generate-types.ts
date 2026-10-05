// Generates src/schema.ts from openapi.json. The drift test calls the same function.
import { readFile, writeFile } from 'node:fs/promises';
import openapiTS, { astToString } from 'openapi-typescript';

export const generateTypes = async (doc: object): Promise<string> => astToString(await openapiTS(doc as never));

if (import.meta.main) {
  const doc = JSON.parse(await readFile(new URL('../openapi.json', import.meta.url), 'utf8'));
  await writeFile(new URL('../src/schema.ts', import.meta.url), await generateTypes(doc));
}
