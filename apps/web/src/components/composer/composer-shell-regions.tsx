'use client';

import {
  TabPanel,
  ControlGroup,
  DialogBody,
  DialogHeader,
  Field,
  Input,
  Tabs,
  type TabsActivation,
} from '@docket/ui/primitives';
import { useFocusOnMount } from '@docket/ui/hooks';
import { cn } from '@docket/ui/lib/utils';
import { type JSX, type ReactNode, type RefObject } from 'react';

import { DocumentContentsRail, type DocumentContents } from '@/components/editor/document-contents';
import MentionHydrationProvider from '@/components/mentions/mention-hydration';
import { EntityMetadataRow } from '@/components/views/entity-detail-layout';

import type { ComposerSupplementalSection } from './composer-shell';

/** What a dialog adds to the identity at its top: one thing beside the title, one after the summary. */
export interface ComposerIdentityDetail {
  readonly beside: ReactNode;
  readonly after: ReactNode;
}

/** Props for the identity fields and optional section switcher above a composer body. */
interface ComposerIdentityHeaderProps {
  /** Render identity fields inside the host's scrolling body instead of a dialog header. */
  readonly embedded?: boolean | undefined;
  /** Use labeled shared form fields when the host edits starting values rather than a document title. */
  readonly fieldPresentation?: 'document' | 'form' | undefined;
  readonly contextRow?: ReactNode | undefined;
  readonly icon?: ReactNode | undefined;
  readonly context?: ReactNode | undefined;
  readonly legacyContextVisible: boolean;
  readonly bodyPlaceholder?: string | undefined;
  readonly leadingFields?: ReactNode | undefined;
  /** An identifying field that belongs with the title, such as a team's key. */
  readonly identityDetail?: ComposerIdentityDetail | undefined;
  readonly editDisabled: boolean;
  readonly title: string;
  readonly onTitleChange: (title: string) => void;
  readonly titleInputRef?: RefObject<HTMLInputElement | null> | undefined;
  readonly titlePlaceholder: string;
  readonly summary?: string | undefined;
  readonly onSummaryChange?: ((summary: string) => void) | undefined;
  readonly summaryPlaceholder?: string | undefined;
  readonly summaryMaxLength?: number | undefined;
  readonly hasSectionSwitcher: boolean;
  readonly activeSectionValue: string;
  readonly onSectionValueChange: (value: string, source?: TabsActivation) => void;
  readonly supplementalSections: readonly ComposerSupplementalSection[];
  readonly sectionValue: (sectionId: string) => string;
}

/** Render either the current metadata-row context or the legacy icon-and-label context. */
function ComposerContext({
  contextRow,
  icon,
  context,
  legacyContextVisible,
  cornerRoom,
}: Pick<ComposerIdentityHeaderProps, 'context' | 'contextRow' | 'icon' | 'legacyContextVisible'> & {
  readonly cornerRoom: string;
}): JSX.Element | null {
  if (contextRow !== undefined) {
    return (
      // Pulled out by the quiet controls' own padding, so their icons sit on the title's edge.
      // On touch the close button is 40px tall, so the row is too and the two share a center line.
      <div
        data-composer-context-row=""
        className={cn(
          'coarse:flex coarse:min-h-10 coarse:items-center max-sm:coarse:mt-1 -ml-2 min-w-0',
          cornerRoom,
        )}
      >
        <EntityMetadataRow ariaLabel="Composer context" className="text-label-large w-full min-w-0">
          {contextRow}
        </EntityMetadataRow>
      </div>
    );
  }
  if (!icon && !context) return null;
  return (
    <div
      className={cn(
        'text-body-medium flex items-center gap-2 has-[>div:only-child:empty]:hidden',
        cornerRoom,
        !legacyContextVisible && 'hidden',
      )}
    >
      {icon ? (
        <span className="bg-surface-container-highest text-on-surface-variant flex size-5 shrink-0 items-center justify-center rounded-md [&_svg]:size-4">
          {icon}
        </span>
      ) : null}
      {context ? <span className="text-on-surface-variant min-w-0 truncate">{context}</span> : null}
    </div>
  );
}

