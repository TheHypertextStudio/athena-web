/**
 * Design-token conformance scanner.
 *
 * @remarks
 * Reads production UI source and reports every visual value that does not come from the design
 * system. It is deliberately **mechanical**: it decides nothing about whether a given screen looks
 * good, only whether the values it renders exist in the token set. That is the property the launch
 * bar asks for — "flagging is mechanical, not editorial" — and it is the only kind of check that
 * can survive eleven people building screens in parallel.
 *
 * ## Why the TypeScript AST and not grep
 *
 * Every rule here matches inside **string literals only**. A regex over raw file text flags the
 * word `shadow-sm` in a doc comment explaining why shadows were removed, and `text-xs` in the
 * migration note listing what was replaced — so the honest, well-documented file fails and the
 * silent one passes. Walking the AST and inspecting only string and template-literal text means
 * the scanner reads what ships, not what is written about it.
 *
 * ## The rules
 *
 * | Rule | Fails on | Because |
 * |---|---|---|
 * | `raw-type-utility` | `text-xs`, `text-2xl`, `text-[13px]`, `leading-tight`, `leading-[1.1]`, `tracking-tight`, `font-semibold` | Tailwind's stock type scale is a second, unnamed type system running alongside the MD3 one. Size, line-height, weight, and tracking are set *together* by one `text-<role>` token; setting any of them separately forks the scale. |
 * | `undersized-type` | `text-label-small`, `token="label-small"` outside {@link SMALL_LABEL_FILES} | 11px is below Docket's floor. Rows are 16px, supporting text 14px, and 12px (`label-medium`) is the smallest size, reserved for true labels: section labels, counts, badges and keyboard hints. Only the avatar initials that must fit a 20px circle go smaller. |
 * | `size-changing-interaction` | `hover:scale-105`, `active:scale-95`, `hover:p-3`, `group-hover:h-10`, `hover:text-lg` | An interactive element must never change its own size when hovered, focused, or pressed. Feedback is colour and the focus ring. |
 * | `shadow-outside-overlay` | any `shadow-*` outside the enumerated overlay modules | A shadow means "this surface floats above the page". Only overlays do. On a 32px control it is noise. |
 * | `raw-shadow-on-overlay` | `shadow-md`, `shadow-lg`, `shadow-2xl` *inside* an overlay module | An overlay does float, but at a named MD3 elevation. Use `shadow-level0`–`shadow-level5`. |
 * | `legacy-color-role` | `bg-card`, `text-muted-foreground`, `border-border`, `bg-destructive`, `text-primary-foreground` | shadcn's role names alias the MD3 roles, so they resolve to the same pixel; one name per colour keeps the palette single. Use the MD3 name: `surface-container-low`, `on-surface-variant`, `outline-variant`, `error`, `on-primary`. |
 * | `hardcoded-color` | `#7a5cff`, `rgb(…)`, `rgba(…)`, `hsl(…)` | A literal colour cannot follow the light/dark theme and is invisible to every downstream token change. |
 * | `ad-hoc-border` | `border`, `border-outline-variant`, `border-l`, `border-dashed` | Grouping and separation are done with a tonal step on the surface ramp, not a drawn line (design-system §8). Only a field affordance, a focus indicator, or a genuine semantic boundary earns a border. |
 * | `unscoped-focus-ring` | `ring-ring`, `outline-ring` with no focus variant on it | `--ring` is MD3's focus-indicator role, so a mark painted in it *is* a focus indicator. One carrying no `focus-visible:` fires on a mouse click, or on whatever JS state a component happens to toggle — which is how a picker came to draw a box around its current value the moment it opened, and drag that box around under the cursor. |
 *
 * ## Layout, motion and stylesheets
 *
 * Spacing, touch size, bracketed lengths, motion, stacking, inline styles and `.css` files are
 * read by `design-layout-scan.ts`, which documents its own rules. Its rule names are part of
 * {@link DesignTokenRule} so that both scanners share one ledger and one ratchet.
 *
 * ## Per-rule scope
 *
 * Every rule in this file applies to every enforced root. {@link RULE_ROOTS} scopes five of the
 * layout rules to the product apps — see that constant for why and for what ends it.
 *
 * @see `packages/ui/src/primitives/text.tsx` for the token set `raw-type-utility` is defined against.
 * @see `docs/design/design-system.md` for the contract these rules enforce.
 */
