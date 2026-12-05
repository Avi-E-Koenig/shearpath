import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { EmptyState } from '../../shell/states';

/** A view whose port hasn't landed yet (#211 to #215): its title, and where to find it meanwhile. */
export function ViewPlaceholder({ title }: { title: string }) {
  return (
    <Stack spacing={2}>
      <Typography variant="h2" component="h2">
        {title}
      </Typography>
      <EmptyState title={`The ${title.toLowerCase()} view is on its way`}>
        This view is being moved to the new app. Until it lands, it&apos;s in the current one.
      </EmptyState>
    </Stack>
  );
}
