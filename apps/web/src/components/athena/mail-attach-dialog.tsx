'use client';

/**
 * The picker that attaches a message Athena received to a piece of Docket work.
 *
 * @remarks
 * A received message is a context object, not an email, so this dialog talks about *attaching it
 * to something* rather than about mail: pick a workspace, find the task, project, program, or initiative,
 * attach. It is the same shape as any other "link this thing to that thing" flow in the product,
 * which is the point — an Athena email lands in the ordinary attachment list on the entity, so
 * the person who opens that task later needs no idea it came from a mailbox.
 *
 * Search is workspace-scoped because Docket's search is, so the workspace choice comes first and
 * defaults to the one the message was filed into — which is right nearly always, and cheap to
 * change when it is not.
 */
import { OrganizationId } from '@docket/identity-access/ids';
import type { AthenaMailAttachBody } from '@docket/athena/athena-mail-contract';
type MailAttachmentSubject = AthenaMailAttachBody['subjectType'];
import { type SearchOut } from '../../lib/contracts/search';
import { Folder, Layers, Search as SearchIcon, TaskAlt, Target } from '@docket/ui/icons';
import {
  Button,
  ControlGroup,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Select,
  Text,
} from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import { type JSX, useEffect, useMemo, useState } from 'react';

import { api } from '@/lib/api';
import { fetchAllOrganizations } from '@/lib/org-collection-pages';
import { userErrorMessage } from '@/lib/problem';
import { apiQueryOptions, STALE, unwrap } from '@/lib/query-core';
import { queryKeys, useApiMutation, useApiQuery } from '@/lib/query';
import { useRemoteSearch } from '@/lib/use-remote-search';

import { attachMessage, mailAttachmentsKey, mailListKey, mailMessageKey } from './mail-query-defs';

/** One thing a received message can be attached to. */
interface AttachCandidate {
  readonly subjectType: MailAttachmentSubject;
  readonly subjectId: string;
  readonly title: string;
}

/** Props for {@link MailAttachDialog}. */
export interface MailAttachDialogProps {
  /** Whether the dialog is open; the host owns this state. */
  readonly open: boolean;
  /** Notify the host that the open state changed. */
  readonly onOpenChange: (open: boolean) => void;
  /** The received message being attached. */
  readonly messageId: string;
  /** The message's subject, shown so the person can see what they are attaching. */
  readonly messageTitle: string;
  /** The workspace the message was filed into — the default place to look. */
  readonly defaultOrganizationId: string;
}

function organizationsDef(open: boolean) {
  return apiQueryOptions(
    queryKeys.orgs(),
    () => fetchAllOrganizations(api),
    'Could not load your workspaces.',
    { staleTime: STALE.static, enabled: open },
  );
}

/** The search-result kinds that can host an attachment. */
const ATTACHABLE_KINDS = new Set(['task', 'project', 'program', 'initiative']);

