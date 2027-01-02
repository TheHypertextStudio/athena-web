import type { WorkGraphMap } from '@docket/work/work-graph-map';

import { homeCamera, type Viewport } from '../camera';

import type { CardHost } from './host';

/** Where a conversation shows only the first rows of a map, offer the rest. */
export function offerRest(
  host: CardHost,
  stage: HTMLElement,
  map: WorkGraphMap,
  view: Viewport,
): void {
  if (host.fullscreen || !host.canDisplay('fullscreen')) return;
  const camera = homeCamera(map, view);
  const boxes = [...map.items.values()].filter((item) => item.level === 'container');
  const hidden = boxes.some((box) => {
    const top = box.y * camera.zoom + camera.y;
    return top < 0 || top + box.height * camera.zoom > view.height;
  });
  if (!hidden) return;
  const show = () => void host.requestDisplayMode('fullscreen');
  stage.append(host.button(`Show all ${String(boxes.length)} projects`, show, { tonal: true }));
}
