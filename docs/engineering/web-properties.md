# Docket & Athena Web Properties

Engineers maintaining `apps/docket-site`, `apps/athena-site`, `apps/web`, and `apps/api` use this reference to trace how public web origins, authenticated app routes, documentation rewrites, and API endpoints connect.

```mermaid
flowchart TD
  DocketSite["Docket Marketing (docket-site.hypertext-studio.workers.dev)"] --> WebApp["Docket Web App (clearthedocket.com/open)"]
  DocketSite --> PlayStore["Google Play Open Testing"]
  DocketSite --> Docs["Mintlify Docs (clearthedocket.com/docs/*)"]
  DocketSite --> APIServer["Docket API (api.clearthedocket.com)"]
  AthenaSite["Athena Marketing (athena-site.hypertext-studio.workers.dev)"] --> DocketSite
  AthenaSite --> Waitlist["Waitlist Endpoint (POST /v1/public/waitlist)"]
  Waitlist --> APIServer
```

For the route hierarchy of the marketing sites themselves, see [`docs/marketing/site-architecture.md`](../marketing/site-architecture.md).
