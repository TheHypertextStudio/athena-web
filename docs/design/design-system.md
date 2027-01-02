# Docket design system — the contract

> **Status**: enforced in CI
> **Implementation**: `packages/ui/src/primitives/`
> **Enforcement**: `packages/test-utils/tests/design-policies/design-token-policy.test.ts`
> **Import path**: `@docket/ui/primitives`

Every screen in Docket is built on this contract. It is deliberately small and deliberately
closed: each vocabulary below is a finite list, and there is no supported way to express a value
outside it. Where a rule can be enforced by the type system it is; where it cannot, it is enforced
by a policy test that runs under `turbo run test` and gates the production deploy.

The short version:

- **Height** comes from a five-step scale, and controls inherit it from the group they are in.
- **Type** comes from fifteen MD3 roles, and each role sets size, line-height, weight, and tracking
  together.
- **Pills** are `Chip` (pressable, must have a leading icon) or `Badge` (readable, fully round).
  Nothing else is pill-shaped.
- **Fields** are one recipe with three variants, and none of them has a shadow.
- **Shadows** exist only on overlays and on a canvas's objects and floating chrome. **Borders** are
  the exception, not the separator of choice.
- **Athena and agents** use icons for the action or state at hand. Athena navigation uses a conversation glyph. Agent avatars use shape and fill. Do not use sparkles as a generic AI label or thin outlines to give resting update and agent surfaces identity.
- **Nothing changes size** when you hover, focus, press, or select it.

Resting regions use the closed `Surface` role map. See
[semantic surface roles](references/semantic-surfaces.md) before adding a page, card, well, or
floating surface.

---

## 1. Control heights

`packages/ui/src/primitives/control.tsx`

Five steps, 4px apart. This is the answer to "how tall is this thing", everywhere.

| Step | Height | Padding-x | Gap | Icon | Label token    | Field text token | Use for                                                  |
| ---- | ------ | --------- | --- | ---- | -------------- | ---------------- | -------------------------------------------------------- |
| `xs` | 24px   | 8px       | 4px | 14px | `label-small`  | `body-small`     | metadata chips inside a dense list row                   |
| `sm` | 28px   | 10px      | 6px | 16px | `label-medium` | `body-small`     | dense toolbars, inline row affordances                   |
| `md` | 32px   | 12px      | 8px | 18px | `label-large`  | `body-medium`    | **default** — page toolbars, property chips, filter bars |
| `lg` | 36px   | 14px      | 8px | 18px | `label-large`  | `body-medium`    | dialog and settings form fields, menu rows               |
| `xl` | 40px   | 16px      | 8px | 20px | `label-large`  | `body-large`     | primary dialog actions, the global search field          |

`md` is 32px because that is MD3's chip container height, and a chip is the most common inline
control in this product. Everything else steps from it.

### The rule that makes inline heights match

**Do not set a control's height.** Put controls in a `ControlGroup` and let them read it:

```tsx
import { Button, Chip, ControlGroup, Input } from "@docket/ui/primitives";

// Every child is 32px tall. Not by convention — there is one number in play.
<ControlGroup controlSize="md">
  <Button variant="ghost">Filter</Button>
  <Chip icon={<Filter />} variant="filter">
    Assigned to me
  </Chip>
  <Input variant="filled" placeholder="Search" />
</ControlGroup>;
```

`ControlGroup` supplies `items-center` and the step's gap itself, so children declare no alignment
and no spacing of their own. Groups nest; an inner group with no `controlSize` inherits the outer
one. A single control may override with its own `controlSize`, which should be rare and should have
a reason.

Outside any group every control falls back to `md`, so a bare `<Button>` and a bare `<Chip>` still
agree.

### API

```ts
const CONTROL_SIZES: readonly ["xs", "sm", "md", "lg", "xl"];
type ControlSize = "xs" | "sm" | "md" | "lg" | "xl";
const DEFAULT_CONTROL_SIZE: ControlSize; // 'md'

interface ControlMetrics {
  readonly height: string; // 'h-8'
  readonly minHeight: string; // 'min-h-8'
  readonly width: string; // 'w-8'   (icon-only)
  readonly heightPx: number; // 32
  readonly paddingX: string; // 'px-3'
  readonly paddingXPx: number; // 12
  readonly gap: string; // 'gap-2'
  readonly icon: string; // 'size-4.5!'
  readonly iconApply: string; // '[&_svg]:size-4.5!'
  readonly iconPx: number; // 18
  readonly labelToken: TypeToken; // 'label-large'
  readonly fieldToken: TypeToken; // 'body-medium'
}
const CONTROL: Readonly<Record<ControlSize, ControlMetrics>>;

const CONTROL_RADIUS: "rounded-md"; // 8px — every control
const CONTAINER_RADIUS: "rounded-lg"; // 10px — every floating container

function useControlSize(explicit?: ControlSize): ControlSize;
function useControlMetrics(explicit?: ControlSize): ControlMetrics;
function controlChrome(
  size: ControlSize,
  options?: { readonly iconOnly?: boolean; readonly growable?: boolean },
): string;

interface ControlGroupProps extends React.HTMLAttributes<HTMLElement> {
  readonly controlSize?: ControlSize;
  readonly as?: React.ElementType;
  readonly orientation?: "horizontal" | "vertical";
  readonly wrap?: boolean;
}
function ControlGroup(props: ControlGroupProps): React.JSX.Element;
```

CSS mirrors: `--control-h-xs` … `--control-h-xl` in `globals.css`. A test asserts the two agree, so
they cannot drift.

### Radius

| Radius                            | Value | Used by                                   |
| --------------------------------- | ----- | ----------------------------------------- |
| `rounded-md` (`CONTROL_RADIUS`)   | 8px   | buttons, chips, inputs, selects, tabs     |
| `rounded-lg` (`CONTAINER_RADIUS`) | 10px  | popovers-as-panels, tooltips, hover cards |
| `rounded-xl`                      | 14px  | cards, panels, dialogs                    |
| `rounded-full`                    | —     | **avatars and `Badge` only**              |

If a `rounded-full` thing responds to a click, it is a chip wearing the wrong shape.

There is a second, separate scale for components whose MD3 spec names an exact corner token:

| Radius                | Value | Token                             |
| --------------------- | ----- | --------------------------------- |
| `rounded-corner-xs`   | 4px   | `md.sys.shape.corner.extra-small` |
| `rounded-corner-sm`   | 8px   | `md.sys.shape.corner.small`       |
| `rounded-corner-md`   | 12px  | `md.sys.shape.corner.medium`      |
| `rounded-corner-lg`   | 16px  | `md.sys.shape.corner.large`       |
| `rounded-corner-xl`   | 28px  | `md.sys.shape.corner.extra-large` |
| `rounded-corner-full` | —     | `md.sys.shape.corner.full`        |

The two scales are kept apart on purpose. Menus are the first consumer of the MD3 one, and their
spec asks for a 16dp container and 4dp rows; forcing `--radius` to satisfy that would have moved
every card, dialog, and popover in the product to satisfy a menu. Use the product scale unless the
component you are building has a published corner token, and then use that.

### Elevation

`shadow-level0` … `shadow-level5`, the MD3 `md.sys.elevation.level*` scale, defined in
`globals.css` as the two-part MD3 shadow tinted with `--shadow`. Tailwind's `shadow-sm/md/lg/xl/2xl`
are banned on overlay surfaces (`raw-shadow-on-overlay`) because they answer to nothing: five
menu-shaped surfaces had drifted onto four different values of that scale.

| Level | Used by                                |
| ----- | -------------------------------------- |
| 1     | `Sheet`                                |
| 2     | menus, popovers, tooltips, hover cards |
| 3     | `Dialog`                               |

### Colour

One palette. The MD3 role names are canonical — `surface`, `surface-container-*`, `on-surface`,
`on-surface-variant`, `outline`, `outline-variant`, `primary`/`on-primary`, `secondary`,
`tertiary`, `error`, and the `*-container` pairs. The shadcn-era names (`background`, `card`,
`popover`, `muted`, `accent`, `destructive`, `border`, `input`, `*-foreground`) survive only as
aliases onto those roles in `globals.css`, so `bg-card` and `bg-surface-container-low` are the
same pixel. Writing the alias is a build failure (`legacy-color-role`): two names for one colour
is how the product ran two palettes for a year.

`--ring` is MD3's focus-indicator role and resolves to `secondary`.

---

## 2. Type

`packages/ui/src/primitives/text.tsx`

