/** What is known about the selected Task, Project or group. */
import { isClosedWork } from '@docket/work/work-graph';
import type { WorkGraphTask } from '@docket/work/work-graph-contract';

import type { WorkGraphCardData } from '../card-data';
import { taskFacts } from '../facts';
import { progressText } from '../labels';
import { boxNeighbours, type GraphBoxInfo } from '../model';
import { type CardFact, factGrid } from './fact-line';
import type { CardHost } from './host';
import { progressBar } from './map-labels';
import type { CardScene } from './state';

/** Rows of one list to show before the person asks for the rest. */
const FEW = 5;

/** What the details need. */
export interface DetailsInput {
  readonly host: CardHost;
  readonly data: WorkGraphCardData;
  readonly scene: CardScene;
  readonly onSelect: (id: string | null) => void;
  /** Show only this item and the work connected to it. */
  readonly onOpen: (scope: ScopeRef) => void;
}

/** One item the graph can be limited to. */
interface ScopeRef {
  readonly kind: string;
  readonly id: string;
}

interface Item {
  readonly id: string;
  readonly title: string;
  readonly glyph: HTMLElement | null;
}

/** A titled list whose rows select what they name, or null when it is empty. */
function list(input: DetailsInput, label: string, items: readonly Item[]): HTMLElement | null {
  if (items.length === 0) return null;
  const { host } = input;
  const { node, body } = host.section({ label });
  const add = (some: readonly Item[]): void => {
    for (const { id, title, glyph } of some) {
      const row = host.row({ anchor: glyph, title });
      body.append(
        host.actionRow(row, title, 'Show', () => {
          input.onSelect(id);
        }),
      );
    }
  };
  add(items.length <= FEW + 1 ? items : items.slice(0, FEW));
  if (items.length > FEW + 1) {
    const more = host.button(`Show ${String(items.length - FEW)} more`, () => {
      more.remove();
      add(items.slice(FEW));
    });
    node.append(more);
  }
  return node;
}

const taskItems = (host: CardHost, tasks: readonly WorkGraphTask[]): readonly Item[] =>
  tasks.map(({ id, title, category }) => ({ id, title, glyph: host.stateGlyph(category) }));

function heading({ host, onSelect }: DetailsInput, title: string): HTMLElement {
  const head = host.el('div', 'wg-details-head');
  const name = host.el('h2', 'wg-details-title', title);
  name.tabIndex = -1;
  const close = host.iconOnly('close', 'Close details', () => {
    onSelect(null);
  });
  head.append(name, close);
  return head;
}

/** What is set on a Task, then its type and its Project. The lists below say what it blocks. */
function taskFactGrid({ host, data, scene }: DetailsInput, task: WorkGraphTask): HTMLElement {
  const { projects, workTypes } = data.graph;
  const project = projects.find((item) => item.id === task.projectId);
  const type = workTypes.find((item) => item.id === task.workTypeId);
  const more = (kind: 'project' | 'type', text: string | undefined): readonly CardFact[] =>
    text === undefined ? [] : [{ key: kind, kind, text, spoken: text }];
  return factGrid(host, task, [
    ...taskFacts(task, scene.book).filter(({ kind }) => kind !== 'blocks'),
    ...more('type', type?.isBase === false ? type.name : undefined),
    ...more('project', project?.name),
  ]);
}

function taskDetails(input: DetailsInput, task: WorkGraphTask): readonly (HTMLElement | null)[] {
  const { host, data, scene } = input;
  const find = (ids: readonly string[] | undefined) =>
    taskItems(
      host,
      (ids ?? []).flatMap((id) => scene.model.tasks.get(id) ?? []),
    );
  const blocks = find(scene.model.links.after.get(task.id));
  const elsewhere = scene.book.waitingFor(task.id) - blocks.length;
  const related = data.about?.kind === 'task' && data.about.id === task.id;
  return [
    heading(input, task.title),
    taskFactGrid(input, task),
    list(input, 'Blocked by', find(scene.model.links.before.get(task.id))),
    list(input, 'Blocks', blocks),
    elsewhere > 0
      ? host.el('p', 'wg-elsewhere', `Blocks ${String(elsewhere)} more outside this view`)
      : null,
    host.footer([
      openButton(input, `/orgs/${data.orgId}/tasks/${task.id}`),
      related
        ? null
        : host.button('Show only related', () => {
            input.onOpen({ kind: 'task', id: task.id });
          }),
    ]),
  ];
}

const openButton = ({ host }: DetailsInput, href: string) =>
  host.button(
    'Open in Docket',
    () => {
      host.link(href);
    },
    { tonal: true },
  );

const SCOPES = new Set(['project', 'initiative', 'program']);

/** Draw the details of an item, or null when it is not in the graph. */
export function drawDetails(input: DetailsInput, id: string): HTMLElement | null {
  const { model } = input.scene;
  const task = model.tasks.get(id);
  const box = model.boxes.get(id);
  const parts = task ? taskDetails(input, task) : box ? boxDetails(input, box) : null;
  if (parts === null) return null;
  const node = input.host.el('section', 'wg-details');
  node.setAttribute('aria-label', 'Details');
  node.append(...parts.filter((part) => part !== null));
  return node;
}

/** The scope a box stands for, or null when it stands for a value or for what is already shown. */
function scopeOfBox(data: WorkGraphCardData, boxId: string) {
  const [kind = '', id = ''] = boxId.split(':');
  const known = [...data.graph.projects, ...data.graph.initiatives, ...data.graph.programs];
  if (!SCOPES.has(kind) || id === data.about?.id) return null;
  return known.some((item) => item.id === id) ? { kind, id } : null;
}

function boxDetails(input: DetailsInput, box: GraphBoxInfo): readonly (HTMLElement | null)[] {
  const { host, data, scene } = input;
  const { model } = scene;
  const near = (side: 'before' | 'after') =>
    boxNeighbours(model, box, side).map(({ id, title }) => ({
      id,
      title,
      glyph: host.kindIcon('project'),
    }));
  const ready = box.taskIds
    .flatMap((id) => model.tasks.get(id) ?? [])
    .filter((task) => !task.blocked && !isClosedWork(task));
  const facts = host.el('div', 'wg-facts');
  facts.append(host.el('span', '', progressText(box) ?? 'No tasks'));
  const bar = progressBar(host, box);
  if (bar !== null) facts.append(bar);
  const scope = scopeOfBox(data, box.id);
  return [
    heading(input, box.title),
    facts,
    list(input, 'Blocked by', near('before')),
    list(input, 'Blocks', near('after')),
    list(input, 'Not blocked', taskItems(host, ready)),
    host.footer([
      box.href === null ? null : openButton(input, box.href),
      scope === null
        ? null
        : host.button(data.holds === 'projects' ? 'Show tasks' : 'Show only this', () => {
            input.onOpen(scope);
          }),
    ]),
  ];
}
