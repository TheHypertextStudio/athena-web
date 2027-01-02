'use client';

/** What is known about the selected Task, Project or group, and the place to change what blocks it. */
import { StatusIcon } from '@docket/ui/components';
import { Folder } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import { isClosedWork } from '@docket/work/work-graph';
import type { WorkGraphOut, WorkGraphTask } from '@docket/work/work-graph-contract';
import { type JSX, type ReactNode, useMemo } from 'react';

import Link from '@/components/docket-link';
import { ExcerptMarkdown } from '@/components/mentions/excerpt-markdown';
import { useTaskDetail } from '@/lib/use-task-detail';

import type { DependencyWrites } from './use-work-graph';
import { type GraphLookups, ProgressBar, WorkTypeIcon } from './work-graph-labels';
import { progressText } from '@docket/work-graph/labels';
import {
  boxNeighbours,
  type GraphBoxInfo,
  linkedChain,
  type WorkGraphModel,
} from '@docket/work-graph/model';
import { taskFacts } from '@docket/work-graph/facts';
import { initiativesOf, MainInitiativePicker } from './work-graph-main-initiative';
import { WorkGraphDetailsFrame } from './work-graph-details-frame';
import { WorkGraphTaskControls } from './work-graph-task-controls';
import { WorkGraphTaskPicker } from './work-graph-task-picker';

/** Props for {@link WorkGraphInspector}. */
export interface WorkGraphInspectorProps {
  readonly orgId: string;
  /** The whole workspace's graph, which knows links to work outside this view. */
  readonly graph: WorkGraphOut;
  readonly model: WorkGraphModel;
  readonly selectedId: string;
  readonly lookups: GraphLookups;
  readonly canEdit: boolean;
  /** Whether the details are a sheet at the bottom of a phone. */
  readonly sheet: boolean;
  readonly writes: DependencyWrites;
  readonly onSelect: (id: string) => void;
  /** Show only one Task and the work connected to it, or null while it already is. */
  readonly onFocus: ((taskId: string) => void) | null;
  readonly onClose: () => void;
}

/** Props for {@link Section}. */
interface SectionProps {
  readonly title: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}

