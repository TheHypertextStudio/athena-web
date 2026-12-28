'use client';

import type { GrantOut } from '@/lib/contracts/grant';
import type { Capability as GrantCapability } from '@docket/identity-access/capabilities';
import type { GrantResourceKind as BaseGrantResourceKind } from '@docket/identity-access/grants';
import type { MemberOut } from '@docket/identity-access/member-contract';
import { EntitySelect } from '@docket/ui/components';
import { Trash2 } from '@docket/ui/icons';
import { Badge, Button, Field, Input, Select, Skeleton } from '@docket/ui/primitives';
import { useState, type JSX, type SyntheticEvent } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { api } from '@/lib/api';
import { fetchAllGrants } from '@/lib/org-collection-pages';
import { apiQueryOptions, queryKeys, unwrap, useApiListQuery, useApiMutation } from '@/lib/query';

/** Props for {@link WorkspaceGrantsSection}. */
export interface WorkspaceGrantsSectionProps {
  /** Active workspace identifier. */
  readonly orgId: string;
  /** Human members displayed in the subject picker. */
  readonly members: readonly MemberOut[];
  /** Whether the viewer holds manage capability. */
  readonly canManage: boolean;
}

type GrantEffect = GrantOut['effect'];
type GrantResourceKind = Exclude<BaseGrantResourceKind, 'initiative' | 'cycle'>;

interface GrantSubmitPayload {
  readonly subjectId: string;
  readonly resourceKind: GrantResourceKind;
  readonly resourceId: string;
  readonly capability: GrantCapability;
  readonly effect: GrantEffect;
}

interface GrantFormProps {
  readonly orgId: string;
  readonly members: readonly MemberOut[];
  readonly saving: boolean;
  readonly onSubmitGrant: (payload: GrantSubmitPayload) => void;
}

const CAPABILITY_OPTIONS: readonly { readonly value: GrantCapability; readonly label: string }[] = [
  { value: 'view', label: 'View' },
  { value: 'comment', label: 'Comment' },
  { value: 'contribute', label: 'Contribute' },
  { value: 'assign', label: 'Assign' },
  { value: 'manage', label: 'Manage' },
];

const RESOURCE_OPTIONS: readonly { readonly value: GrantResourceKind; readonly label: string }[] = [
  { value: 'organization', label: 'Workspace' },
  { value: 'team', label: 'Team' },
  { value: 'program', label: 'Program' },
  { value: 'project', label: 'Project' },
  { value: 'task', label: 'Task' },
];

interface GrantTargetFieldsProps {
  readonly resourceKind: GrantResourceKind;
  readonly resourceId: string;
  readonly orgId: string;
  readonly onKindChange: (value: GrantResourceKind) => void;
  readonly onIdChange: (value: string) => void;
}

function GrantTargetFields({
  resourceKind,
  resourceId,
  orgId,
  onKindChange,
  onIdChange,
}: GrantTargetFieldsProps): JSX.Element {
  return (
    <>
      <Field label="Scope">
        <Select
          value={resourceKind}
          onChange={(e) => {
            const next = e.target.value as GrantResourceKind;
            onKindChange(next);
            if (next === 'organization') onIdChange(orgId);
          }}
        >
          {RESOURCE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </Select>
      </Field>
      {resourceKind !== 'organization' ? (
        <Field label="Resource ID">
          <Input
            value={resourceId}
            placeholder="Target ID"
            onChange={(e) => {
              onIdChange(e.target.value);
            }}
          />
        </Field>
      ) : null}
    </>
  );
}

function GrantForm({ orgId, members, saving, onSubmitGrant }: GrantFormProps): JSX.Element {
  const [subjectId, setSubjectId] = useState(members[0]?.actorId ?? '');
  const [resourceKind, setResourceKind] = useState<GrantResourceKind>('organization');
  const [resourceId, setResourceId] = useState(orgId);
  const [capability, setCapability] = useState<GrantCapability>('view');
  const [effect, setEffect] = useState<GrantEffect>('allow');
  const resolvedSubject = subjectId !== '' ? subjectId : (members[0]?.actorId ?? '');

  function handleSubmit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    const resolvedResource = resourceKind === 'organization' ? orgId : resourceId.trim();
    if (resolvedSubject === '' || resolvedResource === '') return;
    onSubmitGrant({
      subjectId: resolvedSubject,
      resourceKind,
      resourceId: resolvedResource,
      capability,
      effect,
    });
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-3 sm:grid-cols-5 sm:items-end">
      <Field label="Person">
        <EntitySelect
          value={resolvedSubject}
          onChange={setSubjectId}
          options={members.map((member) => ({ value: member.actorId, label: member.displayName }))}
        />
      </Field>
      <Field label="Effect">
        <Select
          value={effect}
          onChange={(e) => {
            setEffect(e.target.value as GrantEffect);
          }}
        >
          <option value="allow">Allow</option>
          <option value="deny">Deny</option>
        </Select>
      </Field>
      <Field label="Capability">
        <Select
          value={capability}
          onChange={(e) => {
            setCapability(e.target.value as GrantCapability);
          }}
        >
          {CAPABILITY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </Select>
      </Field>
      <GrantTargetFields
        resourceKind={resourceKind}
        resourceId={resourceId}
        orgId={orgId}
        onKindChange={setResourceKind}
        onIdChange={setResourceId}
      />
      <div>
        <Button type="submit" variant="secondary" disabled={saving || members.length === 0}>
          {saving ? 'Saving…' : 'Save override'}
        </Button>
      </div>
    </form>
  );
}

interface GrantRowProps {
  readonly grant: GrantOut;
  readonly subjectLabel: string;
  readonly canManage: boolean;
  readonly removing: boolean;
  readonly onRemove: (grantId: string) => void;
}

function GrantRow({
  grant,
  subjectLabel,
  canManage,
  removing,
  onRemove,
}: GrantRowProps): JSX.Element {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={grant.effect === 'deny' ? 'destructive' : 'secondary'}>
          {grant.effect}
        </Badge>
        <span className="text-on-surface text-body-medium">{subjectLabel}</span>
        <span className="text-on-surface-variant text-body-medium">
          {grant.capabilities.join(', ')} on {grant.resourceKind} ({grant.resourceId})
        </span>
      </div>
      {canManage ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={`Remove override for ${subjectLabel}`}
          disabled={removing}
          onClick={() => {
            onRemove(grant.id);
          }}
        >
          <Trash2 className="size-4" aria-hidden="true" />
        </Button>
      ) : null}
    </li>
  );
}

