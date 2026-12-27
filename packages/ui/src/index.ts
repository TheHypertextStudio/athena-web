/**
 * `@docket/ui` — Docket design system (JIT, consumed via `transpilePackages`).
 *
 * @remarks
 * Tokens live in `./styles/globals.css`. This barrel re-exports the utility layer — the
 * `cn` class-merger, org-accent helpers, and the canonical keyboard-focus convention
 * (`focusRing` / `focusRingInset` / `focusRingRoom`) — so any consumer can `cn(..., focusRing)` without reaching
 * into a subpath. The shadcn primitives, app shell, and ListView family (authored across FND-P5)
 * are exposed via their own subpaths (`./primitives`, `./components`, `./hooks`).
 */
export { cn } from './lib/utils';
export { getOrgAccent, ORG_ACCENT_PALETTE } from './lib/org-accent';
export { formatBytes } from './lib/format-bytes';
export { relativeTime } from './lib/relative-time';
export { withoutUndefinedValues } from './lib/without-undefined-values';
export { diffDocument, type DocumentDiffBlock, type DocumentDiffResult } from './lib/document-diff';
export {
  computeDiffStats,
  diffLines,
  diffList,
  diffWords,
  type DiffHunk,
  type DiffLine,
  type DiffLineKind,
  type DiffStats,
  type DiffTokenKind,
  type LineDiffOptions,
  type LineDiffResult,
  type ListDiffItem,
  type WordDiffToken,
} from './lib/text-diff';
export { focusRing, focusRingInset, focusRingRoom } from './primitives/focus';
