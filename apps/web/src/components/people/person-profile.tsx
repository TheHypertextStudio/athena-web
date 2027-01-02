'use client';

import type { SourcePersonReferenceOut } from '@docket/connections/integration-contract';
import { SourcePersonControl } from './source-person-control';
import { PersonConsolidationControl } from './person-consolidation-control';
import { PersonDetails } from './person-details';
import { CopyableHandle } from './person-handle';
import { PersonDuplicateSuggestions } from './person-duplicate-suggestions';

/**
 * A person's workspace profile — who they are and what they are carrying.
 *
 * @remarks
 * Every human Actor in a workspace has one of these, and every one of them resolves. That is the
 * requirement: a roster row must never lead to a 404 or a shrug, whether the person behind it
 * signs in or not.
 *
 * The profile answers three questions, in the order someone actually asks them: who is this, what
 * do they do here (their role), and what are they on the hook for (assigned tasks, projects they
 * lead, initiatives they own). It reports nothing about accounts, sign-in, or invitations —
 * there is no field in the payload to report and no line of copy that would land differently for
 * a volunteer than for staff.
 *
 * The name is editable in place for anyone with `manage`, because for someone without an account
 * this workspace is the only place their name exists — an uneditable name would be exactly the
 * kind of "functional for members, read-only for everyone else" divergence that makes a person
 * feel like a record rather than a participant.
 *
 * @see {@link file://../../../../../docs/engineering/specs/people.md}
 */
import { ActorAvatar } from '@docket/ui/components';
import { useFocusOnMount } from '@docket/ui/hooks';
import { FolderKanban, ListChecks, Target } from '@docket/ui/icons';
import { Badge, Button, Input, Skeleton, Text } from '@docket/ui/primitives';
import { failureMessage } from '@/lib/failure-presentation';
import Link from '@/components/docket-link';
import { type JSX, type ReactNode, useEffect, useState } from 'react';

import { useApiQuery } from '@/lib/query';

import { type PersonProfile, personProfileQuery, useRenamePerson } from './people-queries';

/** Props for {@link PersonProfileView}. */
export interface PersonProfileViewProps {
  /** The workspace the person belongs to. */
  readonly orgId: string;
  /** The person's Actor id. */
  readonly actorId: string;
  /** Whether the caller may edit this workspace's people. */
  readonly canManage: boolean;
}

/** A titled group of work the person is responsible for. */
function WorkSection({
  icon,
  title,
  emptyCopy,
  children,
  count,
}: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly emptyCopy: string;
  readonly children: ReactNode;
  readonly count: number;
}): JSX.Element {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="text-on-surface-variant [&>svg]:size-4">
          {icon}
        </span>
        <Text as="h2" token="title-small">
          {title}
        </Text>
        <Text as="span" token="label-medium" tone="muted" numeric>
          {count}
        </Text>
      </div>
      {count === 0 ? (
        <Text as="p" token="body-medium" tone="muted">
          {emptyCopy}
        </Text>
      ) : (
        <ul className="bg-surface-container-low flex flex-col gap-1 overflow-hidden rounded-xl">
          {children}
        </ul>
      )}
    </section>
  );
}

/** One linked line of work inside a {@link WorkSection}. */
function WorkRow({
  href,
  label,
  trailing,
}: {
  readonly href: string;
  readonly label: string;
  readonly trailing?: ReactNode;
}): JSX.Element {
  return (
    <li className="hover:bg-surface-container-high flex min-h-11 items-center gap-3 px-4 py-2 transition-colors">
      <Link
        href={href}
        className="focus-visible:ring-ring min-w-0 flex-1 rounded-md outline-none focus-visible:ring-2"
      >
        <Text as="span" token="body-medium" truncate>
          {label}
        </Text>
      </Link>
      {trailing}
    </li>
  );
}

function profileActionActorId(
  profile: { readonly actorId: string } | undefined,
  routeActorId: string,
): string {
  return profile?.actorId ?? routeActorId;
}

/** Props for {@link PersonNameForm}. */
interface PersonNameFormProps {
  readonly draftName: string;
  readonly pending: boolean;
  readonly onDraftChange: (next: string) => void;
  readonly onSave: (next: string) => void;
  readonly onCancel: () => void;
}

