'use client';

/**
 * The team page: everything one team is doing, in four sections.
 *
 * @remarks
 * Teams were the only first-class object in Docket with no destination screen. Linear does not have
 * this page either — its docs describe a team as issues, cycles, triage, labels, templates and
 * settings, which is a container and a settings bundle rather than a place. That gap is the reason
 * this exists.
 *
 * Two audiences read it, and they want the same facts. A person opening a team wants to see what it
 * is for and what it is carrying. Athena wants the same, so it can route work without guessing —
 * from the description and the capacity report, which are the team's actual state.
 *
 * `agentGuidance` is deliberately **not** surfaced here, and should not be surfaced anywhere. Asking
 * someone to hand-write house rules per team is premature optimization of a problem Athena does not
 * have: it can read the description, the roster and the capacity report, which are things people
 * maintain anyway because the team needs them. A configuration knob that only earns its keep once
 * somebody fills it in is a knob that stays empty.
 *
 * Sections with nothing in them collapse rather than rendering empty frames. That is about genuinely
 * empty sections, not about kinds of team: a committee that meets monthly has cycles and tasks like
 * anyone else, and nothing here treats it as a lesser sort of team.
 */
import { TeamId } from '@docket/identity-access/ids';
import { EmptyState, InlineBanner } from '@docket/ui/components';
import { useVocabulary } from '@docket/ui/hooks';
import { ChevronLeft, Folder } from '@docket/ui/icons';
import { LazyTabPanels, Button, Skeleton, Tabs } from '@docket/ui/primitives';
import { MediaOriginProvider } from '@/components/media/media-origin';
import Link from '@/components/docket-link';
import { QueryLoadFailure } from '@/components/feedback';
import { type JSX, useMemo, useState } from 'react';