Fifteen MD3 roles. Each `--text-<role>` token in `globals.css` carries **size, line-height, weight,
and letter-spacing together**, so choosing a role chooses all four and there is nothing left to
tune at the callsite.

| Family   | Role              | Size / line-height | Weight | Use for                                                              |
| -------- | ----------------- | ------------------ | ------ | -------------------------------------------------------------------- |
| display  | `display-large`   | 57 / 64            | 400    | the single hero number or word on a marketing or empty-state surface |
|          | `display-medium`  | 45 / 52            | 400    | "                                                                    |
|          | `display-small`   | 36 / 44            | 400    | "                                                                    |
| headline | `headline-large`  | 32 / 40            | 400    | a page's own name, when the page is a document                       |
|          | `headline-medium` | 28 / 36            | 400    | "                                                                    |
|          | `headline-small`  | 24 / 32            | 400    | dialog titles, entity detail titles                                  |
| title    | `title-large`     | 22 / 28            | 400    | section headings inside a page                                       |
|          | `title-medium`    | 16 / 24            | 500    | card and panel headings, list-group headers                          |
|          | `title-small`     | 14 / 20            | 500    | dense section headings, table column groups                          |
| body     | `body-large`      | 16 / 24            | 400    | long-form reading copy (descriptions, comments)                      |
|          | `body-medium`     | 14 / 20            | 400    | **the app's default text** — row titles, field values, paragraphs    |
|          | `body-small`      | 12 / 16            | 400    | secondary metadata under a row title                                 |
| label    | `label-large`     | 14 / 20            | 500    | control labels: buttons, chips, tabs, menu rows                      |
|          | `label-medium`    | 12 / 16            | 500    | dense control labels, table column headers                           |
|          | `label-small`     | 11 / 16            | 500    | counts, badges, timestamps, keyboard hints                           |

`body-*` is prose the user reads. `label-*` is a name for something the user acts on or scans.

### Banned, and enforced

`text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`, `text-2xl`…`text-9xl`, `text-[13px]`,
`font-medium`, `font-semibold`, `font-bold`, `leading-tight`, `leading-none`, `leading-[1.1]`,
`tracking-tight`, `tracking-widest`, `tracking-[-0.015em]`.

There is no "make this bolder" utility. If a label needs more weight than `body-medium`, it is
`label-large` or `title-small` — a different role, not a modified one.

### API

```ts
const TYPE_TOKENS: readonly TypeToken[]; // the 15 roles, MD3 order
type TypeToken =
  | "display-large"
  | "display-medium"
  | "display-small"
  | "headline-large"
  | "headline-medium"
  | "headline-small"
  | "title-large"
  | "title-medium"
  | "title-small"
  | "body-large"
  | "body-medium"
  | "body-small"
  | "label-large"
  | "label-medium"
  | "label-small";

const TEXT_TONES: readonly TextTone[];
type TextTone = "default" | "muted" | "accent" | "error" | "inverse" | "inherit";

function typeClass(token: TypeToken): string; // 'body-medium' -> 'text-body-medium'
function toneClass(tone: TextTone): string; // 'muted' -> 'text-on-surface-variant'

interface TextProps extends React.HTMLAttributes<HTMLElement> {
  readonly as?: React.ElementType; // default 'span'
  readonly token: TypeToken; // required
  readonly tone?: TextTone; // default 'default'
  readonly truncate?: boolean;
  readonly numeric?: boolean; // tabular-nums for values that change in place
}
function Text(props: TextProps): React.JSX.Element;
```

Tone → colour: `default` → `text-on-surface`, `muted` → `text-on-surface-variant`, `accent` →
`text-primary`, `error` → `text-error`, `inverse` → `text-inverse-on-surface`, `inherit` → none.

```tsx
<Text as="h2" token="title-medium">Active projects</Text>
<Text token="body-small" tone="muted">Updated 3 hours ago</Text>
<Text token="label-small" tone="muted" numeric>{count}</Text>
```

Element and role are independent: a visually small section heading is
`<Text as="h3" token="label-medium">`, which keeps the document outline right without bending the
scale to match it.

---

## 3. Chips and pills

`packages/ui/src/primitives/chip.tsx`

### The MD3 research

Verified against the Material Web token source (`tokens/versions/v0_192/_md-comp-assist-chip.scss`,
`_md-comp-filter-chip.scss`, `_md-comp-input-chip.scss`, `_md-comp-suggestion-chip.scss`,
`tokens/_md-comp-assist-chip.scss` for the spacing tokens) and cross-checked against the Material
Components Android chip specification. Fetched, not recalled.

| MD3 token                          | Value                                             | Applies to                                              |
| ---------------------------------- | ------------------------------------------------- | ------------------------------------------------------- |
| `container-height`                 | `32dp`                                            | all four chip types                                     |
| `container-shape`                  | `corner-small` = `8dp`                            | all four — chips are **not** pills                      |
| `label-text-*`                     | `label-large` (14 / 20, weight 500, tracking 0.1) | all four                                                |
| `with-icon-icon-size`              | `18dp`                                            | all four                                                |
| `leading-space` / `trailing-space` | `16dp`                                            | text-only chip                                          |
| `with-leading-icon-leading-space`  | `8dp`                                             | icon-ed chip                                            |
| `icon-label-space`                 | `8dp`                                             | all four                                                |
| `outline-width`                    | `1dp` unselected, `0dp` selected                  | assist / filter / suggestion / input                    |
| `container-elevation`              | `level0` — flat                                   | all four; only the separate "elevated chip" is `level1` |
| min touch target                   | `48dp`                                            | Android `chipMinTouchTargetSize`                        |

The four MD3 chip types, and what each one is _for_:

| Type           | Question it answers                  | Docket usage                                                                     |
| -------------- | ------------------------------------ | -------------------------------------------------------------------------------- |
| **assist**     | "do something to this object"        | property chips that open a picker — "No priority", "+ Set owner", "Set due date" |
| **filter**     | "narrow what I am looking at"        | filter-bar chips, "Assigned to me", saved-view toggles                           |
| **input**      | "here is a discrete thing you chose" | assignee, label, project, and cycle chips inside fields and property rows        |
| **suggestion** | "here is something you might want"   | Athena suggestions                                                               |

#### Template pickers are not chips

An earlier version of this table assigned "template pickers in create dialogs" to the suggestion
register, and the create composers now deliberately do not follow it. A suggestion-chip row is the
right control for a fixed set of two or three. A template list is none of those things: a
workspace ships with three templates per kind and may author any number beyond that, each one has
a scope that has to be visible, and the control needs a route out to where templates are managed.

The composers use a `DropdownMenu` in the dialog's top row instead — see
`components/composer/template-menu.tsx`. It sits opposite the breadcrumb rather than inside the
property strip, because every chip in that strip sets one field and a template rewrites the whole
draft; a control with that reach should not look like one without it.

### Docket's three documented deviations

1. **8px corners, not a pill.** This is MD3's own answer to "be more intentional about pill-like
   structures": `corner-full` belongs to avatars and count badges. A chip that is fully round reads
   as a badge — a thing you look at — rather than a chip, a thing you press.
2. **Padding does not shrink when an icon is present.** MD3 drops leading space from 16dp to 8dp
   for icon-ed chips. That is correct for a free-floating mobile chip set and wrong here, where
   chips stack in property rows: an icon-ed chip and an icon-less chip in adjacent rows would start
   their content on two different vertical axes. Constant padding preserves the axis.
3. **A filter chip's leading slot is always occupied.** MD3 filter chips grow horizontally when the
   selected checkmark appears. Docket forbids an interactive element changing size, so the filter
   chip _swaps_ its own icon for the checkmark. Same width, selected or not.

### The label chip

A label is the one chip whose colour is chosen by a person rather than derived from a state, so
it is worth naming how that stays under control.

**Colour is a palette key, never a stored hex.** `label.color` holds one of ten token keys, and
`LabelChip` emits it as `data-label-color` for the stylesheet to resolve into a per-theme triple
(`--label-dot`, `--label-container`, `--label-on-container`). A fixed colour cannot serve both
themes — surfaces run L 0.98–0.90 in light and L 0.175–0.36 in dark — so the key, not the value,
is what gets stored. The hues extend `ORG_ACCENT_PALETTE` so org accents and labels read as one
family, and `slate` is the neutral a person opts into, never one the rotation assigns. An
unrecognised value (a hex on a label mirrored from a connected tool) falls back to `slate`.

