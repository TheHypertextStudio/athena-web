'use client';

/**
 * `settings` — confirmation dialog before converting a live-sync connector into a one-time import.
 */
import { ConfirmDestructiveDialog } from '@docket/ui/components';
import type { JSX } from 'react';

/** Props for {@link ConvertToImportDialog}. */
export interface ConvertToImportDialogProps {
  /** Provider display name when open, or `null` when closed. */
  readonly providerName: string | null;
  /** Optional account label identifying which connected account will be converted. */
  readonly accountLabel?: string | null | undefined;
  /** Whether conversion is currently in flight. */
  readonly pending?: boolean;
  /** Confirm converting the live-sync connection to a one-time import. */
  readonly onConfirm: () => void;
  /** Dismiss without changing the existing live-sync connection. */
  readonly onCancel: () => void;
}

/** Confirm switching an ongoing mirror connection to a one-time import with write-back off. */
export function ConvertToImportDialog({
  providerName,
  accountLabel,
  pending = false,
  onConfirm,
  onCancel,
}: ConvertToImportDialogProps): JSX.Element {
  const target = accountLabel ? `${providerName ?? ''} (${accountLabel})` : (providerName ?? '');
  return (
    <ConfirmDestructiveDialog
      open={providerName !== null}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
      title={`Convert ${target} to one-time import?`}
      description="This stops ongoing live sync and disables write-back. Existing imported tasks stay in Docket."
      confirmLabel="Convert to import"
      pending={pending}
      onConfirm={onConfirm}
    />
  );
}
