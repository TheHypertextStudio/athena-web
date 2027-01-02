/** Where the parts of a card go, in a conversation and on a full screen. */
import type { WorkGraphMap } from '@docket/work/work-graph-map';

import type { Camera, Viewport } from '../camera';
import type { CardHost } from './host';

/** Space around the graph inside its frame. */
export const INSETS = { top: 12, right: 12, bottom: 12, left: 12 } as const;

/** About how tall the floating tools of a full-screen map are. */
export const CHROME_HEIGHT = 80;

/** How wide the details are where they float over a full-screen map. */
const DETAILS_WIDTH = 320;

/** What goes on a card. */
export interface CardParts {
  /** The heading, the tools and whatever they have open. */
  readonly parts: readonly HTMLElement[];
  readonly body: HTMLElement;
  /** True when the map takes the whole screen and the other parts float over it. */
  readonly full: boolean;
}

/**
 * How tall to make a card's map so it ends under a whole row, or null when no row fits.
 *
 * @param map - A layout that is too tall for the card.
 * @param camera - The view it opens on.
 * @param most - The tallest the card may be.
 */
export function wholeRows(map: WorkGraphMap, camera: Camera, most: number): number | null {
  const spans = [...map.items.values()]
    .filter((item) => item.level === 'container')
    .map(({ y, height }) => ({
      top: y * camera.zoom + camera.y,
      bottom: (y + height) * camera.zoom + camera.y,
    }));
  const ends = spans
    .map((span) => span.bottom)
    .filter((end) => end + INSETS.bottom <= most)
    .filter((end) => spans.every((span) => span.top >= end || span.bottom <= end));
  return ends.length === 0 ? null : Math.ceil(Math.max(...ends)) + INSETS.bottom;
}

/** Put the parts on the card. */
export function placeParts(host: CardHost, root: HTMLElement, { parts, body, full }: CardParts) {
  root.classList.toggle('wg-full', full);
  if (!full) {
    root.replaceChildren(...parts, body);
    return;
  }
  const chrome = host.el('div', 'wg-chrome');
  chrome.append(...parts);
  root.replaceChildren(chrome, body);
  const under = chrome.offsetTop + chrome.offsetHeight + 8;
  root.style.setProperty('--wg-under-chrome', `${String(under)}px`);
}

/** What floats over the edges of a full-screen map, which the graph keeps clear of. */
export function coveredEdges(root: HTMLElement, detailsOpen: boolean): Viewport['insets'] {
  const under = Number.parseFloat(root.style.getPropertyValue('--wg-under-chrome'));
  const details = detailsOpen ? DETAILS_WIDTH + INSETS.right : 0;
  return {
    ...INSETS,
    top: Number.isNaN(under) ? INSETS.top : under,
    right: INSETS.right + details,
  };
}
