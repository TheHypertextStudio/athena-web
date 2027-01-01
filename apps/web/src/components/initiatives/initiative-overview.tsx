'use client';

/**
 * The Overview tab of an Initiative.
 *
 * @remarks
 * Every Initiative shows its document, its connected work and its latest update. When the template
 * it was created from gives that kind of work a screen, the date, the amount and each Project's
 * standing come first, and the Project list replaces the connected-work summary.
 */
import type { InitiativeConnectedWork, InitiativeDetail } from '@docket/work/initiative-contract';
import type { JSX } from 'react';

import { MediaOriginProvider } from '@/components/media/media-origin';
import { TemplateAwareEntityDocument } from '@/components/editor/apply-description-template';
import {
  LatestUpdateSummary,
  type LatestUpdateSummaryProps,
} from '@/components/entity-detail/latest-update-summary';
import { InitiativeWorkSummary } from '@/components/initiatives/initiative-work-summary';
import { InitiativeKindFacts } from '@/components/initiatives/kind-screen/initiative-kind-screen';
import { ReadinessList } from '@/components/initiatives/kind-screen/readiness-list';
import { workTemplateIdentityDef } from '@/components/templates/work-template-identity-queries';
import { useApiQuery } from '@/lib/query';
import type { InitiativePatch } from '@/lib/use-initiative-mutations';

/** The workspace's own words for the kinds this tab names. */
export interface InitiativeOverviewNouns {
  readonly initiative: string;
  readonly program: string;
  readonly project: string;
  readonly projects: string;
}

/** The connected work and how far its deferred read has got. */
export interface InitiativeOverviewWork {
  readonly items: readonly InitiativeConnectedWork[];
  readonly loading: boolean;
  readonly failed: boolean;
}

/** Props for {@link InitiativeOverview}. */
export interface InitiativeOverviewProps {
  readonly orgId: string;
  readonly initiative: InitiativeDetail;
  readonly currentActorId: string | null;
  readonly canEdit: boolean;
  readonly nouns: InitiativeOverviewNouns;
  readonly work: InitiativeOverviewWork;
  readonly latestUpdate: LatestUpdateSummaryProps;
  readonly patch: (patch: InitiativePatch) => void;
  readonly onEditDate: () => void;
  readonly onCreateProject: () => void;
}

/** Render the Overview, led by the template's screen when it has one. */
export function InitiativeOverview({
  orgId,
  initiative,
  currentActorId,
  canEdit,
  nouns,
  work,
  latestUpdate,
  patch,
  onEditDate,
  onCreateProject,
}: InitiativeOverviewProps): JSX.Element {
  const template = useApiQuery(
    workTemplateIdentityDef(orgId, initiative.workTypeId, initiative.workTypeVersionId),
  );
  const screen = template.data?.screen;
  return (
    <>
      {screen === undefined ? null : (
        <>
          <InitiativeKindFacts
            screen={screen}
            initiative={initiative}
            canEdit={canEdit}
            onEditDate={onEditDate}
            onSaveGoal={(goal) => {
              patch({ goal });
            }}
          />
          <ReadinessList
            orgId={orgId}
            initiativeId={initiative.id}
            canEdit={canEdit}
            projectNoun={nouns.project}
            projectPlural={nouns.projects}
            onCreateProject={onCreateProject}
          />
        </>
      )}
      <MediaOriginProvider value={`In the description of ${initiative.name}`}>
        <TemplateAwareEntityDocument
          orgId={orgId}
          kind="initiative"
          currentActorId={currentActorId}
          value={initiative.description}
          canEdit={canEdit}
          onSave={(description) => {
            patch({ description });
          }}
          placeholder="Describe this initiative…"
        />
      </MediaOriginProvider>
      {/* A summary, not the list again: the tab beside this one holds the rows and every
          control that changes them. What it cannot show at a glance is the health spread. */}
      {work.failed || screen !== undefined ? null : (
        <InitiativeWorkSummary
          connectedWork={work.items}
          distribution={initiative.distribution}
          loading={work.loading || template.isLoading}
          canEdit={canEdit}
          initiativeNoun={nouns.initiative}
          programNoun={nouns.program}
          projectNoun={nouns.project}
          onCreateProject={onCreateProject}
        />
      )}
      <LatestUpdateSummary {...latestUpdate} />
    </>
  );
}
