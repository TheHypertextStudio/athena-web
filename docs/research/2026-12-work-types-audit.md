# Work types audit

Assessment date: December 22, 2026. Scope: athena-web source, and two walk-throughs in the running
app (product launch, fundraising campaign). The job pipeline was read from source only.

## Finding

A work template could already set how work **starts**. Until this change it could not set how work
**looks** once it existed: every Initiative showed the same Overview whatever it was for. The
smallest fix is one optional `screen` on the template definition. That fix alone needs no new kind of
work, no per-template status set and no new relationship.

## What a template can change

| Aspect                           | Template can set it   | Where                                                                                |
| -------------------------------- | --------------------- | ------------------------------------------------------------------------------------ |
| Name, icon, purpose              | Yes                   | `domains/work/src/contracts/work-template.ts`                                        |
| Starting text, priority, cadence | Yes                   | `payload` in the same file                                                           |
| Starting status                  | Yes                   | `defaultStatusKey`                                                                   |
| Child work, dates, dependencies  | Yes                   | `blueprint`, `docs/engineering/specs/work-template-blueprints.md`                    |
| Repeating work                   | Programs only         | `defaultSchedules`                                                                   |
| The set of statuses              | Not yet (planned, D5) | Statuses belong to the workspace or a team (`packages/db/src/schema/work-status.ts`) |
| Fields                           | Initiatives, one goal | `screen.measure` and `initiative.goal`, added with this audit                        |
| What the page leads with         | Initiatives only      | `screen`, added with this audit                                                      |
| Default list view                | No                    | Saved views are separate (`domains/work/src/contracts/saved-view.ts`)                |
| Its place on Today               | No                    | Today treats every Task the same                                                     |

## Product launch

1. Choosing the gallery template creates the Initiative with three Projects, Scoping, Build and
   Go-to-market, dated back from the launch date (`domains/work/src/gallery/engineering.ts`).
2. Before: the Overview opened on the document, then a health bar. "Are we ready?" meant opening
   each Project in turn.
3. Now: the launch date with the days left, then each Project with its finished Tasks, lead, date,
   health and the open Task due soonest.

## Fundraising campaign

1. The gallery template creates Fundraising event and Donor outreach
   (`domains/work/src/gallery/nonprofit.ts`). The shorter template that ships with every new
   workspace creates no Projects (`apps/api/src/lib/templates/defaults.ts`).
2. Before: the amount raised had no home except the document text.
3. Now: the amount raised against the goal, what is left, the weekly amount that reaches it by the
   end date, and the same Project list.
4. Still generic: donors are not objects. An amount is typed by a person and is not a sum of gifts.

## Job application pipeline at about 100 applications an hour

1. There is no job template in the gallery. The closest is `grant-application`.
2. The natural shape is a Project per search with one Task per application, and a team status set
   for the stages. Team statuses exist for Tasks, so stages work today when set up by hand.
3. Creating a hundred Tasks an hour is possible through the API and MCP. Reading them is the gap: a
   Task row has no company, pay or link field, so those end up in the title or the text.
4. At that volume the queue usually lives in the system that fills it. Docket then needs the
   outcomes, such as interviews to prepare for, and not a second copy of the queue.

## Extension points, smallest first

1. **A screen per template.** Built. `WorkScreen` in `domains/work/src/contracts/work-screen.ts`
   names the date and an optional measured amount. The page reads it from the pinned template
   version. More kinds need only a new value in `domains/work/src/gallery/screens.ts`.
2. **Choose the screen while editing a template.** Built for the web template editor
   (`apps/web/src/components/templates/work-template-screen-field.tsx`) and MCP `define_template`
   (`apps/api/src/mcp/template-tools.ts`). Initiative templates can pick Standard overview, Product
   launch, Fundraising campaign, or a custom date label and optional goal measure. Review views and
   gallery outlines display the chosen screen.
3. **Screens for Projects.** Not built. A hiring Project or a grant application would lead with its
   deadline and next Task. `WorkScreen` can be reused; the page is `project-detail-client.tsx`.
4. **Typed fields on every kind of work.** Planned, not built. The approved
   [work templates overview](../superpowers/specs/2026-09-14-work-templates-overview-design.md)
   (D5 and section 8) lets a template define its own properties. It touches every list, filter,
   import and the MCP tool budget, so it needs its own design before code.
5. **A status set per template.** Planned, not built (D5). Every status still maps to one of the
   five categories, so boards and filters that mix templates can group by category.

An earlier version of this audit advised against items 4 and 5. The overview is the decision, and
this audit now follows it.

## What was not chosen

- **A separate Campaign or Launch object.** Each would need its own permissions, search and links.

## Limits

Workspaces that already have the Fundraising campaign template keep their published version, which
has no screen. Published versions never change. Adding the gallery template again gives them one.
