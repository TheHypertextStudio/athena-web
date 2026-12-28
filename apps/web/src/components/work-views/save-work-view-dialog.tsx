'use client';

import type { ViewScope } from '@docket/work/saved-view-contract';
import { TeamId } from '@docket/identity-access/ids';
import { EntitySelect } from '@docket/ui/components';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
} from '@docket/ui/primitives';
import { type JSX, useId, useState } from 'react';

/** Team option offered when sharing a saved view with a specific team. */
export interface SaveWorkViewTeamOption {
  readonly id: string;
  readonly name: string;
}

/** Payload submitted when creating a saved work view. */
export interface SaveWorkViewInput {
  readonly name: string;
  readonly scope: ViewScope;
  readonly teamId?: TeamId;
}

/** Props for {@link SaveWorkViewDialog}. */
export interface SaveWorkViewDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly teams: readonly SaveWorkViewTeamOption[];
  readonly saving: boolean;
  readonly onSave: (input: SaveWorkViewInput) => Promise<unknown>;
}

function SaveWorkViewFormFields({
  viewName,
  onViewNameChange,
  viewScope,
  onViewScopeChange,
  viewTeamId,
  onViewTeamIdChange,
  teams,
}: {
  readonly viewName: string;
  readonly onViewNameChange: (value: string) => void;
  readonly viewScope: ViewScope;
  readonly onViewScopeChange: (scope: ViewScope) => void;
  readonly viewTeamId: string;
  readonly onViewTeamIdChange: (teamId: string) => void;
  readonly teams: readonly SaveWorkViewTeamOption[];
}): JSX.Element {
  const fieldId = useId();
  return (
    <DialogBody className="flex flex-col gap-4">
      <label htmlFor={`${fieldId}-name`} className="text-label-large flex flex-col gap-2">
        View name
        <Input
          id={`${fieldId}-name`}
          value={viewName}
          onChange={(event) => {
            onViewNameChange(event.target.value);
          }}
        />
      </label>
      <label htmlFor={`${fieldId}-scope`} className="text-label-large flex flex-col gap-2">
        Share with
        <Select
          id={`${fieldId}-scope`}
          value={viewScope}
          onChange={(event) => {
            const scope = event.target.value as ViewScope;
            onViewScopeChange(scope);
            if (scope !== 'team') onViewTeamIdChange('');
          }}
        >
          <option value="personal">Only me</option>
          <option value="team">A team</option>
          <option value="organization">Everyone in this workspace</option>
        </Select>
      </label>
      {viewScope === 'team' ? (
        <label className="text-label-large flex flex-col gap-2">
          Team
          <EntitySelect
            value={viewTeamId}
            onChange={onViewTeamIdChange}
            placeholder="Choose a team"
            options={teams.map((team) => ({ value: team.id, label: team.name }))}
          />
        </label>
      ) : null}
    </DialogBody>
  );
}

/** Modal dialog for naming and scoping a newly saved work view. */
export function SaveWorkViewDialog({
  open,
  onOpenChange,
  teams,
  saving,
  onSave,
}: SaveWorkViewDialogProps): JSX.Element {
  const [viewName, setViewName] = useState('');
  const [viewScope, setViewScope] = useState<ViewScope>('personal');
  const [viewTeamId, setViewTeamId] = useState('');

  function reset(): void {
    setViewName('');
    setViewScope('personal');
    setViewTeamId('');
  }

  function close(): void {
    onOpenChange(false);
    reset();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        onOpenChange(nextOpen);
        if (!nextOpen) reset();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save view</DialogTitle>
        </DialogHeader>
        <SaveWorkViewFormFields
          viewName={viewName}
          onViewNameChange={setViewName}
          viewScope={viewScope}
          onViewScopeChange={setViewScope}
          viewTeamId={viewTeamId}
          onViewTeamIdChange={setViewTeamId}
          teams={teams}
        />
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={
              viewName.trim().length === 0 ||
              saving ||
              (viewScope === 'team' && viewTeamId.length === 0)
            }
            onClick={() => {
              void onSave({
                name: viewName.trim(),
                scope: viewScope,
                ...(viewScope === 'team' ? { teamId: TeamId.parse(viewTeamId) } : {}),
              })
                .then(() => {
                  close();
                })
                .catch(() => undefined);
            }}
          >
            {saving ? 'Saving…' : 'Save view'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
