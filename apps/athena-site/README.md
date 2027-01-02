# Athena website

Static HTML marketing website with self-hosted Commissioner and the approved room artwork. The website follows system light/dark appearance without preview theme controls. Small client enhancements provide header state and the footer material reveal; all product content and navigation are present in the HTML.

Run from the repository root: `pnpm --filter @docket/athena-site dev`, `pnpm --filter @docket/athena-site build`, then `pnpm --filter @docket/athena-site preview`. Output: `apps/athena-site/dist/`. This directory is independently deployable; it has no runtime dependency on another workspace app.

## Destinations

`VITE_SITE_URL` supplies this site’s canonical origin, `VITE_SIBLING_URL` the other product’s website, and `VITE_APP_URL` the Docket application. Defaults are local preview origins on ports 4173 and 4174, with the current public Docket destination. Use `build:preview` for the hosted preview. The separate `build:public` mode validates HTTPS destinations for a future production release; production domain selection remains deferred.

No analytics, account creation, payment handling, or provider credentials are introduced. Support and legal links use the existing Docket destinations.

Three noninteractive product illustrations use composed briefing, recommendation and assignment components. They are marketing examples, not a live workspace or exhaustive screenshots. Their content is rendered in HTML, decorative text is nonselectable, and each illustration has a concise accessible description.

## Opening composition

The room introduces Athena as a digital chief of staff. The next section’s actual meeting-preparation and decision-follow-up heading appears below the hero, providing a reason to scroll without a separate cue, label or animation. This section establishes Athena’s responsibilities across the working day before the release example. The hero grows naturally on short screens.

One concrete situation connects the three illustration compositions: a client requests CSV report downloads three days before launch. The new work would postpone Sam’s final tests. Athena recommends launching the agreed scope on Friday and proposing a later CSV delivery date, while explaining how an existing client commitment would change that decision. Sam’s tests precede Ari’s announcement. Robin’s unanswered client follow-up returns in the next briefing without blocking launch. Docket provides the shared plan; Athena uses that record and connected tools to prepare briefings, recommendations and follow-up. `#how` leads to the responsibilities section, and `#briefing` leads to the opening case. At tablet and phone widths, the illustration layers use content-sized grid placement so larger text cannot be covered by the next layer.

## Closing composition

The footer develops study 6, “Room, uninterrupted.” The room fills the environment behind an invitation and a pale directory with a curved upper-right corner. Warm ivory supporting copy and a shaded image region give the invitation contrast. The foreground material begins full-screen and contracts into the directory silhouette as ordinary document scrolling advances. Reading text stays stationary and links remain available throughout. The reveal runs on desktop and mobile as the footer enters the viewport: it starts at roughly 45% viewport visibility and resolves by roughly 95% visibility. The footer stays in ordinary document flow throughout, with no sticky phase, added scroll runway, smaller text or inner scroller. Tall directories grow naturally and every link remains reachable. Reduced motion and disabled JavaScript receive the final composition in normal document flow. Request access reuses the filled ivory button variant from the hero. The room uses nonselectable decoration styles; reading copy and navigation retain selection and keyboard behavior.

## Interaction and motion

The shared navigation controller provides a mobile disclosure, Escape dismissal, outside dismissal and focus restoration. Without JavaScript, ordinary links remain visible. Header surfaces respond to scrolling; controls provide hover, pressed and keyboard focus states. The waiting-for-reply indicator animates briefly when the follow-through illustration enters view. Reduced motion receives static components and ordinary anchor navigation. The footer material reveal observes its own size, font readiness and viewport changes and suspends offscreen updates.

Both marketing sites are staging/noindex builds by default. Production URLs and publication require a separate public build with explicit configuration.

## Hosted preview

The current preview is [the Athena website](https://athena-site-preview.hypertext-studio.workers.dev/). It is a separate Cloudflare Worker in the Hypertext Studio account, serving static assets only. Its committed `.env.preview` contains public site destinations; the sibling link opens the other hosted preview. No application credentials or production domain routes are attached.

From the repository root:

```sh
pnpm --filter @docket/athena-site deploy:preview
```

This builds the preview, checks the actual native Cloudflare asset artifact, and deploys it using the pinned `cf` CLI and the existing `hypertext-studio` authentication profile. It requires a Node version supported by the pinned Cloudflare tooling (24.22+ in the 24 series, or 26.12+). Authenticate that profile before deployment; credentials are never stored in this repository.

`cloudflare.config.ts` supports `preview` (`athena-site-preview`), `staging` (`athena-site-staging` on `athena-staging.clearthedocket.com`, auto-deployed from green `main` CI), and `public`/`production` (`athena-site` on `athena.clearthedocket.com`, promoted manually via `.github/workflows/deploy-cloudflare.yml`). `build:preview`, `build:staging`, and `build:public` write `.cloudflare/output/v1/`; ordinary `build` still writes the local `dist/` artifact. Both preview and staging exclude indexing (`robots.txt` Disallow, `noindex,nofollow` meta, and `X-Robots-Tag: noindex, nofollow`), and the existing `_headers` policy travels with the assets. Noindex is not access control.