/** The inline rename form that replaces the person's name when Rename is pressed. */
function PersonNameForm({
  draftName,
  pending,
  onDraftChange,
  onSave,
  onCancel,
}: PersonNameFormProps): JSX.Element {
  const nameFieldRef = useFocusOnMount<HTMLInputElement>();
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(draftName);
      }}
    >
      <Input
        ref={nameFieldRef}
        aria-label="Name"
        controlSize="lg"
        value={draftName}
        maxLength={120}
        disabled={pending}
        onChange={(event) => {
          onDraftChange(event.target.value);
        }}
      />
      <Button type="submit" controlSize="lg" disabled={draftName.trim().length === 0 || pending}>
        {pending ? 'Saving…' : 'Save'}
      </Button>
      <Button type="button" variant="ghost" controlSize="lg" disabled={pending} onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}

/**
 * The person profile surface.
 *
 * @param props - The {@link PersonProfileViewProps}.
 * @returns the rendered profile.
 */
export function PersonProfileView({
  orgId,
  actorId,
  canManage,
}: PersonProfileViewProps): JSX.Element {
  const profileQ = useApiQuery(personProfileQuery(orgId, actorId));
  const rename = useRenamePerson(orgId, profileActionActorId(profileQ.data, actorId));
  const [draftName, setDraftName] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);

  const profile = profileQ.data;

  // Drop a stale draft whenever the server's name changes underneath (another editor, a refetch).
  useEffect(() => {
    setDraftName(null);
    setRenameError(null);
  }, [profile?.displayName]);

  if (profileQ.isPending) {
    // placeholder: the person's identity and their three work lists — none of it knowable before
    // the read resolves. The page frame around it is static and already painted.
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 @2xl:p-6 @4xl:p-8">
        <div className="flex items-center gap-4">
          <Skeleton className="size-14 rounded-full" />
          <Skeleton className="h-7 w-48" />
        </div>
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  }

  if (profileQ.isError || !profile) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 @2xl:p-6 @4xl:p-8">
        <Text
          as="p"
          role="alert"
          token="body-medium"
          className="bg-surface-container-low rounded-xl p-4"
        >
          {failureMessage(profileQ.error, 'We could not open this person right now.')}
        </Text>
        <Link href={`/orgs/${orgId}/people`} className="text-primary text-body-medium">
          Back to People
        </Link>
      </div>
    );
  }

  const editing = draftName !== null;

  async function saveName(next: string): Promise<void> {
    setRenameError(null);
    try {
      await rename.mutateAsync(next.trim());
      setDraftName(null);
    } catch (caught) {
      setRenameError(failureMessage(caught, 'Could not save this name.'));
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-4 @2xl:p-6 @4xl:p-8">
      <header className="flex flex-col gap-3">
        <Link href={`/orgs/${orgId}/people`} className="text-on-surface-variant text-body-medium">
          People
        </Link>
        <div className="flex items-center gap-4">
          <ActorAvatar
            kind="human"
            name={profile.displayName}
            avatarUrl={profile.avatar}
            size={56}
          />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            {editing ? (
              <PersonNameForm
                draftName={draftName}
                pending={rename.isPending}
                onDraftChange={setDraftName}
                onSave={(next) => {
                  void saveName(next);
                }}
                onCancel={() => {
                  setDraftName(null);
                  setRenameError(null);
                }}
              />
            ) : (
              <div className="flex min-w-0 items-center gap-3">
                <Text as="h1" token="headline-small" truncate>
                  {profile.displayName}
                </Text>
                {canManage ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setDraftName(profile.displayName);
                    }}
                  >
                    Rename
                  </Button>
                ) : null}
              </div>
            )}
            <PersonMeta profile={profile} />
          </div>
        </div>
        {renameError ? (
          <Text as="p" role="alert" token="body-medium" tone="error">
            {renameError}
          </Text>
        ) : null}
      </header>
      <PersonDetails orgId={orgId} profile={profile} canManage={canManage} />
      {canManage ? <PersonDuplicateSuggestions orgId={orgId} actorId={profile.actorId} /> : null}
      {canManage ? (
        <LinkedIdentities
          orgId={orgId}
          actorId={profile.actorId}
          identities={profile.linkedIdentities}
        />
      ) : null}

      <PersonWork orgId={orgId} profile={profile} />
    </div>
  );
}

