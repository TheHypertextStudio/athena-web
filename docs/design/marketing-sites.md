# Athena and Docket marketing websites

Athena and Docket have independent static websites in `apps/athena-site` and
`apps/docket-site`. They share build configuration, baseline typography tokens,
accessible navigation behavior and the canonical Studio credit. Their visual
compositions belong to the individual products.

## Brand boundaries

|             | Docket                                                                                                                         | Athena                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Promise     | Plan and execute work at any scale, across people and agents.                                                                  | A digital chief of staff: preparation, judgment, priorities and follow-through.                    |
| Type        | Onest for reading and display; Draft for drawing annotations and specification labels.                                         | Commissioner for reading, display and the wordmark.                                                |
| Materials   | Cool drafting paper, blue foundations, precise edges and solid offset planes. Dark mode uses navy and blue.                    | Warm cream, forest green, sunlight and softer component fragments.                                 |
| Composition | Aligned workstream planes, a dependency drawing, an expanded agent result, a scope revision and the assembled outcome.         | An inhabited room, conversational briefings and recommendations composed around the reading space. |
| Footer      | Construction study 27: large traced-and-filled wordmark on the foundation, with an overlapping invitation and directory sheet. | Study 6: the room remains continuous while a cream surface reveals its curved final shape.         |

Docket's technical identity governs the full Northline launch story. The outcome
expands into three workstream planes, with the explanation in the opening beside
them. The next drawing summarizes the assignments in one sentence and groups four
prerequisites with their release target on one clear working surface. Execution
pulls a permission-check result out of its
assignment plane. The scope revision separates this release from the proposed
follow-up on one foundation. The final drawing assembles three reviewed
deliverables beneath the completed outcome.

The twenty-column foundation governs desktop alignment, with twelve columns on
phones. Faint vertical guides subdivide each column in half; surface insets, layer
positions and primary text edges use those same units. The page grid and content
origin use the same container width, including space consumed by native scrollbars.
Drawing geometry stays
level: no rotated reading surfaces or arbitrary angles to suggest illustration.
Depth comes from parallel material offsets, controlled overlaps and exposed
foundation planes. Marketing prose occupies clear openings. Component details
sit on opaque working surfaces. A continuous visible grid underlies the page,
aligned horizontally to the content origin and scaled to its column module.
It is a background beneath the content, never an overlay across the working surfaces.
Major grid lines use approximately seven percent opacity in light mode and eleven
percent in dark mode. Half-column vertical guides use three and five percent
respectively; no intermediate horizontal lines compete with the reading text.
`compositions.css` owns the five story layouts; the previous generic chapter
layouts were removed from `blueprint.css`, which retains base styles, the hero,
shared drawing symbols and footer. Do not apply Athena's green surfaces, soft
shadows or tilted briefing-card treatment to Docket. The explicit Athena
introduction is the one intentional appearance of its warmer identity.

Athena retains its room in the hero and footer only. Its three release illustrations
are noninteractive briefing, recommendation and assignment fragments. Marketing
copy remains selectable; product illustrations and decorative images are
nonselectable and decorative images cannot be dragged. No preview controls,
marketing overlines, arrow glyphs, copyright notices or Back to top links ship.

## Responsive grouping and interactions

Phone layouts preserve the same relationships and reading order. Docket's
workstream title stays with its assignments as the three aligned planes descend.
The review summary, prerequisites and release target retain their grouping.
The assignment and its expanded agent result remain adjacent; the scope revision
and completed outcome preserve their foundation and foreground relationships.
Reading text is never covered by an overlapping plane.
The four footer groups retain their source order: Docket/Resources, then
Athena/Company. Fluid padding preserves reading width; text does not shrink to
force a viewport fit. The large footer wordmark remains large on phones.
Below 900px, the wordmark occupies its own exposed blueprint area: a 128–224px
top gutter, extra horizontal clearance and 64–104px before the foreground surface.
These dimensions respond to viewport size independently of the narrower directory
gutters. The mark stays prominent without crowding either the page edge or the sheet.