**Tint plus dot, never a saturated fill.** Ten filled hues cannot all hold readable text in both
themes, and a wall of filled chips shouts louder than the work they annotate. The saturated dot
doubles as the required leading mark, so a label chip is never a bare text pill (`CRAFT-13`).

**Two forms, following Badge-vs-Chip exactly.** On a list row a label is something you read: the
round, non-interactive Badge shape, capped at two with a `+N` whose `title` keeps the rest
reachable. On a detail page it is something you press: the 8px-cornered Chip shape. A removable
chip is two controls rather than one, since a single target could not distinguish "filter by
this" from "take this off", and a nested button is invalid markup.

### How icon-less chips are prevented

`ChipProps` is a discriminated union. A chip must supply `icon`, **or** `avatar`, **or** a
`leadingNone` naming one of exactly two documented exemptions. `<Chip>No priority</Chip>` does not
compile.

| Exemption             | When it is correct                                                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `md3-suggestion-chip` | MD3's suggestion chip is specified without a leading icon; the suggested text is the whole content. Only with `variant="suggestion"`. |
| `overflow-count`      | The "+3" affordance standing for hidden siblings. The number _is_ the content; a glyph beside it would read as a fifth item.          |

Both are greppable: `grep -rn 'leadingNone' apps/`.

### API

```ts
const CHIP_VARIANTS: readonly ["assist", "filter", "input", "suggestion"];
type ChipVariant = "assist" | "filter" | "input" | "suggestion";

const CHIP_TONES: readonly ["tonal", "outlined"];
type ChipTone = "tonal" | "outlined";

type ChipLeadingExemption = "md3-suggestion-chip" | "overflow-count";

type ChipProps = {
  readonly controlSize?: ControlSize; // omit to inherit from ControlGroup
  readonly variant?: ChipVariant; // default 'assist'
  readonly tone?: ChipTone; // default 'tonal'
  readonly selected?: boolean;
  readonly onRemove?: () => void; // input chips; renders MD3's trailing remove action
  readonly removeLabel?: string; // required whenever onRemove is set
  readonly asChild?: boolean;
  readonly children: React.ReactNode;
} & (
  | { readonly icon: React.ReactNode }
  | { readonly avatar: React.ReactNode }
  | { readonly leadingNone: ChipLeadingExemption }
) &
  Omit<React.ComponentProps<"button">, "children" | "color">;

function Chip(props: ChipProps): React.JSX.Element;
```

Tones: `tonal` (default) fills with `surface-container-high` and draws a transparent border;
`outlined` draws an `outline-variant` hairline over a transparent fill, for chips sitting on an
already-tinted container. Selected (either tone) is `secondary-container` / `on-secondary-container`
with a transparent border — so selection changes colour and nothing else.

```tsx
// Property chip that opens a picker
<DropdownMenuTrigger asChild>
  <Chip icon={<Flag />}>No priority</Chip>
</DropdownMenuTrigger>

// Filter chip — identical width selected or not
<Chip variant="filter" icon={<User />} selected={mine} onClick={toggle}>Assigned to me</Chip>

// Entity chip with a remove affordance
<Chip variant="input" avatar={<Avatar … />} onRemove={unassign} removeLabel="Remove Alex">
  Alex Kim
</Chip>
```

### Badge is not Chip

`packages/ui/src/primitives/badge.tsx`

A **Badge** is something you _read_: a count, a state word, a "New" marker. Fully round,
non-interactive, `label-small`, `tabular-nums`, no leading-icon requirement (it has no action to
name), no border except on the `outline` variant (which has no fill, so without one it is only
text), never a shadow.

```ts
const BADGE_VARIANTS: readonly ["default", "secondary", "destructive", "outline"];
type BadgeVariant = "default" | "secondary" | "destructive" | "outline";
function badgeVariants(options?: {
  readonly variant?: BadgeVariant | null;
  readonly className?: string;
}): string;
function Badge(
  props: { readonly variant?: BadgeVariant | null } & React.ComponentProps<"span">,
): React.JSX.Element;
```

---

## 4. Fields

`packages/ui/src/primitives/field.tsx`

One recipe. Three variants. No shadow in any state — default, hover, focus, filled, disabled, or
error.

| Variant    | Border             | Fill                        | Use for                                                                                                  |
| ---------- | ------------------ | --------------------------- | -------------------------------------------------------------------------------------------------------- |
| `outlined` | 1px `outline`      | transparent                 | **default** — the outline is the whole affordance                                                        |
| `filled`   | none (transparent) | `surface-container-highest` | a rounded container, no outline and no indicator, on a tonal panel                                       |
| `plain`    | none until hover   | none                        | inline editors that must sit on the same axis as the text they replace (a row title you click to rename) |

Every variant renders a 1px border; `plain` makes it transparent. So a `filled` field and an
`outlined` field side by side are the same box to the pixel, and changing a field's variant never
shifts its neighbours.

**Values come from the spec, and the spec is written down.**
[`references/md3-text-fields.md`](references/md3-text-fields.md) pins every token with its
provenance. `field.tsx` used to cite the token paths without recording the values, which is how the
resting outline drifted onto `outline-variant` — a role the spec never names for a field, measuring
1.17:1 against a dialog panel, under WCAG 1.4.11's 3:1 for a component boundary.

The two variants answer "how do I tell this is a field" differently, and neither uses a fill to do
it. `outlined` has no container token at all: the 1px `outline` is the affordance, at 3.43:1 in
light and 3.39:1 in dark. `filled` has no outline and, in its expressive reading, no activation indicator either:
`surface-container-highest` on the control radius, which is why it belongs on a panel that sits
lower on the ramp and beside a label, and why the focus ring is the mark that carries.

A fill can never carry it alone — the surface ramp spans L 0.93–0.995 in light, so the widest gap it
offers is about 1.2:1, and 3:1 would take roughly L 0.55, a mid-grey slab. That is the reason MD3
puts the identifying mark on a line in both variants.

`plain` is the deliberate exception: it is the inline editor for a row title or a page heading,
where a resting box would draw a rectangle around text nobody is editing. Its affordance is hover
and focus.

### MD3 reference and deviations

`tokens/_md-comp-outlined-text-field.scss`: `outline-width 1px`, `focus-outline-width 2px`,
`container-shape corner-extra-small` (4dp), leading/trailing/top/bottom space `16px`,
`icon-input-space 16px`, leading and trailing icon `24px`, label and input text `body-large`.

Docket keeps the 1px resting outline and expresses MD3's 2px focus outline as the shared
`focusRing` (`ring-2 ring-ring`), so a field's focus treatment is identical to a button's rather
than a second focus vocabulary in one form. Radius is 8px so a field matches the chips and buttons
beside it; spacing and icon size come from the control scale rather than a fixed 16px/24px, so a
field in a dense toolbar is not phone-sized.

### API

```ts
const FIELD_VARIANTS: readonly ["outlined", "filled", "plain"];
type FieldVariant = "outlined" | "filled" | "plain";

interface FieldSurfaceOptions {
  readonly variant?: FieldVariant; // default 'outlined'
  readonly controlSize: ControlSize; // resolve with useControlSize first
  readonly invalid?: boolean;
  readonly multiline?: boolean;
}
function fieldSurface(options: FieldSurfaceOptions): string;

interface InputProps extends Omit<React.ComponentProps<"input">, "size"> {
  readonly variant?: FieldVariant;
  readonly controlSize?: ControlSize;
}
function Input(props: InputProps): React.JSX.Element;

interface TextareaProps extends React.ComponentProps<"textarea"> {
  readonly variant?: FieldVariant;
  readonly controlSize?: ControlSize;
}
function Textarea(props: TextareaProps): React.JSX.Element;

interface SelectProps extends Omit<React.ComponentProps<"select">, "size"> {
  readonly variant?: FieldVariant;
  readonly controlSize?: ControlSize;
}
function Select(props: SelectProps): React.JSX.Element;

interface FieldProps extends Omit<React.ComponentProps<"div">, "title"> {
  readonly label: React.ReactNode;
  readonly description?: React.ReactNode;
  readonly error?: string; // application-owned copy only
  readonly children: React.ReactNode;
}
function Field(props: FieldProps): React.JSX.Element;
```

`controlSize`, not `size`: `<input size>` and `<select size>` are native attributes with unrelated
meaning, and one prop name across every primitive is worth more than matching CSS on two elements.

`Field` supplies the label (`label-large`), the supporting text (`body-small`), and the gap, and
associates the label with the control implicitly — so no form has to invent its own label style.
Error copy replaces the description and is announced via `role="alert"`. Pass only copy this
application wrote; never an exception message, a provider's `error_description`, or a Problem
`detail`.

