// Compiled, never run: code a consumer would write. A breaking schema change fails its type check.
import { createApiClient } from '../src/index.ts';

export async function usage(baseUrl: string, workspaceId: string, sheetId: string, key: string): Promise<number> {
  const api = createApiClient(baseUrl);
  const { data } = await api.POST('/api/v1/inventory/reservations', {
    params: { header: { 'x-workspace-id': workspaceId, 'Idempotency-Key': key } },
    body: { sheetId, quantity: 1 },
  });
  return data ? data.quantity : 0;
}
