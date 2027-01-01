'use client';
import { ComposerTemplateRow } from '@/components/composer/composer-template-row';
import { useBlueprintCreationReview } from '@/components/composer/use-blueprint-creation-review';
import { useProgramWorkspaceReset } from './use-program-workspace-reset';
import { completeNamedWork } from '@/components/composer/complete-named-work';
import { programCreateBody } from './program-create-body';
import type { WorkTemplateDraftFields } from '@/components/composer/work-template-draft';
import { usesInitialWorkspace } from '@/components/composer/uses-initial-workspace';

import { WorkspaceActorPicker } from '@/components/people/workspace-actor-picker';

/**
 * The robust "New {program}" create composer for the Programs list.
 *
 * @remarks
 * A Program is an *ongoing* line of work (not team-scoped, no finish line). The composer captures
 * the fields that frame it: a title + description body, and an inline strip of compact pickers —
 * its owner, its lifecycle status (active / paused / archived), its health verdict, and its
 * visibility (public / private). Sensible defaults keep it fast: only a name is required; status
 * defaults to "Active" and visibility to "Public". Built on the shared {@link ComposerShell} + the
 * `@docket/ui` compact pickers.
 *
 * The dialog is *controlled* by the host page so its header "New {program}" button and empty-state
 * CTA open the *same* dialog. Its fields live in one {@link useComposerDraft} value, which
 * {@link withComposerReset} scopes to a single open so every open starts from a pristine draft
 * however the previous one ended. The parent is handed the created {@link ProgramOut} through
 * {@link CreateProgramDialogProps.onCreated} so it can optimistically prepend the new row + route.
 *
 * @see {@link useComposerOptions} for the owner option source.
 */
import { type Health, type Visibility } from '@docket/work/capability-contract';
import { type ProgramOut, type ProgramStatus } from '@docket/work/program-contract';

import { VocabularyProvider, useVocabulary } from '@docket/ui/hooks';
import { ChevronRight } from '@docket/ui/icons';
import { useQueryClient } from '@tanstack/react-query';
import { type JSX, useCallback, useState } from 'react';

import { useAppRouter } from '@/lib/interactions/navigation';
import { api } from '@/lib/api';
import { ComposerShell } from '@/components/composer/composer-shell';
import { useComposerContinuation } from '@/components/composer/use-composer-continuation';
import { useComposerDraft } from '@/components/composer/use-composer-draft';
import { useComposerTemplateContribution } from '@/components/composer/use-template-contribution';
import { withComposerReset } from '@/components/composer/reset-on-open';
import { useResumeDraft } from '@/components/create-object/use-resume-draft';
import { completeCreateObject } from '@/components/create-object/create-object-completion';
import {
  type CreateProgramRequest,
  useCreateObject,
} from '@/components/create-object/create-object-provider';
import { useCreationContext } from '@/components/create-object/creation-context';
import { type ComposerText, namedDraftText } from '@/components/create-object/composer-text';
import { DestinationItem } from '@/components/create-object/destination-item';
import { EntityMetadataItem } from '@/components/views/entity-detail-layout';
import { useDefaultedStatus } from '@/components/entity-display/use-work-status';
import { useComposerOptions } from '@/components/pickers/use-composer-options';
import { templatePatch } from '@/components/templates/queries';
import { useSession } from '@/lib/auth-client';
import { creationFailureMessage } from '@/lib/failure-presentation';
import { seedProgramRecord } from '@/lib/entity-records';
import { invalidateWorkTargetQueries } from '@/lib/work-target-invalidation';

import { ProgramComposerPickers } from './program-form-pickers';
import { useProgramDraftPersistence } from './use-program-draft-persistence';

/** The lists this composer's pickers draw from. */
const COMPOSER_INCLUDE = ['actors'] as const;

/** Every field the program composer holds, as one value. */
export interface ProgramDraft extends WorkTemplateDraftFields {
  name: string;
  summary: string;
  description: string;
  ownerId: string | null;
  status: ProgramStatus;
  health: Health | null;
  visibility: Visibility;
}

