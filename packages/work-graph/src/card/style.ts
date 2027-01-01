/**
 * The graph's styles in a card.
 *
 * @remarks
 * Colours, type and corners come from the variables every Docket card has, which the assistant's app
 * can replace with its own. A label's colour is Docket's own, from `packages/ui/src/styles`. No text is smaller than 13 pixels, the least Gemini accepts.
 */
import type { GraphColors } from '../paint';

const COLORS: Readonly<Record<keyof GraphColors, string>> = {
  group: '--wg-group',
  container: '--color-background-tertiary',
  open: '--state-started',
  blocked: '--color-text-tertiary',
  completed: '--state-completed',
  line: '--color-text-tertiary',
  bright: '--color-ring-primary',
};

/** Read the card's colours. A canvas cannot read `light-dark()`, so the browser resolves each one. */
export function readCardColors(host: HTMLElement): GraphColors {
  const probe = document.createElement('span');
  probe.hidden = true;
  host.append(probe);
  const read = (key: keyof GraphColors): string => {
    probe.style.color = `var(${COLORS[key]})`;
    return getComputedStyle(probe).color;
  };
  const colors = {
    group: read('group'),
    container: read('container'),
    open: read('open'),
    blocked: read('blocked'),
    completed: read('completed'),
    line: read('line'),
    bright: read('bright'),
  };
  probe.remove();
  return colors;
}

