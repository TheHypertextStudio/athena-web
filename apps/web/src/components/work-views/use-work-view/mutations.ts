'use client';

/**
 * Saved-view creation and workspace-default mutations for {@link useWorkView}.
 */
import {
  OrganizationWorkViewDefaultBody,
  SavedWorkViewCreate,
  type SavedWorkViewOut,
} from '@docket/work/saved-view-contract';
import type { ViewTarget } from '@docket/work/view-contract';
import { FractionalRank } from '@docket/work/work-view-contract';
import { useCallback, useMemo, useState } from 'react';

import { api } from '@/lib/api';
import { queryKeys, unwrap, useApiMutation } from '@/lib/query';

import { validatedRpcResponse } from '../validated-rpc-response';
import type { WorkViewDefinitionFor } from '../view-state';
import {
  type DefaultWorkViewInput,
  type DefaultWorkViewRecord,
  parseDefaultResponse,
  parseSavedViewResponse,
  type QueryRequestFor,
  type SaveWorkViewInput,
} from './contracts';

/** Inputs required by {@link useWorkViewMutations}. */
export interface UseWorkViewMutationsInput<TTarget extends ViewTarget> {
  readonly organizationId: string;
  readonly target: TTarget;
  readonly context: QueryRequestFor<TTarget>['context'];
  readonly definition: WorkViewDefinitionFor<TTarget>;
}

/** Mutation state and handlers for saving views and updating workspace defaults. */
export interface WorkViewMutationsState {
  readonly saving: boolean;
  readonly settingDefault: boolean;
  readonly defaultError: unknown;
  readonly saveView: (input: SaveWorkViewInput) => Promise<void>;
  readonly setAsDefault: () => void;
}

function useSaveViewMutation<TTarget extends ViewTarget>(
  input: UseWorkViewMutationsInput<TTarget>,
) {
  const { context, definition, organizationId, target } = input;
  return useApiMutation<SavedWorkViewOut, SaveWorkViewInput>({
    mutationFn: async (saveInput) => {
      const saveRequest = SavedWorkViewCreate.parse({
        target,
        name: saveInput.name,
        scope: saveInput.scope ?? 'personal',
        ...(saveInput.teamId ? { teamId: saveInput.teamId } : {}),
        position: FractionalRank.parse(saveInput.position ?? 'a0'),
        context,
        definition,
      });
      return unwrap(
        () =>
          validatedRpcResponse(
            () =>
              api.v1.orgs[':orgId']['saved-views'].$post({
                param: { orgId: organizationId },
                json: saveRequest,
              }),
            { parse: (value) => parseSavedViewResponse(target, value) },
          ),
        'Could not save this view.',
      );
    },
    invalidateKeys: [queryKeys.savedViews(organizationId)],
    failureTitle: 'Could not save this view.',
  });
}

function useDefaultViewMutation<TTarget extends ViewTarget>(
  organizationId: string,
  target: TTarget,
  definition: WorkViewDefinitionFor<TTarget>,
) {
  const defaultMutation = useApiMutation<DefaultWorkViewRecord, DefaultWorkViewInput>({
    mutationFn: async (body) =>
      unwrap(
        () =>
          validatedRpcResponse(
            () =>
              api.v1.orgs[':orgId']['work-views'].defaults[':target'].$patch({
                param: { orgId: organizationId, target },
                json: body,
              }),
            { parse: (value) => parseDefaultResponse(target, value) },
          ),
        'Could not set the workspace view default.',
      ),
    invalidateKeys: [queryKeys.workViewDefault(organizationId, target)],
    // The page's operation-failure banner presents this write and owns its retry.
    failure: 'silent',
  });
  const [failedDefaultInput, setFailedDefaultInput] = useState<DefaultWorkViewInput | null>(null);

  const setAsDefault = useCallback((): void => {
    const body = failedDefaultInput ?? OrganizationWorkViewDefaultBody.parse({ definition });
    void defaultMutation
      .mutateAsync(body)
      .then(() => {
        setFailedDefaultInput(null);
      })
      .catch(() => {
        setFailedDefaultInput(body);
      });
  }, [defaultMutation, definition, failedDefaultInput]);

  return {
    settingDefault: defaultMutation.isPending,
    defaultError: defaultMutation.error,
    setAsDefault,
  };
}

/** Provide saved-view creation and workspace-default update mutations. */
export function useWorkViewMutations<TTarget extends ViewTarget>(
  input: UseWorkViewMutationsInput<TTarget>,
): WorkViewMutationsState {
  const saveMutation = useSaveViewMutation(input);
  const defaultState = useDefaultViewMutation(input.organizationId, input.target, input.definition);

  const saveView = useCallback(
    async (saveInput: SaveWorkViewInput): Promise<void> => {
      await saveMutation.mutateAsync(saveInput);
    },
    [saveMutation],
  );

  return useMemo(
    () => ({
      saving: saveMutation.isPending,
      settingDefault: defaultState.settingDefault,
      defaultError: defaultState.defaultError,
      saveView,
      setAsDefault: defaultState.setAsDefault,
    }),
    [
      defaultState.defaultError,
      defaultState.setAsDefault,
      defaultState.settingDefault,
      saveMutation.isPending,
      saveView,
    ],
  );
}
