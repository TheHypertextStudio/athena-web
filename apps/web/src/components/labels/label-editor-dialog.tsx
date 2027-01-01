'use client';

/**
 * Create or edit one label.
 *
 * @remarks
 * The interesting behaviour here is what happens when a rename collides. The obvious answer is a
 * "that name is taken" error, but that leaves the user exactly where they started — usually
 * staring at two labels that mean the same thing because an import created one of them. So a
 * collision offers a **merge** instead: every task, project, initiative, program, and library
 * resource carrying this label moves to the other one, and this label dissolves.
 *
 * Merging is destructive and irreversible, so it is a second, explicit confirmation rather than
 * something the Save button quietly does.
 */
import type { LabelColorKey, LabelCreate, LabelOut } from '@docket/work/label-contract';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
} from '@docket/ui/primitives';
import { LabelChip } from '@docket/ui/components';
import { type JSX, type RefObject, useEffect, useRef, useState } from 'react';

import { LabelColorPicker } from './label-color-picker';
import { findNameCollision, useCreateLabel, useMergeLabel, useUpdateLabel } from './queries';

/** Props for {@link LabelEditorDialog}. */
export interface LabelEditorDialogProps {
  /** The active organization. */
  orgId: string;
  /** The label being edited, or null to create a new one. */
  label: LabelOut | null;
  /** Every label in the org, for collision detection. */
  labels: readonly LabelOut[];
  /** Group to create into, when the dialog was opened from a group's "Add label". */
  groupId?: string | null;
  /** Whether the dialog is open. */
  open: boolean;
  /** Report an open-state change. */
  onOpenChange: (open: boolean) => void;
}

/** The name field's ref, and the Back action that leaves the merge offer for the edit form. */
interface BackFromMerge {
  readonly nameRef: RefObject<HTMLInputElement | null>;
  readonly backToEdit: () => void;
}

/**
 * Leave the merge offer and put focus back in the name field.
 *
 * @remarks
 * The dialog places focus only when it opens. Going Back from the merge offer unmounts the Back
 * button, so the name the person is about to change takes focus instead of the page body.
 *
 * @param mergeTarget - The label the merge offer names, or null on the edit form.
 * @param setMergeTarget - Sets the merge offer's target.
 * @returns The ref for the name field and the Back action.
 */
function useBackFromMerge(
  mergeTarget: LabelOut | null,
  setMergeTarget: (target: LabelOut | null) => void,
): BackFromMerge {
  const nameRef = useRef<HTMLInputElement>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (mergeTarget !== null || !returning.current) return;
    returning.current = false;
    nameRef.current?.focus();
  }, [mergeTarget]);
  const backToEdit = (): void => {
    returning.current = true;
    setMergeTarget(null);
  };
  return { nameRef, backToEdit };
}

/**
 * The create/edit label dialog.
 *
 * @param props - The {@link LabelEditorDialogProps}.
 * @returns The rendered dialog.
 */
export function LabelEditorDialog({
  orgId,
  label,
  labels,
  groupId = null,
  open,
  onOpenChange,
}: LabelEditorDialogProps): JSX.Element {
  const create = useCreateLabel(orgId);
  const update = useUpdateLabel(orgId);
  const merge = useMergeLabel(orgId);

  const [name, setName] = useState('');
  const [color, setColor] = useState<LabelColorKey>('blue');
  // Validation of the name control alone; a refused save is presented by the mutation itself.
  const [nameError, setNameError] = useState<string | undefined>();
  const [mergeTarget, setMergeTarget] = useState<LabelOut | null>(null);
  const { nameRef, backToEdit } = useBackFromMerge(mergeTarget, setMergeTarget);

  // Reset when the dialog opens onto a different label, so a previous edit never bleeds into
  // the next one.
  useEffect(() => {
    if (!open) return;
    setName(label?.name ?? '');
    setColor((label?.color as LabelColorKey | undefined) ?? 'blue');
    setNameError(undefined);
    setMergeTarget(null);
  }, [open, label]);

  const trimmed = name.trim();
  const pending = create.isPending || update.isPending || merge.isPending;

  function close(): void {
    onOpenChange(false);
  }

  function submit(): void {
    setNameError(undefined);
    if (trimmed.length === 0) {
      setNameError('Give the label a name.');
      return;
    }

    const collision = findNameCollision(labels, trimmed, label?.id);
    if (collision) {
      // Editing an existing label into an existing name is a merge offer; creating a duplicate
      // outright is just a mistake to point out.
      if (label) {
        setMergeTarget(collision);
        return;
      }
      setNameError(`“${collision.name}” already exists.`);
      return;
    }

    if (label) {
      update.mutate({ id: label.id, name: trimmed, color }, { onSuccess: close });
      return;
    }

    create.mutate(
      { name: trimmed, color, ...(groupId ? { groupId: groupId as LabelCreate['groupId'] } : {}) },
      { onSuccess: close },
    );
  }

  function confirmMerge(): void {
    if (!label || !mergeTarget) return;
    merge.mutate({ id: label.id, intoId: mergeTarget.id }, { onSuccess: close });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent presentation={{ kind: 'centered', size: 'compact' }}>
        {mergeTarget ? (
          <>
            <DialogHeader>
              <DialogTitle>Merge into “{mergeTarget.name}”?</DialogTitle>
              <DialogDescription>
                {label?.usageCount
                  ? `${label.usageCount} ${label.usageCount === 1 ? 'item' : 'items'} will move to “${mergeTarget.name}”, and “${label.name}” will be deleted. This cannot be undone.`
                  : `“${label?.name}” will be deleted. This cannot be undone.`}
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              <div className="flex items-center gap-2">
                <LabelChip name={label?.name ?? ''} color={label?.color} />
                <span aria-hidden="true" className="text-on-surface-variant">
                  →
                </span>
                <LabelChip name={mergeTarget.name} color={mergeTarget.color} />
              </div>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={backToEdit} disabled={pending}>
                Back
              </Button>
              <Button type="button" onClick={confirmMerge} disabled={pending}>
                {merge.isPending ? 'Merging…' : 'Merge labels'}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{label ? 'Edit label' : 'New label'}</DialogTitle>
              <DialogDescription>
                {label
                  ? 'Renaming changes it everywhere it is used.'
                  : 'Labels are available across the whole workspace.'}
              </DialogDescription>
            </DialogHeader>

            <DialogBody className="flex flex-col gap-4">
              <Field label="Name" {...(nameError === undefined ? {} : { error: nameError })}>
                <Input
                  ref={nameRef}
                  value={name}
                  aria-invalid={nameError !== undefined}
                  onChange={(event) => {
                    setName(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      submit();
                    }
                  }}
                  placeholder="e.g. needs-review"
                />
              </Field>

              <Field label="Color">
                <LabelColorPicker value={color} onChange={setColor} />
              </Field>

              <div className="flex items-center gap-2">
                <span className="text-on-surface-variant text-label-large">Preview</span>
                <LabelChip name={trimmed || 'label'} color={color} />
              </div>
            </DialogBody>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={close} disabled={pending}>
                Cancel
              </Button>
              <Button type="button" onClick={submit} disabled={pending}>
                {pending ? 'Saving…' : label ? 'Save' : 'Create label'}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