import { readFileSync } from 'node:fs';

import ts from 'typescript';

import { relativeToWorkspaceRoot } from '../workspace';

/** The rule identifiers the scanner can report. */
export type DesignTokenRule =
  | 'raw-type-utility'
  | 'undersized-type'
  | 'raw-radius-utility'
  | 'size-changing-interaction'
  | 'shadow-outside-overlay'
  | 'raw-shadow-on-overlay'
  | 'legacy-color-role'
  | 'hardcoded-color'
  | 'ad-hoc-border'
  | 'unscoped-focus-ring'
  | 'raw-z-index'
  | 'off-scale-spacing'
  | 'hand-rolled-touch-size'
  | 'arbitrary-length'
  | 'raw-motion-value'
  | 'untokened-z-layer'
  | 'inline-style-literal';

/** Every rule the scanner implements, for exhaustive reporting and ledger validation. */
export const DESIGN_TOKEN_RULES: readonly DesignTokenRule[] = [
  'raw-type-utility',
  'undersized-type',
  'raw-radius-utility',
  'size-changing-interaction',
  'shadow-outside-overlay',
  'raw-shadow-on-overlay',
  'legacy-color-role',
  'hardcoded-color',
  'ad-hoc-border',
  'unscoped-focus-ring',
  'raw-z-index',
  'off-scale-spacing',
  'hand-rolled-touch-size',
  'arbitrary-length',
  'raw-motion-value',
  'untokened-z-layer',
  'inline-style-literal',
];

/**
 * The two product apps, for the layout and motion rules that do not yet read `packages/ui/src`.
 *
 * @remarks
 * Five of the six rules in `design-layout-scan.ts` start here and not in the design system. That
 * is the wrong way round for the long run and the only safe way round today. `packages/ui/src` is
 * held to zero with no ledger, so a rule can only reach it once the tree is clean, and on the day
 * these rules landed it was not: 42 off-scale paddings, 45 bracketed lengths, 11 touch floors
 * spread over `control.tsx`, `menu-styles.ts` and five components, five raw motion values and one
 * stock `z-50`. Those are the values the control scale, the overlay widths and the motion tokens
 * have yet to absorb, and each is removed by a planned step that edits the primitive itself.
 * Seeding them would need the ledger the design system is not allowed to have.
 *
 * So the order is: the apps are ratcheted now, which stops every screen adding more; each rule
 * moves to every root in the same change that brings `packages/ui/src` to zero for it, with an
 * allow-set by identity for the one module that owns the value (`control.tsx` for touch size).
 * `inline-style-literal` already runs everywhere, because the design system has none.
 */
const PRODUCT_APP_ROOTS: readonly string[] = ['apps/web/src', 'apps/admin/src'];

/**
 * Rules that apply to a subset of the enforced roots, keyed by rule.
 *
 * @remarks
 * A rule with no entry here runs everywhere the scanner walks. An entry restricts the rule to
 * files whose workspace-relative path begins with one of the listed prefixes.
 *
 * `ad-hoc-border` now covers `apps/web/src` as well as the admin console. It was admin-only, and
 * the cost of that was invisible debt rather than no debt: the web app had accumulated roughly 500
 * border utilities across 146 files against a design system whose §8 says grouping is a tonal step
 * and not a drawn line. Nothing counted them, so nothing could shrink them. Widening the rule and
 * seeding the current count makes it a one-way ratchet like every other rule here.
 *
 * `ad-hoc-border` now runs everywhere and so has **no entry here**. Reaching `packages/ui/src` took
 * removing every border in the design system that §8 does not earn: each overlay's outline
 * (redundant beside a tonal fill and an elevation shadow), the shell's dividers, the picker section
 * rules, `EmptyState`'s frame, `AuthLayout`'s card, and the row rules on tables and lists. The
 * `bordered` and `outlined` tones went with them — `bordered` had zero callers, and `outlined` was
 * the default for all ten tables without one asking for it by name. Rule 4 permits that tree no
 * ledger entries, so the widening and the removals had to land together.
 *
 * What survives is {@link BORDER_EARNED_FILES}, which is an exemption rather than a scope: the
 * rule reads those files and finds a border it agrees with.
 *
 * `raw-radius-utility` deliberately has **no entry here** and so runs on every enforced root,
 * `packages/ui/src` included. Corners have no equivalent of the border rule's three exemptions —
 * a radius is never load-bearing the way a field's outline is — so there was nothing to scope
 * around once the nine off-scale corners in the design system were resolved onto the two scales.
 *
 * Widening this to another root is a migration commitment: drive that root to zero first, or seed
 * it into the ledger in the same change.
 */
