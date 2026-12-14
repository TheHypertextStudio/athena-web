# Design review: marketing-sites — 2026-12-13

Screenshots: Playwright preview capture set for `apps/docket-site` (`/`, `/developers/`, `/pricing/`, `/android/`, `/security/`) and `apps/athena-site` (`/`), covering `1440×900` and `390×844` light/dark renders with Play Beta enabled, plus interactive grid-registration checks across `1440px` down to `320px`.

| Dimension                         | Score | Evidence                                                                                                                                                                                                                                                                                                             |
| --------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Brand identity & voice         | 4     | `docket-site` carries one drafting-grid blueprint voice (`Draft` weights 400 and 600 spec callouts, `7px` registration nodes, `48px`/`96px` datum subdivisions) into `<main>` and all 4 standalone subpages while keeping `#athena` in its distinct curved botanical register and linking cleanly to `athena-site`.  |
| 2. Typographic craft              | 4     | `Onest`, `Draft`, and `Commissioner` follow integer `24px` line-height baselines across display headings, body copy, specification tables, and `<pre><code>` blocks without orphan URL breaks or narrow wrapped hero text links.                                                                                     |
| 3. Spatial rhythm & density       | 4     | Desktop hero places the 4-layer `.hero-schematic` (`Work Graph`, `Scoped OAuth 2.1 + PKCE`, `MCP + REST 0.1.0`, `Web · Android · Athena`) in the right half (`600px` desktop, `816px` mobile at `390px` with Play Beta), registering all composition frames across `320px..1440px` to the `24px` grid (`0px` error). |
| 4. Hierarchy & information design | 4     | Top nav (`Product`, `Developers`, `Athena`) stays concise on a single row (`>= 16px` gap down to `521px`), while hero, `#systems`, `#surfaces`, `#pricing`, and footer directories route clearly to `/developers/`, `/pricing/`, `/android/`, `/security/`, and Athena documentation.                                |
| 5. Color discipline               | 4     | Unused Material 3 purple palette leftovers were removed from `@docket/marketing-sites/tokens.css`, keeping crisp light/dark contrast across drafting planes, product captures (`product-story.css` single-seam framing), `#athena` curved briefing paper, and `athena-site` botanical surfaces.                      |
| 6. Motion & feedback              | 3     | `prefers-reduced-motion`-safe View Transitions (`@view-transition { navigation: auto; }`), `.hero-schematic` spine trace, constructed footer wordmark reveal, and Athena `#access` waitlist feedback operate smoothly without layout shifts.                                                                         |
| 7. States completeness            | 4     | Public, preview, and local builds cleanly toggle optional Play Beta CTAs (`Join Android beta`) across `/` and `/android/`, preserve full no-JS usability, pass WCAG 2.0/2.1/2.2 AA `axe-playwright` audits across all pages and widths, and stay within the 1 MiB artifact and 8 KiB JS budgets.                     |
| 8. Detail craft                   | 4     | Screenshot inspection caught and fixed `.button-secondary` height (`inset box-shadow` `48px`), `390px` Play Beta button stacking, stray `.athena-briefing-paper::before` peek and loose heading leading, `.spec-tag` panel surface seams, `.code-snippet code` block sizing, and `.skip` compositor opacity.         |

Gates: A11y ✅ · Responsive ✅ · Theme parity ✅ · No placeholder ✅ · Screenshots ✅

## Findings (ordered by severity)

No open blocking findings remain. Visual review of light and dark `1440×900` and `390×844` captures resolved six polish issues:

1. Replaced `.button-secondary` `border: 1px` with `inset box-shadow` and allowed mobile `.outcome-hero .actions > .button` auto width so `390px` Play Beta fits on one action row (`816px < 850px`, `mod 24 = 0`).
2. Removed the stray `.athena-briefing-paper::before` top outline offset below source pills and tightened `.athena-briefing-paper h3` leading from `48px` to `36px`.
3. Removed fixed `120px` width from `.subpage-hero-copy .actions > .text-link` so secondary hero links stay on single lines.
4. Adjusted `#systems` mobile `.systems-blueprint`/`.systems-panel` horizontal padding, formatted `claude mcp add docket` across two clean lines, and set `.code-snippet code { display: block; font: inherit; }` with `overflow-wrap: anywhere` to preserve `24px` vertical increments at `320px`.
5. Scoped `.spec-tag` transparent backgrounds inside `.systems-panel` and `.subpage-summary` cards.
6. Added `opacity: 0; pointer-events: none` (restored on `:focus`) to `.skip` so Chromium scrolled element captures never ghost the skip link.

Verdict: SHIP — All eight dimensions score ≥ 3 and every hard gate passes across `athena-web` marketing sites.
