import createClient from 'openapi-fetch';
import type { paths } from './schema.ts';

export type { components, paths } from './schema.ts';

/** A client typed from the generated OpenAPI document: requests, responses and problem details. */
export const createApiClient = (baseUrl: string) => createClient<paths>({ baseUrl });
