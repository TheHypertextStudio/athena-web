/** Decide how much text fits in a box, so that a line is shown whole or not at all. */

let titleFont = '500 14px "IBM Plex Sans", sans-serif';

/** The space Docket's body text adds after each letter, which a canvas does not measure. */
let letterSpace = 0.25;

/** Line heights of the text styles used on the graph, in pixels. */
export const LINE = { body: 20, heading: 24 } as const;

const widths = new Map<string, number>();
let measurer: CanvasRenderingContext2D | null | undefined;

/** Measure titles in another typeface, for a page that does not use Docket's text styles. */
export function measureTitlesIn(family: string): void {
  const font = `500 14px ${family}`;
  if (font === titleFont) return;
  titleFont = font;
  letterSpace = 0;
  widths.clear();
}

/** How wide a title is at the graph's title size. Estimated where there is no canvas, as in tests. */
export function titleWidth(title: string): number {
  const known = widths.get(title);
  if (known !== undefined) return known;
  measurer ??= document.createElement('canvas').getContext('2d');
  let width = title.length * 7.2;
  if (measurer) {
    measurer.font = titleFont;
    width = measurer.measureText(title).width + title.length * letterSpace;
  }
  widths.set(title, width);
  return width;
}

/** The width a title may use and the height of its card, in pixels. */
export interface TextBox {
  readonly width: number;
  readonly height: number;
}

/** How many lines a title gets, and how many lines are left under it. */
export interface TextFit {
  readonly titleLines: number;
  readonly spareLines: number;
}

/** The least space above and below the text. */
const EDGE = 4;

/** The space above the text once it has as much as it can use. */
const ROOMY_EDGE = 8;

/** The space above `lines` of text, which shrinks before a line is given up. */
export function topPadding(height: number, lines: number): number {
  return Math.max(0, Math.min(ROOMY_EDGE, (height - lines * LINE.body) / 2));
}

/** How many lines a title takes at a width. */
export function titleLinesNeeded(title: string, width: number): number {
  // Words do not fill a line exactly, so allow a little for the ragged edge.
  const share = titleWidth(title) / Math.max(1, width);
  return share <= 1 ? 1 : Math.ceil(share + 0.08);
}

/**
 * Fit a title and count the whole lines left for details.
 *
 * @param title - The title.
 * @param box - The width for text, and the whole height of the card.
 */
export function fitTitle(title: string, box: TextBox, most = 3): TextFit {
  const rows = Math.max(1, Math.floor((box.height - EDGE * 2 + 1) / LINE.body));
  const titleLines = Math.max(1, Math.min(titleLinesNeeded(title, box.width), rows, most));
  return { titleLines, spareLines: rows - titleLines };
}
