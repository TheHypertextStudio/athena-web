import '@testing-library/jest-dom/vitest';

import { cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TaskViewDefinition, TaskViewRow } from '@docket/work/work-view-contract';

import { ObjectContextMenuProvider } from '../../src/components/context-menu/object-context-menu';
import { SelectionProvider } from '../../src/components/selection';
import {
  objectForWorkViewRow,
  workViewRowInteractionPolicy,
  workViewSelectionObjects,
} from '../../src/components/work-views/work-view-object';
import { WorkBoard } from '../../src/components/work-views/work-board';
import { ActionRegistryProvider } from '../../src/lib/actions/registry-context';
import { createActionRegistry, defineActionDomain } from '../../src/lib/actions/registry';

const dnd = vi.hoisted(() => ({
  source: null as { readonly data: unknown } | null,
  droppables: [] as unknown[],
  draggables: [] as unknown[],
  monitors: [] as { readonly onDragEnd?: (event: unknown) => void }[],
}));

vi.mock('@dnd-kit/react', () => ({
  useDragOperation: () => ({ source: dnd.source, target: null }),
  useDroppable: (input: unknown) => {
    dnd.droppables.push(input);
    return { ref: vi.fn(), isDropTarget: false };
  },
  useDraggable: (input: unknown) => {
    dnd.draggables.push(input);
    return { ref: vi.fn(), isDragging: false };
  },
  useDragDropMonitor: (handlers: { readonly onDragEnd?: (event: unknown) => void }) => {
    dnd.monitors.push(handlers);
  },
}));

const ROUTE_ORGANIZATION_ID = '01ARZ3NDEKTSV4RRFFQ69G5FA0';
const FOREIGN_ORGANIZATION_ID = '01ARZ3NDEKTSV4RRFFQ69G5FB0';

const definition = TaskViewDefinition.parse({
  version: 2,
  target: 'task',
  filter: null,
  arrangement: { groupBy: 'status', subGroupBy: null, orderBy: [] },
  presentation: {
    layout: 'board',
    properties: [],
    density: 'compact',
    showEmptyGroups: true,
  },
});

function task(
  id: string,
  title: string,
  organizationId = ROUTE_ORGANIZATION_ID,
  isContext = false,
) {
  return TaskViewRow.parse({
    target: 'task',
    organizationId,
    id,
    title,
    status: 'todo',
    priority: 'medium',
    assignee: null,
    delegate: null,
    team: '01ARZ3NDEKTSV4RRFFQ69G5FC0',
    project: null,
    program: null,
    cycle: null,
    milestone: null,
    parent: null,
    labels: [],
    creator: null,
    startDate: null,
    dueDate: null,
    createdAt: '2026-08-21T12:00:00.000Z',
    updatedAt: '2026-08-21T12:00:00.000Z',
    estimate: null,
    estimateMinutes: null,
    blocked: false,
    blocking: false,
    unfiled: true,
    archived: false,
    manualRank: 'a0',
    isContext,
  });
}

const local = task('01ARZ3NDEKTSV4RRFFQ69G5FD0', 'Local task');
const foreign = task('01ARZ3NDEKTSV4RRFFQ69G5FD1', 'Foreign task', FOREIGN_ORGANIZATION_ID);
const context = task('01ARZ3NDEKTSV4RRFFQ69G5FD2', 'Context task', ROUTE_ORGANIZATION_ID, true);

function rowInteraction(row: typeof local) {
  return workViewRowInteractionPolicy(row, ROUTE_ORGANIZATION_ID);
}

function menuRegistry() {
  const registry = createActionRegistry();
  registry.register(
    'task',
    defineActionDomain('task', [
      {
        id: 'task.open',
        label: 'Open task',
        objectKinds: ['task'],
        run: () => undefined,
      },
      {
        id: 'task.copy',
        label: 'Copy',
        objectKinds: ['task'],
        section: 'share',
        run: () => undefined,
      },
      {
        id: 'task.move',
        label: 'Move task',
        objectKinds: ['task'],
        section: 'organize',
        run: () => undefined,
      },
    ]),
  );
  return registry;
}

