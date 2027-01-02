'use client';

/**
 * `settings` — turnkey passkey enrollment and post-creation management for the Security tab.
 *
 * @remarks
 * A person starts the platform passkey ceremony with one click. The server names the new passkey
 * after the provider that saved it (its AAGUID, else the registering platform), and the naming
 * dialog opens with that name so the person can keep or change it. Rows show the provider when
 * Docket can tell, else how the authenticator works. Rename and remove stay in each row's menu.
 */
import type { PasskeySummary } from '@docket/identity-access/passkey-management-contract';
import { cn } from '@docket/ui';
import { EmptyState } from '@docket/ui/components';
import { Edit, Ellipsis, Plus, Shield, Trash2 } from '@docket/ui/icons';
import {
  Button,
  DecorativeIcon,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Skeleton,
} from '@docket/ui/primitives';
import type { DefaultError, UseMutationResult } from '@tanstack/react-query';
import { type JSX, useState } from 'react';

import { ROW_BASE, ROW_INTERACTIVE } from '@/components/settings/setting-row';
import { api } from '@/lib/api';
import { passkey } from '@/lib/auth-client';
import { formatCalendarDate } from '@/lib/format-date';
import { apiQueryOptions, queryKeys, unwrap, useApiMutation, useApiQuery } from '@/lib/query';
import { toUserFacingError } from '@/lib/problem';
import { QueryLoadFailure } from '@/components/feedback';
import { SETTINGS_NODES } from './settings-capabilities';
import { passkeyPresentation } from './passkey-presentation';
import { passkeyLabel, RenamePasskeyDialog } from './rename-passkey-dialog';
import { SettingsGroup } from './settings-group';

/** Prefix a wire date with its meaning; this year's dates drop the year. */
function dateLine(prefix: string, value: string | null): string | null {
  const thisYear = value?.startsWith(String(new Date().getFullYear())) ?? false;
  const formatted = formatCalendarDate(
    value,
    thisYear ? { month: 'short', day: 'numeric' } : undefined,
  );
  return formatted ? `${prefix} ${formatted}` : null;
}

/** What the notice says when enrollment fails without a more specific reason. */
const ADD_FAILED = 'Could not add the passkey.';

/** The passkey a list holds that an earlier list did not: the one just created. */
function newestAddition(
  before: readonly PasskeySummary[],
  after: readonly PasskeySummary[],
): PasskeySummary | null {
  const known = new Set(before.map((record) => record.id));
  return after.find((record) => !known.has(record.id)) ?? null;
}

/** The passkey enrollment ceremony; resolves to the new passkey so it can be named. */
function usePasskeyEnrollment(
  current: readonly PasskeySummary[],
  onCreated: (record: PasskeySummary) => void,
): UseMutationResult<PasskeySummary | null, DefaultError, void> {
  return useApiMutation({
    mutationFn: async (): Promise<PasskeySummary | null> => {
      const result = await passkey.addPasskey();
      if (result.error) throw toUserFacingError(result.error, ADD_FAILED);
      const fresh = await unwrap(
        () => api.v1.me.passkeys.$get({ query: {} }),
        'Could not load your passkeys.',
      );
      return newestAddition(current, fresh.items);
    },
    invalidateKeys: [queryKeys.passkeys()],
    failureTitle: ADD_FAILED,
    onSuccess: (created) => {
      if (created) onCreated(created);
    },
  });
}

/** Props for {@link PasskeyNamingDialog}. */
interface PasskeyNamingDialogProps {
  readonly renaming: PasskeySummary | null;
  readonly naming: PasskeySummary | null;
  readonly onClose: () => void;
}