import { EntityDocument } from '@/components/editor/entity-document';
import MentionedResources from '@/components/entity-detail/mentioned-resources';
import { EntityIconPicker } from '@/components/entity-display/entity-icon-picker';
import { useEntityDisplay } from '@/components/entity-display/use-entity-display';
import { CapacityChart } from '@/components/team-detail/capacity-chart';
import { ThroughputChart } from '@/components/team-detail/throughput-chart';
import { TeamPeopleSection } from '@/components/team-detail/team-people';
import { TeamCover } from '@/components/teams/team-cover';
import { TeamCycleSettings } from '@/components/team-detail/team-cycle-settings';
import { teamDetailTabs } from '@/components/team-detail/team-detail-tabs';
import { detailContentMeasure, EntityDetailLayout } from '@/components/views/entity-detail-layout';
import { useDetailTab } from '@/components/views/use-detail-tab';
import { api } from '@/lib/api';
import { fetchAllTeamMembers } from '@/lib/org-collection-pages';
import { useTypedRoute } from '@/lib/app-location';
import {
  apiQueryOptions,
  queryKeys,
  unwrap,
  useApiListQuery,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';
import { userErrorMessage } from '@/lib/problem';
import { useEntityMentions } from '@/lib/use-entity-mentions';
import { useOrgCapability } from '@/lib/use-org-capability';
import { useOrgMembership } from '@/lib/use-org-membership';

/** The team page's sections. */
type TabId = 'overview' | 'activity' | 'library' | 'people' | 'settings';

/** Which activity lens is showing. */
type ActivityLens = 'capacity' | 'throughput';

const TEAM_TABS = ['overview', 'activity', 'library', 'people'] as const;
const MANAGE_TEAM_TABS = [...TEAM_TABS, 'settings'] as const;

function useTeamDetailTab(canManage: boolean): ReturnType<typeof useDetailTab<TabId>> {
  return useDetailTab<TabId>(canManage ? MANAGE_TEAM_TABS : TEAM_TABS);
}

function useTeamCapabilities(orgId: string): readonly [boolean, boolean] {
  const membership = useOrgMembership(orgId);
  return [
    useOrgCapability(membership.members, membership.roles, 'contribute'),
    useOrgCapability(membership.members, membership.roles, 'manage'),
  ];
}

function teamSettingsContent(
  tab: TabId,
  canManage: boolean,
  orgId: string,
  team: Parameters<typeof TeamCycleSettings>[0]['team'],
): JSX.Element | null {
  return tab === 'settings' && canManage ? <TeamCycleSettings orgId={orgId} team={team} /> : null;
}

function useTeamActivityQuery(orgId: string, teamId: string) {
  return useApiQuery(
    apiQueryOptions(
      queryKeys.teamActivity(orgId, teamId),
      () => api.v1.orgs[':orgId'].teams[':teamId'].activity.$get({ param: { orgId, teamId } }),
      'Could not load this team’s activity.',
    ),
  );
}

interface TeamDisplayErrorProps {
  readonly error: unknown;
}

function TeamDisplayError({ error }: TeamDisplayErrorProps): JSX.Element | null {
  return error ? (
    <InlineBanner
      tone="critical"
      density="compact"
      title={userErrorMessage(error, 'Could not customize this team.')}
    />
  ) : null;
}

function useTeamDetailData(orgId: string, teamId: string) {
  const teamQ = useApiQuery(
    apiQueryOptions(
      queryKeys.team(orgId, teamId),
      () => api.v1.orgs[':orgId'].teams[':teamId'].$get({ param: { orgId, teamId } }),
      'Could not load this team.',
    ),
  );
  const entityDisplay = useEntityDisplay({
    organizationId: orgId,
    subjectType: 'team',
    subjectId: teamId,
    errorMessage: 'Could not customize this team.',
    enabled: teamQ.data !== undefined,
  });
  const membersQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.teamMembers(orgId, teamId),
      () => fetchAllTeamMembers(api, orgId, teamId),
      'Could not load this team’s people.',
    ),
  );
  const activityQ = useTeamActivityQuery(orgId, teamId);
  const saveDescription = useApiMutation({
    mutationFn: (value: string | null) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].teams[':teamId'].$patch({
            param: { orgId, teamId },
            json: { description: value },
          }),
        'Could not save the description.',
      ),
    // The Library is derived from this prose, so it has to be re-read after every save or the tab
    // would keep showing what the description used to reference.
    invalidateKeys: [
      queryKeys.team(orgId, teamId),
      queryKeys.entityMentions(orgId, 'team', teamId),
    ],
  });
  const mentions = useEntityMentions(orgId, {
    subjectType: 'team',
    subjectId: TeamId.parse(teamId),
  });
  return { teamQ, entityDisplay, membersQ, activityQ, saveDescription, mentions };
}

/**
 * The team detail page.
 *
 * @returns the rendered page.
 */