```tsx
<Field label="Project name" description="Shown in the sidebar" error={nameError}>
  <Input value={name} onChange={onChange} />
</Field>

<Input variant="filled" controlSize="sm" placeholder="Search projects" />
```

`Select` is only for fixed lists, such as priority or role. Anything people create (projects, people,
teams, tasks, workspaces, labels, places) can grow long, so it must be searchable: use `EntitySelect`
in a form, `OptionPicker` or `EntityPicker` on a compact trigger, and `MenuPickerList` in a submenu.
Load every page of the list with a `fetchAll*` read, because search only finds what was loaded.

Per-option icons or grouping in a fixed list is a `DropdownMenu`, not a `Select`.

---

## 5. Buttons

`packages/ui/src/primitives/button.tsx`

Geometry comes from the control scale; only colour is the button's own decision.

| Variant       | MD3 name      | Use for                                       |
| ------------- | ------------- | --------------------------------------------- |
| `default`     | Filled        | the one primary action on a surface           |
| `secondary`   | Filled tonal  | a secondary action that still needs weight    |
| `ghost`       | Text          | tertiary actions, toolbar and row affordances |
| `link`        | Text (inline) | navigation rendered inside prose              |
| `destructive` | Filled, error | the confirm action of a destructive flow      |

MD3's **Elevated** button — the one MD3 button style carrying a shadow — is not offered. Nor is
the **Outlined** button: a button is filled, tonal, or text, and a drawn 1px box is not one of §8's
earned borders.

```ts
const BUTTON_VARIANTS: readonly ["default", "secondary", "outline", "ghost", "link", "destructive"];
type ButtonVariant = "default" | "secondary" | "outline" | "ghost" | "link" | "destructive";
type LegacyButtonSize = "default" | "sm" | "lg" | "icon"; // migrating away; see below

interface ButtonProps extends Omit<React.ComponentProps<"button">, "color"> {
  readonly variant?: ButtonVariant | null;
  readonly size?: LegacyButtonSize | null; // prefer controlSize
  readonly controlSize?: ControlSize;
  readonly iconOnly?: boolean;
  readonly wrapLabel?: boolean;
  readonly asChild?: boolean;
}
function Button(props: ButtonProps): React.JSX.Element;

function buttonVariants(options?: {
  readonly variant?: ButtonVariant | null;
  readonly size?: LegacyButtonSize | null;
  readonly controlSize?: ControlSize;
  readonly wrapLabel?: boolean;
  readonly className?: string;
}): string;
```

`size` is the pre-scale vocabulary, kept so existing callsites render at their exact current height
while screens migrate. It is a **name mapping onto the control scale**, not a second scale:
`default` → `lg` (36px), `sm` → `md` (32px), `lg` → `xl` (40px), `icon` → `xl` + `iconOnly`. New
code uses `controlSize` (or, better, `ControlGroup`) and `iconOnly` — under the old vocabulary "a
small icon button" was unexpressible because shape and height shared one axis.

Use `wrapLabel` for actions that must fit a narrow surface or enlarged text. It keeps the shared
control-size minimum and lets the full label wrap as the button grows vertically. Icon-only
controls remain square. Both `<Button asChild>` and `buttonVariants` support the same option.

### Action feedback

A button whose action has no other visible result (copy, download, resend, save one setting) says
the action happened on the button itself, then returns to its resting label after three seconds.
A failed action says "Try again" on the same button. Use `ActionButton` from
`@docket/ui/primitives`; it holds the state, the timer, the polite live-region announcement, and a
single grid cell for every label so the button never changes width. Pass the resting `label`, the
past-tense `doneLabel` ("Copied", "Downloaded", "Sent"), and an application-owned `doneMessage`.
`onAction` returns `false` or throws when the action did not happen.

Do not hand-roll a `copied` flag and a `setTimeout`. A flow that also needs to know the action
happened at least once (a Done button that unlocks after the codes were saved) keeps its own sticky
flag and sets it inside `onAction`; the button still returns to rest. A button whose action
navigates, closes its surface, or visibly changes the content beside it uses `Button`, because
that change is the feedback. Copy controls that are not buttons (a copyable value, a context-menu
item) use `useCopyFeedback` in the web app, which follows the same states and timing.

---

## 6. Menus

`packages/ui/src/primitives/dropdown-menu.tsx`, `context-menu.tsx`, styled by the internal
`menu-styles.ts`

The menu primitive is the **`DropdownMenu` family** (and its right-click sibling `ContextMenu`).
There is no second menu component; both render byte-identically from one style source.

### MD3 reference

**`docs/design/references/md3-menus.md`** — the whole `md.comp.menus.*` token set, transcribed
from the live spec feed with its source revision. Read it before changing a number here.

That file exists because this section used to cite `tokens/_md-comp-menu.scss` and
`v0_192/_md-comp-list.scss` — the **baseline** menu, which M3 now documents as legacy. Nobody could
re-check a path that is not in this repo, and the implementation drifted from the current
Expressive vertical-menu spec on container shape, row height, icon size, typography, and the
selection colour role without a test going red. `CORE-08` in `launch-compliance.md` is that gap.

The headline values: container `corner.large` (16dp) at `level2` with 4dp padding; rows 44dp tall
with 16dp leading and trailing space, 8dp top and bottom, a 12dp gap between elements, 20dp icons,
`label-large` text, and `corner.extra-small` (4dp) corners. The first and last rows take
`corner.medium` (12dp) on the edge facing the container — 16dp container less 4dp padding — so the
menu reads as one shape rather than a stack of pills.

Docket applies these at face value. There is no density deviation: the previous 36px rows and 18px
icons came from the `lg` control step, and a menu row is a spec'd component rather than a control.

### Anatomy

`DropdownMenuContent` accepts `variant`: `'standard'` (surface-based, the default) or `'vibrant'`
(tertiary-based, high emphasis, used sparingly). Those are the spec's two colour mappings and there
is no third. The choice is published to every descendant row, label, and separator through context,
so one prop retones the whole menu.

It also accepts `width`: `sm` (192px), `md` (224px, the default), `lg` (288px), or `xl` (352px).
Pass a step, never a `min-w-*` class — the open set produced seven different widths across 26 call
sites.

`DropdownMenuItem` supports the full anatomy through optional props: a leading icon (the first
child), `supporting` (a quieter second line), `badge` (a trailing pill), `trailingText` (a shortcut
or meta hint), plus `DropdownMenuShortcut`. `selected` renders the spec's selection state for rows
whose selection the menu does not own — the active workspace, the open tab. A call site that tints
its own row instead is how a menu ends up with two selection colours.

Selected rows use **`surface-container-highest`**, a neutral step above the menu, and checkbox and
radio rows both mark the choice with a check. The Expressive spec says `tertiary-container`, which is
pink in Docket's palette, so this is a deliberate departure. Vibrant still escalates to solid
`tertiary`.

`PickerList` uses that persistent selected fill only for multi-select lists. A single-select picker
keeps the menu surface neutral and identifies its chosen row with the trailing check. Its 10% active
layer starts on the chosen row and follows keyboard or pointer movement; the focus ring follows the
keyboard alone. This prevents a status glyph, check, and saturated container from competing to say
the same thing.

### Width is a floor and a ceiling

`MENU_WIDTH` has four tiers — `sm`, `md` (the default), `lg`, `xl` — and each is a **range**, not a
fixed width: a minimum, `w-max`, and a maximum that already folds in the viewport clamp. A menu
takes the width its longest row needs, somewhere between the two.

It used to be a fixed `w-*` with `min-w-0`, which is a ceiling and no floor. Every menu was then
exactly its tier's width whatever it held, so a picker pinned to the 224px default cut long project
and program names to an ellipsis with a couple of hundred pixels of empty screen beside them, and a
second line of supporting text wrapped rather than fitting. Call sites answered that the only way
they could, with a local `min-w-[14rem]` fighting the container — which is the sprawl the closed set
was introduced to end.

Pick the tier by what the rows carry: `sm` for one-word actions, `md` for an action list, `lg` for
rows with an entity name, supporting text, or a trailing value, `xl` for a path, a timestamp, or a
workspace name. Every searchable picker is `lg`.

