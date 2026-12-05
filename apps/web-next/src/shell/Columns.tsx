// A view's layout (#211, #212): two columns on a desktop (from `lg`), one below it. Each section
// names its place in the one column (`order`), so the narrow layout can put first what matters
// most there, whichever desktop column it sits in.
import Box from '@mui/material/Box';
import type { ReactNode } from 'react';

export interface Placed {
  /** Its place in the one-column layout. */
  order: number;
  node: ReactNode;
}

/** Each column is `display: contents` below `lg`, so its sections join the one column in `order`. */
export function Columns({ left, right, ratio = [7, 5] }: { left: Placed[]; right: Placed[]; ratio?: [number, number] }) {
  const column = { display: { xs: 'contents', lg: 'flex' }, flexDirection: 'column', gap: 2, minWidth: 0, '& > *': { minWidth: 0 } } as const;
  const place = (items: Placed[]) =>
    items.map((item) => (
      <Box key={item.order} sx={{ order: item.order }}>
        {item.node}
      </Box>
    ));
  return (
    <Box sx={{ display: 'flex', flexDirection: { xs: 'column', lg: 'row' }, gap: 2, alignItems: { xs: 'stretch', lg: 'flex-start' } }}>
      <Box sx={{ ...column, flex: { lg: `${ratio[0]} 1 0` } }}>{place(left)}</Box>
      <Box sx={{ ...column, flex: { lg: `${ratio[1]} 1 0` } }}>{place(right)}</Box>
    </Box>
  );
}
