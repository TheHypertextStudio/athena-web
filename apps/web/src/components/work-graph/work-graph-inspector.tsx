'use client';

/** What is known about the selected Task, Project or group, and the place to change what blocks it. */
import { StatusIcon } from '@docket/ui/components';
import { X } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import { isClosedWork } from '@docket/work/work-graph';
import type { WorkGraphOut, WorkGraphTask } from '@docket/work/work-graph-contract';
import { type JSX, type ReactNode, useMemo } from 'react';

import { CanvasInspector } from '@/components/canvas/canvas-inspector';
import Link from '@/components/docket-link';
import { formatCalendarDate } from '@/lib/format-date';

import type { DependencyWrites } from './use-work-graph';
import { type GraphLookups, ProgressBar, progressText, WorkTypeIcon } from './work-graph-labels';
import { type GraphBoxInfo, linkedChain, type WorkGraphModel } from './work-graph-model';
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
    <section aria-label={title} className="flex flex-col">
      <div className="flex min-h-8 items-center justify-between">
        <h3 className="text-on-surface-variant text-label-large">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Props for {@link TaskRows}. */
interface TaskRowsProps {
  readonly tasks: readonly WorkGraphTask[];
  readonly onSelect: (id: string) => void;
  /** Names the remove button for a Task. Left out where the list cannot be changed. */
  readonly remove?: { readonly label: string; readonly onRemove: (id: string) => void } | undefined;
}

function TaskRows({ tasks, onSelect, remove }: TaskRowsProps): JSX.Element {
  return (
    <ul className="flex flex-col">
      {tasks.map((task) => (
        <li key={task.id} className="group/row flex items-center">
          <button
            type="button"
            onClick={() => {
              onSelect(task.id);
            }}
            className="hover:bg-surface-container-high coarse:min-h-10 -mx-1 flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-1 text-left"
          >
            <StatusIcon type={task.category} label={task.statusName} className="size-4 shrink-0" />
            <span className="text-on-surface text-body-medium truncate">{task.title}</span>
          </button>
          {remove === undefined ? null : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              iconOnly
              aria-label={`${remove.label}: ${task.title}`}
              title={remove.label}
              onClick={() => {
                remove.onRemove(task.id);
              }}
            >
              <X aria-hidden="true" />
            </Button>
          )}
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

/** Both directions of a Task's dependencies, each with its own add and remove. */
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
      add: 'Add a task that blocks this',
      tasks: find(links.before.get(task.id)),
      // Anything this Task already holds back cannot also come before it.
      exclude: new Set([
        task.id,
        ...(links.before.get(task.id) ?? []),
        ...linkedChain(task.id, links.after),
      ]),
      pair: (other: string) => ({ blockingId: other, blockedId: task.id }),
    },
    {
      title: 'Blocks',
      add: 'Add a task that this blocks',
      tasks: find(links.after.get(task.id)),
      exclude: new Set([
        task.id,
        ...(links.after.get(task.id) ?? []),
        ...linkedChain(task.id, links.before),
      ]),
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
                  exclude={side.exclude}
                  label={side.add}
                  onPick={(other) => {
                    writes.add(side.pair(other));
                  }}
                />
              ) : null
            }
          >
            <TaskRows
              tasks={side.tasks}
              onSelect={onSelect}
              remove={
                canEdit
                  ? {
                      label: 'Remove dependency',
                      onRemove: (other) => {
                        writes.remove(side.pair(other));
                      },
                    }
                  : undefined
              }
            />
          </Section>
        ))}
    </>
  );
}

/** A Task's status, person, date, type and Project, in one or two lines. */
function TaskFacts({
  orgId,
  graph,
  task,
  lookups,
}: Pick<WorkGraphInspectorProps, 'orgId' | 'graph' | 'lookups'> &
  Pick<TaskDependenciesProps, 'task'>): JSX.Element {
  const type = lookups.typeOf(task.workTypeId);
  const project = graph.projects.find((item) => item.id === task.projectId);
  const person = task.assigneeId === null ? null : lookups.personName(task.assigneeId);
  const due = formatCalendarDate(task.dueDate);
  const facts = [task.statusName, person, due === null ? null : `Due ${due}`].filter(Boolean);
  return (
    <div className="text-body-medium flex flex-col gap-1">
      <span className="text-on-surface">{facts.join(', ')}</span>
      {project ? (
        <Link
          href={`/orgs/${orgId}/projects/${project.id}`}
          className="text-on-surface-variant hover:text-on-surface truncate"
        >
          {project.name}
        </Link>
      ) : null}
      {type && !type.isBase ? (
        <span className="text-on-surface-variant flex items-center gap-1">
          <WorkTypeIcon type={type} />
          {type.name}
        </span>
      ) : null}
    </div>
  );
}

