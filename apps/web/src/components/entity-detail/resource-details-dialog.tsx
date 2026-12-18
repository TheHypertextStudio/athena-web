'use client';

import type { AttachmentOut, ResourceDetailsPatch } from '@docket/work/attachment-contract';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Text,
} from '@docket/ui/primitives';
import { useState, type JSX } from 'react';
import { ResourceDetailsFields, type ResourceDetails } from './resource-details-fields';

/** Props for {@link ResourceDetailsDialog}. */
export interface ResourceDetailsDialogProps {
  /** The resource being edited; `null` closes the dialog. */
  readonly resource: AttachmentOut | null;
  readonly onClose: () => void;
  readonly onSave: (id: string, details: ResourceDetailsPatch) => Promise<unknown>;
}

interface DetailsFormProps {
  readonly resource: AttachmentOut;
  readonly onClose: () => void;
  readonly onSave: ResourceDetailsDialogProps['onSave'];
}

function DetailsForm({ resource, onClose, onSave }: DetailsFormProps): JSX.Element {
  const [value, setValue] = useState<ResourceDetails>({
    purpose: resource.purpose,
    note: resource.note,
  });
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        setSaving(true);
        setFailed(false);
        onSave(resource.id, { purpose: value.purpose, note: value.note.trim() }).then(
          onClose,
          () => {
            setFailed(true);
            setSaving(false);
          },
        );
      }}
    >
      <DialogBody className="grid gap-4">
        <ResourceDetailsFields value={value} onChange={setValue} disabled={saving} />
        {failed ? (
          <Text as="p" token="body-small" tone="error" role="alert">
            Could not save. Your edits are still here.
          </Text>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Edit what one resource is for in its work. */
export function ResourceDetailsDialog({
  resource,
  onClose,
  onSave,
}: ResourceDetailsDialogProps): JSX.Element {
  return (
    <Dialog
      open={resource !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        presentation={{ kind: 'centered', size: 'standard', height: 'content' }}
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{resource?.title ?? ''}</DialogTitle>
        </DialogHeader>
        {resource ? (
          <DetailsForm key={resource.id} resource={resource} onClose={onClose} onSave={onSave} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