interface DndDragSource {
  readonly data: unknown;
}

interface DndDropTarget {
  readonly id: string;
}

interface DndInputData {
  readonly kind?: string;
  readonly path?: readonly string[];
  readonly effectLabel?: string | null;
  readonly canDrop?: boolean;
  readonly target?: DndDropTarget;
}

interface DndInput {
  readonly id: string;
  readonly type: string;
  readonly disabled?: boolean;
  readonly accept?: (source: DndDragSource) => boolean;
  readonly collisionPriority?: number;
  readonly data?: DndInputData;
}

function inputs(type: string): readonly DndInput[] {
  return dnd.droppables.filter((candidate): candidate is DndInput => {
    if (typeof candidate !== 'object' || candidate === null || !('type' in candidate)) {
      return false;
    }
    return candidate.type === type;
  });
}

function sourceFor(row: typeof local, path: readonly string[]) {
  const object = objectForWorkViewRow(row);
  return {
    data: {
      kind: 'docket-object' as const,
      object,
      objects: [object],
      sourceSurfaceId: `work-board:${JSON.stringify(path)}`,
      actionScope: rowInteraction(row).actionScope,
    },
  };
}

function renderBoard(
  onDrop = vi.fn(),
  groupPages = [
    { path: ['todo'], rows: [local, foreign, context], nextCursor: null, loading: false },
    { path: ['started'], rows: [], nextCursor: null, loading: false },
  ],
  immutableTodo = false,
) {
  const onActivate = vi.fn();
  const items = workViewSelectionObjects(
    groupPages.flatMap((page) => page.rows),
    ROUTE_ORGANIZATION_ID,
  );
  const view = () => (
    <ActionRegistryProvider registry={menuRegistry()}>
      <ObjectContextMenuProvider>
        <SelectionProvider
          surfaceId={`${ROUTE_ORGANIZATION_ID}:task:test`}
          organizationId={ROUTE_ORGANIZATION_ID}
          actionScope="all"
          items={items}
        >
          <WorkBoard
            target="task"
            definition={definition}
            totalCount={101}
            groups={[
              { path: ['todo'], key: 'todo', label: 'Todo', count: 101, mutable: !immutableTodo },
              { path: ['started'], key: 'started', label: 'Started', count: 0, mutable: true },
            ]}
            groupPages={groupPages}
            hiddenColumns={new Set()}
            canContribute
            rowInteraction={rowInteraction}
            onCreate={vi.fn()}
            onActivate={onActivate}
            onDrop={onDrop}
            onLoadMore={vi.fn()}
          />
        </SelectionProvider>
      </ObjectContextMenuProvider>
    </ActionRegistryProvider>
  );
  render(view());
  return { onActivate };
}

function rightClick(element: Element): MouseEvent {
  const event = createEvent.contextMenu(element, {
    clientX: 120,
    clientY: 80,
    bubbles: true,
    cancelable: true,
  });
  fireEvent(element, event);
  return event as MouseEvent;
}

beforeEach(() => {
  cleanup();
  dnd.source = null;
  dnd.droppables.length = 0;
  dnd.draggables.length = 0;
  dnd.monitors.length = 0;
});

