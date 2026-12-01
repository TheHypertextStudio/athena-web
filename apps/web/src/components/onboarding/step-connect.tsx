'use client';

/**
 * `onboarding/step-connect` — the live "bring in your work" beat.
 */
import type { IntegrationCreate, IntegrationOut } from '@docket/connections/integration-contract';
import type { TaskOut } from '@docket/work/task-model';
import { Calendar } from '@docket/ui/icons/calendar';
import { FileText } from '@docket/ui/icons';
import { Layers } from '@docket/ui/icons/layers';
import { TaskAlt } from '@docket/ui/icons/task-alt';
import { type JSX, useCallback, useEffect, useState } from 'react';

import { presentFailure, presentRejectedResponse } from '@/components/feedback';
import { api } from '@/lib/api';
import { connectorAvailable, usePublicConfig } from '@/lib/public-config';

import {
  type CardState,
  type ProviderCard,
  FAILED_CARD_STATE,
  INITIAL_CARD_STATE,
  ProviderRow,
} from './step-connect-provider-row';

/** The exact set of sources onboarding offers, in display order. */
const ONBOARDING_PROVIDERS = ['calendar', 'gtasks', 'linear', 'notion'] as const;

/** A source onboarding can mirror work from. */
export type OnboardingProvider = (typeof ONBOARDING_PROVIDERS)[number];

const PROVIDER_CARDS: readonly ProviderCard<OnboardingProvider>[] = [
  {
    provider: 'calendar',
    name: 'Google Calendar',
    blurb: 'Import events and detect your regular working hours automatically.',
    icon: Calendar,
  },
  {
    provider: 'gtasks',
    name: 'Google Tasks',
    blurb: 'Bring your tasks into Docket.',
    icon: TaskAlt,
  },
  {
    provider: 'linear',
    name: 'Linear',
    blurb: 'Bring in issues assigned to you.',
    icon: Layers,
  },
  {
    provider: 'notion',
    name: 'Notion',
    blurb: 'Import workspace pages and database tasks with live links.',
    icon: FileText,
  },
];

async function defaultCreateIntegration(
  orgId: string,
  provider: OnboardingProvider,
): Promise<Response> {
  const json: IntegrationCreate = {
    provider,
    pattern: 'connector',
    roles: ['work'],
    syncMode: 'mirror',
  };
  return api.v1.orgs[':orgId'].integrations.$post({ param: { orgId }, json });
}

function defaultImportWork(orgId: string, integrationId: string): Promise<Response> {
  return api.v1.orgs[':orgId'].integrations[':id'].import.$post({
    param: { orgId, id: integrationId },
    json: { assignToImporter: true },
  });
}

/** Props for {@link StepConnect}. */
export interface StepConnectProps {
  /** The freshly-created org the connect flow mirrors work into. */
  orgId: string;
  /**
   * Notified with the running total of items mirrored across all providers, so the
   * orchestrator can update its single footer CTA dynamically.
   */
  onMirroredTotalChange?: (total: number) => void;
  /** Invoked when Google Calendar connects so downstream steps reflect auto-discovery. */
  onCalendarConnected?: () => void;
  /** Override for the create-integration call (defaults to the real RPC); injected in tests. */
  createIntegration?: (orgId: string, provider: OnboardingProvider) => Promise<Response>;
  /** Override for the import call (defaults to the real RPC); injected in tests. */
  importWork?: (orgId: string, integrationId: string) => Promise<Response>;
}

/**
 * The live connect-and-mirror step offering Google Calendar, Google Tasks, Linear, and Notion.
 */
export function StepConnect({
  orgId,
  onMirroredTotalChange,
  onCalendarConnected,
  createIntegration = defaultCreateIntegration,
  importWork = defaultImportWork,
}: StepConnectProps): JSX.Element {
  const { data: config } = usePublicConfig();
  const [states, setStates] = useState<Record<OnboardingProvider, CardState>>({
    calendar: INITIAL_CARD_STATE,
    gtasks: INITIAL_CARD_STATE,
    linear: INITIAL_CARD_STATE,
    notion: INITIAL_CARD_STATE,
  });

  const mirroredTotal = ONBOARDING_PROVIDERS.reduce((sum, key) => sum + states[key].mirrored, 0);
  useEffect(() => {
    onMirroredTotalChange?.(mirroredTotal);
  }, [mirroredTotal, onMirroredTotalChange]);

  const isLive = useCallback(
    (card: ProviderCard): boolean => connectorAvailable(config, card.provider),
    [config],
  );

  const connect = useCallback(
    async (provider: OnboardingProvider): Promise<void> => {
      const settle = (next: CardState): void => {
        setStates((prev) => ({ ...prev, [provider]: next }));
      };
      settle({ phase: 'connecting', mirrored: 0 });
      try {
        const createRes = await createIntegration(orgId, provider);
        if (!createRes.ok) {
          await presentRejectedResponse(createRes, 'Could not connect this app.');
          settle(FAILED_CARD_STATE);
          return;
        }
        const created = (await createRes.json()) as IntegrationOut;

        const importRes = await importWork(orgId, created.id);
        if (!importRes.ok) {
          await presentRejectedResponse(importRes, 'Connected, but could not bring work in.');
          settle(FAILED_CARD_STATE);
          return;
        }
        const { items } = (await importRes.json()) as { items: TaskOut[] };

        settle({ phase: 'connected', mirrored: items.length });
        if (provider === 'calendar') {
          onCalendarConnected?.();
        }
      } catch (caught) {
        presentFailure(caught, 'Docket could not connect this app. Try again.');
        settle(FAILED_CARD_STATE);
      }
    },
    [orgId, createIntegration, importWork, onCalendarConnected],
  );

  return (
    <ul className="flex flex-col gap-3">
      {PROVIDER_CARDS.map((card) => (
        <li key={card.provider}>
          <ProviderRow
            card={card}
            live={isLive(card)}
            state={states[card.provider]}
            onConnect={() => {
              void connect(card.provider);
            }}
          />
        </li>
      ))}
    </ul>
  );
}