export const RULE_ROOTS: Partial<Record<DesignTokenRule, readonly string[]>> = {
  'off-scale-spacing': PRODUCT_APP_ROOTS,
  'hand-rolled-touch-size': PRODUCT_APP_ROOTS,
  'arbitrary-length': PRODUCT_APP_ROOTS,
  'raw-motion-value': PRODUCT_APP_ROOTS,
  'untokened-z-layer': PRODUCT_APP_ROOTS,
};

/**
 * The files where §8 earns a border, exempt from `ad-hoc-border`.
 *
 * @remarks
 * §8 earns one in exactly three cases, and each entry here is one of them:
 *
 * - **A field's editable affordance.** `field.tsx` — the outline is what says "type here", and
 *   `Input`, `Textarea` and `Select` all resolve through it.
 * - **A control's own outline.** `switch.tsx` draws a track; without the border there is no
 *   control, only a fill that appears when on. `checkbox.tsx` left this list when its unchecked box
 *   became a tonal fill that clears 3:1 on its own.
 * - **MD3's outlined variants**, where the line *is* the variant: `chip.tsx` (`outline-width 1dp`
 *   unselected, per the chip spec) and `badge.tsx`, whose `outline` variant has no fill and would
 *   otherwise be bare text. `button.tsx` left this list with its Outlined variant: a button is
 *   filled, tonal, or text.
 * - **A boundary between things not contained by one another.** `AppShell.tsx`'s skip link is
 *   `page` tone landing over content of the same tone, so the surface ramp separates nothing and
 *   the line is the only thing that can. `card.tsx` owns the outlined variant for independent
 *   movable objects whose boundaries must remain visible beside objects at the same tone.
 *
 * This is an allow-set, not a ledger: it does not shrink on a schedule and nothing is parked here
 * pending a migration. Adding a file means arguing it into one of those four cases.
 */
/**
 * The files allowed to use the 11px `label-small` role, exempt from `undersized-type`.
 *
 * @remarks
 * Initials inside the smallest avatars, which must fit a 20px circle, plus the two modules that
 * define the role (`text.tsx` names every role, `utils.ts` registers them with tailwind-merge).
 * Everything else that reads as a label uses `label-medium` (12px), the smallest legible size.
 */
export const SMALL_LABEL_FILES: readonly string[] = [
  'packages/ui/src/components/atoms/ActorAvatar.tsx',
  'packages/ui/src/components/atoms/WorkspaceAvatar.tsx',
  'packages/ui/src/lib/utils.ts',
  'packages/ui/src/primitives/text.tsx',
];

export const BORDER_EARNED_FILES: readonly string[] = [
  'packages/ui/src/components/shell/AppShell.tsx',
  'packages/ui/src/primitives/badge.tsx',
  'packages/ui/src/primitives/card.tsx',
  'packages/ui/src/primitives/chip.tsx',
  'packages/ui/src/primitives/field.tsx',
  'packages/ui/src/primitives/switch.tsx',
];

/** One flagged value, located precisely enough to fix without searching. */
export interface DesignTokenViolation {
  /** Workspace-relative path. */
  readonly file: string;
  /** 1-indexed line of the string literal containing the value. */
  readonly line: number;
  /** 1-indexed column of the string literal containing the value. */
  readonly column: number;
  /** Which rule fired. */
  readonly rule: DesignTokenRule;
  /** The exact offending token, e.g. `text-xs` or `hover:scale-105`. */
  readonly value: string;
}

/**
 * The overlay surfaces permitted to render a shadow.
 *
 * @remarks
 * This is the *enumerated allowed set* the design rule is written against, not an ignore list: a
 * shadow is correct for a surface that floats over arbitrary page content, and these are all of
 * them. MD3 agrees — `md.comp.menu.container-elevation` is `level2` (3dp) while every chip, button,
 * card, and field is `level0`.
 *
 * Adding a path here is a design decision that has to answer one question: does this surface float
 * over content the user can still see? If the answer is no, the entry does not belong.
 */
