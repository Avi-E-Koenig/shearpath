'use client';
// The app's MUI theme (#208): a compact, industrial-dashboard look, light mode only for now. Steel
// blue for actions, safety amber for what needs attention, flat surfaces with hairline borders,
// and dense controls by default; tablet-first views raise their own touch targets.
import { createTheme } from '@mui/material/styles';

const steel = { main: '#1f4e79', light: '#3a6fa0', dark: '#143654', contrastText: '#ffffff' };
const amber = { main: '#e8a317', light: '#f2c056', dark: '#a8740c', contrastText: '#1b1f24' };
const ink = '#1b1f24';
const line = '#d5dae1';

export const theme = createTheme({
  cssVariables: true,
  palette: {
    mode: 'light',
    primary: steel,
    secondary: amber,
    warning: amber,
    error: { main: '#c62828' },
    success: { main: '#2e7d32' },
    background: { default: '#eef1f4', paper: '#ffffff' },
    text: { primary: ink, secondary: '#56606d' },
    divider: line,
  },
  shape: { borderRadius: 4 },
  spacing: 6,
  typography: {
    fontFamily: '"Inter", "Segoe UI", system-ui, -apple-system, Roboto, "Helvetica Neue", Arial, sans-serif',
    fontSize: 13,
    h1: { fontSize: '1.6rem', fontWeight: 700, letterSpacing: '-0.01em' },
    h2: { fontSize: '1.15rem', fontWeight: 700 },
    h3: { fontSize: '1rem', fontWeight: 700 },
    h6: { fontSize: '0.95rem', fontWeight: 700, letterSpacing: '0.02em' },
    overline: { fontWeight: 700, letterSpacing: '0.08em' },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  components: {
    MuiAppBar: {
      defaultProps: { elevation: 0, color: 'default' },
      styleOverrides: { root: { backgroundColor: ink, color: '#ffffff', borderBottom: `3px solid ${amber.main}` } },
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: { root: { border: `1px solid ${line}` } },
    },
    MuiButton: { defaultProps: { disableElevation: true, size: 'small' } },
    MuiTextField: { defaultProps: { size: 'small', fullWidth: true } },
    MuiNativeSelect: { defaultProps: { size: 'small' } },
    MuiTable: { defaultProps: { size: 'small' } },
    // Dense, scannable tables: a quiet header band, hairline rows, numbers that line up.
    MuiTableCell: {
      styleOverrides: {
        root: { borderBottomColor: line, fontVariantNumeric: 'tabular-nums' },
        sizeSmall: { padding: '5px 10px' },
        head: {
          backgroundColor: '#f4f6f8',
          color: '#56606d',
          fontSize: '0.72rem',
          fontWeight: 700,
          letterSpacing: '0.04em',
          textTransform: 'uppercase',
          whiteSpace: 'nowrap',
        },
      },
    },
    MuiTableRow: { styleOverrides: { root: { '&:last-child td': { borderBottom: 0 }, '&:hover td': { backgroundColor: '#f8fafb' } } } },
    MuiChip: { defaultProps: { size: 'small' }, styleOverrides: { root: { fontWeight: 600, borderRadius: 4 } } },
    MuiListItemButton: {
      styleOverrides: { root: { '&.Mui-selected': { backgroundColor: '#e3ecf5', boxShadow: `inset 3px 0 0 ${steel.main}` } } },
    },
    MuiAlert: { styleOverrides: { root: { alignItems: 'center' } } },
  },
});