describe('WorkBoard route-owned row interaction policy', () => {
  it('keeps foreign navigation but excludes context rows from the board and its count', () => {
    const { onActivate } = renderBoard();

    const localCard = screen.getByRole('article', { name: 'Local task' });
    const foreignCard = screen.getByRole('article', { name: 'Foreign task' });

    expect(localCard).toHaveAttribute('data-object-id', local.id);
    expect(localCard).toHaveClass('cursor-grab');
    expect(foreignCard).toHaveAttribute('data-object-id', foreign.id);
    expect(foreignCard).toHaveAttribute('data-object-action-scope', 'reference');
    expect(foreignCard).not.toHaveClass('cursor-grab');
    expect(screen.queryByRole('article', { name: 'Context task' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Todo column' })).toHaveTextContent('Todo101');
    expect(screen.getByRole('checkbox', { name: 'Select Local task' })).toBeEnabled();
    expect(screen.queryByRole('checkbox', { name: 'Select Foreign task' })).toBeNull();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Local task' }));
    expect(screen.getByRole('checkbox', { name: 'Select Local task' })).toBeChecked();

    fireEvent.click(screen.getByRole('link', { name: 'Foreign task' }));
    expect(onActivate).toHaveBeenNthCalledWith(1, foreign);

    const relationTargets = inputs('docket-relation-target');
    expect(relationTargets.find((input) => input.data?.target?.id === local.id)?.disabled).toBe(
      false,
    );
    expect(relationTargets.find((input) => input.data?.target?.id === foreign.id)?.disabled).toBe(
      true,
    );
    expect(relationTargets.find((input) => input.data?.target?.id === context.id)).toBeUndefined();
  });

  it('limits a foreign object menu to single-row Open and Copy actions', async () => {
    renderBoard();

    const foreignCard = screen.getByRole('article', { name: 'Foreign task' });
    expect(rightClick(foreignCard).defaultPrevented).toBe(true);
    await waitFor(() => {
      expect(screen.getByRole('menuitem', { name: 'Open task' })).toBeVisible();
    });
    expect(screen.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: 'Move task' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull();
    });

    expect(screen.queryByRole('article', { name: 'Context task' })).toBeNull();
  });

  it('keeps source-person groups readable without creation or assignment drag targets', () => {
    const onDrop = vi.fn();
    dnd.source = sourceFor(local, ['todo']);
    renderBoard(onDrop, undefined, true);
    expect(screen.queryByRole('button', { name: 'Create in Todo' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Create in Started' })).toBeVisible();
    expect(screen.getByRole('article', { name: 'Local task' })).not.toHaveClass('cursor-grab');
    const cells = inputs('work-board-cell');
    const immutableCell = cells.find((cell) => cell.data?.path?.[0] === 'todo');
    const mutableCell = cells.find((cell) => cell.data?.path?.[0] === 'started');
    expect(immutableCell?.disabled).toBe(true);
    expect(mutableCell?.accept?.(dnd.source)).toBe(false);
    for (const destination of [immutableCell, mutableCell]) {
      for (const monitor of dnd.monitors)
        monitor.onDragEnd?.({
          operation: { source: dnd.source, target: { data: destination?.data } },
        });
    }
    dnd.source = sourceFor(local, ['started']);
    for (const monitor of dnd.monitors)
      monitor.onDragEnd?.({
        operation: { source: dnd.source, target: { data: immutableCell?.data } },
      });
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('registers mutable board destinations before a pointer drag has a source', () => {
    dnd.source = null;
    renderBoard();

    const cells = inputs('work-board-cell');
    expect(cells).toHaveLength(2);
    for (const cell of cells) {
      expect(cell.disabled).toBe(false);
      expect(cell.data?.effectLabel).toMatch(/^Move to /);
    }
  });

  it('accepts a writable source synchronously without waiting for a render', () => {
    dnd.source = null;
    renderBoard();
    const cells = inputs('work-board-cell');
    expect(cells).toHaveLength(2);
    for (const cell of cells) {
      expect(cell.collisionPriority).toBe(2);
      expect(cell.accept?.(sourceFor(local, ['todo']))).toBe(true);
      expect(cell.accept?.(sourceFor(foreign, ['todo']))).toBe(false);
    }
  });

  it('does not advertise or commit board destinations for a foreign source', () => {
    const onDrop = vi.fn();
    dnd.source = sourceFor(foreign, ['todo']);
    renderBoard(onDrop);

    const cells = inputs('work-board-cell');
    expect(cells).toHaveLength(2);
    for (const cell of cells) {
      expect(cell.disabled).toBe(false);
      expect(cell.accept?.(dnd.source)).toBe(false);
    }

    const destination = cells.find((cell) => cell.data?.path?.[0] === 'started');
    if (destination === undefined) throw new Error('expected the Started destination');
    const event = {
      operation: { source: dnd.source, target: { id: destination.id, data: destination.data } },
    };
    for (const monitor of dnd.monitors) monitor.onDragEnd?.(event);
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('does not advertise or commit destinations for a reference-scoped local payload', () => {
    const onDrop = vi.fn();
    const localSource = sourceFor(local, ['todo']);
    dnd.source = {
      data: {
        ...localSource.data,
        actionScope: 'reference',
      },
    };
    renderBoard(onDrop);

    const cells = inputs('work-board-cell');
    expect(cells).toHaveLength(2);
    for (const cell of cells) {
      expect(cell.disabled).toBe(false);
      expect(cell.accept?.(dnd.source)).toBe(false);
    }

    const destination = cells.find((cell) => cell.data?.path?.[0] === 'started');
    if (destination === undefined) throw new Error('expected the Started destination');
    const event = {
      operation: { source: dnd.source, target: { id: destination.id, data: destination.data } },
    };
    for (const monitor of dnd.monitors) monitor.onDragEnd?.(event);
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('does not authorize a context membership from a direct row with the same id', () => {
    const sharedId = '01ARZ3NDEKTSV4RRFFQ69G5FD3';
    const directMembership = task(sharedId, 'Direct membership');
    const contextMembership = task(sharedId, 'Context membership', ROUTE_ORGANIZATION_ID, true);
    const onDrop = vi.fn();
    dnd.source = sourceFor(contextMembership, ['started']);
    renderBoard(onDrop, [
      {
        path: ['started'],
        rows: [contextMembership],
        nextCursor: null,
        loading: false,
      },
      { path: ['todo'], rows: [directMembership], nextCursor: null, loading: false },
    ]);

    const cells = inputs('work-board-cell');
    for (const cell of cells) {
      expect(cell.disabled).toBe(false);
      expect(cell.accept?.(dnd.source)).toBe(false);
    }
    const destination = cells.find((cell) => cell.data?.path?.[0] === 'todo');
    if (destination === undefined) throw new Error('expected the Todo destination');
    const event = {
      operation: { source: dnd.source, target: { id: destination.id, data: destination.data } },
    };
    for (const monitor of dnd.monitors) monitor.onDragEnd?.(event);
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('accepts and commits a group-loaded local source', () => {
    const onDrop = vi.fn();
    dnd.source = sourceFor(local, ['todo']);
    renderBoard(onDrop);

    const cells = inputs('work-board-cell');
    for (const cell of cells) {
      expect(cell.disabled).toBe(false);
      expect(cell.accept?.(dnd.source)).toBe(true);
      expect(cell.data?.effectLabel).toMatch(/^Move to /);
    }

    const destination = cells.find((cell) => cell.data?.path?.[0] === 'started');
    if (destination === undefined) throw new Error('expected the Started destination');
    const event = {
      operation: { source: dnd.source, target: { id: destination.id, data: destination.data } },
    };
    for (const monitor of dnd.monitors) monitor.onDragEnd?.(event);
    expect(onDrop).toHaveBeenCalledWith({
      item: local,
      sourcePath: ['todo'],
      destinationPath: ['started'],
      beforeId: null,
      afterId: null,
    });
  });

  it('records the board membership before a selection-surface drag can finish', () => {
    const onDrop = vi.fn();
    const selectionSource = sourceFor(local, ['todo']);
    dnd.source = {
      data: {
        ...selectionSource.data,
        sourceSurfaceId: `${ROUTE_ORGANIZATION_ID}:task:test`,
      },
    };
    renderBoard(onDrop);

    fireEvent.pointerDown(screen.getByRole('article', { name: 'Local task' }));

    const destination = inputs('work-board-cell').find(
      (cell) => cell.data?.path?.[0] === 'started',
    );
    if (destination === undefined) throw new Error('expected the Started destination');
    const event = {
      operation: { source: dnd.source, target: { id: destination.id, data: destination.data } },
    };
    for (const monitor of dnd.monitors) monitor.onDragEnd?.(event);

    expect(onDrop).toHaveBeenCalledWith({
      item: local,
      sourcePath: ['todo'],
      destinationPath: ['started'],
      beforeId: null,
      afterId: null,
    });
  });
});