export const SHADOW_ALLOWED_FILES: ReadonlySet<string> = new Set([
  'packages/ui/src/primitives/dialog.tsx',
  'packages/ui/src/primitives/sheet.tsx',
  'packages/ui/src/primitives/popover.tsx',
  'packages/ui/src/primitives/tooltip.tsx',
  'packages/ui/src/primitives/rich-tooltip.tsx',
  'packages/ui/src/primitives/hover-card.tsx',
  'packages/ui/src/primitives/menu-styles.ts',
  'packages/ui/src/primitives/dropdown-menu.tsx',
  'packages/ui/src/primitives/context-menu.tsx',
  'apps/web/src/components/command-palette/command-palette.tsx',
  // The editor's `@`/`/` suggestion list. It is a floating overlay in every sense that matters
  // here — portalled to the body, positioned against the caret, clamped to the viewport with
  // OVERLAY_COLLISION_PADDING — but it cannot be a DropdownMenu, because a Radix menu takes
  // focus and this list must leave the caret in the editor so typing keeps filtering. It
  // therefore needs the same elevation as the menus it sits alongside.
  'apps/web/src/components/editor/suggestion-menu.tsx',
  // The table rail is a portalled contextual overlay anchored to the active table. It sits above
  // the editor scrollport and must remain legible against document content in either theme.
  'apps/web/src/components/editor/table-controls.tsx',
  // The two exceptions to "float over content": the sidebar's recovery-codes nudge and its
  // update-ready card. Neither floats — both sit in the footer's normal document flow — so this
  // is a deliberate departure from the rule above, made once and directly rather than eroding it
  // by precedent. They are MD3 "elevated card" surfaces: standing prompts on the sidebar canvas
  // that need to read as distinct, interactive cards rather than another resting nav row, which
  // tonal contrast alone did not achieve at this size. `level1`, the lowest non-zero step, is the
  // ceiling for either — nothing in the footer should out-rank the menus and dialogs above it.
  'apps/web/src/components/recovery-nudge-banner.tsx',
  'apps/web/src/components/service-worker-provider.tsx',
  // `Surface`'s elevation roles, the one place a canvas gets its shadows. Objects on a canvas sit
  // above its plane and are dragged over each other and over the lines between them, and the bars
  // and columns floating over it cover content the person can still see. Every canvas object and
  // every piece of canvas chrome names a role (`raised`, `lifted`, `floating`) instead of a shadow.
  'packages/ui/src/primitives/surface.tsx',
]);

/**
 * Tailwind font-size utilities from the stock scale — the parallel type system.
 *
 * @remarks
 * `text-<colour>` shares this prefix, so the rule matches only the known size names rather than
 * everything after `text-`. That keeps `text-on-surface-variant` legal and `text-sm` not.
 */
const STOCK_TEXT_SIZES = 'xs|sm|base|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl';

/** Tailwind font-weight utilities. Weight belongs to the type role, never to the callsite. */
const STOCK_FONT_WEIGHTS = 'thin|extralight|light|normal|medium|semibold|bold|extrabold|black';

/** Tailwind line-height and letter-spacing utilities from the stock scale. */
const STOCK_LEADING = 'none|tight|snug|normal|relaxed|loose|3|4|5|6|7|8|9|10';
const STOCK_TRACKING = 'tighter|tight|normal|wide|wider|widest';

/**
 * Tailwind corner utilities that sit on neither of the design system's two radius scales.
 *
 * @remarks
 * The product scale is `rounded-md` (8px, every control), `rounded-lg` (10px, floating
 * containers), `rounded-xl` (14px, cards and dialogs) and `rounded-full` (avatars and `Badge`).
 * The MD3 scale is `rounded-corner-xs` … `rounded-corner-full`, for components whose spec names an
 * exact corner token. Everything here is outside both: `sm` and a bare `rounded` are Tailwind's
 * 4px, which is a second spelling of `corner-xs`, and `2xl` and up are sizes the product has no
 * use for. Two names for one corner is how the palette ran two vocabularies for a year.
 */
const STOCK_RADII = 'xs|sm|2xl|3xl|4xl';

/** The corner sides Tailwind allows between `rounded` and its value. */
const RADIUS_SIDES = 't|r|b|l|tl|tr|br|bl|s|e|ss|se|es|ee';