/** Render the section switcher only when the composer declares supplemental body content. */
function ComposerSectionTabs({
  hasSectionSwitcher,
  activeSectionValue,
  onSectionValueChange,
  supplementalSections,
  sectionValue,
}: Pick<
  ComposerIdentityHeaderProps,
  | 'activeSectionValue'
  | 'hasSectionSwitcher'
  | 'onSectionValueChange'
  | 'sectionValue'
  | 'supplementalSections'
>): JSX.Element | null {
  if (!hasSectionSwitcher) return null;
  return (
    <ControlGroup controlSize="sm" className="mt-3 w-full min-w-0">
      <Tabs
        variant="secondary"
        value={activeSectionValue}
        onValueChange={onSectionValueChange}
        label="Composer sections"
        items={[
          { value: sectionValue('description'), label: 'Description' },
          ...supplementalSections.map((section) => ({
            value: sectionValue(section.id),
            label: section.label,
            ariaLabel: section.accessibleLabel,
            ...(section.count === undefined ? {} : { count: section.count }),
          })),
        ]}
      />
    </ControlGroup>
  );
}

/** Keep optional template fields disabled on the same terms as the rest of the draft. */
function ComposerLeadingFields({
  children,
  disabled,
}: {
  readonly children?: ReactNode | undefined;
  readonly disabled: boolean;
}): JSX.Element | null {
  if (!children) return null;
  return (
    <fieldset disabled={disabled} className="flex flex-col gap-3 pb-4">
      {children}
    </fieldset>
  );
}

/** Render the composer's destination, identity fields, and compact body-section switcher. */
export function ComposerIdentityHeader({
  embedded = false,
  fieldPresentation = 'document',
  contextRow,
  icon,
  context,
  legacyContextVisible,
  bodyPlaceholder,
  leadingFields,
  identityDetail,
  editDisabled,
  title,
  onTitleChange,
  titleInputRef,
  titlePlaceholder,
  summary,
  onSummaryChange,
  summaryPlaceholder,
  summaryMaxLength,
  hasSectionSwitcher,
  activeSectionValue,
  onSectionValueChange,
  supplementalSections,
  sectionValue,
}: ComposerIdentityHeaderProps): JSX.Element {
  const Region = embedded ? 'div' : DialogHeader;
  const IdentityFields =
    fieldPresentation === 'form' ? ComposerIdentityFields : ComposerDocumentIdentityFields;
  const hasContextLine = contextRow !== undefined || legacyContextVisible;
  // Only the first line shares the corner with the close and expand controls. Everything under it,
  // the section tabs included, runs the full width of the body below.
  const cornerRoom = embedded ? '' : cornerRoomClass(bodyPlaceholder !== undefined);
  return (
    <Region {...identityRegionProps(embedded)} className="min-w-0">
      <ComposerContext
        contextRow={contextRow}
        icon={icon}
        context={context}
        legacyContextVisible={legacyContextVisible}
        cornerRoom={cornerRoom}
      />

      <div className={cn('flex min-h-0 flex-col', hasContextLine && 'pt-3')}>
        <ComposerLeadingFields disabled={editDisabled}>{leadingFields}</ComposerLeadingFields>

        <IdentityFields
          title={title}
          onTitleChange={onTitleChange}
          titleInputRef={titleInputRef}
          titlePlaceholder={titlePlaceholder}
          summary={summary}
          onSummaryChange={onSummaryChange}
          summaryPlaceholder={summaryPlaceholder}
          summaryMaxLength={summaryMaxLength}
          editDisabled={editDisabled}
          titleClassName={hasContextLine ? undefined : cornerRoom}
          identityDetail={identityDetail}
        />
        <ComposerSectionTabs
          hasSectionSwitcher={hasSectionSwitcher}
          activeSectionValue={activeSectionValue}
          onSectionValueChange={onSectionValueChange}
          supplementalSections={supplementalSections}
          sectionValue={sectionValue}
        />
      </div>
    </Region>
  );
}