/** Destination facts supplied by the shell-global Program host. */
export interface ProgramGlobalCreation {
  /** The currently selected destination workspace. */
  readonly targetWorkspaceId: string | null;
  /** The immutable opening workspace used to scope launcher defaults. */
  readonly initialWorkspaceId: string | null;
  /** Whether destination data and permission facts have resolved successfully. */
  readonly ready: boolean;
  /** Application-owned destination read error copy. */
  readonly loadError: string | null;
  /** Whether the signed-in member may manage the destination. */
  readonly canManage: boolean;
  /** The signed-in member's Actor id in the destination, for personal templates. */
  readonly currentActorId: string | null;
  /** Complete destination-owned invalidation, callback, and routing after creation. */
  readonly onCreated: (program: ProgramOut, continueCreating: boolean) => void;
}

/** Props for {@link CreateProgramDialog}. */
export interface CreateProgramDialogProps {
  /** The org the program is created in (from the route). */
  orgId: string;
  /** The singular, vocabulary-skinned program noun (e.g. "Program", "Service line"). */
  programNoun: string;
  /** Whether the dialog is open (the host page owns this state). */
  open: boolean;
  /** Notify the parent that the open state changed (Esc, backdrop, X, Cancel, or success). */
  onOpenChange: (open: boolean) => void;
  /** Notify the parent that a program was created, so it can prepend + route. */
  onCreated: (program: ProgramOut) => void;
  /** Text the composer opens with. */
  initialText?: ComposerText | undefined;
  /** A template to apply on open, from a `?template=` compose request. */
  defaultTemplateId?: string | null | undefined;
  /** A saved draft to reopen on mount; it takes precedence over `defaultTemplateId`. */
  resumeDraftId?: string | null | undefined;
  /** Receives the id of the draft row being written, and null once there is none. */
  onDraftIdChange?: ((draftId: string | null) => void) | undefined;
  /** Destination facts when mounted by the shell-global creation host. */
  globalCreation?: ProgramGlobalCreation | undefined;
}

/**
 * The robust program-create composer dialog.
 *
 * @param props - The {@link CreateProgramDialogProps}.
 * @returns the rendered composer.
 */
