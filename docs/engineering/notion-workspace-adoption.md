# Review existing Notion sources

Source adoption starts with a read-only review under the existing Notion connection. An organization manager can inspect accessible data sources and save an adoption proposal before any native workspace changes are allowed.

The API paths are relative to `/v1/orgs/:orgId/integrations/:id/notion/workspace`:

| Method | Path                | Result                                                                                                                                |
| ------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/discovery`        | Source schemas, title-only record identities, existing application provenance, view/template metadata and explicit read completeness. |
| POST   | `/adoption-preview` | Discover again and save an organization-scoped review proposal using the supplied policy.                                             |
| GET    | `/adoption-preview` | Retrieve the saved proposal without contacting Notion.                                                                                |

A policy includes `revision`, `homePageId`, `audience`, `selections` and `canonicalPages`. Each source selection names the entity kind, selected source IDs and primary destination. Leave the home or audience `null`, omit undecided kinds, or leave a primary destination `null` while decisions are pending. A saved draft may contain blocking issues. The audience is a proposal disclosure boundary, not a claim that Notion sharing permissions have been inspected.

The first saved revision is 1. An exact retry at the same revision returns the same manifest. Changed choices or changed discovery facts require the next revision; stale requests return a conflict. The fingerprint includes discovery facts and owner choices, excluding capture time and provider ordering. A proposal cannot change an active workspace's source ownership.

Discovery never merges by title. Existing application bindings supply identity evidence; multiple pages for the same entity require an explicit canonical choice. Other proved pages remain aliases. Lost source access remains an unavailable source rather than an empty database. Row queries request only title properties, avoiding unrelated directory fields. Search, row, metadata and request ceilings produce partial results rather than a false complete census. Native layouts remain opaque because the public API does not expose layout configuration.

Every manifest has `activation: "disabled"`. There is no activation endpoint in this slice, and creating review metadata does not change existing mirror or connector ownership. The provider reader exposes only identity, search, schema and metadata reads. The additive migration creates metadata tables; removing those metadata records does not delete work or provider pages.

Local/test mode uses an explicit in-memory reader. A failed live credential never falls back to synthetic data. Live provider acceptance, record reconciliation and the teammate navigation experience require separate verification before activation.