/** The identity values both composer presentations edit. */
type IdentityFieldsProps = Pick<
  ComposerIdentityHeaderProps,
  | 'title'
  | 'onTitleChange'
  | 'titleInputRef'
  | 'titlePlaceholder'
  | 'summary'
  | 'onSummaryChange'
  | 'summaryPlaceholder'
  | 'summaryMaxLength'
  | 'editDisabled'
  | 'identityDetail'
> & {
  /** Keeps a title that opens the dialog clear of the corner controls. */
  readonly titleClassName?: string | undefined;
};

function ComposerDocumentIdentityFields({
  title,
  onTitleChange,
  titleInputRef,
  titlePlaceholder,
  summary,
  onSummaryChange,
  summaryPlaceholder,
  summaryMaxLength,
  editDisabled,
  titleClassName,
  identityDetail,
}: IdentityFieldsProps): JSX.Element {
  return (
    <div className="flex flex-col gap-1">
      {/* What identifies the object shares the title's line, and wraps anything longer under it. */}
      <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', titleClassName)}>
        <input
          aria-label={titlePlaceholder}
          placeholder={titlePlaceholder}
          value={title}
          ref={titleInputRef}
          disabled={editDisabled}
          onChange={(event) => {
            onTitleChange(event.target.value);
          }}
          className="placeholder:text-on-surface-variant text-on-surface text-headline-small min-w-0 flex-1 bg-transparent outline-none disabled:opacity-50"
        />
        {identityDetail?.beside}
      </div>
      {onSummaryChange ? (
        // The detail shares the summary's line when both fit. Otherwise it wraps upward, to stay
        // under the title.
        <div className="flex flex-wrap-reverse items-center gap-x-3 gap-y-1">
          <input
            aria-label={summaryPlaceholder ?? 'Summary'}
            placeholder={summaryPlaceholder}
            maxLength={summaryMaxLength}
            size={Math.max(summary?.length ?? 0, summaryPlaceholder?.length ?? 0)}
            value={summary ?? ''}
            disabled={editDisabled}
            onChange={(event) => {
              onSummaryChange(event.target.value);
            }}
            className="placeholder:text-on-surface-variant text-on-surface-variant text-body-large min-w-0 flex-auto bg-transparent outline-none disabled:opacity-50"
          />
          {identityDetail?.after ? <div className="ml-auto">{identityDetail.after}</div> : null}
        </div>
      ) : null}
    </div>
  );
}

function ComposerIdentityFields({
  title,
  onTitleChange,
  titleInputRef,
  titlePlaceholder,
  summary,
  onSummaryChange,
  summaryPlaceholder,
  summaryMaxLength,
  editDisabled,
}: IdentityFieldsProps): JSX.Element {
  // The form presentation mounts when the person moves to the step that holds it, after the
  // surrounding dialog has already placed focus.
  const titleRef = useFocusOnMount<HTMLInputElement>(true, titleInputRef);
  return (
    <div className={cn('grid min-w-0 gap-4', onSummaryChange && 'sm:grid-cols-2')}>
      <Field label={titlePlaceholder}>
        <Input
          value={title}
          ref={titleRef}
          disabled={editDisabled}
          onChange={(event) => {
            onTitleChange(event.target.value);
          }}
        />
      </Field>
      {onSummaryChange ? (
        <Field label={summaryPlaceholder ?? 'Summary'}>
          <Input
            value={summary ?? ''}
            disabled={editDisabled}
            maxLength={summaryMaxLength}
            onChange={(event) => {
              onSummaryChange(event.target.value);
            }}
          />
        </Field>
      ) : null}
    </div>
  );
}

/** Props for {@link ComposerBodyRegion}. */
interface ComposerBodyRegionProps {
  readonly editor: ReactNode;
  readonly mentionOrgId?: string | undefined;
  readonly columnRef: RefObject<HTMLDivElement | null>;
  readonly contents: DocumentContents;
  readonly hasContents: boolean;
  readonly freeformFields: ReactNode;
  readonly supplementalSections: readonly ComposerSupplementalSection[];
  readonly activeSectionId: string;
  readonly sectionValue: (sectionId: string) => string;
  readonly editDisabled: boolean;
}

