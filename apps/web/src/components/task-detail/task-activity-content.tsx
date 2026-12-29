'use client';

/** The same recorded comment/change language inside and outside session metadata wrappers. */
import type { TaskActivityOut } from '@docket/connections/activity-contract';
import { computeDiffStats } from '@docket/ui';
import { DiffStatsBadge, FieldDiff } from '@docket/ui/components';
import { ChevronDown, OpenInNew } from '@docket/ui/icons';
import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Surface,
  type SurfaceTone,
} from '@docket/ui/primitives';
import { useState, type JSX, type ReactNode } from 'react';
import { StaticMarkdown } from '@/components/editor/static-markdown';
import { relativeTime } from '@/components/project-detail/format-time';
import { activityPerformer, activitySentence, activityTimestampTitle } from './format-activity';

interface ActivityTimeProps {
  readonly entry: TaskActivityOut;
  readonly exact?: boolean;
}

/** Exact source times are retained when a recorded edit is expanded or inspected. */
export function ActivityTime({ entry, exact = false }: ActivityTimeProps): JSX.Element {
  return (
    <time
      data-entry-time
      dateTime={entry.createdAt}
      title={activityTimestampTitle(entry.createdAt, activityPerformer(entry, null).detail)}
      className="text-label-medium text-on-surface-variant tabular-nums"
    >
      {exact
        ? new Date(entry.createdAt).toLocaleString(undefined, {
            dateStyle: 'medium',
            timeStyle: 'medium',
          })
        : relativeTime(entry.createdAt)}
    </time>
  );
}

/** Application-owned actions stay concise while saved content remains visible below them. */
function changeAction(
  entry: TaskActivityOut & { change: NonNullable<TaskActivityOut['change']> },
): string {
  const change = entry.change;
  if (change.field === 'description')
    return change.to === null ? 'cleared the description' : 'updated the description';
  if (change.field === 'dependency') return change.to ?? `removed ${change.from ?? 'a dependency'}`;
  return activitySentence(entry);
}

/** Describe comments and notices using the same vocabulary as standalone activity. */
function action(entry: TaskActivityOut): string {
  if (entry.change) return changeAction({ ...entry, change: entry.change });
  if (entry.type === 'related_discussion') return 'referenced this task';
  if (entry.sessionEvent === 'question') return 'asked a question';
  if (entry.sessionEvent === 'error') return 'reported an issue';
  if (entry.type === 'comment') return entry.commentEdit ? 'started this comment' : 'commented';
  if (entry.type === 'session') return 'posted an update';
  return entry.body ?? 'created this task';
}

interface EditDetailsProps {
  readonly entry: TaskActivityOut;
  readonly showTime: boolean;
  readonly surfaceTone: SurfaceTone;
}

/** Individual source values, including intermediate edits, never disappear through consolidation. */
function EditDetails({ entry, showTime, surfaceTone }: EditDetailsProps): JSX.Element | null {
  if (!entry.change) return null;
  return (
    <li className="min-w-0">
      {showTime ? <ActivityTime entry={entry} exact /> : null}
      <div className={showTime ? 'mt-1.5' : undefined}>
        <FieldDiff
          field={entry.change.field}
          from={entry.change.from}
          to={entry.change.to}
          markdown={entry.change.field === 'description'}
          surfaceTone={surfaceTone}
        />
      </div>
    </li>
  );
}

/** Inputs shared by standalone rows, grouped rows and the full recorded-activity inspector. */
export interface TaskActivityContentProps {
  readonly entry: TaskActivityOut;
  readonly history?: readonly TaskActivityOut[];
  readonly showPerformer?: boolean;
  readonly exactTime?: boolean;
  readonly expanded?: boolean;
  readonly surfaceTone?: SurfaceTone;
}

interface ChangeTriggerProps {
  readonly children: ReactNode;
}

/** One trigger is both the change summary and its disclosure; no redundant View change link. */
function ChangeTrigger({ children }: ChangeTriggerProps): JSX.Element {
  return (
    <CollapsibleTrigger asChild>
      <Button
        variant="ghost"
        size="sm"
        className="group coarse:min-h-10 text-label-large -ml-2 h-auto min-h-8 max-w-full min-w-0 justify-start gap-2 px-2 text-left whitespace-normal"
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 -rotate-90 transition-transform duration-[var(--dur-fast)] group-data-[state=open]:rotate-0 motion-reduce:transition-none"
        />
      </Button>
    </CollapsibleTrigger>
  );
}

interface ActivityHeadingProps {
  readonly entry: TaskActivityOut;
  readonly history: readonly TaskActivityOut[];
  readonly showPerformer: boolean;
  readonly exactTime: boolean;
  readonly surfaceTone: SurfaceTone;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** The same action heading and exact edit disclosure belongs to every feed row. */
function ActivityHeading({
  entry,
  history,
  showPerformer,
  exactTime,
  surfaceTone,
  open,
  onOpenChange,
}: ActivityHeadingProps): JSX.Element {
  const performer = activityPerformer(entry, null);
  const descriptionStats =
    entry.change?.field === 'description' && entry.change.from !== null && entry.change.to !== null
      ? computeDiffStats(entry.change.from, entry.change.to)
      : null;
  const label = (
    <>
      {showPerformer ? <span className="text-on-surface">{performer.name} </span> : null}
      <span>{action(entry)}</span>
      {history.length > 1 ? (
        <span className="text-label-medium"> · {history.length} edits</span>
      ) : null}
    </>
  );
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <div className="text-on-surface-variant text-label-large flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        {entry.change ? <ChangeTrigger>{label}</ChangeTrigger> : <span>{label}</span>}
        {descriptionStats && !open ? <DiffStatsBadge stats={descriptionStats} /> : null}
        <ActivityTime entry={entry} exact={exactTime} />
      </div>
      {entry.change ? (
        <CollapsibleContent className="pt-2">
          <ol className="flex flex-col gap-3">
            {history.map((edit) => (
              <EditDetails
                key={edit.id}
                entry={edit}
                showTime={!exactTime || history.length > 1}
                surfaceTone={surfaceTone}
              />
            ))}
          </ol>
        </CollapsibleContent>
      ) : null}
    </Collapsible>
  );
}

