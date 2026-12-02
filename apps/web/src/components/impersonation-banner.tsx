'use client';

import { Button, Row, Stack, Text } from '@docket/ui/primitives';
import { useQueryClient } from '@tanstack/react-query';
import { type JSX, type ReactNode } from 'react';

import { api } from '@/lib/api';
import { apiQueryOptions, STALE, unwrap, useApiMutation, useApiQuery } from '@/lib/query';
import { queryKeys } from '@/lib/query-keys';

function meImpersonationDef(enabled: boolean) {
  return apiQueryOptions(
    queryKeys.impersonation(),
    () => api.v1.me.impersonation.$get(),
    'Could not check support view status.',
    { staleTime: STALE.volatile, enabled },
  );
}

/**
 * Resolve the persistent support-impersonation banner node (`null` when inactive) so the shell
 * omits its banner wrapper whenever no impersonation session is open.
 */
export function useWebImpersonationBanner(enabled = true): JSX.Element | null {
  const queryClient = useQueryClient();
  const { data } = useApiQuery(meImpersonationDef(enabled));

  const exit = useApiMutation({
    mutationFn: () =>
      unwrap(() => api.v1.me.impersonation.$delete(), 'Could not exit support view.'),
    onSuccess: () => {
      queryClient.setQueryData(queryKeys.impersonation(), { active: null });
      void queryClient.invalidateQueries();
      if (typeof window !== 'undefined') window.location.reload();
    },
  });

  const active = data?.active ?? null;
  if (!active) return null;

  return (
    <Row
      role="status"
      align="center"
      justify="between"
      gap={3}
      className="bg-state-started/10 flex-wrap px-6 py-2"
    >
      <Text as="p" token="label-large" className="text-state-started">
        Viewing as {active.targetLabel}
      </Text>
      <Button
        variant="ghost"
        controlSize="sm"
        disabled={exit.isPending}
        onClick={() => {
          exit.mutate(undefined);
        }}
      >
        {exit.isPending ? 'Ending…' : 'End session'}
      </Button>
    </Row>
  );
}

/** Standalone banner wrapper rendered inside authenticated product shells. */
export function WebImpersonationBanner({
  enabled = true,
}: {
  readonly enabled?: boolean | undefined;
}): JSX.Element | null {
  return useWebImpersonationBanner(enabled);
}

/** Combine active impersonation notice, standing notice, and queued indicator into the shell banner slot. */
export function useComposedShellBanner({
  enabled,
  standingNotice,
  offlineIndicator,
}: {
  readonly enabled: boolean;
  readonly standingNotice: ReactNode;
  readonly offlineIndicator: ReactNode;
}): ReactNode {
  const impersonationBanner = useWebImpersonationBanner(enabled);
  if (!impersonationBanner && !standingNotice && !offlineIndicator) return undefined;
  return (
    <Stack gap={2}>
      {impersonationBanner}
      {standingNotice}
      {offlineIndicator}
    </Stack>
  );
}