Write **both** bounds as a single `min(<tier>,calc(100vw-1.5rem))`. Two things go wrong otherwise.
Two `max-w-*` classes resolve to whichever `cn` saw last, which drops the viewport clamp. And CSS
resolves `min-width` above `max-width` wherever they disagree, so a bare `min-w-88` floor beats the
ceiling on a narrow screen — at 320px the ceiling computes to 296px, the floor stays 352px, and the
document scrolls sideways.

### Rows are one line

A row's height is fixed by `min-h-11`, and nothing in it may wrap past that. The label truncates,
and `menuSupporting` is `line-clamp-1`. Put `truncate` on the text, never on the flex row holding
it: `text-overflow` needs a block container with inline content, so on a flex parent the ellipsis
is inert and the label clips mid-glyph instead. Arrow-key navigation has a rhythm only while the rows are
the same height, and a trailing check or glyph stops aligning with its neighbours the moment one
row is two lines tall — a four-status menu where one description wrapped rendered at four different
heights.

Text that will not fit on one line is a sign it belongs where it was authored. A status
`description` is shown in Settings → Statuses, where someone is deciding what the stage means, and
not under the status name in a picker.

Quiet prose inside a menu that is not a row — an empty state, a "+3 more" tail, an "unavailable"
line — uses `MenuNote`, so it shares the row's 16dp axis instead of arriving at 8dp or 12dp.

### Sections: gap or divider, never both

`DropdownMenuContent` takes `sections`: `'divider'` (the default) or `'gap'`. They are the spec's
two alternatives, and a menu that uses both reads as two competing groupings of the same rows.

Under `divider`, the container paints one filled surface and `DropdownMenuSeparator` draws a
hairline between sections; `DropdownMenuGroup` is a bare semantic wrapper that renders nothing.

Under `gap`, that inverts. The container gives up its fill, padding, elevation, and clipping, and
every `DropdownMenuGroup` paints its own 12dp block instead — so the surface behind the menu shows
through the 2dp between them. That backdrop is the whole effect. This was previously written as a
transparent 8dp wrapper with a 2dp margin, which rendered nothing at all against an already-solid
container, and the grouped layout was in practice unavailable.

Rows sit 2dp apart in both treatments. That is `md.comp.menus.gap`, and it is why a row has a
corner radius: the rows are discrete pills on the container fill, not a flush list.

### The baseline menu is not an option

Docket implements the Expressive vertical menu only. The baseline variant — square 4dp corners,
48dp rows, 24dp icons, `secondary-container` selection — is M3 legacy and no surface may
reintroduce it. If you find a `secondary-container` on a menu row, that is the baseline spec
leaking back in, not a decision.

### States

Three distinct state layers, not two: hover 8%, focus 10%, pressed 10%. Radix drives roving focus
on pointer move, so a hovered row is also a focused row — the focus layer is scoped with
`focus:not-hover:` so a mouse hover really does render at 8%. Disabled is `opacity-38`, the value
every MD3 disabled token carries.

The focus indicator is 3dp inside the row in the `secondary` role, not the shared 1px
`focusRingInset`. Menu rows are the one place that ring does not apply.

**A ring is a keyboard affordance.** A Radix menu gets that for free from `menuFocusRing`, which is
scoped to `:focus-visible` and so never fires on a click. A listbox that keeps real focus on a
search input or a text editor and names its highlighted row with `aria-activedescendant` has no
focus for the pseudo-class to see, and that is the one place this has to be built by hand: the row
publishes `data-nav` from `useInputModality`, and `menuActiveDescendantRing` draws the same 3dp ring
off `data-nav="keyboard"`. Painting it off "is active" instead put a box around the current value
the moment a picker opened, and then dragged that box around under the mouse.

Typing is keyboard input. Once a query narrows a list, the highlighted row is the one Enter takes,
so it keeps the ring.

**Active is not selected.** Where the highlight is and what the value is are two facts, and a row
that is merely arrowed past must not take the selected container — that tells the reader they have
chosen something they are still looking at. `active` takes the 10% layer and, on the keyboard, the
ring; `selected` takes `surface-container-highest`. An autocomplete list has no selected row at all.

A menu whose submenu is open morphs from `corner.large` to `corner.small`. That shape change is the
spec's active state, and it is driven off the open `SubTrigger` Radix leaves inside the parent.

### One menu, everywhere

`menu-styles.ts` is exported from `@docket/ui`, and every menu-shaped surface in the product renders
from it: both menu primitives, `PopoverContent`, `PickerList`, the command palette, the mention `@`
menu, the editor's `/` suggestion menu, and the scheduling overflow list. Before this they were
seven independent implementations disagreeing on background, radius, padding, row height, icon size,
active colour, shadow, motion duration, and z-index — the palette even sat at `z-50`, below the
`z-[120]` overlay layer it belongs to.

If you are building a surface that shows a list of choices on a temporary surface, it is a menu. Use
these builders. Do not write its row geometry by hand.

### The leading-icon column

MD3 reserves a leading slot on every row of a menu in which _any_ row has an icon, so labels share
one left axis instead of stair-stepping. Docket does this in CSS, keyed off the ARIA roles Radix
already emits:

```css
[role="menu"]:has([role="menuitem"] > svg:first-child)
  [role="menuitem"]:not(:has(> svg:first-child)) {
  padding-inline-start: calc(1rem + 1.25rem + 0.75rem);
}
```

48px: the spec's 16dp leading space, plus the 20dp icon, plus the 12dp between-space. Checkbox and
radio rows reserve exactly the same figure for their indicator (`MENU_INDICATOR_GUTTER`), so a menu
mixing icon rows, bare rows, and checkable rows puts all three labels on one axis. It did not
before — `CORE-08` measured Display radio rows at 32px of leading padding against Filter rows at
8px, and called the column "not a fixed-width column".

No menu opts in, and no row needs to know what its siblings render. The selectors are descendant
rather than direct-child because a `DropdownMenuGroup` sits between the menu and its rows in the
grouped layout.

### Every overlay has a scroll owner

A dialog, sheet, and panel popover are all `overflow-hidden` under a height cap, and they hand
scrolling to a body slot — `DialogBody`, `SheetBody`, `PopoverBody` — which stamps
`data-overlay-scroll-owner`. That is the shape to write: the header and footer hold still, and only
the middle moves.

The slot is not how a surface avoids clipping, though, because it is opt-in and around twenty
dialogs had simply never added one. A surface with no scroll owner among its descendants now
scrolls itself, through `OVERLAY_SCROLL_FALLBACK`. The whole panel moves in that case, header
included, rather than leaving content unreachable.

Treat the fallback as a floor, not a destination. A surface that can overflow should name its body
slot, which is also what makes the fallback stand down.

**A dialog never insets its own panel.** `DialogContent` defaults to
`{ kind: 'centered', size: 'standard', height: 'content' }`, and the header, body, and footer slots
each apply `px-6 py-4`, tightening to `px-4 py-3` below the `sm` breakpoint, where a centered dialog
is nearly the phone's full width. Content inside a dialog body never adds a second inset of its own,
such as a padded box around a list. There used to be a second geometry here — a fallback class string for
call sites that passed no presentation — and it carried a `p-6`, so a dialog using both landed on a
48px horizontal inset against its migrated neighbours' 24px. One contract, no second spelling.

**Dialog actions stay in one row.** `DialogFooter` right-aligns the way back and then the
primary action on every width, and wraps only when the buttons cannot fit side by side. It used to
stack them full width on phones, which read as a pile of equal choices. Give each step two actions
at most: the way back and one primary action.

**A dialog's steps show in `StepTracker`.** A dialog that takes several steps puts `StepTracker` in
its header instead of drawing its own list. Each stage is a numbered marker and a label that names
the stage ("Prompt", "Reply", "Review"), never a command; the description says what to do.
Finished stages show a check and tell assistive technology they are done, and the current stage
carries `aria-current="step"`. The tracker owns its vertical padding, so the header needs no
spacing override.

**Nested rows and full titles.** An `EntityListRow` that is a child of the row above it takes
`nested`, which indents it by the inline `DecorativeIcon` gutter and the row gap so its glyph sits
under the parent's title. Nest one level only. A row the person decides from takes `wrap="all"`,
which shows every line of its title and subtitle; it never ends in an ellipsis.

When a form owns the footer so Enter submits, the form becomes the panel's flex column
(`flex min-h-0 flex-1 flex-col`) and the body slot goes inside it. That is what keeps the actions
fixed while the fields scroll.

Nothing inside an overlay may set its own `max-h-*`. The surface is already capped — a dialog by its
presentation height, a popover by `--radix-popover-content-available-height` — so a second cap
underneath only makes the region shorter than the space it was given. A picker list pinned at
`max-h-64` rendered as a 256px scrolling window with several hundred pixels free below it.