/**
 * CSS property names beginning `border-` that are not Tailwind utilities.
 *
 * @remarks
 * These reach the scanner inside arbitrary values and plain style strings, where they name a
 * property rather than draw anything: `transition-[border-radius]` says a corner animates, and
 * `box-sizing: border-box` says nothing about a line at all. Without this the rule reads both as
 * ad-hoc borders. `border-color`, `-width` and `-style` are here for the same reason — Tailwind
 * spells those `border-<colour>` and `border-<n>`, so the longhand can only be raw CSS.
 */
const CSS_BORDER_PROPERTIES = 'radius|box|color|width|style|image';

/**
 * Geometry-affecting utility prefixes that must never appear behind an interaction variant.
 *
 * @remarks
 * `translate-*` and `rotate-*` are absent on purpose: they move an element without resizing it,
 * which is a legitimate (if rarely needed) affordance. `scale-*` is the one transform that changes
 * apparent size, and it is the one the review called out by name.
 */
const GEOMETRY_PREFIXES =
  'scale|scale-x|scale-y|size|w|h|min-w|min-h|max-w|max-h|p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|gap-x|gap-y|leading|tracking';

/** Interaction-state variants under which a geometry change is a violation. */
const INTERACTION_VARIANTS =
  'hover|active|focus|focus-visible|focus-within|group-hover|group-active|group-focus|peer-hover|peer-focus';

/** Tailwind colour-utility prefixes, for the rule that bans the shadcn-era role names. */
const UTILITY_COLOR_PREFIXES =
  'bg|text|border|ring|fill|stroke|divide|placeholder|outline|decoration|caret|from|to|via';

/**
 * The shadcn-era colour role names, longest-first so the alternation matches `card-foreground`
 * before `card`.
 *
 * @remarks
 * Each of these is an alias onto an MD3 role in `globals.css`, so a `bg-card` renders the same
 * pixel as a `bg-surface-container-low`. Banning the alias keeps one name per colour, so a class
 * name identifies which system a surface belongs to.
 *
 * `--secondary` is absent: it is a real MD3 tonal role, so `bg-secondary` is the correct spelling.
 * `secondary-foreground` is the alias and is listed.
 */
const LEGACY_COLOR_ROLES = [
  'card-foreground',
  'popover-foreground',
  'muted-foreground',
  'accent-foreground',
  'primary-foreground',
  'secondary-foreground',
  'destructive-foreground',
  'background',
  'foreground',
  'destructive',
  'popover',
  'muted',
  'accent',
  'card',
  'input',
  'border',
].join('|');

/** Border side selectors, so "nothing is drawn" is exempted per-property rather than per-spelling. */
const BORDER_SIDES = '[xytrbls]';

/**
 * The variants under which a border is legitimate.
 *
 * @remarks
 * Only focus. Design-system §8 earns a border for a field affordance, a focus indicator, or a
 * genuine semantic boundary — a hover border is none of those, so this deliberately does not reuse
 * {@link INTERACTION_VARIANTS}, which exists for the geometry rule and includes hover and active.
 */
const BORDER_FOCUS_VARIANTS = 'focus|focus-visible|focus-within';

/**
 * The variants that make a `ring-ring` legitimately a focus indicator.
 *
 * @remarks
 * `focus-visible` is the one to reach for; `focus` and `focus-within` are here because a field
 * wrapper and a few legacy controls still use them and they are at least *focus*. `data-[nav=…]`
 * is the `aria-activedescendant` case: a listbox that parks real focus on its search input has no
 * focus for the pseudo-class to match, so the row publishes its own input modality instead. See
 * `menuActiveDescendantRing` in `packages/ui/src/primitives/menu-styles.ts`.
 */
const FOCUS_RING_VARIANTS = String.raw`focus|focus-visible|focus-within|data-\[nav=[\w-]+\]`;

