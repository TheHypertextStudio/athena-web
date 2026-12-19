'use client';

/**
 * `components/plan-canvas/plan-project-node` — a project as a container of its task rows.
 *
 * @remarks
 * Built on the Task graph's swimlane container: a hairline lane with a header band, sized by the
 * layout to the rows it holds, drawn beneath them. The header (see `plan-project-header`) carries
 * what a person reads to know which project this is, and the initiatives it also belongs to, which
 * is how the many-to-many relationship stays visible without a second frame. Membership links land
 * on the quiet handles; dependencies are drawn from the named ones.
 */
import { cn } from '@docket/ui/lib/utils';
import { surfaceToneColor } from '@docket/ui/primitives';
import { Handle, type NodeProps, Position } from '@xyflow/react';
import { memo, type JSX } from 'react';

import { usePlanCanvasActions } from './plan-canvas-context';
import { PLAN_PROJECT_HEADER, PLAN_PROJECT_PADDING, type PlanProjectNodeData } from './plan-nodes';
import { PlanProjectHeader } from './plan-project-header';
import { PlanProjectBody } from './plan-project-tasks';
import {
  PlanDependencyHandle,
  planCardClasses,
  PLAN_CHECK_LABEL,
  planHandleClasses,
  planNodeTransitionName,
} from './plan-status';

/** The container's accessible label: its title, kind, state, task count, and open checks. */
function projectLabel(node: PlanProjectNodeData): string {
  const parts = [
    node.title,
    'project',
    node.status === 'draft' ? 'draft' : 'created',
    `${String(node.taskCount)} ${node.taskCount === 1 ? 'task' : 'tasks'}`,
  ];
  if (node.checkCount > 0) parts.push(PLAN_CHECK_LABEL.toLowerCase());
  return parts.join(', ');
}

function PlanProjectNodeComponent({ id, data, selected, dragging }: NodeProps): JSX.Element {
  const node = data as PlanProjectNodeData;
  const actions = usePlanCanvasActions();
  const changed = new Set(node.changedFields);
  return (
    <div
      role="treeitem"
      aria-selected={selected}
      aria-label={projectLabel(node)}
      data-plan-ref={id}
      data-plan-kind="project"
      data-plan-status={node.status}
      style={{ viewTransitionName: planNodeTransitionName(id) }}
      className={cn(
        surfaceToneColor('floating'),
        'group rounded-corner-lg relative size-full',
        planCardClasses(node.entered, selected, dragging ? 'lifted' : 'raised'),
      )}
    >
      <Handle
        id="link"
        type="target"
        position={Position.Left}
        style={{ top: PLAN_PROJECT_HEADER / 2 }}
        className={planHandleClasses('!size-2')}
      />
      <Handle
        id="link-top"
        type="target"
        position={Position.Top}
        style={{ left: PLAN_PROJECT_PADDING * 2 }}
        className={planHandleClasses('!size-2')}
      />
      <PlanDependencyHandle id="dep-in" type="target" position={Position.Top} size="!size-2" />
      <PlanProjectHeader
        node={node}
        changed={changed}
        onToggleTasks={
          actions === null
            ? undefined
            : () => {
                actions.toggleTasks(id);
              }
        }
      />
      <PlanProjectBody id={id} node={node} actions={actions} />
      <PlanDependencyHandle id="dep-out" type="source" position={Position.Bottom} size="!size-2" />
    </div>
  );
}

/** Memoised so a task row edit does not re-render every container. */
const PlanProjectNode = memo(PlanProjectNodeComponent);
export default PlanProjectNode;
