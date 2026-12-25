'use client';
import type { JSX } from 'react';
import { Surface } from '@docket/ui/primitives';
import { useApiQuery } from '@/lib/query';
import { TemplateDisclosure } from './template-disclosure';
import { StaticMarkdown } from '@/components/editor/static-markdown';
import { workTemplatesDef } from './work-template-queries';
import { WorkTemplateReviewStartingValues } from './work-template-review-starting-values';
import { describeWorkScreen } from './work-template-screen-field';
import { WorkTemplateReviewChildren } from './work-template-review-children';
import { WorkTemplateBlueprintSummary } from './work-template-blueprint-summary';
import { ProgramDefaultScheduleReview } from './program-default-schedule-review';
import type { WorkTemplateFormState } from './use-work-template-form';

/** Review starting work, the included hierarchy and reusable routines before publication. */
export function WorkTemplateDefinitionReview({
  form,
  orgId,
  templateId,
  compactDocument = false,
}: {
  orgId: string;
  form: Pick<WorkTemplateFormState, 'definition' | 'kind'>;
  templateId?: string | undefined;
  compactDocument?: boolean;
}): JSX.Element {
  const templates = useApiQuery(workTemplatesDef(orgId, { includeDrafts: true }));
  const blueprint = form.definition.blueprint;
  const payload = form.definition.payload;
  const name = payload.targetType === 'task' ? payload.title : payload.name;
  return (
    <section
      aria-label="Work definition review"
      className={`grid min-w-0 items-start gap-8 lg:gap-10 ${compactDocument ? 'lg:grid-cols-[320px_minmax(0,1fr)]' : 'lg:grid-cols-[minmax(0,1fr)_320px]'}`}
    >
      <StartingWorkReview form={form} orgId={orgId} compactDocument={compactDocument} />
      <div className="flex min-w-0 flex-col gap-5">
        <section aria-label="Included work" className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-1">
            <h2 tabIndex={-1} className="text-title-large">
              Included work
            </h2>
            <WorkTemplateBlueprintSummary blueprint={blueprint} />
          </div>
          {blueprint.steps.length ? (
            <WorkTemplateReviewChildren
              blueprint={blueprint}
              rootName={name?.trim() ? name : form.definition.name}
              rootKind={form.kind}
              orgId={orgId}
              templates={templates.data?.items ?? []}
              rootId={templateId}
            />
          ) : (
            <p className="text-body-medium text-on-surface-variant">
              Creates this item without child work.
            </p>
          )}
        </section>
        <ProgramDefaultScheduleReview
          orgId={orgId}
          values={form.definition.defaultSchedules}
          templates={templates.data?.items ?? []}
        />
      </div>
    </section>
  );
}

function StartingWorkReview({
  form,
  orgId,
  compactDocument,
}: {
  form: Pick<WorkTemplateFormState, 'definition' | 'kind'>;
  orgId: string;
  compactDocument: boolean;
}): JSX.Element {
  return (
    <section aria-label="Starting work" className="flex min-w-0 flex-col gap-4">
      <h2 tabIndex={-1} className="text-title-large">
        Starting work
      </h2>
      <Surface tone="card" shape="medium" pad="comfortable" className="min-w-0">
        <WorkTemplateReviewStartingValues
          orgId={orgId}
          payload={form.definition.payload}
          defaultStatusKey={form.definition.defaultStatusKey}
          heading={false}
          compactProperties
        >
          {form.definition.screen ? (
            <p className="text-body-medium text-on-surface-variant">
              Overview screen: {describeWorkScreen(form.definition.screen)}.
            </p>
          ) : null}
          <StartingDocument
            description={form.definition.payload.description}
            compact={compactDocument}
          />
        </WorkTemplateReviewStartingValues>
      </Surface>
    </section>
  );
}

function StartingDocument({
  description,
  compact,
}: {
  readonly description?: string | undefined;
  readonly compact: boolean;
}): JSX.Element {
  if (!description)
    return (
      <p className="text-body-medium text-on-surface-variant">Starts with an empty document.</p>
    );
  if (compact)
    return (
      <TemplateDisclosure title="Starting document">
        <StaticMarkdown value={description} className="text-body-large" />
      </TemplateDisclosure>
    );
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label="Starting document">
      <h3 className="text-label-large text-on-surface-variant">Document</h3>
      <StaticMarkdown value={description} className="text-body-large" />
    </section>
  );
}