function Section({ title, action, children }: SectionProps): JSX.Element {
  return (
    <section aria-label={title} className="bg-surface rounded-corner-lg flex flex-col px-3 py-1.5">
      <div className="-mr-2 flex min-h-8 items-center justify-between">
        <h3 className="text-on-surface-variant text-label-large">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Props for {@link DetailRow}. */
interface DetailRowProps {
  readonly title: string;
  readonly leading: ReactNode;
  readonly onSelect: () => void;
}

/** Something related to the selection. Choosing it selects it in turn. */
function DetailRow({ title, leading, onSelect }: DetailRowProps): JSX.Element {
  return (
    <button
      type="button"
      onClick={onSelect}
      className="hover:bg-surface-container-highest coarse:min-h-10 coarse:py-2.5 -mx-2 flex min-h-8 items-start gap-2 rounded-md px-2 py-1.5 text-left"
    >
      <span className="flex h-5 shrink-0 items-center">{leading}</span>
      <span className="text-on-surface text-body-medium line-clamp-2 min-w-0 flex-1">{title}</span>
    </button>
  );
}

/** Props for {@link TaskRows}. */
interface TaskRowsProps {
  readonly tasks: readonly WorkGraphTask[];
  readonly onSelect: (id: string) => void;
}

function TaskRows({ tasks, onSelect }: TaskRowsProps): JSX.Element {
  return (
    <ul className="flex flex-col">
      {tasks.map((task) => (
        <li key={task.id} className="flex flex-col">
          <DetailRow
            title={task.title}
            leading={
              <StatusIcon
                type={task.category}
                label={task.statusName}
                className="size-4 shrink-0"
              />
            }
            onSelect={() => {
              onSelect(task.id);
            }}
          />
        </li>
      ))}
    </ul>
  );
}

/** The Task links of the whole workspace, not only of what is on screen. */
function useTaskLinks(graph: WorkGraphOut) {
  return useMemo(() => {
    const before = new Map<string, string[]>();
    const after = new Map<string, string[]>();
    for (const edge of graph.dependencies) {
      if (edge.kind !== 'task') continue;
      before.set(edge.blockedId, [...(before.get(edge.blockedId) ?? []), edge.blockingId]);
      after.set(edge.blockingId, [...(after.get(edge.blockingId) ?? []), edge.blockedId]);
    }
    return { before, after };
  }, [graph]);
}

/** Props for {@link TaskDependencies}. */
interface TaskDependenciesProps extends Pick<
  WorkGraphInspectorProps,
  'graph' | 'canEdit' | 'writes' | 'onSelect'
> {
  readonly task: WorkGraphTask;
}

/** Both directions of a Task's dependencies, each with one button that changes it. */
function TaskDependencies({
  graph,
  task,
  canEdit,
  writes,
  onSelect,
}: TaskDependenciesProps): JSX.Element {
  const links = useTaskLinks(graph);
  const byId = useMemo(
    () => new Map(graph.tasks.map((item) => [item.id as string, item])),
    [graph.tasks],
  );
  const find = (ids: readonly string[] | undefined) =>
    (ids ?? []).flatMap((id) => byId.get(id) ?? []);
  const sides = [
    {
      title: 'Blocked by',
      change: 'Change what blocks this',
      tasks: find(links.before.get(task.id)),
      // Anything this Task already holds back cannot also come before it.
      exclude: new Set([task.id, ...linkedChain(task.id, links.after)]),
      pair: (other: string) => ({ blockingId: other, blockedId: task.id }),
    },
    {
      title: 'Blocks',
      change: 'Change what this blocks',
      tasks: find(links.after.get(task.id)),
      exclude: new Set([task.id, ...linkedChain(task.id, links.before)]),
      pair: (other: string) => ({ blockingId: task.id, blockedId: other }),
    },
  ];
  return (
    <>
      {sides
        .filter((side) => canEdit || side.tasks.length > 0)
        .map((side) => (
          <Section
            key={side.title}
            title={side.title}
            action={
              canEdit ? (
                <WorkGraphTaskPicker
                  graph={graph}
                  chosen={side.tasks}
                  exclude={side.exclude}
                  label={side.change}
                  onToggle={(other, chosen) => {
                    if (chosen) writes.add(side.pair(other));
                    else writes.remove(side.pair(other));
                  }}
                />
              ) : null
            }
          >
            <TaskRows tasks={side.tasks} onSelect={onSelect} />
          </Section>
        ))}
    </>
  );
}

/** Props for {@link Description}. */
interface DescriptionProps {
  readonly orgId: string;
  readonly taskId: string;
}

/** The most of a description to read, which is more than three lines can show. */
const EXCERPT = 600;

/** The panel for whatever is selected on the graph. */
export function WorkGraphInspector(props: WorkGraphInspectorProps): JSX.Element | null {
  const { orgId, graph, model, selectedId, sheet, onFocus, onClose } = props;
  const task = model.tasks.get(selectedId);
  if (task !== undefined) {
    return (
      <WorkGraphDetailsFrame
        title={task.title}
        sheet={sheet}
        closeLabel="Close task details"
        onClose={onClose}
        actions={
          <>
            {onFocus === null ? null : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  onFocus(task.id);
                }}
              >
                Show only related
              </Button>
            )}
            <OpenLink href={`/orgs/${orgId}/tasks/${task.id}`}>Open task</OpenLink>
          </>
        }
      >
        <TaskSummary orgId={orgId} task={task} lookups={props.lookups} sheet={sheet} />
        <TaskDependencies
          graph={graph}
          task={task}
          canEdit={props.canEdit}
          writes={props.writes}
          onSelect={props.onSelect}
        />
      </WorkGraphDetailsFrame>
    );
  }
  const box = model.boxes.get(selectedId);
  if (box === undefined) return null;
  return (
    <WorkGraphDetailsFrame
      title={box.title}
      sheet={sheet}
      closeLabel="Close details"
      onClose={onClose}
      actions={box.href === null ? null : <OpenLink href={box.href}>Open</OpenLink>}
    >
      <BoxDetails
        graph={graph}
        canEdit={props.canEdit}
        writes={props.writes}
        model={model}
        box={box}
        onSelect={props.onSelect}
      />
    </WorkGraphDetailsFrame>
  );
}

