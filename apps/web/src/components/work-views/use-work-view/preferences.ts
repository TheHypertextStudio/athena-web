'use client';

/**
 * Personal work-view preference reads, serialized writes, rollback state, and presentation actions.
 */
import { HubPreferences } from '@docket/planning/hub-preferences-contract';
import type { ViewTarget } from '@docket/work/view-contract';
import {
  PersonalWorkViewState,
  type PersonalWorkViewState as PersonalWorkViewStateValue,
  type ViewInstanceKey,
} from '@docket/work/work-view-contract';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api } from '@/lib/api';
import { UserFacingError } from '@/lib/problem';
import { apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';

import { usePreferenceMutation } from '../use-preference-mutation';
import { validatedRpcResponse } from '../validated-rpc-response';
import {
  type WorkViewDefinitionFor,
  parseWorkViewDefinition,
  removePersonalViewState,
} from '../view-state';
import { personalState, sameArrangementOrPresentation } from './definition';

interface WorkingDefinitionState<TTarget extends ViewTarget> {
  readonly key: string;
  readonly definition: WorkViewDefinitionFor<TTarget>;
}

interface PersonalExtrasState {
  readonly key: string;
  readonly collapsedGroups: readonly string[];
  readonly hiddenBoardColumns: readonly string[];
  readonly favoriteViewIds: readonly string[];
}

interface FailedPreferenceWrite {
  readonly input: readonly PersonalWorkViewStateValue[];
  readonly onLatestFailure: () => void;
}

function usePreferenceQueue(
  preferencesLoaded: boolean,
  persistedStates: readonly PersonalWorkViewStateValue[],
) {
  const preferenceMutation = usePreferenceMutation();
  const preferenceQueue = useRef<Promise<void>>(Promise.resolve());
  const preferredStates = useRef<readonly PersonalWorkViewStateValue[]>(persistedStates);
  const queuedPreferenceWrites = useRef(0);
  const preferenceRevision = useRef(0);
  const [preferenceWritesPending, setPreferenceWritesPending] = useState(0);
  const [preferenceError, setPreferenceError] = useState<unknown>(null);
  const [failedPreferenceWrite, setFailedPreferenceWrite] = useState<FailedPreferenceWrite | null>(
    null,
  );

  useEffect(() => {
    if (queuedPreferenceWrites.current === 0) preferredStates.current = persistedStates;
  }, [persistedStates]);

  const enqueuePreferenceWrite = useCallback(
    (next: readonly PersonalWorkViewStateValue[], onLatestFailure: () => void): void => {
      // A write built on a read that never landed is a wipe, not a save. `viewState` is sent whole
      // and the server replaces the column with it, so if the read failed, `persistedStates` is the
      // empty array rather than the person's real overrides — and persisting that destroys every
      // view instance's collapsed groups, hidden columns and favorites, across every workspace,
      // from one unrelated click. Until the read succeeds there is nothing safe to merge into.
      if (!preferencesLoaded) return;
      const revision = preferenceRevision.current + 1;
      preferenceRevision.current = revision;
      preferredStates.current = next;
      queuedPreferenceWrites.current += 1;
      setPreferenceWritesPending((current) => current + 1);
      setPreferenceError(null);
      preferenceQueue.current = preferenceQueue.current
        .catch(() => undefined)
        .then(async () => {
          try {
            const saved = await preferenceMutation.mutateAsync(next);
            preferredStates.current = saved.viewState ?? next;
            setPreferenceError(null);
            setFailedPreferenceWrite((current) => (current?.input === next ? null : current));
          } catch {
            setPreferenceError(new UserFacingError('Could not save your view preferences.'));
            setFailedPreferenceWrite({ input: next, onLatestFailure });
            if (preferenceRevision.current === revision) onLatestFailure();
          } finally {
            queuedPreferenceWrites.current -= 1;
            setPreferenceWritesPending((current) => Math.max(0, current - 1));
          }
        });
    },
    [preferenceMutation, preferencesLoaded],
  );

  return {
    preferredStates,
    preferenceWritesPending,
    preferencesError:
      preferenceError ??
      (failedPreferenceWrite ? new UserFacingError('Could not save your view preferences.') : null),
    failedPreferenceWrite,
    enqueuePreferenceWrite,
  };
}

/** State, query status, and write queue returned by {@link usePreferenceStore}. */
export interface WorkViewPreferenceStore<TTarget extends ViewTarget> {
  readonly preferencesQ: ReturnType<typeof useApiQuery<HubPreferences>>;
  readonly persistedPersonal: PersonalWorkViewStateValue | undefined;
  readonly timezone: string;
  readonly workingDefinition: WorkViewDefinitionFor<TTarget> | null;
  readonly ignorePersistedPersonal: boolean;
  readonly activeExtras: PersonalExtrasState | null;
  readonly persistedFavoriteViewIdValues: readonly string[];
  readonly preferenceWritesPending: number;
  readonly preferencesError: unknown;
  readonly preferencesUnavailable: boolean;
  readonly preferredStates: RefObject<readonly PersonalWorkViewStateValue[]>;
  readonly enqueuePreferenceWrite: (
    next: readonly PersonalWorkViewStateValue[],
    onLatestFailure: () => void,
  ) => void;
  readonly retryPreferences: () => void;
  readonly setWorkingState: React.Dispatch<
    React.SetStateAction<WorkingDefinitionState<TTarget> | null>
  >;
  readonly setIgnoredPersonalKey: React.Dispatch<React.SetStateAction<string | null>>;
  readonly setPersonalExtrasState: React.Dispatch<React.SetStateAction<PersonalExtrasState | null>>;
}

/** Load personal work-view preferences and manage optimistic working state and write queuing. */
export function usePreferenceStore<TTarget extends ViewTarget>(
  controllerKey: string,
  instanceKey: ViewInstanceKey,
): WorkViewPreferenceStore<TTarget> {
  const preferencesQ = useApiQuery(
    apiQueryOptions(
      queryKeys.hubPreferences(),
      () => validatedRpcResponse(() => api.v1.hub.preferences.$get(), HubPreferences),
      'Could not load your view preferences.',
    ),
  );
  const persistedStates = useMemo(
    () => preferencesQ.data?.viewState ?? [],
    [preferencesQ.data?.viewState],
  );
  const timezone = preferencesQ.data?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const persistedPersonal = persistedStates.find((state) => state.instanceKey === instanceKey);

  const [workingState, setWorkingState] = useState<WorkingDefinitionState<TTarget> | null>(null);
  const [ignoredPersonalKey, setIgnoredPersonalKey] = useState<string | null>(null);
  const [personalExtrasState, setPersonalExtrasState] = useState<PersonalExtrasState | null>(null);
  const queue = usePreferenceQueue(preferencesQ.isSuccess, persistedStates);

  const persistedFavoriteViewIdValues = useMemo(
    () => [...new Set(persistedStates.flatMap((state) => state.favoriteViewIds))],
    [persistedStates],
  );

  const { enqueuePreferenceWrite, failedPreferenceWrite } = queue;
  const retryPreferences = useCallback((): void => {
    // The read comes first: until it lands there is nothing safe to write against, and
    // `enqueuePreferenceWrite` refuses anyway.
    if (preferencesQ.isError) {
      void preferencesQ.refetch();
      return;
    }
    if (!failedPreferenceWrite) return;
    enqueuePreferenceWrite(failedPreferenceWrite.input, failedPreferenceWrite.onLatestFailure);
  }, [enqueuePreferenceWrite, failedPreferenceWrite, preferencesQ]);

  return {
    preferencesQ,
    persistedPersonal,
    timezone,
    workingDefinition: workingState?.key === controllerKey ? workingState.definition : null,
    ignorePersistedPersonal: ignoredPersonalKey === controllerKey,
    activeExtras: personalExtrasState?.key === controllerKey ? personalExtrasState : null,
    persistedFavoriteViewIdValues,
    preferenceWritesPending: queue.preferenceWritesPending,
    preferencesError: queue.preferencesError,
    preferencesUnavailable: preferencesQ.isError,
    preferredStates: queue.preferredStates,
    enqueuePreferenceWrite: queue.enqueuePreferenceWrite,
    retryPreferences,
    setWorkingState,
    setIgnoredPersonalKey,
    setPersonalExtrasState,
  };
}

/** Inputs required by {@link usePersonalViewActions}. */
export interface UsePersonalViewActionsInput<TTarget extends ViewTarget> {
  readonly target: TTarget;
  readonly controllerKey: string;
  readonly instanceKey: ViewInstanceKey;
  readonly definition: WorkViewDefinitionFor<TTarget>;
  readonly collapsedGroupValues: readonly string[];
  readonly hiddenBoardColumnValues: readonly string[];
  readonly favoriteViewIdValues: readonly string[];
  readonly store: WorkViewPreferenceStore<TTarget>;
}

/** Personal definition and presentation mutation handlers exposed on {@link WorkViewController}. */
export interface PersonalViewActions<TTarget extends ViewTarget> {
  readonly setDefinition: (definition: WorkViewDefinitionFor<TTarget>) => void;
  readonly resetPersonalOverride: () => void;
  readonly toggleCollapsedGroup: (key: string) => void;
  readonly toggleHiddenBoardColumn: (key: string) => void;
  readonly showAllBoardColumns: () => void;
  readonly toggleFavoriteView: (viewId: string) => void;
}

function toggleSelection(values: readonly string[], item: string): readonly string[] {
  return values.includes(item)
    ? values.filter((candidate) => candidate !== item)
    : [...values, item];
}

function useDefinitionOverrideActions<TTarget extends ViewTarget>(
  input: UsePersonalViewActionsInput<TTarget>,
) {
  const { controllerKey, definition, instanceKey, store, target } = input;
  const {
    enqueuePreferenceWrite,
    persistedPersonal,
    preferredStates,
    setIgnoredPersonalKey,
    setWorkingState,
  } = store;

  const setDefinition = useCallback(
    (next: WorkViewDefinitionFor<TTarget>): void => {
      const parsed = parseWorkViewDefinition(target, next);
      setIgnoredPersonalKey(null);
      setWorkingState({ key: controllerKey, definition: parsed });
      if (!sameArrangementOrPresentation(parsed, definition)) {
        const nextPersonal = personalState(parsed, instanceKey, persistedPersonal);
        enqueuePreferenceWrite(
          [
            ...preferredStates.current.filter((state) => state.instanceKey !== instanceKey),
            nextPersonal,
          ],
          () => {
            setWorkingState((current) => (current?.key === controllerKey ? null : current));
            setIgnoredPersonalKey(null);
          },
        );
      }
    },
    [
      controllerKey,
      definition,
      enqueuePreferenceWrite,
      instanceKey,
      persistedPersonal,
      preferredStates,
      setIgnoredPersonalKey,
      setWorkingState,
      target,
    ],
  );

  const resetPersonalOverride = useCallback((): void => {
    setIgnoredPersonalKey(controllerKey);
    setWorkingState((current) => (current?.key === controllerKey ? null : current));
    enqueuePreferenceWrite(removePersonalViewState(preferredStates.current, instanceKey), () => {
      setIgnoredPersonalKey(null);
    });
  }, [
    controllerKey,
    enqueuePreferenceWrite,
    instanceKey,
    preferredStates,
    setIgnoredPersonalKey,
    setWorkingState,
  ]);

  return { setDefinition, resetPersonalOverride };
}

function usePersistPersonalExtras<TTarget extends ViewTarget>(
  input: UsePersonalViewActionsInput<TTarget>,
) {
  const { controllerKey, definition, instanceKey, store } = input;
  const { enqueuePreferenceWrite, persistedPersonal, preferredStates, setPersonalExtrasState } =
    store;

  return useCallback(
    (
      collapsedGroups: readonly string[],
      hiddenBoardColumns: readonly string[],
      favoriteViewIds: readonly string[],
    ): void => {
      setPersonalExtrasState({
        key: controllerKey,
        collapsedGroups,
        hiddenBoardColumns,
        favoriteViewIds,
      });
      const nextPersonal = PersonalWorkViewState.parse({
        ...personalState(definition, instanceKey, persistedPersonal),
        collapsedGroups,
        hiddenBoardColumns,
        favoriteViewIds,
      });
      enqueuePreferenceWrite(
        [
          ...preferredStates.current
            .filter((state) => state.instanceKey !== instanceKey)
            .map((state) => PersonalWorkViewState.parse({ ...state, favoriteViewIds })),
          nextPersonal,
        ],
        () => {
          setPersonalExtrasState((current) => (current?.key === controllerKey ? null : current));
        },
      );
    },
    [
      controllerKey,
      definition,
      enqueuePreferenceWrite,
      instanceKey,
      persistedPersonal,
      preferredStates,
      setPersonalExtrasState,
    ],
  );
}

function usePersonalExtrasActions<TTarget extends ViewTarget>(
  input: UsePersonalViewActionsInput<TTarget>,
) {
  const { collapsedGroupValues, favoriteViewIdValues, hiddenBoardColumnValues } = input;
  const persistPersonalExtras = usePersistPersonalExtras(input);

  const toggleCollapsedGroup = useCallback(
    (key: string): void => {
      persistPersonalExtras(
        toggleSelection(collapsedGroupValues, key),
        hiddenBoardColumnValues,
        favoriteViewIdValues,
      );
    },
    [collapsedGroupValues, favoriteViewIdValues, hiddenBoardColumnValues, persistPersonalExtras],
  );

  const toggleHiddenBoardColumn = useCallback(
    (key: string): void => {
      persistPersonalExtras(
        collapsedGroupValues,
        toggleSelection(hiddenBoardColumnValues, key),
        favoriteViewIdValues,
      );
    },
    [collapsedGroupValues, favoriteViewIdValues, hiddenBoardColumnValues, persistPersonalExtras],
  );

  const showAllBoardColumns = useCallback((): void => {
    persistPersonalExtras(collapsedGroupValues, [], favoriteViewIdValues);
  }, [collapsedGroupValues, favoriteViewIdValues, persistPersonalExtras]);

  const toggleFavoriteView = useCallback(
    (viewId: string): void => {
      persistPersonalExtras(
        collapsedGroupValues,
        hiddenBoardColumnValues,
        toggleSelection(favoriteViewIdValues, viewId),
      );
    },
    [collapsedGroupValues, favoriteViewIdValues, hiddenBoardColumnValues, persistPersonalExtras],
  );

  return {
    toggleCollapsedGroup,
    toggleHiddenBoardColumn,
    showAllBoardColumns,
    toggleFavoriteView,
  };
}

/** Build personal definition, collapsed-group, hidden-column, and favorite-view actions. */
export function usePersonalViewActions<TTarget extends ViewTarget>(
  input: UsePersonalViewActionsInput<TTarget>,
): PersonalViewActions<TTarget> {
  const { setDefinition, resetPersonalOverride } = useDefinitionOverrideActions(input);
  const { toggleCollapsedGroup, toggleHiddenBoardColumn, showAllBoardColumns, toggleFavoriteView } =
    usePersonalExtrasActions(input);

  return useMemo(
    () => ({
      setDefinition,
      resetPersonalOverride,
      toggleCollapsedGroup,
      toggleHiddenBoardColumn,
      showAllBoardColumns,
      toggleFavoriteView,
    }),
    [
      resetPersonalOverride,
      setDefinition,
      showAllBoardColumns,
      toggleCollapsedGroup,
      toggleFavoriteView,
      toggleHiddenBoardColumn,
    ],
  );
}