/** A project or initiative as the work lists show it. */
interface NamedWork {
  readonly id: string;
  readonly name: string;
  readonly status: string;
}

/** The three lists of work a person is responsible for. */
function PersonWork({
  orgId,
  profile,
}: {
  readonly orgId: string;
  readonly profile: Pick<PersonProfile, 'assignedTasks'> & {
    readonly ledProjects: readonly NamedWork[];
    readonly ownedInitiatives: readonly NamedWork[];
  };
}): JSX.Element {
  return (
    <>
      <WorkSection
        icon={<ListChecks />}
        title="Assigned tasks"
        count={profile.assignedTasks.length}
        emptyCopy="Nothing is assigned to them right now."
      >
        {profile.assignedTasks.map((task) => (
          <WorkRow
            key={task.id}
            href={`/orgs/${orgId}/tasks/${task.id}`}
            label={task.title}
            trailing={
              <Text as="span" token="body-medium" tone="muted" className="shrink-0">
                {task.state}
              </Text>
            }
          />
        ))}
      </WorkSection>

      <WorkSection
        icon={<FolderKanban />}
        title="Projects they lead"
        count={profile.ledProjects.length}
        emptyCopy="They aren't leading a project yet."
      >
        {profile.ledProjects.map((project) => (
          <WorkRow
            key={project.id}
            href={`/orgs/${orgId}/projects/${project.id}`}
            label={project.name}
            trailing={
              <Text as="span" token="body-medium" tone="muted" className="shrink-0">
                {project.status}
              </Text>
            }
          />
        ))}
      </WorkSection>

      <WorkSection
        icon={<Target />}
        title="Initiatives they own"
        count={profile.ownedInitiatives.length}
        emptyCopy="They don't own an initiative yet."
      >
        {profile.ownedInitiatives.map((initiative) => (
          <WorkRow
            key={initiative.id}
            href={`/orgs/${orgId}/initiatives/${initiative.id}`}
            label={initiative.name}
            trailing={
              <Text as="span" token="body-medium" tone="muted" className="shrink-0">
                {initiative.status}
              </Text>
            }
          />
        ))}
      </WorkSection>
    </>
  );
}

function LinkedIdentities({
  orgId,
  actorId,
  identities,
}: {
  orgId: string;
  actorId: string;
  identities: readonly Omit<SourcePersonReferenceOut, 'id' | 'field'>[];
}): JSX.Element {
  return (
    <section className="flex flex-col gap-3" aria-label="Linked identities">
      <Text as="h2" token="title-small">
        Linked identities
      </Text>
      {identities.length ? (
        identities.map((identity) => (
          <div key={identity.externalActorId} className="flex min-w-0 flex-col gap-1">
            <SourcePersonControl
              orgId={orgId}
              source={{ ...identity, id: identity.externalActorId, field: 'identity' }}
            />
            <Text token="body-medium" tone="muted" className="break-words">
              {identity.provider} · {identity.externalId}
            </Text>
          </div>
        ))
      ) : (
        <Text token="body-medium" tone="muted">
          No linked identities.
        </Text>
      )}
      <PersonConsolidationControl orgId={orgId} actorId={actorId} />
    </section>
  );
}

function PersonStatus({
  roleName,
  status,
}: {
  roleName: string | null;
  status: string;
}): JSX.Element {
  return (
    <div className="flex items-center gap-2">
      {roleName ? (
        <Text as="span" token="body-medium" tone="muted">
          {roleName}
        </Text>
      ) : null}
      {status === 'suspended' ? <Badge variant="secondary">Suspended</Badge> : null}
    </div>
  );
}

/** Props for {@link PersonMeta}. */
interface PersonMetaProps {
  /** The parts of the person's profile shown under their name. */
  readonly profile: Pick<PersonProfile, 'handle' | 'roleName' | 'status'>;
}

/**
 * What follows the name: the username (pressable to copy) when the person has one, then their
 * role and status.
 */
function PersonMeta({ profile }: PersonMetaProps): JSX.Element {
  return (
    <>
      {profile.handle ? (
        <CopyableHandle handle={profile.handle} className="text-body-medium" />
      ) : null}
      <PersonStatus roleName={profile.roleName} status={profile.status} />
    </>
  );
}