export default function TeamDetailClient(): JSX.Element {
  const { orgId, teamId } = useTypedRoute('/orgs/[orgId]/teams/[teamId]').params;

  const taskNounPlural = useVocabulary('task', { plural: true }).toLowerCase();

  // The entity-display PUT route is gated at `contribute`, a lower bar than the `manage`
  // capability team CRUD itself requires — mirrors how program-detail-client.tsx resolves its
  // own `canEdit` from the org-wide roster rather than a team-scoped one.
  const [canEdit, canManage] = useTeamCapabilities(orgId);
  const { tab, setTab } = useTeamDetailTab(canManage);
  const { teamQ, entityDisplay, membersQ, activityQ, saveDescription, mentions } =
    useTeamDetailData(orgId, teamId);

  const team = teamQ.data;
  const members = useMemo(() => membersQ.data?.items ?? [], [membersQ.data]);
  const display = entityDisplay.display;
  const hasProse = Boolean(team?.description);

  if (teamQ.isPending) return <TeamDetailSkeleton />;

  if (teamQ.isError || !team) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 @2xl:p-6 @4xl:p-8">
        <BackToTeams orgId={orgId} />
        <QueryLoadFailure title="This team" query={teamQ} />
      </div>
    );
  }

  const referenceCount = mentions.external.length + mentions.entities.length;

  const teamObject = { kind: 'team' as const, id: teamId, organizationId: orgId, title: team.name };
  return (
    <EntityDetailLayout
      contentMeasure={detailContentMeasure(tab)}
      object={teamObject}
      // The layout owns the banner's height so it can collapse it on scroll; the cover just fills it.
      cover={<TeamCover display={display} teamName={team.name} className="size-full" />}
      eyebrow={<BackToTeams orgId={orgId} />}
      icon={
        <EntityIconPicker
          display={display}

          workspaceId={orgId}
          entityName={team.name}
          editable={canEdit}
          pending={entityDisplay.mutation.isPending}
          size={48}
          onChange={(glyph, colorKey, customColor) => {
            entityDisplay.mutation.mutate({ glyph, colorKey, customColor });
          }}
        />
      }
      title={
        <span className="flex flex-wrap items-center gap-2">
          {team.name}
          <span className="text-on-surface-variant bg-surface-container-high text-label-medium rounded px-1.5 py-0.5 font-mono">
            {team.key}
          </span>
        </span>
      }
      {...(team.summary ? { subtitle: team.summary } : {})}
      tabs={
        <Tabs
          variant="primary"
          value={tab}
          onValueChange={(value) => {
            setTab(value as TabId);
          }}
          label="Team sections"
          items={teamDetailTabs(canManage)}
        />
      }
    >
      <LazyTabPanels values={teamDetailTabs(canManage).map((item) => item.value)} value={tab}>
        {tab === 'overview' ? (
          <section className="flex flex-col gap-6">
            <MediaOriginProvider value={`In the description of ${team.name}`}>
              <EntityDocument
                value={team.description}
                canEdit
                // A team charter is a few short sections. A contents rail beside two headings is
                // navigation for a distance nobody has to travel.
                contents={false}
                onSave={(value) => {
                  saveDescription.mutate(value);
                }}
                placeholder="What is this team for? Anything you reference here shows up in its Library."
              />
            </MediaOriginProvider>
          </section>
        ) : null}

        <TeamActivityTab tab={tab} activityQ={activityQ} />

        <TeamLibraryTab
          tab={tab}
          mentions={mentions}
          hasProse={hasProse}
          referenceCount={referenceCount}
          onWriteDescription={() => {
            setTab('overview');
          }}
        />

        <TeamPeopleTab
          tab={tab}
          orgId={orgId}
          teamId={teamId}
          canManage={canManage}
          pending={membersQ.isPending}
          members={members}
          taskNounPlural={taskNounPlural}
        />
        {teamSettingsContent(tab, canManage, orgId, team)}

        <TeamDisplayError error={entityDisplay.mutation.error} />
      </LazyTabPanels>
    </EntityDetailLayout>
  );
}

interface TeamActivityTabProps {
  readonly tab: TabId;
  readonly activityQ: ReturnType<typeof useTeamActivityQuery>;
}

function renderTeamActivityBody(
  activityQ: ReturnType<typeof useTeamActivityQuery>,
  lens: ActivityLens,
  weightByEstimate: boolean,
): JSX.Element {
  if (activityQ.isPending) {
    // placeholder: the team's open work by state, and its 30-day open/completed trend.
    return <Skeleton aria-hidden="true" className="h-40 w-full rounded-xl" />;
  }
  if (activityQ.isError) {
    return <QueryLoadFailure size="panel" title="Team activity" query={activityQ} />;
  }
  if (lens === 'capacity') {
    return <CapacityChart capacity={activityQ.data.capacity} weightByEstimate={weightByEstimate} />;
  }
  return (
    <ThroughputChart
      throughput={activityQ.data.throughput}
      windowDays={activityQ.data.windowDays}
    />
  );
}

