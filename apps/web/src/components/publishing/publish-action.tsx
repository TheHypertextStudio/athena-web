'use client';

/**
 * `publishing` — the publish control that sits beside a detail header's overflow menu.
 *
 * @remarks
 * The author asked for "an icon that is a sibling to the overflow menu", and the word *sibling*
 * is doing real work. Publishing is not a rarely-used administrative action to be buried three
 * clicks deep in a "…" menu; it is a first-class thing you do to a record, and it belongs at the
 * same level of the interface as the record's other top-level actions. So this renders as a
 * peer `<Button iconOnly>` in the same control row — never a `DropdownMenuItem`.
 *
 * Because it is a sibling, its geometry must match its siblings exactly. It takes no size of its
 * own: the enclosing `ControlGroup` (supplied by the detail header) sets the step, and `iconOnly`
 * makes the button square at that step. That is how the identical height, icon size, and hit
 * area a sibling control requires are guaranteed rather than eyeballed — there is no number here to
 * drift.
 *
 * The state it can be in is genuinely three-valued, and the icon says which: never published,
 * published, withdrawn. The dialog behind it is where the address, the live URLs, and the
 * withdraw action live, because a header has no room to explain any of that and a person about
 * to publish work to the open internet deserves to see exactly what will be reachable.
 */
import { env } from '@docket/env/web';
import { formatBytes } from '@docket/ui';
import type { PublicationResourceRef, PublicationSubjectKind } from '@docket/work/publish-contract';
import { suggestPublicSlug } from '@docket/work/publish-contract';
import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Surface,
  Text,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@docket/ui/primitives';
import { Globe } from '@docket/ui/icons';
import { useEffect, useRef, useState, type JSX } from 'react';

import { failureMessage } from '@/lib/failure-presentation';
import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';
import { useWorkResources } from '@/lib/use-work-resources';

import {
  publishingAddressPrefix,
  useWorkersPublishingMetadata,
  type PublishingRuntimeMetadata,
} from './publishing-runtime-metadata';

import {
  usePublicationState,
  usePublishMutation,
  useWithdrawMutation,
  useMoveBriefMutation,
} from './use-publishing';

/** Props for {@link PublishAction}. */
export interface PublishActionProps {
  /** The workspace the record belongs to. */
  readonly orgId: string;
  /** Which kind of record is being published. */
  readonly subjectKind: PublicationSubjectKind;
  /** The record id. */
  readonly subjectId: string;
  /** The record's title, used to propose an address. */
  readonly title: string;
  /** The workspace's word for this kind of record, e.g. "Initiative". */
  readonly noun: string;
  /** Whether the caller may publish (the `contribute` capability). */
  readonly canPublish: boolean;
}

/** The mutually exclusive publication state a newly opened dialog may render. */
export type PublicationDialogState = 'loading' | 'error' | 'published' | 'unpublished';

/**
 * Keep a deferred publication lookup from being mistaken for an unpublished document.
 *
 * @param publication - The resolved publication row, if one exists.
 * @param loading - Whether the dialog's publication lookup is still in flight.
 * @returns The single action state the dialog may render.
 */
export function publicationDialogState(
  publication: ReturnType<typeof usePublicationState>['publication'],
  status: ReturnType<typeof usePublicationState>['status'],
): PublicationDialogState {
  if (status === 'loading' || status === 'idle') return 'loading';
  if (status === 'error') return 'error';
  return publication?.published === true ? 'published' : 'unpublished';
}

/**
 * Keep cached publication data behind the loading state until this dialog opening initializes its
 * address field.
 *
 * @param lookupState - The publication read's state.
 * @param dialogGeneration - The current dialog opening identifier.
 * @param initializedGeneration - The opening whose address state has been initialized.
 * @returns The state the dialog may expose to a person.
 */
export function resolvedPublicationDialogState(
  lookupState: PublicationDialogState,
  dialogGeneration: number,
  initializedGeneration: number | null,
): PublicationDialogState {
  if (lookupState === 'error') return 'error';
  if (lookupState === 'loading' || initializedGeneration !== dialogGeneration) return 'loading';
  return lookupState;
}