/** How a Task's description starts, once it is here. */
function Description({ orgId, taskId }: DescriptionProps): JSX.Element | null {
  const text = useTaskDetail(orgId, taskId).task?.description?.trim();
  if (text === undefined || text === '') return null;
  return (
    <ExcerptMarkdown
      value={text.slice(0, EXCERPT)}
      className="text-on-surface text-body-medium line-clamp-3"
    />
  );
}

/** What is set on a Task, and how its description starts. */
function TaskSummary({
  orgId,
  task,
  lookups,
  sheet,
}: Pick<WorkGraphInspectorProps, 'orgId' | 'lookups' | 'sheet'> &
  Pick<TaskDependenciesProps, 'task'>): JSX.Element {
  const type = lookups.typeOf(task.workTypeId);
  return (
    <div className="flex flex-col gap-3">
      <WorkGraphTaskControls
        key={task.id}
        orgId={orgId}
        task={task}
        facts={taskFacts(task, lookups.book)}
        oneLine={sheet}
        type={
          type && !type.isBase ? (
            <span className="flex shrink-0 items-center gap-1.5">
              <WorkTypeIcon type={type} />
              {type.name}
            </span>
          ) : null
        }
      />
      <Description orgId={orgId} taskId={task.id} />
    </div>
  );
}

/** The Initiative a Project is shown under, when it has more than one to choose from. */
function MainInitiative({
  graph,
  box,
  canEdit,
  writes,
}: Pick<WorkGraphInspectorProps, 'graph' | 'canEdit' | 'writes'> &
  Pick<BoxDetailsProps, 'box'>): JSX.Element | null {
  const project = graph.projects.find((item) => item.id === box.project?.id);
  if (project === undefined) return null;
  const [main, ...others] = initiativesOf(graph, project);
  if (main === undefined || others.length === 0) return null;
  return (
    <>
      <Section
        title="Shown in"
        action={
          canEdit ? <MainInitiativePicker graph={graph} project={project} writes={writes} /> : null
        }
      >
        <span className="text-on-surface text-body-medium py-1.5">{main.name}</span>
      </Section>
      <Section title="Also in">
        {others.map((initiative) => (
          <span key={initiative.id} className="text-on-surface text-body-medium py-1.5">
            {initiative.name}
          </span>
        ))}
      </Section>
    </>
  );
}

/** Props for {@link BoxDetails}. */
interface BoxDetailsProps extends Pick<
  WorkGraphInspectorProps,
  'graph' | 'canEdit' | 'writes' | 'model' | 'onSelect'
> {
  readonly box: GraphBoxInfo;
}

/** What a Project or group waits for, what waits for it, and the work in it that can be done now. */
function BoxDetails({
  graph,
  canEdit,
  writes,
  model,
  box,
  onSelect,
}: BoxDetailsProps): JSX.Element {
  const ready = box.taskIds
    .flatMap((id) => model.tasks.get(id) ?? [])
    .filter((task) => !task.blocked && !isClosedWork(task));
  const sides = [
    { title: 'Blocked by', boxes: boxNeighbours(model, box, 'before') },
    { title: 'Blocks', boxes: boxNeighbours(model, box, 'after') },
  ];
  return (
    <>
      <div className="flex flex-col">
        <span className="text-on-surface text-body-medium">{progressText(box) ?? 'No tasks'}</span>
        <ProgressBar box={box} />
      </div>
      <MainInitiative graph={graph} box={box} canEdit={canEdit} writes={writes} />
      {sides
        .filter((side) => side.boxes.length > 0)
        .map((side) => (
          <Section key={side.title} title={side.title}>
            {side.boxes.map((other) => (
              <DetailRow
                key={other.id}
                title={other.title}
                leading={
                  <Folder aria-hidden="true" className="text-on-surface-variant size-4 shrink-0" />
                }
                onSelect={() => {
                  onSelect(other.id);
                }}
              />
            ))}
          </Section>
        ))}
      {ready.length > 0 ? (
        <Section title="Not blocked">
          <TaskRows tasks={ready} onSelect={onSelect} />
        </Section>
      ) : null}
    </>
  );
}

/** Props for {@link OpenLink}. */
interface OpenLinkProps {
  readonly href: string;
  readonly children: string;
}

function OpenLink({ href, children }: OpenLinkProps): JSX.Element {
  return (
    <Button asChild variant="secondary" size="sm">
      <Link href={href}>{children}</Link>
    </Button>
  );
}