function TeamActivityTab({ tab, activityQ }: TeamActivityTabProps): JSX.Element | null {
  const [lens, setLens] = useState<ActivityLens>('capacity');
  const [weightByEstimate, setWeightByEstimate] = useState(false);
  if (tab !== 'activity') return null;

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="bg-surface-container-low flex items-center gap-1 rounded-lg p-1">
          <LensButton
            active={lens === 'capacity'}
            onClick={() => {
              setLens('capacity');
            }}
          >
            Capacity
          </LensButton>
          <LensButton
            active={lens === 'throughput'}
            onClick={() => {
              setLens('throughput');
            }}
          >
            Throughput
          </LensButton>
        </div>
        {lens === 'capacity' ? (
          <LensButton
            active={weightByEstimate}
            onClick={() => {
              setWeightByEstimate(!weightByEstimate);
            }}
          >
            By points
          </LensButton>
        ) : null}
      </div>
      {renderTeamActivityBody(activityQ, lens, weightByEstimate)}
    </section>
  );
}

interface TeamLibraryTabProps {
  readonly tab: TabId;
  readonly mentions: ReturnType<typeof useEntityMentions>;
  readonly hasProse: boolean;
  readonly referenceCount: number;
  readonly onWriteDescription: () => void;
}

function TeamLibraryTab({
  tab,
  mentions,
  hasProse,
  referenceCount,
  onWriteDescription,
}: TeamLibraryTabProps): JSX.Element | null {
  if (tab !== 'library') return null;

  return (
    <section className="flex flex-col gap-6">
      <MentionedResources
        heading="Resources"
        mentions={mentions.external}
        pending={mentions.isPending}
        hasProse={hasProse}
      />
      <MentionedResources
        heading="Work referenced here"
        mentions={mentions.entities}
        pending={mentions.isPending}
        hasProse={hasProse}
      />
      {referenceCount === 0 && !mentions.isPending ? (
        <EmptyState
          icon={Folder}
          title="Nothing in the library yet"
          body="Mention a document or a project in the team description and it appears here — nobody has to attach it separately."
          cta={{
            label: 'Write the description',
            onClick: onWriteDescription,
          }}
        />
      ) : null}
    </section>
  );
}

interface TeamPeopleTabProps {
  readonly tab: TabId;
  readonly orgId: string;
  readonly teamId: string;
  readonly canManage: boolean;
  readonly pending: boolean;
  readonly members: React.ComponentProps<typeof TeamPeopleSection>['members'];
  readonly taskNounPlural: string;
}

function TeamPeopleTab({
  tab,
  orgId,
  teamId,
  canManage,
  pending,
  members,
  taskNounPlural,
}: TeamPeopleTabProps): JSX.Element | null {
  if (tab !== 'people') return null;
  return (
    <section className="flex flex-col gap-4">
      <TeamPeopleSection
        orgId={orgId}
        teamId={teamId}
        canManage={canManage}
        pending={pending}
        members={members}
        taskNounPlural={taskNounPlural}
      />
    </section>
  );
}

/** The breadcrumb back to the hub. */
interface BackToTeamsProps {
  readonly orgId: string;
}

function BackToTeams({ orgId }: BackToTeamsProps): JSX.Element {
  return (
    <Link
      href={`/orgs/${orgId}/teams`}
      className="text-on-surface-variant hover:text-on-surface focus-visible:ring-ring text-label-medium inline-flex w-fit items-center gap-1 rounded outline-none focus-visible:ring-2"
    >
      <ChevronLeft aria-hidden="true" className="size-3.5" />
      Teams
    </Link>
  );
}

/** One segmented-control button in the activity lens switcher. */
interface LensButtonProps {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}

function LensButton({ active, onClick, children }: LensButtonProps): JSX.Element {
  return (
    <Button
      type="button"
      variant={active ? 'secondary' : 'ghost'}
      size="sm"
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/** The page's loading state. */
function TeamDetailSkeleton(): JSX.Element {
  // placeholder: the team's identity, its tagline, and the counts behind each section tab.
  return (
    <div
      aria-hidden="true"
      className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 @2xl:p-6 @4xl:p-8"
    >
      <Skeleton className="h-4 w-16 rounded" />
      <Skeleton className="size-10 rounded-full" />
      <Skeleton className="h-8 w-64 rounded" />
      <Skeleton className="h-4 w-96 rounded" />
      <Skeleton className="h-9 w-full rounded" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  );
}