/** Added to the page once. */
export const WORK_GRAPH_CARD_CSS = `
.wg { --wg-group: color-mix(in srgb, var(--color-background-secondary), var(--color-background-tertiary) 40%); display: flex; flex-direction: column; gap: 12px; }
.wg[aria-busy='true'] .wg-body { opacity: 0.6; }
.wg-body { display: flex; flex-direction: column; gap: 12px; transition: opacity 160ms; }
.wg-stage { min-width: 0; }
.wg-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.wg-tools .search { max-width: 360px; background: var(--color-background-secondary); }
.wg-tools button[aria-expanded='true'],
.wg-tools button.wg-toggle[aria-pressed='true'] { background: var(--color-background-secondary); color: var(--color-text-primary); }
.wg-legend { display: flex; margin-left: auto; align-items: center; gap: 12px; color: var(--color-text-secondary); font-size: var(--font-text-sm-size); }
.wg-legend span { display: flex; align-items: center; gap: 6px; }
.wg-swatch { width: 16px; height: 8px; border-radius: 2px; background: var(--color-text-tertiary); }
.wg-swatch.wg-open { background: var(--state-started); }
.wg-filters { display: flex; flex-wrap: wrap; gap: 6px; }
.wg-filters .chip.filter { background: var(--color-background-secondary); white-space: normal; }
.wg-panel { display: flex; flex-direction: column; gap: 8px; padding: 8px; border-radius: var(--border-radius-lg); background: var(--color-background-secondary); }
.wg-panel .tab[aria-pressed='true'] { background: var(--color-background-tertiary); }
.wg-panel .search { flex: none; max-width: 360px; }
.wg-options { display: flex; flex-wrap: wrap; gap: 4px; }
.wg-options button { background: var(--color-background-primary); color: var(--color-text-primary); border-radius: var(--border-radius-full); max-width: 100%; }
.wg-options button > span { overflow: hidden; text-overflow: ellipsis; }
.wg-options button[aria-pressed='true'] { background: var(--color-text-primary); color: var(--color-background-primary); }

.wg-map { position: relative; overflow: hidden; border-radius: var(--border-radius-lg); background: color-mix(in srgb, var(--color-background-secondary) 60%, transparent); cursor: grab; touch-action: pan-y; user-select: none; }
.wg-map:active { cursor: grabbing; }
body[data-display-mode='fullscreen'] .wg-map { touch-action: none; }
.wg-map canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.wg-labels { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.wg-label { position: absolute; top: 0; left: 0; display: flex; align-items: flex-start; gap: 8px; min-height: 0; padding: 0; overflow: hidden; background: none; color: var(--color-text-primary); font-size: 14px; line-height: 20px; text-align: left; white-space: normal; cursor: inherit; }
.wg-label:hover { background: none; }
.wg-box { flex-direction: column; align-items: flex-start; gap: 0; padding: 8px 12px 0; }
.wg-box > * { flex: 0 0 auto; max-width: 100%; }
.wg-large { padding: 12px 16px 0; }
.wg-solid > .wg-title,
.wg-solid > .wg-line { background: var(--color-background-tertiary); }
.wg-solid.wg-large > .wg-title,
.wg-solid.wg-large > .wg-line { background: var(--wg-group); }
.wg-large > .wg-title { font-size: 16px; line-height: 24px; }
.wg-task { padding: 0 10px; border-radius: var(--border-radius-md); background: var(--color-background-primary); }
.wg-task:hover { background: var(--color-background-primary); }
.wg-task .glyph { margin-top: 2px; }
.wg-outside { background: none; }
.wg-outside:hover { background: none; }
.wg-label.wg-selected { outline: 2px solid var(--color-ring-primary); outline-offset: -2px; }
.wg-label:focus-visible { outline: 2px solid var(--color-ring-primary); outline-offset: -2px; }
.wg-words { display: flex; flex: 1 1 0; flex-direction: column; min-width: 0; }
.wg-title { display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; font-weight: var(--font-weight-medium); overflow-wrap: anywhere; }
.wg-quiet .wg-title { color: var(--color-text-secondary); }
.wg-line { overflow: hidden; color: var(--color-text-secondary); text-overflow: ellipsis; white-space: nowrap; }
.wg-fact-line { display: flex; align-items: center; column-gap: 12px; overflow: hidden; }
.wg-fact { display: flex; min-width: 0; flex: 0 0 auto; max-width: 100%; align-items: center; gap: 6px; color: var(--color-text-secondary); white-space: nowrap; }
.wg-fact > :last-child { overflow: hidden; text-overflow: ellipsis; }
.wg-late { color: var(--color-text-danger); }
.wg-dot { flex: 0 0 auto; width: 8px; height: 8px; margin: 0 4px; border-radius: 999px; background: light-dark(oklch(0.55 0.02 264), oklch(0.72 0.015 264)); }
.wg-dot[data-color='blue'] { background: light-dark(oklch(0.55 0.18 250), oklch(0.74 0.15 250)); }
.wg-dot[data-color='indigo'] { background: light-dark(oklch(0.5 0.13 280), oklch(0.72 0.13 280)); }
.wg-dot[data-color='violet'] { background: light-dark(oklch(0.55 0.17 300), oklch(0.74 0.14 300)); }
.wg-dot[data-color='plum'] { background: light-dark(oklch(0.53 0.15 325), oklch(0.73 0.13 325)); }
.wg-dot[data-color='pink'] { background: light-dark(oklch(0.55 0.18 350), oklch(0.75 0.15 350)); }
.wg-dot[data-color='coral'] { background: light-dark(oklch(0.62 0.13 25), oklch(0.76 0.13 25)); }
.wg-dot[data-color='amber'] { background: light-dark(oklch(0.55 0.15 75), oklch(0.79 0.13 75)); }
.wg-dot[data-color='green'] { background: light-dark(oklch(0.52 0.16 150), oklch(0.76 0.14 150)); }
.wg-dot[data-color='teal'] { background: light-dark(oklch(0.55 0.12 195), oklch(0.76 0.11 195)); }
.wg-progress { width: 160px; max-width: 100%; height: 4px; margin: 4px 0; overflow: hidden; border-radius: 999px; background: color-mix(in srgb, var(--color-text-tertiary) 35%, transparent); }
.wg-progress-done { display: block; height: 100%; background: var(--state-completed); }

.wg-column { display: flex; flex-direction: column; gap: 8px; }
.wg-section { overflow: hidden; border-radius: var(--border-radius-lg); background: var(--color-background-secondary); }
.wg-heading { display: flex; width: 100%; min-height: 48px; flex-direction: column; align-items: flex-start; justify-content: center; gap: 0; padding: 8px 12px; border-radius: 0; background: var(--color-background-tertiary); color: var(--color-text-primary); font-size: 14px; line-height: 20px; text-align: left; white-space: normal; }
.wg-rows { position: relative; }
.wg-lines { position: absolute; top: 0; left: 0; color: var(--color-text-tertiary); stroke-width: 1.5; pointer-events: none; }
.wg-lines path[fill='currentColor'] { stroke: none; }
.wg-row { display: flex; width: 100%; min-height: 0; align-items: flex-start; gap: 8px; padding: 10px 8px 0; border-radius: 0; color: var(--color-text-primary); font-size: 14px; line-height: 20px; text-align: left; white-space: normal; }
.wg-row .glyph { width: 20px; margin-top: 2px; }

.wg-details { display: flex; flex-direction: column; gap: 16px; }
.wg-details-head { display: flex; align-items: flex-start; gap: 8px; margin-bottom: -8px; }
.wg-details-title { flex: 1 1 0; min-width: 0; margin: 0; padding: 2px 0; font-size: var(--font-heading-sm-size); line-height: 24px; font-weight: var(--font-weight-semibold); overflow-wrap: anywhere; outline: none; }
.wg-facts { display: flex; flex-direction: column; gap: 2px; color: var(--color-text-secondary); }
.wg-fact-rows { gap: 8px; }
.wg-fact-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, auto)); gap: 8px 16px; }
.wg-fact-labels { display: flex; flex-wrap: wrap; gap: 8px 16px; }
.wg-fact-rows .wg-fact { align-items: flex-start; line-height: 20px; white-space: normal; }
.wg-fact-rows .wg-fact > :not(:last-child) { margin-top: 2px; }
.wg-fact-rows .wg-fact > .wg-dot { margin-top: 6px; }
.wg-details .section { padding: 0; border-radius: 0; background: none; }
.wg-details .section-head { padding: 0; }
.wg-details .row { margin: 0 -8px; }
.wg-details .row .open { display: none; }
.wg-elsewhere { margin: 0; color: var(--color-text-secondary); }
.wg-empty { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 16px; border-radius: var(--border-radius-lg); background: var(--color-background-secondary); color: var(--color-text-secondary); }
.wg-back .icon { transform: rotate(90deg); }
.wg .head { align-items: center; }
.wg .head-actions { grid-row: 1; }
.wg .head > .title { grid-column: 1; }
.wg-details .row-title { font-weight: var(--font-weight-normal); white-space: normal; }
.wg-back-row { display: flex; align-items: center; gap: 4px; }

@container (min-width: 900px) {
  body[data-display-mode='fullscreen'] .wg-body.wg-docked { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 16px; align-items: start; }
}
@media (prefers-reduced-motion: no-preference) {
  .wg-details, .wg-column, .wg-panel { animation: wg-in 180ms cubic-bezier(0.2, 0, 0, 1); }
}
@keyframes wg-in { from { opacity: 0; } }
@media (pointer: coarse) {
  .wg-label, .wg-row { min-height: 0; }
}
`;