/** Reduce a workspace search response to the entities an attachment can hang off. */
function toCandidates(result: SearchOut | undefined): readonly AttachCandidate[] {
  if (!result) return [];
  const seen = new Set<string>();
  const out: AttachCandidate[] = [];
  for (const hit of result.items) {
    if (!ATTACHABLE_KINDS.has(hit.kind)) continue;
    const route = hit.route;
    if (route.type !== 'entity') continue;
    const key = `${hit.kind}:${route.entityId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      subjectType: hit.kind as MailAttachmentSubject,
      subjectId: route.entityId,
      title: hit.title,
    });
  }
  return out;
}

/** The leading glyph for each attachable kind. */
function kindIcon(kind: MailAttachmentSubject): JSX.Element {
  if (kind === 'project') return <Folder aria-hidden="true" className="size-4" />;
  if (kind === 'program') return <Layers aria-hidden="true" className="size-4" />;
  if (kind === 'initiative') return <Target aria-hidden="true" className="size-4" />;
  return <TaskAlt aria-hidden="true" className="size-4" />;
}

/** Human label for each attachable kind. */
const KIND_LABEL: Readonly<Record<MailAttachmentSubject, string>> = {
  task: 'Task',
  project: 'Project',
  program: 'Program',
  initiative: 'Initiative',
};

/** Matches the command palette, which searches the same endpoint. */
const SEARCH_DEBOUNCE_MS = 180;

/** Below two characters a workspace search matches so much that it is noise, not a result. */
const MIN_SEARCH_CHARS = 2;

/**
 * Attach one received message to a task, project, program, or initiative.
 *
 * @param props - See {@link MailAttachDialogProps}.
 * @returns the attach dialog.
 */
export function MailAttachDialog({
  open,
  onOpenChange,
  messageId,
  messageTitle,
  defaultOrganizationId,
}: MailAttachDialogProps): JSX.Element {
  const [organizationId, setOrganizationId] = useState(defaultOrganizationId);
  const [term, setTerm] = useState('');

  useEffect(() => {
    if (open) {
      setOrganizationId(defaultOrganizationId);
      setTerm('');
    }
  }, [open, defaultOrganizationId]);

  const orgsQ = useApiQuery(organizationsDef(open));
  const workspaces = orgsQ.data?.items ?? [];

  // Debounced: this used to put the raw `term` straight into the query key, so every keystroke
  // past the second issued its own workspace search — a DB query plus permission resolution each
  // time. 180ms matches the command palette, which hits the same endpoint.
  const searchQ = useRemoteSearch<SearchOut>({
    query: term,
    debounceMs: SEARCH_DEBOUNCE_MS,
    minChars: MIN_SEARCH_CHARS,
    enabled: open && organizationId.length > 0,
    key: (settled) => ['orgs', organizationId, 'search', 'attach', settled] as const,
    fetch: (settled) =>
      api.v1.orgs[':orgId'].search.$get({
        param: { orgId: organizationId },
        query: { q: settled },
      }),
    fallbackMessage: 'Could not search this workspace.',
    options: { staleTime: STALE.volatile },
  });
  const candidates = useMemo(() => toCandidates(searchQ.data), [searchQ.data]);

  const attachM = useApiMutation({
    mutationFn: (candidate: AttachCandidate) =>
      unwrap(
        () =>
          attachMessage(messageId, {
            subjectType: candidate.subjectType,
            subjectId: candidate.subjectId,
            // The workspace id arrives here as a plain string from a <select>. Parsing it back
            // into its branded form is a real check, not a cast: a value that is not a workspace
            // id fails here instead of at the API.
            organizationId: OrganizationId.parse(organizationId),
          }),
        'Could not attach this message.',
      ),
    invalidateKeys: [mailAttachmentsKey(messageId), mailMessageKey(messageId), mailListKey],
    onSuccess: () => {
      onOpenChange(false);
    },
  });

  const attachError = attachM.error
    ? userErrorMessage(attachM.error, 'Could not attach this message.')
    : null;
  const searchError = searchQ.error;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (attachM.isPending) return;
        onOpenChange(next);
      }}
    >
      {/* An explicit presentation rather than the unmigrated fallback, which adds its own `p-6`
          on the panel on top of the slots' `px-6 py-4`. */}
      <DialogContent presentation={{ kind: 'centered', size: 'standard', height: 'content' }}>
        <DialogHeader>
          <DialogTitle>Attach to work</DialogTitle>
          <DialogDescription>
            Attach “{messageTitle}” to a task, project, program, or initiative so it shows up where
            the work happens.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="flex flex-col gap-4">
          <Field label="Workspace">
            <Select
              controlSize="lg"
              value={organizationId}
              onChange={(e) => {
                setOrganizationId(e.currentTarget.value);
              }}
            >
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label="Find the work"
            description="Type at least two characters to search this workspace."
          >
            <Input
              controlSize="lg"
              variant="filled"
              value={term}
              placeholder="Search tasks, projects, programs, initiatives"
              onChange={(e) => {
                setTerm(e.currentTarget.value);
              }}
            />
          </Field>

          <div className="flex min-h-40 flex-col gap-1">
            {searchError ? (
              <Text as="p" token="body-medium" tone="error" role="alert">
                {searchError}
              </Text>
            ) : null}
            {term.trim().length < MIN_SEARCH_CHARS ? (
              <ControlGroup controlSize="sm" className="text-on-surface-variant">
                <SearchIcon aria-hidden="true" className="size-4" />
                <Text token="body-medium" tone="muted">
                  Search to find the task or project this belongs to.
                </Text>
              </ControlGroup>
            ) : searchQ.pending ? (
              <Text token="body-medium" tone="muted">
                Searching…
              </Text>
            ) : candidates.length === 0 ? (
              <Text token="body-medium" tone="muted">
                Nothing in this workspace matched.
              </Text>
            ) : (
              candidates.map((candidate) => (
                <button
                  key={`${candidate.subjectType}:${candidate.subjectId}`}
                  type="button"
                  disabled={attachM.isPending}
                  onClick={() => {
                    attachM.mutate(candidate);
                  }}
                  className={cn(
                    'hover:bg-surface-container-high flex h-9 w-full items-center gap-2 rounded-md px-2 text-left',
                    'disabled:cursor-not-allowed disabled:opacity-60',
                  )}
                >
                  <span className="text-on-surface-variant shrink-0">
                    {kindIcon(candidate.subjectType)}
                  </span>
                  <Text token="body-medium" truncate className="min-w-0 flex-1">
                    {candidate.title}
                  </Text>
                  <Text token="label-medium" tone="muted" className="shrink-0">
                    {KIND_LABEL[candidate.subjectType]}
                  </Text>
                </button>
              ))
            )}
          </div>

          {attachError ? (
            <Text as="p" token="body-medium" tone="error" role="alert">
              {attachError}
            </Text>
          ) : null}
        </DialogBody>

        <DialogFooter>
          <Button
            variant="ghost"
            controlSize="lg"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
