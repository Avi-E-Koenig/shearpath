'use client';
// Stock on hand by item and location (the Vue app's BalancesTable), live on `stock`: shared by the
// warehouse's and the supervisor's views. A grid (#253): by location, then item, until sorted.
import type { GridColDef } from '@mui/x-data-grid';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useLive } from '../live/live';
import { balancesQuery, locationsQuery, lotsQuery } from '../plant';
import { ListGrid } from '../shell/ListGrid';
import { Refusal, Section } from '../shell/Section';
import { EmptyState, ListSkeleton } from '../shell/states';
import { type BalanceRow, balanceRows } from './rows';

const columns: GridColDef<BalanceRow>[] = [
  { field: 'item', headerName: 'Item', flex: 2, minWidth: 200 },
  { field: 'location', headerName: 'Location', flex: 1, minWidth: 130 },
  {
    field: 'quantity',
    headerName: 'Quantity',
    type: 'number',
    flex: 1,
    minWidth: 110,
    valueFormatter: (quantity: number, row) => `${quantity} ${row.unit}`,
  },
];

/** Stock on hand by item and location, live on `stock`. */
export function BalancesSection() {
  const balances = useQuery(balancesQuery);
  const lots = useQuery(lotsQuery);
  const locations = useQuery(locationsQuery);
  useLive(['stock'], [balancesQuery.queryKey, lotsQuery.queryKey]);
  const rows = useMemo(() => balanceRows(balances.data ?? [], lots.data, locations.data), [balances.data, lots.data, locations.data]);
  return (
    <Section title="Balances">
      <Refusal message={balances.error?.message} />
      {!balances.data && !balances.error && <ListSkeleton rows={3} />}
      {balances.data?.length === 0 && (
        <EmptyState compact title="No stock yet.">
          What is on hand shows here by item and location, starting with an intake.
        </EmptyState>
      )}
      {balances.data && balances.data.length > 0 && <ListGrid name="Balances" rows={rows} columns={columns} />}
    </Section>
  );
}
