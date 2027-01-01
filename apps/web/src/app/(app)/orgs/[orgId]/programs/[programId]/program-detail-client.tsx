'use client';

import { FileText, FolderKanban, Library, ListChecks, MessagesSquare } from '@docket/ui/icons';
import { TabPanel, Tabs, type TabsItem } from '@docket/ui/primitives';
import type { UpdateOut } from '@docket/work/update-contract';
import { useVocabulary } from '@docket/ui/hooks';
import { useQueryClient } from '@tanstack/react-query';

import { useAppSearchParams, useTypedRoute } from '@/lib/app-location';
import { type JSX, useEffect, useMemo, useState } from 'react';

import { ConfirmDestructiveDialog } from '@docket/ui/components';
import { MediaOriginProvider } from '@/components/media/media-origin';
import { TemplateAwareEntityDocument } from '@/components/editor/apply-description-template';
import { EditableTitle } from '@/components/editor/editable-title';
import { EditableSubtitle } from '@/components/editor/editable-subtitle';
import { EntityIconSlot } from '@/components/entity-display/entity-icon-glyph';
import { EntityIconPicker } from '@/components/entity-display/entity-icon-picker';
import { useEntityDisplay } from '@/components/entity-display/use-entity-display';
import { useCategoryOf } from '@/components/entity-display/use-work-status';
import { WorkResourcesPanel } from '@/components/entity-detail/work-resources-panel';
import { LatestUpdateSummary } from '@/components/entity-detail/latest-update-summary';
import { PartialLoadBanner, QueryLoadFailure } from '@/components/feedback';
import { PageContainer } from '@/components/views/page-layout';
import { ProgramPrintSummary } from '@/components/programs/program-print-summary';
import { ContainerDetailLoading } from '@/components/views/entity-snapshot-metadata';
import { useDetailTab } from '@/components/views/use-detail-tab';
import { WorkTypeLabel } from '@/components/templates/work-type-label';
import { DetailBackBreadcrumb } from '@/components/views/detail-back-breadcrumb';
import {
  EntityDetailLayout,
  EntityMetadataItem,
  EntityMetadataRow,
  detailContentMeasure,
} from '@/components/views/entity-detail-layout';
import { ProgramProjectsPanel } from '@/components/programs/program-projects-panel';
import { FlowSnapshot } from '@/components/programs/flow-snapshot';
import { programFlowMetrics } from '@/components/programs/flow-metrics';
import { ProgramPropertiesPanel } from '@/components/programs/properties-panel';
import {
  useProgramActorResolver,
  useProgramMemberOptions,
  useProgramTeamOptions,
} from '@/components/programs/use-program-team-options';
import { ProgramWorkView } from '@/components/programs/program-work-view';
import { ProgramHeaderActions } from '@/components/programs/program-detail-header-actions';
import { DetailUnavailable } from '@/components/entity-detail/detail-unavailable';
import { UpdatesPanel } from '@/components/entity-detail/updates-panel';
import { useDocumentTitle } from '@/components/tabs/use-document-title';
import { useRegisterTabTitle } from '@/components/tabs/use-register-tab-title';
import { api } from '@/lib/api';
import { apiQueryOptions, useApiQuery } from '@/lib/query';
import {
  aggregateLoadState,
  programDetailAggregateDef,
  terminalDetailFailure,
} from '@/lib/detail-aggregate';
import { orgMembersDef } from '@/lib/use-org-membership';
import { useProgramDeleteMutation, useProgramMutations } from '@/lib/use-program-mutations';
import { useNavigationSnapshot } from '@/lib/use-navigation-snapshot';
import {
  removeNavigationSnapshot,
  seedNavigationSnapshot,
} from '@/lib/navigation-snapshot-runtime';
import { useAppRouter } from '@/lib/interactions/navigation';
import { openProjectRecord } from '@/lib/local-first-navigation';

type TabId = 'overview' | 'projects' | 'work' | 'updates' | 'resources';
const PROGRAM_TABS = ['overview', 'projects', 'work', 'updates', 'resources'] as const;

