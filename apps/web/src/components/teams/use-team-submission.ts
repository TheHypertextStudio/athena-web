'use client';

import { useCallback, useState } from 'react';

import type { ComposerContinuationState } from '@/components/composer/use-composer-continuation';
import type { ComposerDraftPersistence } from '@/components/composer/use-composer-draft-persistence';
import { runConfirmedCreateCallback } from '@/components/create-object/create-object-completion';
import { api } from '@/lib/api';
import {
  creationFailureMessage,
  failurePresentation,
  failureSentence,
} from '@/lib/failure-presentation';
import { fetchAllTeams } from '@/lib/org-collection-pages';
import { readProblemError } from '@/lib/problem';
import { apiQueryOptions, queryKeys, useApiListQuery } from '@/lib/query';

import type { TeamOut } from '../../lib/contracts/team';
import type { TeamDraft, TeamGlobalCreation } from './create-team';

/** The text a "Create more" continuation clears; the Triage choice carries over. */
const CONTINUATION_RESET: Partial<TeamDraft> = {
  name: '',
  key: '',
  keyDirty: false,
  summary: '',
  description: '',
  agentGuidance: '',
};

/** What creating a team needs from the composer. */
export interface TeamSubmissionOptions {
  readonly orgId: string;
  readonly draft: TeamDraft;
  /** The destination's word for a team, lower case. */
  readonly teamNounLower: string;
  readonly canSubmit: boolean;
  readonly setCreating: (creating: boolean) => void;
  readonly continuation: ComposerContinuationState;
  readonly persistence: ComposerDraftPersistence;
  readonly updateDraft: (recipe: (current: TeamDraft) => Partial<TeamDraft>) => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated: (team: TeamOut) => void;
  readonly globalCreation?: TeamGlobalCreation | undefined;
}

/** What the composer shows about the last attempt, and how to make one. */
export interface TeamSubmission {
  /** What went wrong, unless it belongs to one field. */
  readonly error: string | null;
  /** Why the key in the field cannot be used; cleared as soon as it changes. */
  readonly keyError: string | null;
  readonly submit: (continueCreating?: boolean) => Promise<void>;
}

/** Create the team with the default workflow, then hand it to whoever opened the composer. */
export function useTeamSubmission({
  orgId,
  draft,
  teamNounLower,
  canSubmit,
  setCreating,
  continuation,
  persistence,
  updateDraft,
  onOpenChange,
  onCreated,
  globalCreation,
}: TeamSubmissionOptions): TeamSubmission {
  const { error, keyError, setError, showRefusal } = useTeamRefusal(
    orgId,
    draft.key,
    teamNounLower,
  );

  const handOver = useCallback(
    (team: TeamOut, continueCreating: boolean): void => {
      if (globalCreation !== undefined) {
        globalCreation.onCreated(team, continueCreating);
        return;
      }
      runConfirmedCreateCallback(() => {
        onCreated(team);
      });
    },
    [globalCreation, onCreated],
  );

  const submit = useCallback(
    async (continueCreating = false): Promise<void> => {
      if (!canSubmit || !continuation.beginSubmission()) return;
      setCreating(true);
      setError(null);
      let saved = false;
      try {
        const res = await api.v1.orgs[':orgId'].teams.$post({
          param: { orgId },
          json: teamRequest(draft),
        });
        if (!res.ok) {
          await showRefusal(res);
          return;
        }
        saved = true;
        const created = await res.json();
        await persistence.commit();
        handOver(created, continueCreating);
        if (continueCreating) {
          continuation.completeContinuation(() => {
            updateDraft(() => CONTINUATION_RESET);
          });
          return;
        }
        onOpenChange(false);
      } catch (caught) {
        setError(creationFailureMessage(caught, teamNounLower, saved));
      } finally {
        continuation.finishSubmission();
        setCreating(false);
      }
    },
    [
      canSubmit,
      draft,
      orgId,
      onOpenChange,
      handOver,
      showRefusal,
      setError,
      setCreating,
      persistence,
      teamNounLower,
      continuation,
      updateDraft,
    ],
  );

  return { error, keyError, submit };
}

/** A key the server would not take, and why. */
interface RefusedKey {
  readonly key: string;
  readonly reason: string;
}

/** The last refusal, placed where the person can act on it. */
interface TeamRefusal {
  readonly error: string | null;
  readonly keyError: string | null;
  readonly setError: (error: string | null) => void;
  readonly showRefusal: (res: Response) => Promise<void>;
}

/** Which team holds a key, without saying the noun twice for a team named "Design team". */
function takenSentence(holder: Pick<TeamOut, 'name' | 'key'>, teamNounLower: string): string {
  const named = holder.name.toLowerCase().endsWith(teamNounLower)
    ? holder.name
    : `${holder.name} ${teamNounLower}`;
  return `The ${named} already uses ${holder.key}.`;
}

/** A taken key is the key field's problem; anything else is the dialog's. */
function useTeamRefusal(orgId: string, key: string, teamNounLower: string): TeamRefusal {
  const [error, setError] = useState<string | null>(null);
  const [refusedKey, setRefusedKey] = useState<RefusedKey | null>(null);

  const showRefusal = useCallback(
    async (res: Response): Promise<void> => {
      const sentence = `Could not create the ${teamNounLower}.`;
      const problem = await readProblemError(res, sentence);
      if (problem.code !== 'team_key_taken') {
        setError(failureSentence(problem, sentence));
        return;
      }
      const { detail } = failurePresentation(problem, sentence);
      setRefusedKey({ key, reason: detail ?? sentence });
    },
    [key, teamNounLower],
  );

  const refused = refusedKey?.key === key ? refusedKey : null;
  // The refusal names no team, so look up which one holds the key and say so.
  const teams = useApiListQuery(
    apiQueryOptions(
      queryKeys.teams(orgId),
      () => fetchAllTeams(api, orgId),
      'Could not load teams.',
      { enabled: refused !== null },
    ),
  );
  const wanted = refused?.key.trim().toUpperCase();
  const holder = teams.data?.items.find((team) => team.key === wanted);
  const keyError =
    refused && holder ? takenSentence(holder, teamNounLower) : (refused?.reason ?? null);
  return { error, keyError, setError, showRefusal };
}

/** The create request, with the optional framing fields left out while blank. */
function teamRequest(draft: TeamDraft): TeamRequest {
  const summary = draft.summary.trim();
  const description = draft.description.trim();
  const agentGuidance = draft.agentGuidance.trim();
  return {
    name: draft.name.trim(),
    key: draft.key.trim().toUpperCase(),
    triageEnabled: draft.triageEnabled,
    ...(summary.length > 0 ? { summary } : {}),
    ...(description.length > 0 ? { description } : {}),
    ...(agentGuidance.length > 0 ? { agentGuidance } : {}),
  };
}

/** The body of the create call. */
type TeamRequest = Parameters<(typeof api.v1.orgs)[':orgId']['teams']['$post']>[0]['json'];