export const CreateProgramDialog = withComposerReset(function CreateProgramComposer({
  orgId,
  programNoun,
  open,
  onOpenChange,
  onCreated,
  initialText,
  defaultTemplateId = null,
  resumeDraftId,
  onDraftIdChange,
  globalCreation,
}: CreateProgramDialogProps): JSX.Element {
  const programNounLower = programNoun.toLowerCase();
  const contextualRequestDefaultsApply = usesInitialWorkspace(globalCreation);
  const destinationReady = globalCreation?.ready ?? true;

  const options = useComposerOptions(orgId, COMPOSER_INCLUDE, open && destinationReady);
  const { draft, setField, updateDraft } = useComposerDraft<ProgramDraft>({
    ...namedDraftText(initialText),
    ownerId: null,
    status: 'active',
    health: null,
    visibility: 'public',
  });

  useDefaultedStatus('program', draft.status, (key) => {
    setField('status', key);
  });

  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const continuation = useComposerContinuation({
    creating,
    successMessage: `${programNoun} created. Ready to create another.`,
  });
  const persistence = useProgramDraftPersistence({
    orgId,
    open,
    destinationReady,
    draft,
    updateDraft,
    resumeDraftId,
    onDraftIdChange,
    options,
  });
  const templateContribution = useComposerTemplateContribution<ProgramDraft>({
    kind: 'program',
    selection: draft,
    orgId,
    open,
    destinationReady,
    host: globalCreation,
    contextualDefaultsApply: contextualRequestDefaultsApply,
    defaultTemplateId,
    resumeDraftId,
    teamId: null,
    creating,
    onOpenChange,
    updateDraft,
    patch: (payload) => templatePatch(payload, 'program'),
    rule: { document: 'description', labels: ['name', 'summary'] },
  });

  // Keep copy and generic enum choices portable while dropping the prior workspace's person id.
  useProgramWorkspaceReset(globalCreation, setError, updateDraft);

  const canSubmit =
    draft.name.trim().length > 0 && destinationReady && (globalCreation?.canManage ?? true);

  /** Create the program with all set properties, then hand it to the parent. */
  const blueprintReview = useBlueprintCreationReview({
    orgId,
    disabled: creating,
    kind: 'program',
    request: () => ({
      kind: 'program',
      body: programCreateBody(draft, draft.name.trim()),
    }),
    selection: draft,
    setField,
  });

  const submit = useCallback(
    async (continueCreating = false): Promise<void> => {
      const trimmed = draft.name.trim();
      if (trimmed.length === 0 || !canSubmit || !continuation.beginSubmission()) return;
      setCreating(true);
      setError(null);
      let saved = false;
      try {
        if (!(await blueprintReview.ensureReviewed())) return;
        const res = await api.v1.orgs[':orgId'].programs.$post({
          param: { orgId },
          json: programCreateBody(draft, trimmed),
        });
        if (!res.ok) {
          setError(
            await blueprintReview.readFailure(res, `Could not create the ${programNounLower}.`),
          );
          return;
        }
        saved = true;
        const created = await res.json();
        await persistence.commit();
        completeNamedWork({
          created,
          continueCreating,
          hosted: globalCreation?.onCreated,
          onCreated,
          onClose: () => {
            onOpenChange(false);
          },
          continueWith: continuation.completeContinuation,
          reset: () => {
            updateDraft(() => ({ name: '', summary: '', description: '' }));
          },
        });
      } catch (caught) {
        setError(creationFailureMessage(caught, programNounLower, saved));
      } finally {
        continuation.finishSubmission();
        setCreating(false);
      }
    },
    [
      blueprintReview,
      canSubmit,
      continuation,
      draft,
      globalCreation,
      orgId,
      programNounLower,
      onOpenChange,
      onCreated,
      persistence,
      updateDraft,
    ],
  );

  return (
    <ComposerShell
      open={open}
      onOpenChange={onOpenChange}
      leadingFields={
        <ComposerTemplateRow
          selection={templateContribution.selection}
          review={blueprintReview.dialog}
        />
      }
      heading={`New ${programNounLower}`}
      propertyAriaLabel={`${programNoun} properties`}
      contextRow={
        globalCreation ? (
          <>
            <DestinationItem disabled={creating} />
            <EntityMetadataItem priority={1} className="flex max-w-none gap-2">
              <ChevronRight aria-hidden className="text-on-surface-variant size-4 shrink-0" />
              <WorkspaceActorPicker
                orgId={orgId}
                options={options.actorOptions}
                value={draft.ownerId}
                onChange={(next) => {
                  setField('ownerId', next);
                }}
                placeholder="No owner"
                clearLabel="No owner"
                ariaLabel="Owner"
                disabled={creating || !destinationReady}
              />
            </EntityMetadataItem>
          </>
        ) : undefined
      }
      continuation={{
        checked: continuation.createMore,
        onCheckedChange: continuation.setCreateMore,
        onSubmit: () => {
          void submit(true);
        },
      }}
      title={draft.name}
      onTitleChange={(next) => {
        setField('name', next);
      }}
      titleInputRef={continuation.titleInputRef}
      titlePlaceholder={`${programNoun} name`}
      summary={draft.summary}
      onSummaryChange={(next) => {
        setField('summary', next);
      }}
      summaryPlaceholder="One-sentence summary"
      summaryMaxLength={280}
      body={draft.description}
      bodyResetKey={`${String(continuation.bodyResetGeneration)}:${String(persistence.loadGeneration)}`}
      onBodyChange={(next) => {
        setField('description', next);
      }}
      bodyPlaceholder="Add a description"
      bodyContributions={[templateContribution]}
      mentionOrgId={orgId}
      error={error ?? globalCreation?.loadError ?? null}
      drafts={persistence.controls}
      draftNoun={programNounLower}
      statusMessage={continuation.statusMessage}
      creating={creating}
      canSubmit={canSubmit}
      onSubmit={() => void submit(continuation.createMore)}
      submitLabel={`Create ${programNoun}`}
    >
      <ProgramComposerPickers
        orgId={orgId}
        actorOptions={options.actorOptions}
        {...(globalCreation === undefined
          ? {
              ownerId: draft.ownerId,
              onOwnerChange: (next: string | null) => {
                setField('ownerId', next);
              },
            }
          : {})}
        status={draft.status}
        onStatusChange={(next) => {
          setField('status', next);
        }}
        health={draft.health}
        onHealthChange={(next) => {
          setField('health', next);
        }}
        visibility={draft.visibility}
        onVisibilityChange={(next) => {
          setField('visibility', next);
        }}
        disabled={creating}
      />
    </ComposerShell>
  );
});

