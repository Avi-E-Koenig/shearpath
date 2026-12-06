'use client';
// A long list as a grid (#253): sortable by any column, with a quick filter above it. The rows come
// in their default order; the user's sort and filter stay while live updates replace the rows.
// On a phone (#254) the same rows show as cards, in their default order, with a search above them.
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import {
  DataGrid,
  type GridColDef,
  type GridRenderCellParams,
  type GridValidRowModel,
  QuickFilter,
  QuickFilterClear,
  QuickFilterControl,
  Toolbar,
} from '@mui/x-data-grid';
import { Fragment, type ReactNode, useMemo, useState } from 'react';
import { CardList, FieldCard, usePhone } from './CardList';
import { matchesSearch } from './search';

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
  const phone = usePhone();
  const toolbar = useMemo(() => searchToolbar(`Search ${name.toLowerCase()}`), [name]);
  if (phone) return <ListCards name={name} rows={rows} columns={columns} getRowId={getRowId} />;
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

/** A column's text for a row, as the grid shows it: its value, formatted. Only rows and values reach the formatters. */
function cellText<Row extends GridValidRowModel>(column: GridColDef<Row>, row: Row): string {
  const value: unknown = row[column.field];
  const formatted: unknown = column.valueFormatter ? column.valueFormatter(value as never, row, column, undefined as never) : value;
  return formatted == null ? '' : String(formatted);
}

/** The grid's rows as cards: a field for each column with a heading, the rest (its actions) as the card's buttons. */
function ListCards<Row extends GridValidRowModel>({
  name,
  rows,
  columns,
  getRowId = (row) => String(row.id),
}: {
  name: string;
  rows: readonly Row[];
  columns: readonly GridColDef<Row>[];
  getRowId?: (row: Row) => string;
}) {
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(pageSize);
  const fields = columns.filter((column) => column.headerName);
  const actions = columns.filter((column) => !column.headerName && column.renderCell);
  const matching = rows.filter((row) => matchesSearch(fields.map((column) => cellText(column, row)), search));
  const actionsOf = (row: Row): ReactNode =>
    actions.map((column) => (
      <Fragment key={column.field}>
        {column.renderCell!({ row, id: getRowId(row), field: column.field, value: row[column.field] } as unknown as GridRenderCellParams<Row>)}
      </Fragment>
    ));
  return (
    <>
      <TextField
        type="search"
        placeholder="Search"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setShown(pageSize);
        }}
        slotProps={{ htmlInput: { 'aria-label': `Search ${name.toLowerCase()}` } }}
        sx={{ mb: 1 }}
      />
      <CardList name={name}>
        {matching.slice(0, shown).map((row) => (
          <FieldCard key={getRowId(row)} fields={fields.map((column) => [column.headerName!, cellText(column, row)] as const)} actions={actionsOf(row)} />
        ))}
      </CardList>
      {matching.length > shown && (
        <Button variant="outlined" fullWidth sx={{ mt: 1 }} onClick={() => setShown((current) => current + pageSize)}>
          Show more ({matching.length - shown})
        </Button>
      )}
    </>
  );
}
