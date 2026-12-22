'use client';

/** `today/ask-for-context-dialog` — ask Athena or a teammate for context before deciding. */
import { EntitySelect } from '@docket/ui/components';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Textarea,
} from '@docket/ui/primitives';
import { type JSX, useMemo, useState } from 'react';

import { memberActorOptions } from '@/components/pickers/options';
import { api } from '@/lib/api';
import { useSession } from '@/lib/auth-client';
import { fetchAllMembers } from '@/lib/org-collection-pages';
import { apiQueryOptions, queryKeys, STALE, useApiListQuery } from '@/lib/query';

import type { NeedsYouActions, NeedsYouTarget } from './use-needs-you-actions';

/** The option value for the signed-in person's own Athena, which has no actor id. */
const ATHENA = 'athena';
const NOTE_LIMIT = 2000;

/** Everyone in the workspace who can be asked, Athena first. */
function useHelperOptions(organizationId: string) {
  const { data: session } = useSession();
  const members = useApiListQuery(
    apiQueryOptions(
      queryKeys.members(organizationId),
      () => fetchAllMembers(api, organizationId),
      'Could not load members.',
      { staleTime: STALE.static },
    ),
  );
  const userId = session?.user.id;
  const items = members.data?.items;
  return useMemo(
    () => [
      { value: ATHENA, label: 'Athena' },
      ...memberActorOptions(
        (items ?? []).filter((member) => member.status === 'active' && member.userId !== userId),
      ),
    ],
    [items, userId],
  );
}

/** Props for {@link AskForContextDialog}. */
export interface AskForContextDialogProps {
  readonly target: NeedsYouTarget;
  readonly organizationId: string;
  readonly actions: NeedsYouActions;
  readonly onClose: () => void;
}

/** Choose who to ask, with an optional note saying what is missing. */
export function AskForContextDialog({
  target,
  organizationId,
  actions,
  onClose,
}: AskForContextDialogProps): JSX.Element {
  const options = useHelperOptions(organizationId);
  const [helperId, setHelperId] = useState<string>(ATHENA);
  const [note, setNote] = useState('');
  const helper = options.find((option) => option.value === helperId);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (!helper) return;
            actions.ask(
              {
                ...target,
                helper: { actorId: helperId === ATHENA ? null : helperId, name: helper.label },
                note: note.trim(),
              },
              onClose,
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Ask for context</DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-4">
            <Field label="Who to ask">
              <EntitySelect value={helperId} onChange={setHelperId} options={options} />
            </Field>
            <Field label="What do you want to know? (optional)">
              <Textarea
                rows={3}
                value={note}
                maxLength={NOTE_LIMIT}
                onChange={(event) => {
                  setNote(event.target.value);
                }}
              />
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!helper || actions.asking}>
              {actions.asking ? 'Asking…' : 'Ask'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