Scroll owners reserve no scrollbar gutter. `scrollbar-gutter` takes its space inside the padding
box, so any reservation indents the body's content past the header and footer it shares an axis
with — measured at 24px against 39px on a platform drawing classic scrollbars. One edge is
asymmetric within the body and both edges are misaligned against the panel, so the bar simply
overlays the last few pixels of a row while it is scrolling, which is the lesser of the three.

---

## 7. Layout

`packages/ui/src/primitives/layout.tsx`

`Stack` (vertical) and `Row` (horizontal) take a tokenised `gap` from a closed scale
(`0 | 1 | 2 | 3 | 4 | 6 | 8`) and are polymorphic via `as`.

`Toolbar` is the view-header primitive:

```ts
interface ToolbarProps extends Omit<React.HTMLAttributes<HTMLElement>, "children"> {
  readonly leading?: React.ReactNode; // the view's own controls — tabs, lens switcher, title
  readonly trailing?: React.ReactNode; // controls that act on the view — filter, display, create
  readonly controlSize?: ControlSize;
  readonly as?: React.ElementType;
}
function Toolbar(props: ToolbarProps): React.JSX.Element;
```

A toolbar has two ends, so it has two props. There is nowhere to put a control except one edge or
the other, which makes the bunched-at-the-leading-edge layout inexpressible. Both groups are
`ControlGroup`s sharing one size, so the tabs on the left and the Display button on the right are
the same height.

Entity detail pages have their own layout rules: columns, edges, the properties sidebar, section
framing, spacing, and empty sections. See
[`references/detail-page-layout.md`](./references/detail-page-layout.md).

```tsx
<Toolbar
  controlSize="md"
  leading={<Tabs items={lenses} />}
  trailing={
    <>
      <Chip variant="filter" icon={<Filter />}>
        Add filter
      </Chip>
      <Button variant="ghost" iconOnly aria-label="Display">
        <TuneRounded />
      </Button>
    </>
  }
/>
```

---

## 8. Borders, shadows, and interaction

### Borders

Minimise them. A tonal step on the surface ramp separates two regions without drawing a line, and
the ramp is designed for exactly that: `surface` → `surface-container-low` → `surface-container` →
`surface-container-high` → `surface-container-highest`, monotonic in both themes.

A border is justified when it is (a) a field's editable affordance, (b) a focus indicator, or (c) a
genuine semantic boundary between two things that are not in a containment relationship. Grouping
and separation are not on that list. `Card` carries no border and no shadow.

### Shadows

Only overlay surfaces — things that float over content the user can still see:

- `primitives/dialog.tsx`
- `primitives/sheet.tsx`
- `primitives/popover.tsx`
- `primitives/tooltip.tsx`
- `primitives/hover-card.tsx`
- `primitives/menu-styles.ts`, `dropdown-menu.tsx`, `context-menu.tsx`
- `apps/web/src/components/command-palette/command-palette.tsx`

On a canvas, objects sit above its plane and are dragged over each other and over the lines
between them, and bars and columns float over it. They take `Surface`'s elevation roles
(`surface.tsx`, `elevation` prop or `surfaceElevation()`), never a shadow utility of their own:

| Role       | Level                    | Used by                                                          |
| ---------- | ------------------------ | ---------------------------------------------------------------- |
| `flat`     | none                     | every resting region, and a row inside a canvas container        |
| `raised`   | `level1`, `level2` hover | an initiative, project or task card resting on a canvas          |
| `lifted`   | `level3`                 | a canvas card or row while it is dragged                         |
| `floating` | `level2`                 | a floating app bar, the zoom bar, the minimap, a floating column |

One surface in a stack casts a shadow: rows inside a raised project stay flat.

That list, with `surface.tsx`, is the enforced allow-set in `design-token-scan.ts`. A `shadow-*`
utility anywhere else fails the build. `shadow-none` is always legal — it is the assertion that
there is no shadow.

Inside that set the shadow must name an MD3 elevation level (`shadow-level0`–`shadow-level5`).
Tailwind's `shadow-sm/md/lg/xl/2xl` fail there too, under `raw-shadow-on-overlay`.

### Interaction never changes size

No `hover:scale-*`, `active:scale-*`, `hover:p-*`, `group-hover:h-*`, `focus:text-lg`. Feedback is
the colour state layer plus the shared focus ring, both of which leave the box untouched. This
includes selection: a selected chip, a selected tab, and a checked menu row all keep their exact
geometry and change only colour.

`focusRing` (2px, outside) is for free-standing controls; `focusRingInset` (1px, inside) is for
dense rows where an outer ring would collide with the neighbour above.

A container that clips or scrolls cuts off a `focusRing` drawn at its edge. Put `focusRingRoom` on the
container to give the ring its 2px. If the control itself touches the screen edge, use
`focusRingInset` on the control.

### Minimum insets

Every control step pads at least 8px horizontally, so no control can render text or an icon flush
against its own edge at any size. A test asserts this over the whole scale.

### Layering

Every z-index that has to agree with another surface's comes from one scale in `globals.css`,
referenced as `z-(--z-dialog)` and so on. A literal `z-[n]` is a `raw-z-index` policy violation.

| Token               | Value | Layer                                                                    |
| ------------------- | ----- | ------------------------------------------------------------------------ |
| `--z-canvas-chrome` | 20    | Floating bars and columns, XYFlow panel chrome, the canvas expand button |
| `--z-canvas-cover`  | 30    | An inspector pane covering a narrow canvas                               |
| `--z-sheet`         | 100   | Sheet scrim and panel                                                    |
| `--z-shell-overlay` | 109   | The shell's overlay host                                                 |
| `--z-dialog`        | 110   | Dialog scrim and panel                                                   |
| `--z-popover`       | 120   | Popover, tooltip, hover card, menu, editor bubble menu                   |
| `--z-toast`         | 130   | Fixed notices and the toaster                                            |

Two bands. The **in-page band** (`--z-canvas-chrome`, `--z-canvas-cover`) lives inside the shell's
`<main>`, which carries `isolate`, so a value there orders layers within the page and can never
reach the overlays that portal to `<body>`. The **overlay band** (sheet through toast) orders the
portaled surfaces against each other: a picker opened inside a dialog sits above it, a toast above
everything. Tailwind's stock ordinals (`z-10`, `z-20`) remain legal for layers that exist only
inside one positioned surface, such as a sticky header over its own scroll body.

---

## 9. Enforcement

`packages/test-utils/tests/design-policies/`

| File                           | Role                                                                                                                                                        |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `design-token-scan.ts`         | the scanner: walks the TypeScript AST and matches inside string literals only, so a doc comment explaining why shadows were removed does not fail the build |
| `design-token-policy.test.ts`  | the CI gate                                                                                                                                                 |
| `design-layout-scan.ts`        | the second scanner: spacing, touch size, bracketed lengths, motion, stacking, inline `style` objects, and `.css` files, none of which the first one reads   |
| `design-layout-policy.test.ts` | proves each layout rule fires on a fixture and spares the legal near-misses                                                                                 |
| `design-token-debt.json`       | the ratchet ledger                                                                                                                                          |
| `emit-ledger.ts`               | regenerates the ledger after a migration                                                                                                                    |

### Rules

