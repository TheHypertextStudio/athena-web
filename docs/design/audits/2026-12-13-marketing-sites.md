# Design review: marketing-sites — 2026-12-13

Screenshots: Playwright preview capture set for `apps/docket-site` and `apps/athena-site` (`1440×900`, `390×844`, and `320×844` overflow checks in light and dark schemes, plus interactive Athena `#access` waitlist mid-reveal and settled footer states).

| Dimension                         | Score | Evidence                                                                                                                                                                                                                                                                                                           |
| --------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Brand identity & voice         | 3     | `docket-site` holds its drafting-grid paper/ink voice with "All your work. One source of truth." and `athena-site` holds its editorial botanical room register; cross-document View Transitions (`docket-brand-mark`, `docket-primary-cta`) bridge marketing to `apps/web` `/open`.                                |
| 2. Typographic craft              | 3     | Shared MD3 display/headline/body scales hold crisp hierarchy at `1440×900` and `390×844` without awkward wrapping; consolidated `polish.css` overrides preserve legibility without ad-hoc size inflation.                                                                                                          |
| 3. Spatial rhythm & density       | 3     | `docket-site` aligns sections to square drafting cells cleanly in light and dark modes; `athena-site` pairs a full-bleed hero frame with a spacious two-column fold band and structured four-column footer directory.                                                                                              |
| 4. Hierarchy & information design | 3     | Primary pill buttons (`Start with Docket`, `Get Athena`) lead top-right navigation and hero actions while underlined secondary links remain subordinate; optional Android Play beta badge is omitted unless a valid Play URL is supplied.                                                                          |
| 5. Color discipline               | 3     | Drafting cream / deep slate (`docket-site`) and sunlit botanical green / pine (`athena-site`) preserve clear foreground contrast in both light and dark OS themes, including the Athena waitlist input and status banners.                                                                                         |
| 6. Motion & feedback              | 3     | Shared `--dur-*` and `--ease-*` tokens align with `@docket/ui`; `@view-transition { navigation: auto; }` is gated behind `prefers-reduced-motion: no-preference`; waitlist submission disables the button and updates `aria-live="polite"` status while `ResizeObserver` keeps the scroll-reveal text ink aligned. |
| 7. States completeness            | 3     | Athena's progressive-enhancement waitlist form handles empty/invalid email errors, idempotent `joined` and `already_joined` responses, network errors, and non-JS `POST` fallback cleanly without broken links.                                                                                                    |
| 8. Detail craft                   | 4     | Zero horizontal overflow verified across `1440×900`, `390×844`, and `320×844`; cascade cleanup eliminated dark-mode surface collisions; observing `.closing-invitation` resolved the scroll-reveal ink offset when dynamic status copy appears.                                                                    |

Gates: A11y ✅ · Responsive ✅ · Theme parity ✅ · No placeholder ✅ · Screenshots ✅

## Findings (ordered by severity)

No open blocking findings remain. Visual inspection caught a dynamic scroll-reveal gradient offset when `#access` expanded after displaying `[data-waitlist-status]`, which was resolved by observing `.closing-invitation` and `.closing-directory-surface` in `apps/athena-site/src/footer.ts` and re-verifying both mid-reveal and settled footer screenshots.

Verdict: SHIP — All eight dimensions score ≥ 3 and every hard gate passes.