/** Edited attribution preserves the original author and names the recorded editor. */
function CommentEditAttribution({
  entry,
}: {
  readonly entry: TaskActivityOut;
}): JSX.Element | null {
  const edit = entry.commentEdit;
  if (!edit) return null;
  const name = activityPerformer(
    { ...entry, actorId: edit.actorId, actorName: edit.actorName, origin: edit.origin },
    null,
  ).name;
  return (
    <p className="text-label-large text-on-surface-variant mt-1">
      Edited by {name}{' '}
      <time dateTime={edit.at} title={edit.at}>
        {relativeTime(edit.at)}
      </time>
    </p>
  );
}

/** Saved content stays visible until its complete edit details replace the preview. */
function ActivityBody({
  entry,
  open,
}: {
  readonly entry: TaskActivityOut;
  readonly open: boolean;
}): JSX.Element | null {
  if (entry.change) {
    if (open || entry.change.field !== 'description' || !entry.change.to) return null;
    return (
      <StaticMarkdown
        value={entry.change.to}
        className="mt-1 line-clamp-6 [overflow-wrap:anywhere] [&>*]:max-w-none"
      />
    );
  }
  if ((entry.type !== 'comment' && entry.type !== 'session') || !entry.body) return null;
  return (
    <StaticMarkdown value={entry.body} className="mt-1 [overflow-wrap:anywhere] [&>*]:max-w-none" />
  );
}

function safeExternalHref(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

interface RelatedDiscussionRowContentProps {
  readonly entry: TaskActivityOut;
  readonly discussion: NonNullable<TaskActivityOut['relatedDiscussion']>;
  readonly showPerformer: boolean;
  readonly exactTime: boolean;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** Calm monochrome row for Slack and Discord messages explicitly linked as related discussion. */
function RelatedDiscussionRowContent({
  entry,
  discussion,
  showPerformer,
  exactTime,
  open,
  onOpenChange,
}: RelatedDiscussionRowContentProps): JSX.Element {
  const sourceLabel = discussion.source === 'discord' ? 'Discord' : 'Slack';
  const channelLabel = discussion.channelName ? ` #${discussion.channelName}` : '';
  const speaker = discussion.authorName ?? entry.actorName ?? 'Someone';
  const href = safeExternalHref(discussion.permalink);
  const excerpt = discussion.excerpt ?? entry.body;

  return (
    <div className="text-body-medium min-w-0">
      <div className="text-on-surface-variant text-label-large flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {showPerformer ? <span className="text-on-surface">{speaker} </span> : null}
          <span>
            in {sourceLabel}
            {channelLabel}
          </span>
        </span>
        <Badge variant="secondary">Related discussion</Badge>
        <ActivityTime entry={entry} exact={exactTime} />
      </div>

      {excerpt || href ? (
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {excerpt ? (
            <Collapsible open={open} onOpenChange={onOpenChange} className="min-w-0 flex-1">
              <CollapsibleTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="group coarse:min-h-10 text-label-medium text-on-surface-variant -ml-2 h-auto min-h-7 justify-start gap-1.5 px-2"
                >
                  <span>{open ? 'Hide excerpt' : 'Show excerpt'}</span>
                  <ChevronDown
                    aria-hidden="true"
                    className="size-3.5 shrink-0 -rotate-90 transition-transform duration-[var(--dur-fast)] group-data-[state=open]:rotate-0 motion-reduce:transition-none"
                  />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="pt-1.5">
                <Surface tone="well" pad="compact">
                  <blockquote className="text-on-surface-variant text-body-medium [overflow-wrap:anywhere]">
                    {excerpt}
                  </blockquote>
                </Surface>
              </CollapsibleContent>
            </Collapsible>
          ) : null}
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-label-medium text-on-surface-variant hover:text-on-surface inline-flex shrink-0 items-center gap-1 underline-offset-2 hover:underline"
            >
              <span>Open in {sourceLabel}</span>
              <OpenInNew aria-hidden="true" className="size-3.5" />
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** One recorded fact or authored comment, independent of its surrounding timeline container. */
export function TaskActivityContent({
  entry,
  history = [entry],
  showPerformer = true,
  exactTime = false,
  expanded = false,
  surfaceTone = 'card',
}: TaskActivityContentProps): JSX.Element {
  const [open, setOpen] = useState(expanded);
  if (entry.type === 'related_discussion' && entry.relatedDiscussion) {
    return (
      <RelatedDiscussionRowContent
        entry={entry}
        discussion={entry.relatedDiscussion}
        showPerformer={showPerformer}
        exactTime={exactTime}
        open={open}
        onOpenChange={setOpen}
      />
    );
  }
  return (
    <div className="text-body-medium min-w-0">
      {entry.subjectTaskTitle ? (
        <p className="text-label-large mb-1">{entry.subjectTaskTitle}</p>
      ) : null}
      <ActivityHeading
        entry={entry}
        history={history}
        showPerformer={showPerformer}
        exactTime={exactTime}
        surfaceTone={surfaceTone}
        open={open}
        onOpenChange={setOpen}
      />
      <CommentEditAttribution entry={entry} />
      <ActivityBody entry={entry} open={open} />
    </div>
  );
}