| Rule                        | Fails on                                                                                                                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `raw-type-utility`          | `text-xs`, `text-2xl`, `text-[13px]`, `font-semibold`, `leading-tight`, `leading-[1.1]`, `tracking-widest`, `tracking-[-0.015em]`                                                               |
| `raw-radius-utility`        | `rounded`, `rounded-t`, `rounded-sm`, `rounded-2xl`, `rounded-[3px]` — corners outside the two scales in §1                                                                                     |
| `size-changing-interaction` | `hover:scale-105`, `active:scale-[0.99]`, `group-hover:h-10`, `hover:p-3`, `focus:text-lg`                                                                                                      |
| `shadow-outside-overlay`    | any `shadow-*` outside the allow-set above                                                                                                                                                      |
| `raw-shadow-on-overlay`     | `shadow-md`, `shadow-lg`, `shadow-2xl` _inside_ an allow-set overlay — a float names an MD3 level (`shadow-level0`–`shadow-level5`)                                                             |
| `legacy-color-role`         | `bg-card`, `text-muted-foreground`, `border-border`, `bg-destructive`, `text-primary-foreground`                                                                                                |
| `hardcoded-color`           | `#7a5cff`, `rgb(…)`, `rgba(…)`, `hsl(…)`                                                                                                                                                        |
| `ad-hoc-border`             | `border`, `border-l`, `border-2`, `border-dashed`, `border-outline-variant` — grouping is a tonal step, not a drawn line (§8)                                                                   |
| `unscoped-focus-ring`       | `ring-ring` / `outline-ring` with no focus variant on it — `--ring` is the focus-indicator role, so a mark in it that is not behind focus is being painted by something else                    |
| `off-scale-spacing`         | `p-5`, `gap-2.5`, `mt-10`, `-mx-px`, `ps-[52px]` — padding, margin and gap take one of eight steps: 0, 2, 4, 6, 8, 12, 16, 24, 32px                                                             |
| `hand-rolled-touch-size`    | `coarse:min-h-10`, `pointer-coarse:size-10`, `min-h-11`, `max-sm:min-w-10` — touch size belongs to the control scale and `.touch-target`, never to a screen                                     |
| `arbitrary-length`          | `w-[37rem]`, `max-h-[420px]`, `top-[3.25rem]`, `grid-cols-[12rem_1fr]` — a bracketed length is a number with no name                                                                            |
| `raw-motion-value`          | `duration-200`, `delay-150`, `ease-in`, `ease-[cubic-bezier(…)]`, and in a stylesheet `320ms` or the `ease-out` keyword — motion is `--dur-fast`/`--dur-base`/`--dur-slow` and the named curves |
| `untokened-z-layer`         | `z-20` … `z-50`, a stylesheet's `z-index: 40` — the layering scale starts at 20, so a stock value at or above it competes with a named layer                                                    |
| `inline-style-literal`      | `style={{ width: 320 }}`, `style={{ fontSize: '13px' }}` — a literal length where no class rule can read it                                                                                     |

Legal near-misses the scanner deliberately spares: `text-on-surface-variant` (a colour token),
`shadow-none`, `text-[var(--radix-x)]` (a token reference), `hover:translate-y-0.5` (movement, not a
resize), any static size no interaction changes, and — for `ad-hoc-border` — `border-none`,
`border-0`, `border-transparent`, the table-layout utilities (`border-collapse`, `border-separate`,
`border-spacing-*`), and any border behind an interaction variant, since a focus indicator is one
of the three things §8 says earns a border. For `raw-radius-utility`: both scales on any side
(`rounded-md`, `rounded-t-xl`, `rounded-b-corner-md`, `rounded-full`), `rounded-none` — which
asserts there is no corner the way `border-0` asserts there is no border — and `rounded-[var(--x)]`
and `rounded-[inherit]`, which defer to a token or to the parent rather than picking a value.

`unscoped-focus-ring` spares `focus-visible:ring-ring` and its `group-`/`peer-` forms, `focus:` and
`focus-within:`, and `data-[nav=keyboard]:ring-ring` — the `aria-activedescendant` case, where a
listbox parks real focus on its search input and the row has to publish its own modality. A ring in
any _other_ role is untouched: `CalendarGrid` rings today's date in `primary` and should. The rule
is only about borrowing the focus colour for something that is not focus, which is what put a
permanent box around a picker's current value and then let it follow the mouse.

#### Per-rule scope

Every rule in `design-token-scan.ts` runs across all of `ENFORCED_ROOTS`. Five of the six layout
rules added on 2027-01-02 run on `apps/web/src` and `apps/admin/src` only, and `RULE_ROOTS` says so.
`packages/ui/src` is held to zero with no ledger, so a rule reaches it only when the tree is clean,
and on that day the design system still held 42 off-scale paddings, 45 bracketed lengths, 11 touch
floors, five raw motion values and one stock `z-50`. Each rule moves to every root in the change
that brings the design system to zero for it. `inline-style-literal` runs everywhere already.

Stylesheets under the enforced roots are read too, declaration by declaration, for
`hardcoded-color`, `raw-motion-value`, `untokened-z-layer` and a literal `font-size`
(`raw-type-utility`). `tokens-light.css`, `tokens-dark.css` and `theme.css` are exempt by name:
holding the raw values is their job.

`ad-hoc-border` was admin-only until 2026-09-07. The cost of that scope was not less debt but
invisible debt: the web app had reached 519 border utilities against a §8 that says grouping is a
tonal step and not a drawn line, and nothing counted them, so nothing could shrink them. They are
now seeded and ratcheted like everything else.

