'use client';
// Stock on hand by item and location (the Vue app's BalancesTable), live on `stock`: shared by the
// warehouse's and the supervisor's views.
import Table from '@mui/material/Table';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TableRow from '@mui/material/TableRow';
import { useQuery } from '@tanstack/react-query';
import { useLive } from '../live/live';
import { balancesQuery, codeOf, type Lot, locationsQuery, lotsQuery, shortId } from '../plant';
import { Refusal, Scroll, Section } from '../shell/Section';
import { EmptyState, ListSkeleton } from '../shell/states';

const sheetName = (lot: Lot) => `${lot.material} ${lot.thicknessMm} mm ${lot.widthMm}×${lot.lengthMm}`;

/** Stock on hand by item and location, live on `stock`. */
export function BalancesSection() {
  const balances = useQuery(balancesQuery);
  const lots = useQuery(lotsQuery);
  const locations = useQuery(locationsQuery);
  useLive(['stock'], [balancesQuery.queryKey, lotsQuery.queryKey]);
  const lotOf = new Map((lots.data ?? []).map((lot) => [lot.stockItemId, lot]));
  return (
    <Section title="Balances">
      <Refusal message={balances.error?.message} />
      {!balances.data && !balances.error && <ListSkeleton rows={3} />}
      {balances.data?.length === 0 && (
        <EmptyState compact title="No stock yet.">
          What is on hand shows here by item and location, starting with an intake.
        </EmptyState>
      )}
      {balances.data && balances.data.length > 0 && (
        <Scroll>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Item</TableCell>
                <TableCell>Location</TableCell>
                <TableCell align="right">Quantity</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {balances.data.map((row) => {
                const lot = lotOf.get(row.itemId);
                const location = codeOf(locations.data, row.locationId);
                return (
                  <TableRow key={row.itemId + row.locationId} data-location={location}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{lot ? sheetName(lot) : `parts ${shortId(row.itemId)}`}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{location}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {row.quantity} {row.unit}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Scroll>
      )}
    </Section>
  );
}