/** The name dialog for a row's Rename, or for the passkey just created. */
function PasskeyNamingDialog({
  renaming,
  naming,
  onClose,
}: PasskeyNamingDialogProps): JSX.Element | null {
  const record = renaming ?? naming;
  if (!record) return null;
  return (
    <RenamePasskeyDialog
      key={record.id}
      record={record}
      isNew={renaming === null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onRenamed={onClose}
    />
  );
}

/** The Security-tab card that lists and manages the user's passkeys. */
export function PasskeysSection(): JSX.Element {
  const listQ = useApiQuery(
    apiQueryOptions(
      queryKeys.passkeys(),
      () => api.v1.me.passkeys.$get({ query: {} }),
      'Could not load your passkeys.',
    ),
  );
  const [removing, setRemoving] = useState<PasskeySummary | null>(null);
  const [renaming, setRenaming] = useState<PasskeySummary | null>(null);
  const [naming, setNaming] = useState<PasskeySummary | null>(null);
  const add = usePasskeyEnrollment(listQ.data?.items ?? [], setNaming);

  if (listQ.isPending) {
    // placeholder: the passkeys enrolled on this account, and when each was last used.
    return <Skeleton className="h-40 w-full rounded-xl" />;
  }
  if (listQ.isError) {
    return <QueryLoadFailure size="panel" title="Passkeys" query={listQ} />;
  }

  const passkeys = listQ.data.items;
  const addLabel = add.isPending ? 'Waiting for your device…' : 'Add passkey';
  const startEnrollment = (): void => {
    if (!add.isPending) add.mutate(undefined);
  };
  const closeNaming = (): void => {
    setRenaming(null);
    setNaming(null);
  };

  return (
    <section className="flex flex-col gap-3" aria-label="Passkeys">
      <SettingsGroup
        capability={SETTINGS_NODES.securityPasskeys}
        body="rows"
        action={
          passkeys.length > 0 ? (
            <Button
              type="button"
              variant="secondary"
              disabled={add.isPending}
              onClick={startEnrollment}
            >
              <Plus aria-hidden="true" />
              {addLabel}
            </Button>
          ) : undefined
        }
      >
        {passkeys.length === 0 ? (
          <EmptyState
            icon={Shield}
            title="No passkeys yet"
            body="A passkey is how you sign in — your fingerprint, face, or a security key. Add one for each device you use."
            frame="none"
            cta={{ label: addLabel, onClick: startEnrollment }}
          />
        ) : (
          <ul>
            {passkeys.map((record) => (
              <PasskeyRow
                key={record.id}
                record={record}
                onRename={() => {
                  setRenaming(record);
                }}
                onRemove={() => {
                  setRemoving(record);
                }}
              />
            ))}
          </ul>
        )}
      </SettingsGroup>

      <PasskeyNamingDialog renaming={renaming} naming={naming} onClose={closeNaming} />

      <RemovePasskeyDialog
        record={removing}
        isLast={passkeys.length === 1}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      />
    </section>
  );
}

/** Props for one passkey row. */
interface PasskeyRowProps {
  readonly record: PasskeySummary;
  readonly onRename: () => void;
  readonly onRemove: () => void;
}

/** Render one readable passkey row with kind-specific presentation and overflow actions. */
function PasskeyRow({ record, onRename, onRemove }: PasskeyRowProps): JSX.Element {
  const presentation = passkeyPresentation(record);
  const label = passkeyLabel(record);

  return (
    <li className={cn(ROW_BASE, ROW_INTERACTIVE)}>
      <DecorativeIcon icon={presentation.icon} className={cn('shrink-0', presentation.tone)} />
      <div className="min-w-0 flex-1">
        <p className="text-on-surface text-title-medium truncate">{label}</p>
        <p className="text-on-surface-variant text-body-medium">
          {[
            presentation.label,
            record.lastUsedAt
              ? dateLine('Used', record.lastUsedAt)
              : dateLine('Added', record.createdAt),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" iconOnly aria-label={`Actions for ${label}`}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onRename}>
            <Edit />
            Rename
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onSelect={onRemove}>
            <Trash2 />
            Remove
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/** Props for the passkey removal confirmation. */
interface RemovePasskeyDialogProps {
  readonly record: PasskeySummary | null;
  readonly isLast: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** Confirm passkey removal and warn when the selected credential is the account's last passkey. */
function RemovePasskeyDialog({
  record,
  isLast,
  onOpenChange,
}: RemovePasskeyDialogProps): JSX.Element {
  const remove = useApiMutation({
    mutationFn: (id: string) =>
      unwrap(
        () => api.v1.me.passkeys[':id'].$delete({ param: { id } }),
        'Could not remove the passkey.',
      ),
    invalidateKeys: [queryKeys.passkeys()],
    failureTitle: 'Could not remove the passkey.',
    onSuccess: () => {
      onOpenChange(false);
    },
  });

  return (
    <Dialog
      open={record !== null}
      onOpenChange={(open) => {
        if (!open) remove.reset();
        onOpenChange(open);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove passkey?</DialogTitle>
          <DialogDescription>
            {isLast
              ? 'This is your only passkey. Remove this passkey and you can only get back in with a recovery code or a linked sign-in provider — add another passkey first if you can.'
              : 'This passkey will no longer be able to sign in to your account. You can add the passkey again later.'}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={remove.isPending}
            onClick={() => {
              if (record) remove.mutate(record.id);
            }}
          >
            {remove.isPending ? 'Removing…' : 'Remove passkey'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
