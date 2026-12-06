'use client';
// The role views' shared frame (#208): the header, the workspace and role switches, live status,
// and the live client, which lives as long as this layout, across role switches. The route picks
// the acting role (roles.ts): a view whose role the session doesn't hold redirects to the first
// held role's view, and every request from the view acts in its role.
import Container from '@mui/material/Container';
import type { DemoRole } from '@shearpath/contracts';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { actAs, type Role } from '../../api/client';
import { LiveProvider } from '../../live/live';
import { resolveRoute, roleOf } from '../../roles';
import { AppHeader } from '../../shell/AppHeader';
import { ContextBar } from '../../shell/ContextBar';
import { useScreen } from '../../shell/screen';
import { EmptyState, Unreachable, ViewSkeleton } from '../../shell/states';

const BUSINESS: readonly Role[] = ['planner', 'warehouse', 'operator', 'supervisor'];
const isBusiness = (role: Role): role is DemoRole => BUSINESS.includes(role);

export default function ViewsLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const { session, ready, unreachable, retry } = useScreen('app');
  const resolution = ready && session.data ? resolveRoute(session.data.roles, roleOf(path)) : undefined;
  const acting = resolution && 'act' in resolution ? resolution.act : undefined;
  const target = resolution && 'redirect' in resolution ? resolution.redirect : undefined;
  // Before the view renders and asks for its data: every request acts in the route's role.
  if (acting) actAs(acting);

  useEffect(() => {
    if (target) router.replace(target);
  }, [target, router]);

  // Live updates run in the acting role; on the administrator's view, in the first business role held.
  const liveRole = acting && isBusiness(acting) ? acting : session.data?.roles.find(isBusiness);

  return (
    <LiveProvider role={ready ? liveRole : undefined}>
      <AppHeader session={session.data} inApp={ready}>
        {ready && session.data && <ContextBar session={session.data} role={acting} />}
      </AppHeader>
      <Container component="main" maxWidth="xl" sx={{ py: { xs: 2, sm: 3 } }}>
        {acting ? (
          children
        ) : resolution && 'none' in resolution ? (
          <EmptyState title="Your roles have no view here yet.">An administrator can give you a role in this workspace.</EmptyState>
        ) : unreachable ? (
          <Unreachable onRetry={retry} />
        ) : (
          <ViewSkeleton />
        )}
      </Container>
    </LiveProvider>
  );
}
