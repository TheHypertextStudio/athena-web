# Error presentation

> **Reader**: an engineer whose surface has something to say when a read or a write fails. After
> reading, you should know which of four primitives the situation calls for, where the copy comes
> from, and what is banned.
> **Status**: shipped 2026-09-18 (`ERRORS-001`); `docket-ui/no-raw-error-text` enforces it. Design:
> `docs/superpowers/specs/2026-09-18-drafting-errors-canvas-task-detail-design.md`, Part 2. The
> copy contract this builds on is `data-layer.md` §2.7.

A failed read or write is a notice, a region's own empty state, or a field error, chosen by what
happened and never by where the code happens to be. It is never a block inserted into the page.
Nothing in product code paints error state on its own: no `text-error` class, no hand-rolled
`role="alert"`, no red paragraph between two controls.

## The taxonomy

| Situation                                                                                        | Primitive                                       | Where it appears                   | Copy source                                  |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ---------------------------------- | -------------------------------------------- |
| A value in one control is invalid, before or after a write                                       | `Field error=` or `FieldError` (`@docket/ui`)   | Under that control                 | An application-owned string                  |
| A write, action, dialog submit, inline edit, or optimistic change failed                         | `useApiMutation`'s default, or `presentFailure` | The notice stack, bottom-right     | `failurePresentation` (code and status only) |
| A surface holds a failure in its own state                                                       | `FailureNotice` (`components/feedback`)         | The notice stack, while it stands  | `failureSentence` or `failureMessage`        |
| A region could not load and has nothing to show                                                  | `LoadFailure` (`components/feedback`)           | In place of the region             | `failurePresentation` and `failureAction`    |
| Part of a page failed while rows are still usable                                                | `PartialLoadNotice`                             | The notice stack, with "Try again" | An application-owned string                  |
| A list inside an overlay (picker, palette) failed                                                | `OverlayFailureNotice`                          | The notice stack                   | An application-owned string                  |
| A write the offline queue has taken                                                              | Nothing. The unsent changes bar lists it        | The unsent changes bar             | Fixed copy                                   |
| A record is in a lasting bad state (a run that failed, a connection that expired, a payment due) | `InlineBanner`, on that record                  | With the record                    | An application-owned string                  |
| The route itself crashed                                                                         | The route's `error.tsx`                         | The content region                 | Fixed copy                                   |

The field case is the one sanctioned inline error, because it is about the control directly above
it. Everything else leaves the flow of the page: a failed action becomes a notice, a failed read
becomes the region's state. A lasting state of a record is content about that record, so it stays on
it.

## The primitives

- **`Toaster`** (`@docket/ui`) mounts once in `apps/web/src/components/providers.tsx`. Notices stack
  bottom-right and are limited to three on screen. The stack is a Radix `DismissableLayer.Branch`,
  so pressing a notice's action is inside every open dialog, sheet, popover, menu, and hover card as
  far as their dismissal logic goes: they stay open.
- **`notify` / `notifyFailure`** (`@docket/ui`) take a `ToastNotice`: title, optional detail, tone, at
  most one action (`onSelect` or `href`), an optional `dedupeKey`. The type has no slot for an
  `Error`; copy is resolved before it gets here. Notices sharing a key replace each other.
- **`presentFailure(error, fallbackTitle, { retry? })`** (`components/feedback`) is the one path from a
  caught failure to a notice. It reads no `.message`: `failurePresentation` branches on the failure's
  stable problem code and HTTP status, so a 403 offers the destination that resolves it and a 500
  offers "Try again". The key is the code, so a poll that keeps failing shows one card.
  `presentRejectedResponse(response, fallbackTitle)` is the same path for a write issued through a
  bare client call that returned a non-`ok` response.
- **`useApiMutation`** presents every rejected write this way by default, after the caller's
  `onError` so an optimistic rollback runs first, with "Try again" re-issuing the same variables.
  `failure: 'silent'` is for a caller that owns presentation, such as a field-attributable
  validation failure; `failureTitle` names the operation for a failure that carries no code.
- **`LoadFailure({ title, error, onRetry?, retrying?, size? })`** renders what happened and the
  action that resolves it, on `EmptyState tone="critical"`. Retry is offered only when it could work;
  a refusal gets a link to the place that can change the answer, so the state is never a dead end.
  `size="panel"` fits a rail or a card. `QueryLoadFailure({ title, query, size? })` wires it to the
  one TanStack query that failed, and `RegionFrame` is the alert frame both share for any state that
  replaces a region.
- **`FailureNotice({ title, detail?, action? })`** says a failure a surface keeps in state. It renders
  nothing, and its notice leaves when it unmounts. Do not add it for a write made through
  `useApiMutation`, which already says so. `PartialLoadNotice({ title, onRetry, children? })` is one
  with "Try again" wired, and `OverlayFailureNotice` is one for pickers and the palette.
- **`failureMessage(error, fallback)`** (`lib/failure-presentation`) is the one line for a surface
  with room for one: the operation's sentence, then the reason the response gave.
- **`FieldError`** is `Field`'s own error line, exported for a control `Field` cannot wrap.

## What is banned

- Rendering exception text, a provider's `error_description`, or a Problem `detail`. The workspace
  policy test forbids reading `.message` in product code; the primitives above never do.
- One generic sentence per operation ("Could not save."). Branch on the problem code; say what
  happened and what to do.
- An `InlineBanner` for something that just failed or did not load.
- Painting error state by hand: `text-error`, `bg-error`, `border-error`, or an intrinsic element
  with `role="alert"` outside `@docket/ui` and `components/feedback`. The ESLint rule
  `docket-ui/no-raw-error-text` enforces this across `apps/web/src`, `apps/admin/src`, and
  `packages/ui/src/components`.
- Error-role colour on status geometry (a violated edge, a rejected drop preview, the current-time
  line) written as a raw class. Use `CRITICAL_PAINT` from `@docket/ui/primitives`; error-coloured text
  is `Text tone="error"` (or a component's own `tone="error"`), and a destructive trigger is
  `Button variant="ghost-destructive"` or a menu item's `destructive` prop.
- A local `error` `useState` plus a red paragraph for a mutation. Delete both; the mutation
  presents itself.
