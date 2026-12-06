'use client';
// A long list as a grid (#253): sortable by any column, with a quick filter above it. The rows come
// in their default order; the user's sort and filter stay while live updates replace the rows.
import { DataGrid, type GridColDef, type GridValidRowModel, QuickFilter, QuickFilterClear, QuickFilterControl, Toolbar } from '@mui/x-data-grid';
import { useMemo } from 'react';

const pageSize = 25;

function searchToolbar(label: string) {
  return function SearchToolbar() {
    return (
      <Toolbar>
        <QuickFilter expanded style={{ display: 'flex', alignItems: 'center', gap: 4, flexGrow: 1 }}>
          {/* Its own input props would replace the grid's, so the search role is restated here. */}
          <QuickFilterControl placeholder="Search" size="small" fullWidth slotProps={{ htmlInput: { role: 'searchbox', 'aria-label': label } }} />
          <QuickFilterClear aria-label="Clear search">×</QuickFilterClear>
        </QuickFilter>
      </Toolbar>
    );
  };
}

export function ListGrid<Row extends GridValidRowModel>({
  name,
  rows,
  columns,
  getRowId,
}: {
  /** The grid's accessible name, and what its search searches. */
  name: string;
  rows: readonly Row[];
  columns: readonly GridColDef<Row>[];
  getRowId?: (row: Row) => string;
}) {
  const toolbar = useMemo(() => searchToolbar(`Search ${name.toLowerCase()}`), [name]);
  return (
    <DataGrid
      aria-label={name}
      rows={rows}
      columns={columns}
      getRowId={getRowId}
      autoHeight
      showToolbar
      slots={{ toolbar }}
      disableRowSelectionOnClick
      disableColumnSelector
      initialState={{ pagination: { paginationModel: { pageSize } } }}
      pageSizeOptions={[pageSize, 50, 100]}
      hideFooter={rows.length <= pageSize}
      sx={{
        border: 0,
        fontVariantNumeric: 'tabular-nums',
        '& .MuiDataGrid-cell': { display: 'flex', alignItems: 'center' },
        // The theme's table heads (theme.ts), so a grid reads like the plain tables beside it.
        '& .MuiDataGrid-columnHeader': { backgroundColor: '#f4f6f8', color: '#56606d' },
        '& .MuiDataGrid-columnHeaderTitle': { fontSize: '0.72rem', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase' },
      }}
    />
  );
}
