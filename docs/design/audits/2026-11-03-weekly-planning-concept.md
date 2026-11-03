# Design review: weekly planning concept — 2026-11-03

The reader is the designer or engineer deciding what to build next. This review covers the live concept at `http://localhost:56850/`, not the authenticated Docket application. The concept labels its content as example data. Its source is `.superpowers/brainstorm/46423-1793741202/content/weekly-planning-v2.html`.

The concept is **below bar**. The seven-day allocation chart and objective list make the draft week scannable, but the interface presents dead planning actions, has no dark theme, and loses both Plex fonts on the live server. The report repeats the chart without explaining why the week succeeded or what to carry forward.

## Screenshots

| State           | Desktop, 1440 × 900                                                  | Phone, 390 × 844                                                   |
| --------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Plan, light     | [Screenshot](screenshots/2026-11-03-weekly-plan-desktop-light.png)   | [Screenshot](screenshots/2026-11-03-weekly-plan-phone-light.png)   |
| Plan, dark OS   | [Screenshot](screenshots/2026-11-03-weekly-plan-desktop-dark.png)    | [Screenshot](screenshots/2026-11-03-weekly-plan-phone-dark.png)    |
| Check in, light | [Screenshot](screenshots/2026-11-03-weekly-check-desktop-light.png)  | [Screenshot](screenshots/2026-11-03-weekly-check-phone-light.png)  |
| Report, light   | [Screenshot](screenshots/2026-11-03-weekly-report-desktop-light.png) | [Screenshot](screenshots/2026-11-03-weekly-report-phone-light.png) |

The [selected-day screenshot](screenshots/2026-11-03-weekly-plan-phone-day-selected.png) shows the one working detail interaction. The screenshots came from the live localhost page in headless Chrome. Dark preference was emulated for the dark pair.

## Scores

| Dimension                        | Score | Evidence                                                                                                                                                                                                                                      |
| -------------------------------- | ----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Brand identity and voice         |     2 | The app frame and workspace legend identify Docket, but “Your week.” and “The week so far.” are generic. The same blue hero dominates all three views. See the plan, check-in, and report desktop shots.                                      |
| Typographic craft                |     2 | The big total and objective titles scan well. The live server returns 404 for both `plex-sans.woff2` and `plex-mono.woff2`, so these shots render fallback fonts. Mobile labels fall to 9–11px (`weekly-planning-v2.html:105`).               |
| Spatial rhythm and density       |     2 | Objective rows align on desktop, and the chart reflows on the phone. The source uses unrelated 7, 9, 11, 15, 21, and 27px gaps and padding (`weekly-planning-v2.html:23-104`), and the phone repeats a large hero before the first objective. |
| Hierarchy and information design |     3 | The plan view puts 75/98 hours, daily allocation, and four objectives in a clear order. The check-in view moves the rider-story risk before objective progress. See the plan and check-in shots.                                              |
| Color discipline                 |     1 | Dark preference produces the same light page. `body` and all surfaces use fixed light colors, with no dark rules (`weekly-planning-v2.html:4-105`). The report repeats the same large blue chart treatment.                                   |
| Motion and feedback              |     1 | Selecting a day immediately opens detail, but the primary actions do nothing. Seven action-looking elements are `<span>`s, including “Review schedule,” “Check in,” and “Next week” (`weekly-planning-v2.html:117-173`).                      |
| States completeness              |     1 | The concept only has populated Plan, Check in, and Report screens. It has no reachable empty, loading, or error state, and the apparent plan actions are dead. The example-data label is honest (`weekly-planning-v2.html:108`).              |
| Detail craft                     |     2 | The charts and rows align cleanly at 1440px. On the phone, tabs are 28px tall; the selected Monday and keyboard-focused Thursday use nearly identical blue outlines in the selected-day shot (`weekly-planning-v2.html:45-46`).               |

## Hard gates

| Gate                | Result   | Evidence                                                                                                                                                                                                                                                              |
| ------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A11y                | **Fail** | The seven action-looking spans have no role or tab stop. The phone tabs are 28px tall. Measured contrast is 3.35:1 for report goal text, 3.78:1 for the eyebrow, and 3.90:1 for day labels, below 4.5:1 for small text. The selected day has no `aria-pressed` state. |
| Responsive          | **Pass** | At 320px, the document scroll width is 305px for Plan, Check in, and Report. The 390px screenshots show intentional single-column reflow.                                                                                                                             |
| Theme parity        | **Fail** | The 1440px and 390px dark-preference Plan screenshots are visually identical to their light counterparts. The computed body background stays `rgb(248, 249, 252)`.                                                                                                    |
| No placeholder      | **Fail** | The example data is labeled, but seven controls are dead spans. The fake “Today” back affordance is also a span (`weekly-planning-v2.html:115-173`).                                                                                                                  |
| Screenshot verified | **Pass** | The eight standard screenshots and selected-day shot above cover all visual claims.                                                                                                                                                                                   |

The browser logged three 404 responses. Direct requests confirm that `/plex-sans.woff2` and `/plex-mono.woff2` both return 404. The audit does not rely on the source of the third response.

## Findings, ordered by severity

1. **The flow promises actions it cannot perform.** “Review schedule,” “Add objective,” “View all work,” “Check in,” “Adjust time,” “Adjust week,” and “Next week” are spans (`weekly-planning-v2.html:117-173`). Make the next product slice complete one real path from objective choice through schedule review and plan acceptance. Use actual buttons and links. Until that path exists, remove button styling and action copy from the concept.
2. **Dark mode and typography fail in the live preview.** The source has only fixed light colors and relative font URLs (`weekly-planning-v2.html:4-7`). Serve the font files from the preview or embed them in the artifact, then apply Docket app surface and type tokens with an intentional dark palette. Recheck screenshots after the fonts load.
3. **The report still reads like a generic dashboard.** The report repeats the weekly chart and three number rows (`weekly-planning-v2.html:156-174`). Make objective outcomes the main event. Show which commitments were honored, where time went against the chosen target, and one concrete decision for next week. Keep the day allocation as a supporting view.
4. **The chosen definition of success is invisible in the planning step.** The plan flags “18h below your 95% target,” but only the report shows a list of measures (`weekly-planning-v2.html:118,173`). Let the user accept or change objectives and selected measures before the plan becomes active. Explain the target beside the warning, so 95% does not look like a product-wide rule.
5. **Small text and touch targets fail the phone check.** Increase tab hit areas from 28px to at least 40px, raise the contrast of small labels, and keep day selection distinct from keyboard focus (`weekly-planning-v2.html:15-17,45-46,103-105,119-126`). Expose the selected day to assistive technology and put its revealed detail in a labeled region.
6. **The empty and failure cases need a design.** The concept has no state for a week without objectives, no schedule, missing time records, or a failed check-in. Design those states before treating the flow as complete. Preserve the clear day chart when work exists.

**Verdict: BELOW BAR.** Dimensions 1, 2, 3, 5, 6, 7, and 8 score below 3. A11y, theme parity, and no-placeholder gates fail. The next review should use a working authenticated flow with its own data and the same screenshot matrix.