Reaching `packages/ui/src` took removing every border in the design system that §8 does not earn,
because rule 4 below permits that tree no ledger entries — the widening and the removals had to
land together. Twenty-five files drew one; seven still do. What went: each overlay's outline, which
sat redundantly beside a tonal fill and an elevation shadow (`menu-styles.ts` had already worked
this out — MD3's menu spec has no outline role); the shell's dividers; the picker section rules;
`EmptyState`'s frame; `AuthLayout`'s card, whose own comment argued the `page` tone already stepped
off the canvas behind it; and the row rules on tables and lists. `EntityList`'s `bordered` tone and
`EntityTable`'s `outlined` tone went with them. Neither was chosen: `bordered` had zero call sites
against five explicit `tonal` ones, and `outlined` was the default for all ten tables without one
naming it.

What survives is `BORDER_EARNED_FILES`, an exemption rather than a scope — the rule reads those
files and finds a border it agrees with. Each is one of §8's three cases: `field.tsx` is the
editable affordance; `switch.tsx` draws the control itself; `chip.tsx` and `badge.tsx` are MD3's
outlined variants, where the line _is_ the variant; and
`AppShell.tsx`'s skip link is `page` tone landing over content of the same tone, so the ramp
separates nothing and only a line can. Adding a file there means arguing it into one of those
cases, not parking it pending a migration.

The removals were checked by screenshot, not only by test, because a class-name assertion cannot
say whether a table still reads as rows. `/orgs/:orgId/tasks` was captured at 1440×900 in both
themes with ten seeded tasks: without its outline or row rules the table reads as a
`surface-container-low` panel on the page tone, and the rows separate on height and the leading
glyph alone. Dark is the case worth knowing about, since its surface steps are compressed into
L 0.175–0.36 — the panel still reads as contained there. The header row is the weakest point in
both themes now that it has no underline, and it holds on colour and weight, but it is the first
thing to look at if this treatment ever feels flat.

`raw-radius-utility` had the same shape of problem and it turned out to be smaller than it looked.
Nine corners in the design system were off both scales, not the 22 a raw grep suggested — the rest
were the word "rounded" in prose. All nine are resolved: `rounded-2xl` on `Surface`'s `large` shape
and a bare `rounded` on the text skeleton were exact renames (16px is `corner-lg`, and `--radius`
is 10px, which is `rounded-lg`), the checkbox's `rounded-[0.1875rem]` moved one pixel onto
`corner-xs`, and six `rounded-sm` controls took the 8px control radius or, for a chip's remove
mark, `corner-xs`. A corner is never load-bearing the way a field's outline is, so there was
nothing to scope around once those were settled, and the rule now runs on every enforced root.

Widening a rule to another root is a migration commitment: drive that root to zero in the same
change, or seed it into the ledger.

### Control geometry is a lint rule

"Do not set a control's height" (§1) is enforced by ESLint, because only a rule that reads JSX can
tell a `Button` from a `div`. `docket-ui/no-control-geometry-override` refuses a height, square
size, padding, gap, corner or type class, or the matching inline style, on a shared control: the
buttons, `Input`, `Select`, `Checkbox`, `Switch`, `Chip`, `Badge`, the tabs, `ExclusiveChoice`,
`PropertyTrigger`, `EntitySelect` and menu items. Width stays with the caller, since how wide a
control runs is layout. `Textarea` is not on the list: its height is its content.

The rule runs on `apps/web/src`, `apps/admin/src` and `packages/ui/src/components`. The primitives
are exempt because they are where the scale is applied.

Overrides that predate the rule are recorded in `tooling/eslint-config/control-geometry-debt.json`
by identity (`Button:h-7`) per file, so an old override cannot be traded for a different new one.
ESLint reports an entry whose override is gone. `pnpm control-geometry:check`, part of `pnpm lint`,
catches an entry for a file that no longer exists. `pnpm control-geometry:ledger` regenerates the
record after overrides are removed. It may only shrink.

### The ratchet

At the time this landed there were **1,394 pre-existing violations across 244 files**, 1,344 of them
raw type utilities. Failing on all of them at once would have meant a red CI that everyone building
screens in parallel would have had to disable, which is how enforcement dies. So the current state
is recorded in `design-token-debt.json` and the gate is one-way.

The count is not monotonic across time, and it should not be read as a score. Type debt has come
down from 1,344 to 379, while widening `ad-hoc-border` and adding `raw-radius-utility` on
2026-09-07 seeded 519 borders and 112 corners that had always been there and had never been
counted. The ledger measures what is enforced, so it rises whenever enforcement catches up with the
contract and falls only when someone pays it down. It stands at **1,019 across 193 files**.

The rules:

1. A file with **no ledger entry** must have **zero** violations. New files, and every file someone
   finishes migrating, are held to the real standard.
2. A file with a ledger entry may not **exceed** its recorded count. Debt cannot grow anywhere.
3. A file whose count reaches **zero** must be **removed** from the ledger. A finished file cannot
   keep its exemption.
4. `packages/ui/src/**` is held to zero with **no ledger entries permitted at all**. The design
   system does not get to carry debt, and that includes the shared components in
   `packages/ui/src/components/` as well as the primitives beneath them. The rule covered only
   `primitives/` until 2026-09-07, and in that gap ten shared components — `EntityListRow`,
   `GroupHeader`, `EntityTable`, `AppShell`, `SidebarNavItem`, `WorkspaceSwitcher`, `EmptyState`,
   `ActorAvatar`, `PropertyTrigger`, `AuthLayout` — accumulated 26 violations. That mattered more
   than the count suggests: those files are what a screen author reads to learn how a row, a header,
   or an empty state is built, so `text-body-medium font-medium` on a row title propagated as house
   style. It is why 475 of the 487 violations in the ledger at that point were `raw-type-utility`.

The ledger is not an ignore list: under rule 3 an entry is a debt with a maturity date, and the test
collects on it. **Launch sign-off is `design-token-debt.json` being `{}`.** Progress is countable
rather than a matter of opinion:

```bash
jq '[.[] | to_entries[].value] | add' \
  packages/test-utils/tests/design-policies/design-token-debt.json
```

After migrating files, regenerate:

```bash
cd packages/test-utils && pnpm exec tsx tests/design-policies/emit-ledger.ts
```

### Proven, not assumed

The policy test scans an inline fixture containing one instance of every violation the rules are
meant to catch, asserts every rule fires, and asserts the legal near-misses do not — because a
policy test that only asserts "zero violations found" passes just as happily when its regexes match
nothing. The ratchet comparison is a pure function tested with synthetic ledgers, and the gate was
verified end-to-end by injecting `'text-[13px] font-semibold hover:scale-105 shadow-sm #ff00ff'`
into `primitives/chip.tsx` and confirming both the zero-tolerance test and the ratchet test failed
with all four rules named, then reverting.

The compile-time guarantee is checked the same way: `packages/ui/tests/primitives/design-contract.test.tsx`
contains a `@ts-expect-error` on `<Chip>No priority</Chip>`, so if an icon-less chip ever becomes
writable, `pnpm typecheck` fails.

---

## 10. Entity identity glyphs

`EntityIconGlyph` and `EntityIconPicker` own the visual identity for Initiatives, Programs,
Projects, Tasks, Cycles, Milestones, Teams, Labels, and Work Statuses. Every detail header, list,
card, relation picker, search result, command result, and generated Team cover renders the saved
`glyph`. A product surface must not map the saved identity back to an icon from its own library.

The saved glyph is either a validated Material Symbol Rounded name or a fully qualified Unicode 17
emoji hexcode. The pinned Material catalog currently contains 3,905 names. The generated emoji
validation catalog currently contains 3,953 base and skin-tone sequences. Symbols render through
the self-hosted Rounded weight-400 font with fill disabled. Emoji render through the platform's
native color font. The selected foreground color applies to symbols. It applies only to the tinted
circle around emoji.

The picker uses the `xl` panel width at 352px and the shared `picker` maximum-height tier at 520px.
Every choice uses a 40px target. The catalog grid has seven columns and virtualizes rows. Search
receives focus when the panel opens. Empty search shows at most 12 deterministic name suggestions,
then at most 24 workspace-scoped recent choices, then the active catalog. Non-empty search groups
ranked results from both catalogs even when one browse tab is selected. Exact names and shortcodes
rank before prefixes, label tokens, reviewed Docket aliases, and substrings.

Arrow keys move by cell or row. `Home`, `End`, `PageUp`, and `PageDown` move within the current
grid. `Enter` and `Space` select. `Escape` closes the panel and restores trigger focus. Symbol,
emoji, and preset-color choices save once when selected. The custom-color input previews locally
and saves once when the person commits the value.

The emoji dataset is not part of an initial route chunk. The Emoji tab or a non-empty combined
search loads only the English compact data, English category messages, and CLDR shortcodes from
`emojibase-data`. The build must keep the emitted Rounded font below 750KB. The service worker keeps
its existing 12MB precache limit.

Label and Work Status colors remain semantic. A decorative glyph never replaces the workflow
meaning conveyed by those colors. The engineering ownership and compatibility flow are documented
in [Entity display glyph architecture](../engineering/entity-display-glyphs.md).

## 11. Migration checklist for a screen

1. Wrap every toolbar in `Toolbar` with explicit `leading` and `trailing` groups. Delete the bare
   `<div className="flex items-center gap-2">`.
2. Wrap every other run of inline controls in `ControlGroup`. Delete every `h-*` on a control.
3. Replace every pill with `Chip` (pressable) or `Badge` (readable). Give each chip a leading icon,
   an avatar, or a named exemption.
4. Replace every raw `<input>`, `<textarea>`, and `<select>` with `Input`, `Textarea`, `Select`.
   Wrap each in `Field` for its label.
5. Replace every raw type utility with a `text-<role>` token or the `Text` primitive. There are
   fifteen roles; one of them is right.
6. Delete every `shadow-*` that is not on an overlay, and every border that only groups.
7. Delete every `hover:scale-*` / `active:scale-*`.
8. Run `pnpm exec tsx tests/design-policies/emit-ledger.ts` from `packages/test-utils` and confirm
   your files left the ledger.

## Content tabs, choices and document navigation

Content tabs categorize peer content within one pane. Use the Material 3
[tab specifications](https://m3.material.io/components/tabs/specs) and
[guidelines](https://m3.material.io/components/tabs/guidelines): primary tabs have a label-width,
3px indicator; secondary tabs have a full-width, 2px indicator. Text-only tracks are 48px high,
including the divider. Hide native scrollbar chrome within the lane so classic scrollbars cannot
reduce the trigger height. Use secondary tabs for a subordinate content group, not simply because its
container is small. Freely revisitable editing sections may use content tabs; a section called
Review does not turn the interaction into a mandatory sequence.

`Tabs` defaults to primary. Its `layout="auto"` uses equal-width fixed tabs when up to four fit;
otherwise it uses a horizontally scrollable lane with consistent padding and a 52px leading inset.
`layout="scrollable"` explicitly selects that lane. Keep destination order stable and labels readable;
do not hide content tabs in a More menu. Keyboard and selection reveal only the tab lane, preserving
the surrounding page's scroll position, including when the lane resizes. Use the inset focus convention inside these clipped tracks.

Wrap a tablist and its sibling panels in `TabsScope`, nesting a new scope for an independent set.
Use `TabPanel` for retained content (or its `render` callback for lazy content) and `LazyTabPanels` for stable hidden panel shells whose
contents mount only when selected. All tab targets must exist, including inactive destinations.
`useTabPanelProps` supports custom markup; `tabIds` shares the same identity with focus-restoration
hooks. An explicit scope must be unique per instance. Selection callbacks provide their activation
source so keyboard navigation can retain focus in the tablist while explicit continuation actions
may enter the selected editor. Display counts stop at `999+`; accessible names retain exact counts.

```tsx
<TabsScope>
  <Tabs label="Project sections" value={section} onValueChange={setSection} items={sections} />
  <LazyTabPanels value={section} values={sections.map((item) => item.value)}>
    {renderSection(section)}
  </LazyTabPanels>
</TabsScope>
```

Use `ExclusiveChoice` for one selected mode or exclusive collection filter. It exposes a named
radio group with arrow-key selection and has no tab/panel relationship. Saved-view filter buttons,
favorite actions and destination links retain their separate roles. The shell's open-document strip
is a navigation landmark containing real links and independent close controls; the current document
link has `aria-current="page"`. Its browser-like styling and searchable switcher are independent
of Material content tabs.
