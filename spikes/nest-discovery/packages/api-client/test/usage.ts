// Compiled, never run: code a consumer would write. A breaking schema change fails its type check.
import createClient from 'openapi-fetch';
import type { paths } from '../src/schema.ts';

export async function usage(baseUrl: string, workspaceId: string, sheetId: string): Promise<number> {
  const api = createClient<paths>({ baseUrl });
  const { data } = await api.POST('/api/v1/inventory/reservations', {
    params: { header: { 'x-workspace-id': workspaceId } },
    body: { sheetId, quantity: 1 },
  });
  return data ? data.quantity : 0;
}
