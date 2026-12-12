'use client';

/** `settings` — the passkey name dialog: shown right after creation, and from a row's Rename. */
import type { PasskeySummary } from '@docket/identity-access/passkey-management-contract';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@docket/ui/primitives';
import { type JSX, useId, useState } from 'react';

import { api } from '@/lib/api';
import { queryKeys, unwrap, useApiMutation } from '@/lib/query';

/** Return the stored label or a neutral fallback for an old unnamed passkey. */
export function passkeyLabel(record: PasskeySummary): string {
  const name = record.name?.trim();
  return name && name.length > 0 ? name : 'Passkey';
}

/** Props for {@link NameDialogFooter}. */
interface NameDialogFooterProps {
  readonly isNew: boolean;
  readonly saving: boolean;
  readonly canSave: boolean;
  readonly onCancel: () => void;
}

/** Skip (new passkey) or Cancel, then Save. */
function NameDialogFooter({
  isNew,
  saving,
  canSave,
  onCancel,
}: NameDialogFooterProps): JSX.Element {
  return (
    <DialogFooter>
      <Button type="button" variant="secondary" onClick={onCancel}>
        {isNew ? 'Skip' : 'Cancel'}
      </Button>
      <Button type="submit" disabled={saving || !canSave}>
        {saving ? 'Saving…' : 'Save'}
      </Button>
    </DialogFooter>
  );
}

/** Props for {@link RenamePasskeyDialog}. */
export interface RenamePasskeyDialogProps {
  readonly record: PasskeySummary;
  /** True right after creation: the field holds the detected default and Skip keeps it. */
  readonly isNew?: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRenamed: () => void;
}

/**
 * Name a passkey. After creation it opens with the default Docket derived from the provider that
 * saved it (such as "iCloud Keychain" or "YubiKey 5 Series with NFC"), ready to keep or change.
 */
export function RenamePasskeyDialog({
  record,
  isNew = false,
  onOpenChange,
  onRenamed,
}: RenamePasskeyDialogProps): JSX.Element {
  const nameId = useId();
  const persistedName = passkeyLabel(record);
  const [name, setName] = useState(persistedName);
  const rename = useApiMutation({
    mutationFn: (nextName: string) =>
      unwrap(
        () =>
          api.v1.me.passkeys[':id'].$patch({
            param: { id: record.id },
            json: { name: nextName },
          }),
        'Could not rename the passkey.',
      ),
    invalidateKeys: [queryKeys.passkeys()],
    failureTitle: 'Could not rename the passkey.',
    onSuccess: onRenamed,
  });
  const trimmedName = name.trim();
  const unchanged = trimmedName === persistedName;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) rename.reset();
        onOpenChange(open);
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (isNew && unchanged) onRenamed();
            else if (trimmedName && !unchanged) rename.mutate(trimmedName);
          }}
        >
          <DialogHeader>
            <DialogTitle>{isNew ? 'Name this passkey' : 'Rename passkey'}</DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-2">
            <label htmlFor={nameId} className="text-on-surface text-label-large">
              Passkey name
            </label>
            <Input
              id={nameId}
              value={name}
              autoComplete="off"
              autoFocus
              onFocus={(event) => {
                if (isNew) event.target.select();
              }}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
          </DialogBody>
          <NameDialogFooter
            isNew={isNew}
            saving={rename.isPending}
            canSave={trimmedName.length > 0 && (isNew || !unchanged)}
            onCancel={() => {
              onOpenChange(false);
            }}
          />
        </form>
      </DialogContent>
    </Dialog>
  );
}