Both footers have a full-viewport minimum and grow with their content. The
document scrolls normally; neither directory is a separate scroller. The Studio
credit remains secondary and uses the unchanged canonical component and assets.

Docket's header uses Product, Developers and Athena, followed by Get started.
Product opens the whole product story; Developers opens the existing developer
documentation and Athena opens the sibling website. Individual example phases
are local destinations, not top-level site navigation. Section arrival reserves
room for the sticky header without exposing fragments of the preceding chapter.

Navigation gains a mobile disclosure with focus entry, Escape dismissal and
focus restoration. Docket uses a two-stroke icon that becomes a close icon while
expanded, with a 44px hit target and a nonvisual accessible label. Its background
appears after scrolling. Docket collapses at 520px; wider windows retain the complete navigation.
Athena retains its independent 800px collapse threshold. Without JavaScript,
links remain visible and useful. Reduced motion disables smooth scrolling and
shows the completed Docket wordmark. Normal motion traces and then fills that
mark once when the footer enters view. Both websites follow system appearance
without a demo theme switcher.

Typography uses shared Material 3 baseline roles. Main reading copy is 16/24;
supporting text and labels use at least 14/20. The canonical Studio attribution
retains its prescribed compact size. Fonts and the room image are self-hosted.

## Local development and verification

From the repository root:

```sh
pnpm install --filter @docket/athena-site... --filter @docket/docket-site...
pnpm exec turbo run dev --filter=@docket/athena-site --filter=@docket/docket-site
pnpm exec turbo run build typecheck lint test --filter=@docket/athena-site --filter=@docket/docket-site --filter=@docket/marketing-sites
pnpm --filter @docket/marketing-sites test:browser
```

Athena serves on `http://127.0.0.1:4173/`; Docket serves on
`http://127.0.0.1:4174/`. Each app also exposes `preview` for its built artifact.
Rebuild before reloading a preview after source changes. The browser suite starts
both preview servers and requires those ports to be free. It uses the existing
Playwright Chromium installation.

The root pnpm lockfile and Turbo graph own both apps. Each publishes only its own
`dist/`; neither artifact loads the other workspace. Budgets are one MiB per
artifact, 512 KiB per asset and 8 KiB of bundled enhancement JavaScript.

Inspect the built pages in both appearances at phone, tablet and desktop widths.
Check reading bounds, actual illustrations, all footer groups, ordinary scrolling,
keyboard access, normal and reduced motion, no-JavaScript navigation and real
primary-action destinations. Automated checks support rendered design review;
they do not replace it or establish full accessibility certification.

The independent reference studies remain in `docs/design/footer-studies/` and
serve on port 4175. They are research artifacts, not the current marketing build.

## Deployment boundary

The two isolated preview Workers are `athena-site-preview` and
`docket-site-preview` in the Hypertext Studio account, on its `workers.dev`
subdomain. Each app's `.env.preview` provides its public HTTPS preview origin,
the sibling preview and the existing application sign-up destination.
`cloudflare.config.ts` accepts only preview mode and declares no production
custom domains, data bindings or application secrets.

Run `pnpm --filter @docket/athena-site deploy:preview` or
`pnpm --filter @docket/docket-site deploy:preview` from the repository root.
Each command builds through the native Cloudflare Vite plugin, tests the actual
`.cloudflare/output/v0/workers/default/assets/` artifact and uploads it using the
pinned `cf` CLI and `hypertext-studio` profile. The preview URLs remain stable
between iterations. Ordinary local builds and local preview servers still use
`dist/`. Hosted previews remain noindex, with real 404 responses and the existing
security headers. They are publicly viewable, not authenticated environments.

Production domains and promotion remain separate. `build:public` requires
explicit HTTPS destinations and rejects a primary action pointing back to the
marketing origin. It does not deploy or authorize publication.

Hosting serves the included `404.html` with status 404 and applies `_headers`. Verify canonical and cross-site URLs, support, legal
links, app sign-up, social metadata, security and cache headers on the actual
host before publication. These local artifacts do not establish production
conversion, representative-user acceptance or app-wide Studio conformance.
