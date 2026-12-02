'use client';

import type { AthenaApprovalMode, HubPreferences } from '@docket/planning/hub-preferences-contract';
import { Field, Select, Textarea } from '@docket/ui/primitives';
import { useEffect, useRef, useState, type JSX } from 'react';

import { PersonalAthenaAssignmentsSection } from '@/components/athena/personal-athena-assignments-section';
import { PersonalMcpConnectionsSection } from '@/components/athena/personal-mcp-connections-section';
import { VoicePhoneNumbers } from '@/components/athena/voice-phone-numbers';
import { QueryLoadFailure } from '@/components/feedback';
import { McpConnectorsSection } from '@/components/settings/mcp-connectors-section';
import { SETTINGS_NODES } from '@/components/settings/settings-capabilities';
import { SettingsGroup } from '@/components/settings/settings-group';
import { SettingRowStatus } from '@/components/settings/setting-row-status';
import { SettingsSectionPage } from '@/components/settings/settings-section-page';
import { useCanManageOrg } from '@/components/settings/use-can-manage-org';
import { usePersonalWorkspaceId } from '@/components/settings/use-personal-workspace-id';
import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, unwrap, useApiMutation, useLiveApiQuery } from '@/lib/query';

import { LatticeSection } from './lattice-section';

interface PreferencesDraftInput {
  readonly instructions: string;
  readonly approvalMode: AthenaApprovalMode;
}

interface WorkingPreferencesFieldsProps {
  readonly instructions: string;
  readonly persistedInstructions: string;
  readonly approvalMode: AthenaApprovalMode;
  readonly persistedApproval: AthenaApprovalMode;
  readonly pending: boolean;
  readonly saved: boolean;
  readonly onInstructionsChange: (value: string) => void;
  readonly onApprovalChange: (value: AthenaApprovalMode) => void;
  readonly onPersist: (next: PreferencesDraftInput) => void;
}

function WorkingPreferencesFields({
  instructions,
  persistedInstructions,
  approvalMode,
  persistedApproval,
  pending,
  saved,
  onInstructionsChange,
  onApprovalChange,
  onPersist,
}: WorkingPreferencesFieldsProps): JSX.Element {
  return (
    <SettingsGroup capability={SETTINGS_NODES.athenaWorkingPreferences}>
      <Field label="Instructions for Athena">
        <Textarea
          value={instructions}
          onChange={(event) => {
            onInstructionsChange(event.target.value);
          }}
          onBlur={() => {
            if (instructions.trim() !== persistedInstructions) {
              onPersist({ instructions, approvalMode });
            }
          }}
          rows={5}
          placeholder="For example: keep updates concise and flag anything that needs my approval."
          className="w-full resize-y"
        />
      </Field>
      <Field label="Approval behavior">
        <Select
          value={approvalMode}
          onChange={(event) => {
            const next = event.target.value as AthenaApprovalMode;
            onApprovalChange(next);
            if (next !== persistedApproval) {
              onPersist({ instructions, approvalMode: next });
            }
          }}
        >
          <option value="ask_before_acting">Ask before acting</option>
          <option value="routine_autonomy">Act on routine work</option>
          <option value="suggest_only">Suggest only</option>
        </Select>
      </Field>
      <SettingRowStatus pending={pending} saved={saved} />
    </SettingsGroup>
  );
}

function useWorkingPreferences() {
  const [instructions, setInstructions] = useState('');
  const [approvalMode, setApprovalMode] = useState<AthenaApprovalMode>('ask_before_acting');
  const preferencesQ = useLiveApiQuery(
    apiQueryOptions(
      queryKeys.hubPreferences(),
      () => api.v1.hub.preferences.$get(),
      'Could not load Athena preferences.',
    ),
    15_000,
  );
  const persistedInstructions = preferencesQ.data?.athena?.instructions ?? '';
  const persistedApproval = preferencesQ.data?.athena?.approvalMode ?? 'ask_before_acting';

  const save = useApiMutation<HubPreferences, HubPreferences>({
    mutationFn: (json) =>
      unwrap(() => api.v1.hub.preferences.$patch({ json }), 'Could not save Athena preferences.'),
    invalidateKeys: [queryKeys.hubPreferences()],
  });

  const instructionsRef = useRef(instructions);
  instructionsRef.current = instructions;
  const approvalRef = useRef(approvalMode);
  approvalRef.current = approvalMode;
  const syncedInstructionsRef = useRef<string | null>(null);
  const syncedApprovalRef = useRef<AthenaApprovalMode | null>(null);

  useEffect(() => {
    if (!preferencesQ.data) return;
    if (
      syncedInstructionsRef.current === null ||
      instructionsRef.current === syncedInstructionsRef.current
    ) {
      setInstructions(persistedInstructions);
    }
    syncedInstructionsRef.current = persistedInstructions;
    if (syncedApprovalRef.current === null || approvalRef.current === syncedApprovalRef.current) {
      setApprovalMode(persistedApproval);
    }
    syncedApprovalRef.current = persistedApproval;
  }, [persistedApproval, persistedInstructions, preferencesQ.data]);

  function persist(next: PreferencesDraftInput): void {
    save.mutate({
      athena: { instructions: next.instructions.trim(), approvalMode: next.approvalMode },
    });
  }

  return {
    preferencesQ,
    instructions,
    setInstructions,
    persistedInstructions,
    approvalMode,
    setApprovalMode,
    persistedApproval,
    save,
    persist,
  };
}

/** The user-owned Athena preferences destination. */
export default function GlobalAthenaSettingsPage(): JSX.Element {
  const orgId = usePersonalWorkspaceId();
  const { canManage } = useCanManageOrg(orgId ?? '');
  const state = useWorkingPreferences();

  return (
    <SettingsSectionPage
      sectionKey="athena"
      // placeholder: the caller's saved Athena preferences — their standing instructions and the
      // approval mode. Both are free-form values only the stored record knows; the section heading
      // and description render immediately.
      loading={state.preferencesQ.isPending}
    >
      {state.preferencesQ.isError ? (
        <QueryLoadFailure title="Athena preferences" query={state.preferencesQ} />
      ) : (
        <WorkingPreferencesFields
          instructions={state.instructions}
          persistedInstructions={state.persistedInstructions}
          approvalMode={state.approvalMode}
          persistedApproval={state.persistedApproval}
          pending={state.save.isPending}
          saved={state.save.isSuccess}
          onInstructionsChange={state.setInstructions}
          onApprovalChange={state.setApprovalMode}
          onPersist={state.persist}
        />
      )}
      <VoicePhoneNumbers />
      <LatticeSection />
      <PersonalMcpConnectionsSection />
      <PersonalAthenaAssignmentsSection />
      {orgId ? <McpConnectorsSection orgId={orgId} canManage={canManage} /> : null}
    </SettingsSectionPage>
  );
}