/** Props for {@link BoxDetails}. */
interface BoxDetailsProps extends Pick<WorkGraphInspectorProps, 'model' | 'onSelect'> {
  readonly box: GraphBoxInfo;
}

/** The boxes on one side of a box, from Project dependencies and from the Tasks inside. */
function neighbours(model: WorkGraphModel, box: GraphBoxInfo, side: 'before' | 'after') {
  const inside = new Set(box.taskIds);
  const holder = new Map(model.map.tasks.map((task) => [task.id, task.containerId]));
  const found = new Set<string>();
  for (const id of inside) {
    for (const other of model.links[side].get(id) ?? []) {
      const container = holder.get(other);
      if (!inside.has(other) && container !== undefined) found.add(container);
    }
  }
  for (const link of model.map.containerLinks) {
    if (side === 'before' && link.to === box.id) found.add(link.from);
    if (side === 'after' && link.from === box.id) found.add(link.to);
  }
  found.delete(box.id);
  return [...found].flatMap((id) => model.boxes.get(id) ?? []);
}

/** What a Project or group waits for, what waits for it, and the work in it that can be done now. */
function BoxDetails({ model, box, onSelect }: BoxDetailsProps): JSX.Element {
  const ready = box.taskIds
    .flatMap((id) => model.tasks.get(id) ?? [])
    .filter((task) => !task.blocked && !isClosedWork(task));
  const sides = [
    { title: 'Blocked by', boxes: neighbours(model, box, 'before') },
    { title: 'Blocks', boxes: neighbours(model, box, 'after') },
  ];
  return (
    <>
      <div className="flex flex-col">
        <span className="text-on-surface text-body-medium">{progressText(box) ?? 'No tasks'}</span>
        <ProgressBar box={box} />
      </div>
      {sides
        .filter((side) => side.boxes.length > 0)
        .map((side) => (
          <Section key={side.title} title={side.title}>
            {side.boxes.map((other) => (
              <button
                key={other.id}
                type="button"
                onClick={() => {
                  onSelect(other.id);
                }}
                className="hover:bg-surface-container-high coarse:min-h-10 -mx-1 flex min-h-8 items-center rounded-md px-1 text-left"
              >
                <span className="text-on-surface text-body-medium truncate">{other.title}</span>
              </button>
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

/** The panel for whatever is selected on the graph. */
export function WorkGraphInspector(props: WorkGraphInspectorProps): JSX.Element | null {
  const { orgId, graph, model, selectedId, onFocus, onClose } = props;
  const task = model.tasks.get(selectedId);
  if (task !== undefined) {
    return (
      <CanvasInspector
        wrapTitle
        title={task.title}
        leading={<StatusIcon type={task.category} label={task.statusName} />}
        closeLabel="Close task details"
        onClose={onClose}
        footer={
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
        <div className="flex flex-col gap-3">
          <TaskFacts orgId={orgId} graph={graph} task={task} lookups={props.lookups} />
          <TaskDependencies
            graph={graph}
            task={task}
            canEdit={props.canEdit}
            writes={props.writes}
            onSelect={props.onSelect}
          />
        </div>
      </CanvasInspector>
    );
  }
  const box = model.boxes.get(selectedId);
  if (box === undefined) return null;
  return (
    <CanvasInspector
      wrapTitle
      title={box.title}
      closeLabel="Close details"
      onClose={onClose}
      footer={box.href === null ? null : <OpenLink href={box.href}>Open</OpenLink>}
    >
      <div className="flex flex-col gap-3">
        <BoxDetails model={model} box={box} onSelect={props.onSelect} />
      </div>
    </CanvasInspector>
  );
}
