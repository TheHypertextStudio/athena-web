# Footer reference and composition studies

A separate local research workspace for the Athena and Docket marketing sites. It does not change either landing page or ship with either site's Vite artifact.

## Open locally

From the repository root:

```sh
python3 -m http.server 4175 --bind 127.0.0.1 --directory docs/design/footer-studies
```

Open [the study gallery](http://127.0.0.1:4175/). The gallery contains 30 actual responsive HTML compositions, each with a full-viewport view, a phone viewer, light/dark rendering, source relationships, a mobile-continuity note and a design risk. `principles.html` contains the shortlist and shared visual language.

`references.html` contains 50 unique footer.design references plus Path, Relace's previous site, Antimetal and Stripe. Every gallery reference includes its original desktop image, original mobile image where available, gallery attribution, live-site URL and a specific visual observation. Original gallery imagery is remotely embedded; the four direct-site images are browser captures. These materials are references for study, not assets licensed for product marketing.

## Structure

- `studies.js` defines the 30 compositions and their reference relationships.
- `render-study.js` composes actual footer content; `study.css` supplies distinct structures and responsive rules.
- `view.html` presents one composition with research controls outside the footer.
- `contact.html` renders six live compositions per page and checks four navigation groups, sixteen links, minimum type/target sizes, containment and group overlap. Its pagination limits simultaneous frame work.
- `assets/previews/` contains browser captures used by the main gallery, so browsing thirty studies does not require thirty live embedded applications.

Reading type uses the existing shared MD3 size tokens; oversized brand lettering is a composition-specific display treatment. The wordmarks and room are existing product assets. Onest, Commissioner and IBM Plex Mono retain their copied OFL files. `assets/studio-credit/` is an unchanged copy of the canonical Studio bundle. The architectural line illustration is authored SVG; the other depth studies use CSS layers and actual navigation, not invented product UI.

## Review boundary

These are composition studies. Link geometry and source inspection do not establish complete accessibility or production acceptance. Mobile layouts retain directory membership and order; surfaces grow naturally with content. Decorative cropping does not apply to reading text or links. Hover motion responds to an action and is disabled under reduced motion.

The current art-direction shortlist is Athena 01 / Daylight threshold and 11 / The overlook; Docket 13 / Groundwork and 17 / The raised directory. The full set deliberately includes quieter typographic and more expressive illustrative alternatives.

## Docket construction variants

`layers.html` compares six developments of study 23, Layers of context. Studies 25–30 trace the existing Onest 650 letter contours, then fill the same paths. Stroke timings range from a parallel 1.2-second trace to staggered letters; fill resolves in 420 milliseconds after the outline phase. Motion plays once on intersection; replay is a research-viewer control, never product navigation. Reduced motion receives the filled mark immediately.

The self-contained `docket-construction-artifact.html` embeds all six compositions, vector contours, font subsets and styling. Open it directly without a server. Phone mode uses container queries, so it preserves responsive grouping inside a wide browser window. Links retain the study destinations; Athena links point to the separate local preview until public domains are selected.

Rebuild that file with `node scripts/build-artifact.mjs` from this directory. Re-export vector contours with `python scripts/build-wordmark.py` in a Python environment containing fonttools, brotli and uharfbuzz. The subset preserves the original font's OFL license. Existing site builds are unaffected.

## Full Docket page prototype

Open [the Docket page](http://127.0.0.1:4175/docket.html). `docket.html`, `docket-page.css` and `docket-page.js` develop direction 27 into a single outcome-to-execution story. The opening presents Northline's growth plan as three related projects, with the October 30 Pro launch expanded into product, customer readiness and launch work. The page then develops that launch into six assignments across three workstreams, a scope/dependency review, human and agent execution, a new customer request, and a delivery review against the original outcome. There are no separate object-model or feature-tour chapters.

The planning boundary follows `docs/engineering/specs/planning-canvas.md`: a draft remains private planning until confirmed work is created in the workspace. Illustrations show that transition without a fake interactive confirmation control. The people, agents and dates are an illustrative example, not production execution evidence. Athena remains an optional, separate chief of staff.

The hero positions Docket around planning and execution at scale. Headline and drawing share an open, content-aligned blueprint foundation. An authored SVG supplies construction contours and an isometric support plane; translucent goal and task fragments, detached project labels and workstream elements form an exploded illustration without an enclosing product window. The selected task reaches back under the copy's column. At narrow widths, the same goal → projects/workstreams → task sequence becomes an offset, content-height stack before the supporting copy and actions. Reading text stays at 16px rather than scaling down a desktop screenshot. The example illustrates planning structure; it does not claim automated plan generation or provide evidence of enterprise scale.

Chapters share a heading alignment and reading measure. Wide workstream columns, a dependency gate, execution rows and an outcome review supply visual variety within that common structure. Exposed blueprint planes use a content-derived grid; opaque working surfaces cover it.

The footer retains direction 27's traced-and-filled wordmark and overlapping planes. On phones and tablets, fluid outer insets scale from 12 to 28 pixels and inner padding from 16 to 28 pixels. The foreground offset is only four pixels, preserving usable directory width. Four groups and sixteen links retain their membership; reading text stays at 16 pixels. The composition fills a viewport when its content fits and grows naturally on short screens, without clipping or an inner scroller.

`.product-illustration` scopes nonselectable example content, UI heading tracking, component surfaces, edges and shadows. `.decoration` scopes nonselectable, noninteractive ornament. Neither class hides meaningful example content from assistive technology. Marketing copy, footer navigation and actual actions remain outside those scopes. The real agent-connection link sits below the execution illustration. These classes distinguish artwork from page copy without adding visible explanatory labels.

The existing Docket site application remains unchanged. The separate Athena application now develops footer study 6 with a full-room environment and a material reveal into the curved directory. Athena links use the separate local preview. This is a local marketing layout prototype, not a deployed site or full application acceptance.