/** Render one full-height body section while keeping every section mounted. */
export function ComposerBodyRegion({
  editor,
  mentionOrgId,
  columnRef,
  contents,
  hasContents,
  freeformFields,
  supplementalSections,
  activeSectionId,
  sectionValue,
  editDisabled,
}: ComposerBodyRegionProps): JSX.Element {
  const descriptionValue = sectionValue('description');
  return (
    <DialogBody
      inset="responsive-inline"
      scroll="hidden"
      data-composer-body=""
      className="@container grid min-h-0 grid-cols-1 grid-rows-[minmax(0,1fr)]"
    >
      <TabPanel
        as="section"
        value={descriptionValue}
        aria-hidden={activeSectionId !== 'description'}
        inert={activeSectionId !== 'description'}
        className={cn(
          'col-start-1 row-start-1 min-h-0',
          activeSectionId !== 'description' && 'pointer-events-none opacity-0',
        )}
      >
        <div
          className={cn(
            'grid h-full min-h-0 grid-rows-[minmax(0,1fr)] gap-4',
            hasContents && '@2xl:grid-cols-[minmax(0,1fr)_11rem]',
          )}
        >
          <div ref={columnRef} className="flex min-w-0 flex-col gap-4">
            {mentionOrgId === undefined ? (
              editor
            ) : (
              <MentionHydrationProvider orgId={mentionOrgId}>{editor}</MentionHydrationProvider>
            )}
            {freeformFields}
          </div>

          {hasContents ? (
            <div className="entity-contents-desktop hidden @2xl:block">
              <DocumentContentsRail contents={contents} showLabel density="compact" />
            </div>
          ) : null}
        </div>
      </TabPanel>

      {supplementalSections.map((section) => {
        const value = sectionValue(section.id);
        return (
          <TabPanel
            as="section"
            value={value}
            key={section.id}
            aria-hidden={activeSectionId !== section.id}
            inert={activeSectionId !== section.id}
            className={cn(
              'col-start-1 row-start-1 min-h-0 overflow-y-auto overscroll-contain',
              activeSectionId !== section.id && 'pointer-events-none opacity-0',
            )}
          >
            <fieldset disabled={editDisabled} className="flex min-h-full flex-col">
              {section.body}
            </fieldset>
          </TabPanel>
        );
      })}
    </DialogBody>
  );
}

/** Render compact work properties inline or as a column without overflow hiding. */
export function PropertyStrip({
  ariaLabel,
  children,
  layout = 'inline',
}: {
  readonly ariaLabel: string;
  readonly children: ReactNode;
  /** Stack every property in an editor aside instead of measuring an inline overflow row. */
  readonly layout?: 'inline' | 'stacked' | undefined;
}): JSX.Element {
  if (layout === 'stacked') {
    return (
      <ControlGroup
        role="group"
        aria-label={ariaLabel}
        controlSize="sm"
        className="flex-col items-start"
      >
        {children}
      </ControlGroup>
    );
  }
  return (
    <EntityMetadataRow
      ariaLabel={ariaLabel}
      // A switch keeps its own track colour; every other button in the strip is drawn as a chip.
      className="[&_[data-entity-metadata-inline]_button:not([role=switch])]:bg-surface-container-highest [&_[data-entity-metadata-inline]_button:not([role=switch]):hover]:bg-secondary-container [&_[data-entity-metadata-inline]_button:not([role=switch]):hover]:text-on-secondary-container [&_[data-entity-metadata-inline]_button]:rounded-full"
    >
      {children}
    </EntityMetadataRow>
  );
}

function identityRegionProps(embedded: boolean): { inset?: 'responsive'; controls?: 'none' } {
  return embedded ? {} : { inset: 'responsive', controls: 'none' };
}

/** The room the first line leaves for the close control, and the expand control beside it. */
function cornerRoomClass(expandable: boolean): string {
  return expandable
    ? 'coarse:pr-11 pr-8 sm:pr-14 sm:coarse:pr-20'
    : 'coarse:pr-11 pr-8 sm:pr-6 sm:coarse:pr-9';
}
