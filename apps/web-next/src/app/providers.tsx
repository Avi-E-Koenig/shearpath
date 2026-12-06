'use client';
// Everything every screen needs: the theme, a baseline reset, the REST data cache (TanStack Query)
// and the Snackbar for unexpected failures.
import CssBaseline from '@mui/material/CssBaseline';
import { ThemeProvider } from '@mui/material/styles';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { NoticeHost, reportFailure } from '../shell/notices';
import { theme } from '../theme';

export function Providers({ children }: { children: ReactNode }) {
  // One cache per page load: a change of session loads the page afresh and starts a new one.
  const [queries] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({ onError: reportFailure }),
        mutationCache: new MutationCache({ onError: reportFailure }),
        defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
      }),
  );
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <QueryClientProvider client={queries}>
        {children}
        <NoticeHost />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