/** ProgramDetailPage renders the authenticated program page. */
export default function ProgramDetailPage(): JSX.Element {
  const router = useAppRouter();
  const queryClient = useQueryClient();
  const { params } = useTypedRoute('/orgs/[orgId]/programs/[programId]');
  const { orgId, programId } = params;
  const navigationSnapshot = useNavigationSnapshot('program', programId);

  const programLabel = useVocabulary('program');
  const programPlural = useVocabulary('program', { plural: true });
  const refreshTitle = `Could not refresh this ${programLabel.toLowerCase()}`;
  const projectNounCased = useVocabulary('project');
  const projectPlural = useVocabulary('project', { plural: true });
  const tabItems = useMemo(() => buildProgramTabItems(projectPlural), [projectPlural]);

  const aggregateDef = programDetailAggregateDef(orgId, programId);
  const detailKey = aggregateDef.queryKey;
  const updatesKey = useMemo(() => [...detailKey, 'updates'] as const, [detailKey]);

  const searchParams = useAppSearchParams();
  const legacySchedulesTab = searchParams.get('tab') === 'schedules';
  const { tab: selectedTab, setTab } = useDetailTab<TabId>(PROGRAM_TABS);
  const tab: TabId = legacySchedulesTab ? 'projects' : selectedTab;
  useEffect(() => {
    if (legacySchedulesTab) setTab('projects');
  }, [legacySchedulesTab, setTab]);
  const [ownerPickerOpen, setOwnerPickerOpen] = useState(false);

  const [aggregateEnabled, setAggregateEnabled] = useState(true);
  const [terminalState, setTerminalState] = useState<'forbidden' | 'not-found' | null>(null);
  const aggregateQ = useApiQuery({ ...aggregateDef, enabled: aggregateEnabled });
  const terminalFailure = terminalDetailFailure(aggregateQ.error);
  const aggregate = aggregateQ.data ?? null;
  const program = aggregate?.defaultView.program ?? null;
  const aggregateState = aggregateLoadState(
    aggregateQ.data,
    aggregateQ.isPending,
    aggregateQ.isError,
  );
  const entityDisplay = useEntityDisplay({
    organizationId: orgId,
    subjectType: 'program',
    subjectId: programId,
    errorMessage: 'Could not load this program’s icon.',
  });

  useEffect(() => {
    setTerminalState(null);
  }, [programId]);

  useEffect(() => {
    if (aggregate) seedNavigationSnapshot(aggregate.snapshot);
  }, [aggregate]);

  useEffect(() => {
    if (terminalFailure === null) return;
    setTerminalState(terminalFailure);
    setAggregateEnabled(false);
    void removeNavigationSnapshot('program', programId);
    queryClient.removeQueries({ queryKey: detailKey, exact: true });
  }, [detailKey, programId, queryClient, terminalFailure]);

  // The tab bar and the browser tab both follow the name on screen, including through a rename.
  useRegisterTabTitle('program', orgId, programId, program?.name);
  useDocumentTitle(program?.name);
  const membersQ = useApiQuery({
    ...orgMembersDef(orgId),
    enabled: ownerPickerOpen,
  });
  const teams = useProgramTeamOptions(orgId);
  const members = membersQ.data?.items ?? [];
  const currentActorId = aggregate?.viewer.actorId;

  const updatesQ = useApiQuery(
    apiQueryOptions(
      updatesKey,
      () => api.v1.orgs[':orgId'].programs[':id'].updates.$get({ param: { orgId, id: programId } }),
      'Could not load updates.',
      { enabled: tab === 'overview' || tab === 'updates' },
    ),
  );
  const updates = useMemo<readonly UpdateOut[]>(() => updatesQ.data?.items ?? [], [updatesQ.data]);
  const programWorkQ = useApiQuery(
    apiQueryOptions(
      [...detailKey, 'overview-work'] as const,
      () =>
        api.v1.orgs[':orgId'].programs[':id'].work.$get({
          param: { orgId, id: programId },
          query: {},
        }),
      'Could not load Program flow.',
      { enabled: aggregate !== null && tab === 'overview' },
    ),
  );
  const categoryOfTask = useCategoryOf('task');
  const flowMetrics = useMemo(
    () => programFlowMetrics(programWorkQ.data, categoryOfTask),
    [categoryOfTask, programWorkQ.data],
  );
  const healthAsOf = useMemo(
    () => updates.find((update) => update.health !== null)?.createdAt ?? null,
    [updates],
  );

  const resolveActor = useProgramActorResolver(
    updatesQ.data?.authors,
    aggregate?.references.owner,
    members,
  );

  const { patchProgram, postUpdate, updatePosting } = useProgramMutations(
    orgId,
    programId,
    programLabel,
    detailKey,
  );

  const canEdit = aggregate?.capabilities.manage ?? false;
  const canCustomizeIdentity = aggregate?.capabilities.contribute ?? false;

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const deleteProgram = useProgramDeleteMutation(orgId, programId, programLabel, () => {
    router.push(`/orgs/${orgId}/programs`);
  });

  const memberOptions = useProgramMemberOptions(members, aggregate?.references.owner);

  if (terminalState !== null) {
    return (
      <DetailUnavailable
        noun={programLabel.toLowerCase()}
        forbidden={terminalState === 'forbidden'}
        backHref={`/orgs/${orgId}/programs`}
        backLabel={`Back to ${programPlural.toLowerCase()}`}
      />
    );
  }
  if (aggregateState === 'loading') {
    // placeholder: the program's own record — name, summary, the metric strip, detail tabs,
    // and the projects under it. The route carries only a program
    // id; even the tab row's counts come from the same read.
    //
    // Reached only on a cold open; arriving from a list or from the composer that just
    // created it, the record is cached and the real masthead renders straight away.
    return (
      <>
        <ContainerDetailLoading
          target="program"
          id={programId}
          entityName={programLabel}
          tabCount={5}
          snapshot={navigationSnapshot}
        />
        {aggregateQ.isError ? (
          <div className="px-6 pb-6">
            <PartialLoadBanner title={refreshTitle} onRetry={() => void aggregateQ.refetch()} />
          </div>
        ) : null}
      </>
    );
  }

  if (aggregateState === 'error') {
    return (
      <PageContainer>
        <QueryLoadFailure title={`This ${programLabel.toLowerCase()}`} query={aggregateQ} />
      </PageContainer>
    );
  }

  if (!program) return <ProgramNotFound label={programLabel} />;

  const health = program.health ?? null;

  return (
    <EntityDetailLayout
      headerDensity="full"
      identityLayout="inline"
      contentMeasure={detailContentMeasure(selectedTab)}
      eyebrow={<DetailBackBreadcrumb href={`/orgs/${orgId}/programs`} label={programPlural} />}
      typeLabel={
        <WorkTypeLabel
          orgId={orgId}
          kind="program"
          workTypeId={program.workTypeId}
          workTypeVersionId={program.workTypeVersionId}
        />
      }
      object={{
        kind: 'program',
        id: programId,
        organizationId: orgId,
        title: program.name,
      }}
      printSummary={
        <ProgramPrintSummary
          program={program}
          ownerName={aggregate?.references.owner?.displayName ?? '—'}
        />
      }
      icon={
        entityDisplay.display.customized ? (
          <EntityIconSlot display={entityDisplay.display} entityName={program.name} size={28} />
        ) : null
      }
      title={
        <EditableTitle
          value={program.name}
          onSave={(name) => {
            patchProgram({ name });
          }}
          canEdit={canEdit}
          ariaLabel={`${programLabel} name`}
          className="text-headline-medium text-on-surface"
        />
      }
      subtitle={
        <EditableSubtitle
          value={program.summary}
          placeholder="Add a concise summary…"
          canEdit={canEdit}
          ariaLabel={`${programLabel} summary`}
          onSave={(summary) => {
            // Optional-not-nullable on the wire: an empty draft clears by sending '' (never null).
            patchProgram({ summary: summary ?? '' });
          }}
          className="text-on-surface-variant text-body-large"
        />
      }
      metadata={
        <EntityMetadataRow ariaLabel={`${programLabel} properties`}>
          <ProgramPropertiesPanel
            ownerId={program.ownerId ?? null}
            memberOptions={memberOptions}
            ownerLoading={membersQ.isPending}
            onOwnerPickerOpenChange={setOwnerPickerOpen}
            teamId={program.teamId ?? null}
            teamOptions={teams.options}
            teamLoading={teams.loading}
            updateCadence={program.updateCadence ?? 'monthly'}
            status={program.status}
            health={health}
            visibility={program.visibility}
            canEdit={canEdit}
            onOwnerChange={(ownerId) => {
              patchProgram({ ownerId });
            }}
            onTeamChange={(teamId) => {
              patchProgram({ teamId });
            }}
            onCadenceChange={(updateCadence) => {
              patchProgram({ updateCadence });
            }}
            onStatusChange={(status) => {
              patchProgram({ status });
            }}
            onHealthChange={(next) => {
              patchProgram({ health: next });
            }}
            onVisibilityChange={(visibility) => {
              patchProgram({ visibility });
            }}
          />
          <EntityMetadataItem priority={6} overflowOnly>
            <div className="flex items-center gap-2">
              <span className="text-body-medium">Icon</span>
              <EntityIconPicker
                display={entityDisplay.display}
                workspaceId={orgId}
                entityName={program.name}
                editable={canCustomizeIdentity}
                pending={entityDisplay.mutation.isPending}
                loading={entityDisplay.loading}
                size={40}
                onChange={(glyph, colorKey, customColor) => {
                  entityDisplay.mutation.mutate({ glyph, colorKey, customColor });
                }}
              />
            </div>
          </EntityMetadataItem>
        </EntityMetadataRow>
      }
      actions={
        <ProgramHeaderActions
          orgId={orgId}
          work={program}
          programLabel={programLabel}
          canEdit={canEdit}
          compact={false}
          onDelete={() => {
            setConfirmDeleteOpen(true);
          }}
        />
      }
      tabs={
        <Tabs
          density="compact"
          value={tab}
          onValueChange={(value) => {
            setTab(value as TabId);
          }}
          label={`${programLabel} sections`}
          items={tabItems}
        />
      }
    >
      {aggregateQ.isError ? (
        <PartialLoadBanner title={refreshTitle} onRetry={() => void aggregateQ.refetch()} />
      ) : null}
      <TabPanel
        hidden={!(tab === 'overview')}
        value="overview"
        className="flex min-w-0 flex-col gap-8"
        render={() => (
          <>
            {programWorkQ.isError ? (
              <PartialLoadBanner
                title={`${programLabel} flow could not load`}
                onRetry={() => void programWorkQ.refetch()}
              >
                The rest of this {programLabel.toLowerCase()} still works.
              </PartialLoadBanner>
            ) : null}
            <FlowSnapshot
              health={health}
              healthAsOf={healthAsOf}
              metrics={{ ...flowMetrics, projects: program.rollup.projects }}
              projectsLabel={projectNounCased}
            />
            <LatestUpdateSummary
              updates={updates}
              loading={updatesQ.isPending}
              resolveActor={resolveActor}
            />
            <MediaOriginProvider value={`In the description of ${program.name}`}>
              <TemplateAwareEntityDocument
                orgId={orgId}
                kind="program"
                currentActorId={currentActorId ?? null}
                value={program.description}
                canEdit={canEdit}
                onSave={(description) => {
                  patchProgram({ description });
                }}
                placeholder={`Describe this ${programLabel.toLowerCase()}…`}
              />
            </MediaOriginProvider>
          </>
        )}
      />

      <TabPanel
        hidden={!(tab === 'projects')}
        value="projects"
        render={() => (
          <ProgramProjectsPanel
            orgId={orgId}
            programId={programId}
            programName={program.name}
            projectNoun={projectNounCased}
            canEdit={canEdit}
            onOpenProject={(project) => {
              openProjectRecord(project);
            }}
          />
        )}
      />

      <TabPanel
        hidden={!(tab === 'work')}
        value="work"
        render={() => (
          <ProgramWorkView
            orgId={orgId}
            programId={programId}
            programName={program.name}
            canManage={canEdit}
          />
        )}
      />

      <TabPanel
        hidden={!(tab === 'updates')}
        value="updates"
        render={() => (
          <UpdatesPanel
            orgId={orgId}
            submissionScope={`update:${orgId}:program:${programId}`}
            updates={updates}
            loading={updatesQ.isPending}
            loadFailure={updatesQ.isError ? updatesQ : null}
            resolveActor={resolveActor}
            posting={updatePosting}
            onPost={postUpdate}
          />
        )}
      />

      <TabPanel
        hidden={!(tab === 'resources')}
        value="resources"
        render={() => (
          <WorkResourcesPanel
            orgId={orgId}
            subjectType="program"
            subjectId={programId}
            canEdit={aggregate?.capabilities.contribute ?? false}
            description={program.description}
          />
        )}
      />

      <ConfirmDestructiveDialog
        open={confirmDeleteOpen}
        onOpenChange={setConfirmDeleteOpen}
        title={`Delete this ${programLabel.toLowerCase()}?`}
        description={`This permanently removes "${program.name}" and unlinks its projects and work. This can't be undone.`}
        confirmLabel={`Delete ${programLabel.toLowerCase()}`}
        pending={deleteProgram.pending}
        onConfirm={() => {
          deleteProgram.deleteProgram(() => {
            setConfirmDeleteOpen(false);
          });
        }}
      />
    </EntityDetailLayout>
  );
}

interface ProgramNotFoundProps {
  readonly label: string;
}

function ProgramNotFound({ label }: ProgramNotFoundProps): JSX.Element {
  return (
    <PageContainer>
      <p className="bg-surface-container-low text-on-surface-variant text-body-medium rounded-xl p-8 text-center">
        This {label.toLowerCase()} could not be found.
      </p>
    </PageContainer>
  );
}

function buildProgramTabItems(projectPlural: string): readonly TabsItem[] {
  const icon = (Icon: typeof FileText): JSX.Element => (
    <Icon aria-hidden className="size-3.5 shrink-0" />
  );
  return [
    { value: 'overview', label: 'Overview', icon: icon(FileText) },
    { value: 'projects', label: projectPlural, icon: icon(FolderKanban) },
    { value: 'work', label: 'Work', icon: icon(ListChecks) },
    { value: 'updates', label: 'Updates', icon: icon(MessagesSquare) },
    { value: 'resources', label: 'Resources', icon: icon(Library) },
  ];
}