function useWorkspaceGrants(orgId: string) {
  const key = queryKeys.grants(orgId);
  const grantsQ = useApiListQuery(
    apiQueryOptions(
      key,
      () => fetchAllGrants(api, orgId),
      'Could not load workspace access overrides.',
    ),
  );
  const upsertGrant = useApiMutation({
    mutationFn: (payload: GrantSubmitPayload) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].grants.$post({
            param: { orgId },
            json: {
              subjectKind: 'actor',
              subjectId: payload.subjectId,
              resourceKind: payload.resourceKind,
              resourceId: payload.resourceId,
              capabilities: [payload.capability],
              effect: payload.effect,
            },
          }),
        'Could not save the access override.',
      ),
    invalidateKeys: [key],
    failureTitle: 'Could not save the access override.',
  });
  const removeGrant = useApiMutation({
    mutationFn: (grantId: string) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].grants[':grantId'].$delete({
            param: { orgId, grantId },
          }),
        'Could not remove the access override.',
      ),
    invalidateKeys: [key],
    failureTitle: 'Could not remove the access override.',
  });
  return { grantsQ, upsertGrant, removeGrant };
}

/** Manage explicit allow and deny capability grants for workspace actors. */
export function WorkspaceGrantsSection({
  orgId,
  members,
  canManage,
}: WorkspaceGrantsSectionProps): JSX.Element {
  const { grantsQ, upsertGrant, removeGrant } = useWorkspaceGrants(orgId);
  const memberNames = new Map<string, string>(
    members.map((member) => [member.actorId, member.displayName]),
  );

  return (
    <section className="bg-surface-container-low flex flex-col gap-4 rounded-xl p-5">
      <div>
        <h2 className="text-title-medium text-on-surface">Access overrides</h2>
        <p className="text-on-surface-variant text-body-medium">
          Grant extra access or set explicit deny rules for individual members on specific scopes.
        </p>
      </div>
      {canManage ? (
        <GrantForm
          orgId={orgId}
          members={members}
          saving={upsertGrant.isPending}
          onSubmitGrant={(payload) => {
            upsertGrant.mutate(payload);
          }}
        />
      ) : null}
      {grantsQ.isPending ? (
        /* placeholder: explicit workspace capability grant and deny override rows. */
        <Skeleton className="h-20 w-full rounded-lg" />
      ) : grantsQ.isError ? (
        <QueryLoadFailure title="Access overrides" query={grantsQ} />
      ) : grantsQ.data.items.length === 0 ? (
        <p className="text-on-surface-variant text-body-medium">
          No explicit overrides configured.
        </p>
      ) : (
        <ul className="flex flex-col">
          {grantsQ.data.items.map((item) => (
            <GrantRow
              key={item.id}
              grant={item}
              subjectLabel={memberNames.get(item.subjectId) ?? item.subjectId}
              canManage={canManage}
              removing={removeGrant.isPending}
              onRemove={(grantId) => {
                removeGrant.mutate(grantId);
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