/** Mount the Program body only for an active shell-global Program request. */
export function GlobalProgramComposer(): JSX.Element | null {
  const { request, closeCreate } = useCreateObject();

  if (request?.kind !== 'program') return null;

  return <GlobalProgramComposerDialog request={request} closeCreate={closeCreate} />;
}

/** Props for the request-bound Program body. */
interface GlobalProgramComposerDialogProps {
  /** The active Program request. */
  readonly request: CreateProgramRequest;
  /** Close the shell-global create request. */
  readonly closeCreate: () => void;
}

/** Apply destination vocabulary before resolving labels inside the Program body. */
function GlobalProgramComposerDialog({
  request,
  closeCreate,
}: GlobalProgramComposerDialogProps): JSX.Element {
  const creation = useCreationContext();

  return (
    <VocabularyProvider skin={creation.vocabulary}>
      <GlobalProgramComposerBody request={request} closeCreate={closeCreate} />
    </VocabularyProvider>
  );
}

/** Bind Program reads, writes, completion, and invalidation to the destination. */
function GlobalProgramComposerBody({
  request,
  closeCreate,
}: GlobalProgramComposerDialogProps): JSX.Element {
  const creation = useCreationContext();
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  // The responsive seam rather than Next's router: it publishes the requested destination
  // immediately, which is what lets the shell acknowledge the click while the route payload
  // is still in flight. Navigation itself is unchanged.
  const router = useAppRouter();
  const programNoun = useVocabulary('program');

  const targetWorkspaceId = creation.targetWorkspaceId;
  const initialWorkspaceId = request.initialWorkspaceId ?? null;
  const programOrgId = targetWorkspaceId ?? initialWorkspaceId ?? '';
  const targetIsOriginalWorkspace = targetWorkspaceId === initialWorkspaceId;
  const currentActorId =
    creation.members.find((member) => member.userId === session?.user.id)?.actorId ?? null;
  const destinationReady =
    initialWorkspaceId !== null &&
    targetWorkspaceId !== null &&
    creation.workspace !== null &&
    !creation.loading &&
    !creation.permissions.loading &&
    creation.loadError === null;
  const { setActiveDraftId } = useCreateObject();
  const resume = useResumeDraft('program', request, targetWorkspaceId, destinationReady);

  return (
    <CreateProgramDialog
      orgId={programOrgId}
      programNoun={programNoun}
      open
      onOpenChange={(next) => {
        if (!next) closeCreate();
      }}
      onCreated={() => undefined}
      initialText={request.initialText}
      defaultTemplateId={targetIsOriginalWorkspace ? request.defaultTemplateId : null}
      resumeDraftId={resume.draftId}
      onDraftIdChange={setActiveDraftId}
      globalCreation={{
        targetWorkspaceId,
        initialWorkspaceId,
        ready: resume.ready,
        loadError: creation.loadError,
        canManage: creation.permissions.canManage,
        currentActorId,
        onCreated: (program, continueCreating) => {
          void invalidateWorkTargetQueries(queryClient, {
            target: 'program',
            ownerOrganizationId: programOrgId,
          });
          completeCreateObject({
            created: program,
            initialWorkspaceId,
            targetWorkspaceId,
            sameWorkspaceCompletion: request.sameWorkspaceCompletion,
            onCreated: request.onCreated,
            invalidationKeys: [],
            invalidate: () => undefined,
            navigationEnabled: !continueCreating,
            seed: () => {
              seedProgramRecord(queryClient, programOrgId, program);
            },
            openDestination: () => {
              router.push(`/orgs/${programOrgId}/programs/${program.id}`);
            },
          });
        },
      }}
    />
  );
}