const RULE_PATTERNS: readonly {
  readonly rule: DesignTokenRule;
  readonly pattern: RegExp;
}[] = [
  // Stock font sizes, weights, line heights, and tracking — including their arbitrary-value forms.
  {
    rule: 'raw-type-utility',
    pattern: new RegExp(
      String.raw`(?<![\w-])(?:` +
        String.raw`text-(?:${STOCK_TEXT_SIZES})` +
        String.raw`|font-(?:${STOCK_FONT_WEIGHTS})` +
        String.raw`|leading-(?:${STOCK_LEADING})` +
        String.raw`|tracking-(?:${STOCK_TRACKING})` +
        // Arbitrary type values: text-[13px], leading-[1.1], tracking-[-0.015em]. A CSS-variable
        // reference (text-[var(--x)]) is a token reference and stays legal.
        String.raw`|(?:text|leading|tracking)-\[(?!var\(|--)[^\]]*\]` +
        String.raw`)(?![\w-])`,
      'g',
    ),
  },
  // The 11px role, as a class or as a `token`/`typeClass` argument, with or without emphasis.
  {
    rule: 'undersized-type',
    pattern: /(?<![\w-])(?:text-)?label-small(?:-emphasized)?(?![\w-])/g,
  },
  {
    rule: 'size-changing-interaction',
    pattern: new RegExp(
      String.raw`(?<![\w-])(?:${INTERACTION_VARIANTS}):-?(?:` +
        String.raw`(?:${GEOMETRY_PREFIXES})-(?:\[[^\]]*\]|[\w.%/-]+)` +
        // A font-size change on hover resizes the label, and therefore the control around it.
        // Colour changes (`hover:text-on-surface`) are the whole point of a state layer and stay
        // legal, which is why this alternative names the stock size scale rather than `text-*`.
        String.raw`|text-(?:${STOCK_TEXT_SIZES})` +
        String.raw`)`,
      'g',
    ),
  },
  {
    rule: 'shadow-outside-overlay',
    // `shadow-none` is the assertion that there is no shadow — always legal.
    pattern: /(?<![\w-])shadow(?:-(?!none)[\w.[\]/-]+)?(?![\w-])/g,
  },
  {
    rule: 'raw-shadow-on-overlay',
    // Fires only inside SHADOW_ALLOWED_FILES, where a shadow is correct but must name an MD3
    // elevation level. `shadow-none` and `shadow-level*` pass; everything else is Tailwind's
    // unnamed scale. `shadow-plate` is the marketing offset plate, which is a graphic, not
    // elevation, and it lives outside the overlay set anyway.
    pattern: /(?<![\w-])shadow-(?!none|level[0-5](?![\w-]))[\w.[\]/-]+(?![\w-])/g,
  },
  {
    rule: 'legacy-color-role',
    pattern: new RegExp(
      String.raw`(?<![\w-])(?:${UTILITY_COLOR_PREFIXES})-(?:${LEGACY_COLOR_ROLES})(?:/\d+)?(?![\w-])`,
      'g',
    ),
  },
  {
    rule: 'hardcoded-color',
    pattern: /(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgba?|hsla?)\()/g,
  },
  {
    rule: 'raw-radius-utility',
    // A corner utility outside both radius scales: a bare `rounded` (or a bare side, `rounded-t`),
    // one of the stock sizes the scales do not use, or an arbitrary value.
    //
    // Deliberately legal:
    // - the product scale and the MD3 scale, on any side: `rounded-md`, `rounded-t-xl`,
    //   `rounded-b-corner-md`, `rounded-full`.
    // - `rounded-none`, which asserts that there is no corner, the way `border-0` does for borders.
    // - `rounded-[var(--x)]` and `rounded-[inherit]`, which defer to a token or to the parent
    //   rather than choosing a value.
    pattern: new RegExp(
      String.raw`(?<![\w-])rounded(?:-(?:${RADIUS_SIDES}))?` +
        String.raw`(?:-(?:${STOCK_RADII})|-\[(?!var\(|--|inherit\])[^\]]*\])?(?![\w-])`,
      'g',
    ),
  },
  {
    rule: 'ad-hoc-border',
    // A border utility that draws a line at rest: bare `border`, a side (`border-l`), a width
    // (`border-2`), a style (`border-dashed`), or a colour (`border-outline-variant`).
    //
    // Deliberately legal:
    // - anything asserting that nothing is drawn, on any side: `border-none`, `border-0`,
    //   `border-transparent`, and their side-scoped forms (`border-x-0`, `border-t-transparent`).
    //   Exempting the *property* rather than a list of spellings is what keeps `border-0` and
    //   `border-x-0` from disagreeing.
    // - `border-collapse`, `border-separate`, `border-spacing-*` — table layout, not a border.
    // - the CSS *property* names, which are not utilities at all and reach the scanner inside
    //   arbitrary values: `transition-[border-radius]` in `menu-styles.ts` was read as a drawn
    //   border, and `box-sizing: border-box` in any style string would be too.
    // - a border behind a *focus* variant, because design-system §8 names a focus indicator as one
    //   of the three things that earns one. Deliberately not the whole interaction set the geometry
    //   rule uses: a border that appears on hover is decoration, and decoration is what this bans.
    pattern: new RegExp(
      String.raw`(?<![\w-])(?<!(?:(?:group-|peer-)?(?:${BORDER_FOCUS_VARIANTS})):)border` +
        String.raw`(?:-(?!(?:${BORDER_SIDES}-)?(?:0|transparent|none)(?![\w-])` +
        String.raw`|collapse(?![\w-])|separate(?![\w-])` +
        String.raw`|(?:${CSS_BORDER_PROPERTIES})(?![\w-])` +
        String.raw`|spacing(?:-[\w.[\]/-]+)?(?![\w-]))[\w.[\]/-]+)?(?![\w-])`,
      'g',
    ),
  },
  {
    rule: 'unscoped-focus-ring',
    // `ring-ring` / `outline-ring` with nothing scoping it to focus.
    //
    // The colour is the whole signal: `--ring` resolves to `secondary`, which every MD3 component
    // spec names as the focus-indicator role. A mark in that colour is a focus indicator by
    // definition, so one that is not behind a focus variant is being painted by something that is
    // not focus — a click, a hover, or a piece of React state.
    //
    // Deliberately narrow. A ring in some *other* role is free to mean whatever a component needs
    // (`CalendarGrid` rings today's date in `primary`, and should). This bans exactly the case
    // where the focus role is borrowed for a non-focus purpose.
    pattern: new RegExp(
      String.raw`(?<![\w-])(?<!(?:(?:group-|peer-)?(?:${FOCUS_RING_VARIANTS})):)(?:ring|outline)-ring(?![\w-])`,
      'g',
    ),
  },
  {
    rule: 'raw-z-index',
    // An arbitrary stacking value: `z-[2000]`, `!z-[50]`. The layering scale in `globals.css`
    // (`--z-canvas-chrome` … `--z-toast`) is the only source of a z-index that has to agree with
    // another surface's, and the day a canvas panel picked `2000` to clear XYFlow's nodes it also
    // cleared the dialog scrim at `110`. A token reference (`z-(--z-dialog)`, `z-[var(--z-x)]`)
    // is legal, as is Tailwind's stock scale (`z-10`) for ordinals inside one positioned surface.
    pattern: new RegExp(String.raw`(?<![\w-])z-\[(?!var\(|--)[^\]]*\]`, 'g'),
  },
];