/** Explain public visibility, including the figure metadata stored inside prose. */
export function publicationDialogDescription(
  state: PublicationDialogState,
  lowerNoun: string,
): string {
  if (state === 'loading') return 'Checking whether this page is already published.';
  if (state === 'error') return 'Try again before changing this page’s publication.';
  if (state === 'published') {
    return 'Anyone with the link can read this page. Inline images, video, audio, captions, credits, and license details are public. The page always shows the current record.';
  }
  return `Anyone with the link will be able to read this ${lowerNoun} as a public page. Inline images, video, audio, captions, credits, and license details become public. The page stays in step with the record automatically.`;
}

/** Compare two included-resource opt-in lists ignoring array order. */
export function includedResourceKeysEqual(
  left: readonly PublicationResourceRef[],
  right: readonly PublicationResourceRef[],
): boolean {
  const serialize = (refs: readonly PublicationResourceRef[]): string[] =>
    [...new Set(refs.map((ref) => `${ref.kind}:${ref.id}`))].sort();
  const a = serialize(left);
  const b = serialize(right);
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** Toggle one attachment reference inside the selected public-brief resources list. */
export function toggleIncludedResource(
  current: readonly PublicationResourceRef[],
  target: PublicationResourceRef,
  included: boolean,
): PublicationResourceRef[] {
  const key = `${target.kind}:${target.id}`;
  const without = current.filter((ref) => `${ref.kind}:${ref.id}` !== key);
  return included ? [...without, target] : without;
}

/**
 * The publish icon button and its dialog.
 *
 * @param props - The {@link PublishActionProps}.
 * @returns The control, or `null` when the caller cannot publish.
 */
function PublishActionContent({
  orgId,
  subjectKind,
  subjectId,
  title,
  noun,
  canPublish,
  metadata,
}: PublishActionProps & { readonly metadata: PublishingRuntimeMetadata }): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const [dialogGeneration, setDialogGeneration] = useState(0);
  const initializedGeneration = useRef<number | null>(null);
  const [initializedDialogGeneration, setInitializedDialogGeneration] = useState<number | null>(
    null,
  );
  const {
    publication,
    status: publicationStatus,
    retry: retryPublicationState,
  } = usePublicationState(orgId, subjectKind, subjectId, open);
  const orgQ = useApiQuery(
    apiQueryOptions(
      queryKeys.organization(orgId),
      () => api.v1.orgs[':orgId'].$get({ param: { orgId } }),
      'Could not load the workspace.',
      { enabled: open },
    ),
  );
  const publish = usePublishMutation(orgId);
  const withdraw = useWithdrawMutation(orgId);
  const move = useMoveBriefMutation(orgId);
  const [slug, setSlug] = useState('');
  const [includedResources, setIncludedResources] = useState<PublicationResourceRef[]>([]);

  useEffect(() => {
    if (
      !open ||
      publicationStatus !== 'ready' ||
      initializedGeneration.current === dialogGeneration
    )
      return;
    setSlug(publication?.slug ?? suggestPublicSlug(title));
    setIncludedResources(publication?.includedResources ?? []);
    initializedGeneration.current = dialogGeneration;
    setInitializedDialogGeneration(dialogGeneration);
  }, [
    dialogGeneration,
    open,
    publication?.includedResources,
    publication?.slug,
    publicationStatus,
    title,
  ]);

  if (!canPublish) return null;

  const dialogState = resolvedPublicationDialogState(
    publicationDialogState(publication, publicationStatus),
    dialogGeneration,
    initializedDialogGeneration,
  );
  const live = dialogState === 'published' ? publication : null;
  const published = dialogState === 'published';
  const resourcesDirty =
    live !== null && !includedResourceKeysEqual(includedResources, live.includedResources);
  const lower = noun.toLowerCase();
  const label = published ? `Published to the web — manage` : `Publish this ${lower} to the web`;
  const pending = publish.isPending || withdraw.isPending || move.isPending;
  const error = publish.error ?? withdraw.error ?? move.error;
  const prefix = publishingAddressPrefix(metadata.briefHost, orgQ.data?.slug);

  const openDialog = (): void => {
    publish.reset();
    withdraw.reset();
    move.reset();
    setDialogGeneration((generation) => generation + 1);
    setOpen(true);
  };

  const handleToggleResource = (target: PublicationResourceRef, next: boolean): void => {
    setIncludedResources((current) => toggleIncludedResource(current, target, next));
  };

  return (
    <>
      <PublishTriggerButton label={label} published={published} onClick={openDialog} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{publishDialogTitle(dialogState, published, lower)}</DialogTitle>
            <DialogDescription>
              {publicationDialogDescription(dialogState, lower)}
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="flex flex-col gap-4">
            <Field
              label="Address"
              description="Lowercase letters, numbers, and hyphens. This is the last part of the link."
              {...(error ? { error: failureMessage(error, 'Could not save this address.') } : {})}
            >
              <Input
                controlSize="lg"
                value={slug}
                spellCheck={false}
                autoComplete="off"
                disabled={dialogState === 'loading' || dialogState === 'error'}
                {...(prefix === undefined ? {} : { prefix })}
                onChange={(event) => {
                  setSlug(event.target.value);
                }}
              />
              {metadata.notice}
            </Field>

            {open && (dialogState === 'published' || dialogState === 'unpublished') ? (
              <IncludedResourcesField
                orgId={orgId}
                subjectKind={subjectKind}
                subjectId={subjectId}
                selected={includedResources}
                disabled={pending}
                onToggle={handleToggleResource}
              />
            ) : null}

            <LiveUrlsSection dialogState={dialogState} live={live} />
          </DialogBody>

          <DialogFooter>
            <PublishDialogFooter
              dialogState={dialogState}
              live={live}
              slug={slug}
              pending={pending}
              resourcesDirty={resourcesDirty}
              onRetry={retryPublicationState}
              onWithdraw={() => {
                if (!live) return;
                withdraw.mutate(live.id, {
                  onSuccess: () => {
                    setOpen(false);
                  },
                });
              }}
              onSave={() => {
                if (!live) return;
                move.mutate(
                  {
                    publicationId: live.id,
                    ...(slug !== live.slug ? { slug } : {}),
                    ...(resourcesDirty ? { includedResources } : {}),
                  },
                  {
                    onSuccess: () => {
                      setOpen(false);
                    },
                  },
                );
              }}
              onPublish={() => {
                publish.mutate(
                  {
                    subjectKind,
                    subjectId,
                    slug,
                    ...(includedResources.length > 0 ? { includedResources } : {}),
                  },
                  {
                    onSuccess: () => {
                      setOpen(false);
                    },
                  },
                );
              }}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function publishDialogTitle(
  dialogState: PublicationDialogState,
  published: boolean,
  lower: string,
): string {
  if (dialogState === 'loading') return 'Loading publishing status';
  if (dialogState === 'error') return 'Could not load publishing status';
  return published ? 'Published to the web' : `Publish this ${lower}`;
}

interface PublishTriggerButtonProps {
  readonly label: string;
  readonly published: boolean;
  readonly onClick: () => void;
}

function PublishTriggerButton({
  label,
  published,
  onClick,
}: PublishTriggerButtonProps): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          iconOnly
          aria-label={label}
          data-published={published ? 'true' : 'false'}
          className={published ? 'text-primary' : undefined}
          onClick={onClick}
        >
          <Globe />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

interface LiveUrlsSectionProps {
  readonly dialogState: PublicationDialogState;
  readonly live: ReturnType<typeof usePublicationState>['publication'];
}

function LiveUrlsSection({ dialogState, live }: LiveUrlsSectionProps): JSX.Element | null {
  if (dialogState === 'loading' || dialogState === 'error' || !live) return null;
  if (live.urls.length === 0) {
    return (
      <Text as="p" token="body-medium" tone="muted">
        This page is published but not reachable yet — verify a custom domain in Settings →
        Publishing.
      </Text>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <Text as="p" token="label-large" tone="muted">
        Reachable at
      </Text>
      {live.urls.map((url) => (
        <Text as="p" token="body-medium" key={url}>
          <a className="underline underline-offset-2" href={url} target="_blank" rel="noreferrer">
            {url}
          </a>
        </Text>
      ))}
    </div>
  );
}

interface PublishDialogFooterProps {
  readonly dialogState: PublicationDialogState;
  readonly live: ReturnType<typeof usePublicationState>['publication'];
  readonly slug: string;
  readonly pending: boolean;
  readonly resourcesDirty: boolean;
  readonly onRetry: () => void;
  readonly onWithdraw: () => void;
  readonly onSave: () => void;
  readonly onPublish: () => void;
}

function PublishDialogFooter({
  dialogState,
  live,
  slug,
  pending,
  resourcesDirty,
  onRetry,
  onWithdraw,
  onSave,
  onPublish,
}: PublishDialogFooterProps): JSX.Element {
  if (dialogState === 'loading') {
    return (
      <Text as="p" token="body-medium" tone="muted">
        Loading…
      </Text>
    );
  }
  if (dialogState === 'error') {
    return (
      <Button type="button" onClick={onRetry}>
        Try again
      </Button>
    );
  }
  if (live) {
    return (
      <>
        <Button variant="ghost" disabled={pending} onClick={onWithdraw}>
          Unpublish
        </Button>
        <Button disabled={pending || (slug === live.slug && !resourcesDirty)} onClick={onSave}>
          {resourcesDirty ? 'Save changes' : 'Save address'}
        </Button>
      </>
    );
  }
  return (
    <Button disabled={pending || slug.length === 0} onClick={onPublish}>
      Publish
    </Button>
  );
}

interface IncludedResourcesFieldProps {
  readonly orgId: string;
  readonly subjectKind: PublicationSubjectKind;
  readonly subjectId: string;
  readonly selected: readonly PublicationResourceRef[];
  readonly disabled: boolean;
  readonly onToggle: (ref: PublicationResourceRef, included: boolean) => void;
}

function resourceMetaLabel(
  kind: string,
  fileName: string | null,
  byteSize: number | null,
  url: string | null,
): string {
  if (kind === 'file') {
    const ext = /\.([a-z0-9]{1,8})$/i.exec(fileName ?? '')?.[1]?.toUpperCase() ?? null;
    return [ext, byteSize === null ? null : formatBytes(byteSize)]
      .filter((part): part is string => part !== null)
      .join(' · ');
  }
  if (url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return 'Link';
    }
  }
  return 'Link';
}

function IncludedResourcesField({
  orgId,
  subjectKind,
  subjectId,
  selected,
  disabled,
  onToggle,
}: IncludedResourcesFieldProps): JSX.Element | null {
  const { resources } = useWorkResources(orgId, subjectKind, subjectId);
  const shareable = resources.filter(
    (resource) => resource.kind === 'file' || (resource.kind === 'url' && resource.url !== null),
  );
  if (shareable.length === 0) return null;
  const selectedIds = new Set(
    selected.filter((ref) => ref.kind === 'attachment').map((ref) => ref.id),
  );
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <Text as="p" token="label-large">
          Included resources
        </Text>
        <Text as="p" token="body-small" tone="muted">
          Attached files and links stay private unless you include the files and links.
        </Text>
      </div>
      <Surface
        tone="well"
        shape="small"
        className="flex max-h-44 flex-col gap-px overflow-y-auto p-1"
      >
        {shareable.map((resource) => {
          const checked = selectedIds.has(resource.id);
          const meta = resourceMetaLabel(
            resource.kind,
            resource.fileName,
            resource.byteSize,
            resource.url,
          );
          const inputId = `brief-resource-${resource.id}`;
          return (
            <label
              key={resource.id}
              htmlFor={inputId}
              className="hover:bg-surface-container-low rounded-corner-xs flex cursor-pointer items-center gap-3 px-2.5 py-2"
            >
              <Checkbox
                id={inputId}
                checked={checked}
                disabled={disabled}
                onChange={(event) => {
                  onToggle({ kind: 'attachment', id: resource.id }, event.target.checked);
                }}
              />
              <span className="text-body-medium text-on-surface min-w-0 flex-1 truncate">
                {resource.title}
              </span>
              {meta ? (
                <Text as="span" token="label-medium" tone="muted" className="shrink-0" numeric>
                  {meta}
                </Text>
              ) : null}
            </label>
          );
        })}
      </Surface>
    </div>
  );
}

/** Subscribe to default-host metadata without changing the Node hook/mounting contract. */
function WorkerPublishAction(props: PublishActionProps): JSX.Element {
  const metadata = useWorkersPublishingMetadata();
  return <PublishActionContent {...props} metadata={metadata} />;
}

/** Render the publish control with environment-local default-host metadata. */
export function PublishAction(props: PublishActionProps): JSX.Element {
  return process.env.DOCKET_RUNTIME_TARGET === 'workers' ? (
    <WorkerPublishAction {...props} />
  ) : (
    <PublishActionContent {...props} metadata={{ briefHost: env.NEXT_PUBLIC_BRIEF_HOST }} />
  );
}