/** Collect production `.ts`/`.tsx` files under a directory, excluding tests and declarations. */
export function collectDesignSourceFiles(directory: string): string[] {
  return ts.sys
    .readDirectory(directory, ['.ts', '.tsx'], undefined, undefined)
    .filter((path) => !/\.(?:test|spec)\.tsx?$/.test(path) && !path.endsWith('.d.ts'));
}

/**
 * Scan one file's source text for design-token violations.
 *
 * @param filePath - Absolute path, used for reporting and for the shadow allow-set lookup.
 * @param sourceText - The file's contents.
 * @returns Every violation, in source order.
 *
 * @remarks
 * Exported separately from the filesystem walk so the policy test can run the scanner against an
 * inline fixture and prove each rule actually fires — a policy test that only asserts "zero
 * violations found" is indistinguishable from a policy test whose regexes never match anything.
 */
export function scanDesignTokens(filePath: string, sourceText: string): DesignTokenViolation[] {
  const relativePath = relativeToWorkspaceRoot(filePath);
  const shadowAllowed = SHADOW_ALLOWED_FILES.has(relativePath);
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const violations: DesignTokenViolation[] = [];

  // Which rules apply to this file, resolved once rather than per string literal. A rule is out
  // of scope when the file is (or is not) an overlay module, when it is one of the files §8 earns
  // a border in, or when RULE_ROOTS restricts it to roots this file does not live under.
  const activePatterns = RULE_PATTERNS.filter(({ rule }) => {
    if (rule === 'shadow-outside-overlay') return !shadowAllowed;
    // The mirror of the rule above: inside an overlay a shadow is correct, so what is checked
    // there is whether it names an MD3 elevation level instead of Tailwind's unnamed scale.
    if (rule === 'raw-shadow-on-overlay') return shadowAllowed;
    if (rule === 'ad-hoc-border' && BORDER_EARNED_FILES.includes(relativePath)) return false;
    if (rule === 'undersized-type' && SMALL_LABEL_FILES.includes(relativePath)) return false;
    const roots = RULE_ROOTS[rule];
    return roots === undefined || roots.some((root) => relativePath.startsWith(root));
  });

  function inspect(text: string, node: ts.Node): void {
    for (const { rule, pattern } of activePatterns) {
      pattern.lastIndex = 0;
      for (const match of text.matchAll(pattern)) {
        const location = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        violations.push({
          file: relativePath,
          line: location.line + 1,
          column: location.character + 1,
          rule,
          value: match[0],
        });
      }
    }
  }

  function visit(node: ts.Node): void {
    if (ts.isStringLiteralLike(node)) {
      inspect(node.text, node);
    } else if (ts.isTemplateExpression(node)) {
      // Only the literal spans are authored class text; the substitutions are values.
      inspect(node.head.text, node);
      for (const span of node.templateSpans) inspect(span.literal.text, node);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations;
}

/** Scan every production file under the given roots. */
export function scanDesignTokenRoots(absoluteRoots: readonly string[]): DesignTokenViolation[] {
  return absoluteRoots.flatMap((root) =>
    collectDesignSourceFiles(root).flatMap((file) =>
      scanDesignTokens(file, readFileSync(file, 'utf8')),
    ),
  );
}

/** Aggregate violations into `{ file: { rule: count } }`, the shape the debt ledger stores. */
export function tallyViolations(
  violations: readonly DesignTokenViolation[],
): Record<string, Partial<Record<DesignTokenRule, number>>> {
  const tally: Record<string, Partial<Record<DesignTokenRule, number>>> = {};
  for (const violation of violations) {
    const forFile = (tally[violation.file] ??= {});
    forFile[violation.rule] = (forFile[violation.rule] ?? 0) + 1;
  }
  return tally;
}

/** Render violations as `path:line:col [rule] value` lines for a failure message. */
export function formatViolations(violations: readonly DesignTokenViolation[]): string {
  return violations.map((v) => `${v.file}:${v.line}:${v.column} [${v.rule}] ${v.value}`).join('\n');
}

/** The shape `design-token-debt.json` stores: `{ file: { rule: count } }`. */
export type DesignTokenDebtLedger = Readonly<
  Record<string, Readonly<Partial<Record<DesignTokenRule, number>>>>
>;

/** What the ratchet found when comparing a scan against the recorded debt. */
export interface LedgerDiff {
  /** Debt that is new or has grown — the build must fail. */
  readonly regressions: readonly string[];
  /** Ledger entries whose files are now clean — the entry must be deleted. */
  readonly stale: readonly string[];
}

/**
 * Compare a scan against the debt ledger.
 *
 * @param tally - Violations aggregated by {@link tallyViolations}.
 * @param ledger - The recorded pre-existing debt.
 * @returns The regressions and stale entries the policy test asserts are both empty.
 *
 * @remarks
 * A one-way ratchet, and the asymmetry is the point. Exceeding a recorded count fails immediately,
 * so debt can never grow. Falling *below* one does not fail, so eleven people migrating files in
 * parallel are not forced to renegotiate a shared JSON file on every commit — but reaching zero
 * does fail until the entry is deleted, so a finished file cannot keep its exemption and the
 * ledger cannot become permanent cover. Sign-off is the ledger being `{}`.
 *
 * Pure, so the policy test can prove the ratchet with synthetic input instead of only observing it
 * pass against whatever the repo happens to contain today.
 */
export function diffAgainstLedger(
  tally: Readonly<Record<string, Partial<Record<DesignTokenRule, number>>>>,
  ledger: DesignTokenDebtLedger,
): LedgerDiff {
  const regressions: string[] = [];
  const stale: string[] = [];

  for (const [file, rules] of Object.entries(tally)) {
    for (const rule of DESIGN_TOKEN_RULES) {
      const found = rules[rule] ?? 0;
      if (found === 0) continue;
      const allowed = ledger[file]?.[rule] ?? 0;
      if (found > allowed) {
        regressions.push(
          `${file} [${rule}] ${String(found)} found, ${String(allowed)} allowed by the ledger`,
        );
      }
    }
  }

  for (const [file, rules] of Object.entries(ledger)) {
    for (const rule of Object.keys(rules) as DesignTokenRule[]) {
      if ((tally[file]?.[rule] ?? 0) === 0) {
        stale.push(`${file} [${rule}] is clean — remove this entry from design-token-debt.json`);
      }
    }
  }

  return { regressions, stale };
}
