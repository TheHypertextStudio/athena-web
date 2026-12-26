# Docket — MVP Product Plan

### "Linear for Everything"

> **Naming.** _Docket_ is the product. _Athena_ is our first‑party agent (the repo codename "Project Athena" lives on). Throughout this doc, "Docket" means the platform; "Athena" means the in‑house agent. Docket is **agent‑agnostic** — Athena is the default, best‑integrated agent, not a requirement.
>
> **Audience & scope.** This is a **product** document — the _what_ and _why_, written in plain language for any kind of team. It is the source for engineering planning (see `docs/engineering/docket-engineering-plan.md`). Docket is **not** a software‑developer tool; it is for **anyone running real work** — founders, operators, marketers, nonprofits. Examples throughout are deliberately domain‑neutral.

---

## 1. Executive Summary

Linear set the standard for how modern software teams plan and ship work — fast, opinionated, a joy to use. But that quality of coordination is locked inside engineering. Every other kind of team — marketing, operations, research, a founder running a company, a director running a nonprofit — is stuck in a patchwork of spreadsheets, generic to‑do apps, and bloated suites nobody enjoys opening.

**Docket is "Linear for Everything."** It takes Linear's hierarchy of work — initiatives, **programs**, projects, milestones, cycles, tasks — and brings it to teams coordinating _any_ kind of effort, not just code. It gives every team the clarity, momentum, and craft that engineering teams get from Linear.

But Docket has a second, sharper purpose that Linear can't serve: **it's a command center for running _several_ organizations at once.** Its creator runs multiple startups _and_ nonprofits. Each needs its own separated context and its own toolstack — yet they all need to be driven from one place, by one person, in one day. Docket is the layer that sits _above_ the tools each organization already uses and unifies them — **without ever letting their contexts bleed together.**

Two more principles shape everything:

- **Opinionated, elegant, well‑crafted.** We make the hard product decisions so users don't configure their way to a workflow. Speed and design are features. Fewer things at a higher bar.
- **AI‑native, but the work comes first.** Agents are first‑class participants — but they are _execution muscle_, not the centerpiece. The product is the structure and the coordination; agents are a way to get the work done, and **the part that matters is seeing the work happen** transparently.

---

## 2. Vision

Imagine one screen, every morning, that shows everything you need to move forward across _all_ your ventures — your startup, your nonprofit, your personal projects — each clearly labeled, none tangled together. You plan your day by pulling the few things that matter into focus. Where an agent has done work overnight, you review and approve it in a click. When you drop into one venture, the whole app becomes _that_ venture's world — its people, its tools, its language — and when you step back up, you're at the command center again.

That's Docket: **separation where it protects you, unification where it empowers you.**

- For a **solo founder/operator** juggling multiple organizations: the only tool that holds them all at once.
- For a **team** inside any one organization: a Linear‑grade planning tool that finally fits non‑engineering work.
- For **everyone**: a place where AI agents do real work alongside people, with a human always in the loop.

---

## 3. The Core Model

Most planning tools make you cram every kind of work into one shape — usually a flat list of tasks, or a single rigid outline you're forced to bend your real life around. Docket starts from a different observation: the work you do has two completely different questions hiding inside it. The first is _what kind of effort is this?_ — is it a one-time push toward a finish line, like a product launch or a fundraising gala? Or is it ongoing work that never really ends, like donor relations or keeping the books current? The second question is entirely separate: _when does it happen, and who's on the hook?_ Docket keeps these two questions apart on purpose, because tangling them is exactly what makes other tools feel cramped — a deadline gets bolted onto something that should never finish, or recurring work gets dressed up as a project that's perpetually "90% done."

That first question — what kind of work — is answered by the **purpose / delivery axis**. A **Task** is the atomic **action**: the single thing one worker (human or agent) completes, like "draft the grant report" or "call the caterer." A **Project** is a bounded **deliverable** with an outcome and, often, a deadline — "Spring Gala" or "Launch the new pricing page" — gated by **Milestones** and closed when it ships. A **Program** is an ongoing **commitment** that stewards work over time with an accountable owner, optional steward Team, shared Resources, live health, and an update cadence — like "Weekly Arts District Cleanup," "SOC 2 Compliance," or the "787 Dreamliner" line. An **Initiative** sits above both as a strategic **outcome** — like "Grow revenue" or "Expand to a second city" — that aligns related Programs and Projects without containing any Tasks of its own.

The second question — who executes work and when — is answered by the **execution / governance axis**. An **Organization** is the tenant and context boundary. A **Team** is the capability, workflow, triage, and approval-routing group that executes work (and owns optional **Cycles**). A **Cycle** is a Team-scoped planning and review window — never owned by a Program. **Work Templates** and **Repeat / Recurrence** rules are creation mechanics attached to Projects and Tasks rather than top-level work primitives. The same Task can be pulled into a Team's Cycle, assigned or delegated to an Actor, or marked blocked without changing what kind of commitment it serves.

Docket is built from a small set of concepts. The whole game is keeping two kinds of relationship straight:

- **Containment** (a hard parent → child; the child can't exist without the parent). An Organization contains its work; a Project contains its Tasks.
- **Association** (a soft, optional link; either side can exist alone). An Initiative _themes_ a Project; a Cycle _schedules_ a Task; a Task _blocks_ another Task.

Most planning tools flatten these into one tree and force structure where it doesn't belong. Docket keeps them separate.

### 3.1 The two altitudes

```
   YOU (one person)
     │ owns
     ▼
   ┌──────────────────────────── HUB ────────────────────────────┐
   │  your personal command center — spans all your orgs          │
   │  Today · Inbox · Portfolio · Search   (cross-org, aggregated)│
   └───────┬───────────────────────────────────────┬─────────────┘
           │ owns                                   │ gathers (via your membership)
           ▼                                        ▼
   ┌───────────────┐                  ┌───────────────┐   ┌───────────────┐
   │ Personal space│                  │ Organization  │   │ Organization  │
   │  (org of one) │                  │   "Startup"   │   │  "Nonprofit"  │
   └───────────────┘                  └───────────────┘   └───────────────┘
        each Organization is an isolated, shared context (its own
        members · tools · agents · vocabulary · work)
```

- **Hub** — your personal command center. There is exactly one per person. It _aggregates_ across every organization you belong to (it never merges their data). It owns your cross‑org views and your **Personal space**.
- **Organization** — the context boundary. Everything that defines a venture's world is scoped to it and isolated: its members, its connected tools, its agents, its vocabulary, and all its work.
- **Personal space** — your own "organization of one," for work that isn't tied to any venture. It reuses all the same machinery.

The Hub **gathers** the organizations you're a member of — it does **not** privately own them. A startup has cofounders; a nonprofit has volunteers. Each Organization is an independent, shared tenant, and the _same_ Organization shows up in every member's own Hub. **Separation is structural (the Org boundary); unification is a personal view (the Hub). Data never merges; views aggregate.**

### 3.2 The work hierarchy (inside an Organization)

```
   Organization
     ├─ contains ─► Initiative   (a theme — no work inside; spans Programs/Projects)
     │
     ├─ contains ─► Program      (ONGOING operations — usually no end)
     │                ├─ Project (a bounded effort — has an outcome/optional deadline)
     │                │    └─ Task (+ Milestones as a dated checkpoint attribute)
     │                └─ Task    (ongoing/recurring work, no project)
     │
     ├─ contains ─► Project      (a Project can also sit directly under the Org)
     └─ contains ─► Task         (unplanned / Triage)

   Initiative  ┄themes┄►  Programs & Projects    (many-to-many overlay)
   Cycle       ┄schedules┄►  Tasks               (a team's recurring time window)
   Task        └─ decomposes into ─► Task         (same-org hierarchy, always visible in Task graph)
   Task        ┄blocked by┄►  Task               (org-wide, cross-project, acyclic)
```

| Concept        | Axis                 | What it is                                                                                                                                                                                            | Has an end? | Headline signal                                 |
| -------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------- |
| **Initiative** | Purpose / delivery   | A strategic **outcome** that aligns efforts ("Grow revenue"). Contains no Tasks itself; Programs and Projects _associate_ with it.                                                                    | Optional    | Own health + connected-work rollup              |
| **Program**    | Purpose / delivery   | An ongoing **commitment** ("Weekly Arts District Cleanup", "SOC 2 Compliance", "787 Dreamliner", "Valley Health Clinic Rollout"). Has an owner, optional steward Team, shared Resources, and cadence. | Usually not | Health + 28-day flow + current-Cycle commitment |
| **Project**    | Purpose / delivery   | A bounded **deliverable** ("Launch v2", "Spring Gala") gated by Milestones and closed when it ships.                                                                                                  | Yes         | Weighted progress bar + health                  |
| **Task**       | Purpose / delivery   | A single **action** completed by one human or agent Actor. Derives its Program from `project.programId` whenever `projectId` is set.                                                                  | Optional    | Status + assignee                               |
| **Team**       | Execution/governance | A capability, workflow, triage, and approval-routing group inside an Organization. Stewards Programs, leads Projects, and owns Cycles.                                                                | No          | Active workload + throughput                    |
| **Cycle**      | Execution/governance | An optional Team-scoped **window** (1–365 days) for committing and reviewing a batch of Tasks. Never owned by a Program.                                                                              | Yes (fixed) | Committed work + capacity + burn-up             |

**Why "Program" is its own concept (not a Team, not a schedule, not an Initiative).** A Team defines _who_ executes work and runs Cycles; a Program defines _what_ ongoing commitment the organization upholds over time. One small Team can steward four Programs, and several Teams can execute work inside one Program. Recurrence is a repeat rule on Projects and Tasks rather than a top-level work noun: a Program earns its place whenever stewards track shared Resources, ongoing health, update cadence, and Initiative alignment — whether it holds bounded Projects, repeating Tasks, or both.

> **Updated (2026-12-25):** Programs can be `Completed` or `Archived`, carry an optional steward `teamId` and `updateCadence`, and are read through health, rolling 28-day completions, and open tasks in any Team's current Cycle rather than all-time counters or a completion percentage bar. Statuses are workspace-defined (`docs/engineering/specs/statuses.md`).

### 3.3 Key model rules

- **Project is optional on a Task, and Program lineage is single-source.** A Task always belongs to an Organization (and a Team); it can live in a Project (`projectId` set, `programId` null — its Program resolves through `project.programId`), directly in a Program (`programId` set, `projectId` null), or unsorted in **Triage** (both null). This keeps "for Everything" honest without allowing contradictory dual-Program rows.
- **Work Templates and Repeat rules are creation mechanics, not core nouns.** Operators stamp out structured work with Work Templates and automate repeating Projects or Tasks with Repeat rules attached directly to the work.
- **Milestones are an attribute of a Project** — dated checkpoints that group some of the Project's Tasks toward a deliverable. Not a top‑level thing.
- **Initiatives are many‑to‑many** with Programs and Projects (themes cut across). Workspaces may
  also arrange Initiatives into a shallow hierarchy whose maximum depth defaults to two total
  levels and is configurable. Hierarchy links are contextual references: they may point at an
  Initiative in another workspace, but never grant access to it.
- **Cycles are team‑scoped.** Each Team runs its own cadence.
- **Dependencies are org‑wide and cross‑project.** A Task can be "blocked by" / "blocking" any other Task in the organization, even in a different Project. The graph is kept acyclic.
- **Task hierarchy is workspace-wide and independent from dependencies.** Any active Task may be
  made a subtask of another active Task in the same Organization, including across Projects or
  Teams. The Task graph shows this decomposition as indented branches and keeps blocking
  relationships as separate directed edges.
- **Teams are first‑class** within an Organization. A Team owns its workflow states, its Cycles, and its Triage queue.

---

## 4. Actors & Agents

The single most important idea in Docket is this: the work doesn't care who does it. When you look at any piece of work, there is always a "who" attached — who's responsible, who's doing it, who made that last change. Docket calls that "who" an **Actor**, and an Actor can be a person on your team or an AI agent. The two are treated exactly the same way. You can hand a task to a colleague or hand it to an agent using the very same move, in the very same place. Nothing about your screens changes depending on which one you choose. This is deliberate: you plan your day around the work that needs to move forward, not around staffing a team of bots. An agent is just another capable pair of hands, and you decide, task by task, when it makes sense to use one.

Delegating to an agent should feel as ordinary as asking a reliable assistant to take something off your plate. Say you've got a batch of donor thank-you notes to send, next quarter's budget to update line by line, or a week of meetings that need rescheduling around a conflict. You hand the task to an agent the same way you'd hand it to a person — and then, instead of the work disappearing into a black box, it opens up in front of you. Docket shows the agent working as a live, plain-English play-by-play: what it's looking at, what it's deciding, what it's about to do. You can read along, nudge it when it's heading the wrong way, answer a question when it's unsure, or step in and take over entirely. The point of delegating isn't to make the work vanish — it's to watch it happen, and to trust it because you can see it.

And you are always the one in control. An agent never quietly changes things on your behalf. Before it commits anything that matters — sending those notes, saving that budget, moving those meetings — it pauses and asks for your go-ahead, and you approve, edit, or reject with a tap. You can also keep your own name on a task while letting an agent do the legwork: you stay the owner and accountable party, the agent is just the one carrying it out. Every action an agent takes is recorded with both names attached — the agent that did it and you, the person who set it in motion — so there's never any doubt about who was behind a change. The work moves faster because the agent does the doing; it stays trustworthy because nothing happens without you seeing it and saying yes.

Docket is AI‑native: people and agents are both first‑class. Everywhere the system asks "who" — assignee, owner, author of an action — it points to a single concept, an **Actor**.

- **Human** — a person. Backed by a global account that persists no matter which organizations they belong to.
- **Agent** — an AI worker (Athena, or a connected provider like Claude or Codex).
- **Team** — a named group of people represented in the Actor table by a 1:1 shadow Actor (`actor.kind = 'team'`).

**You can assign work to a Human, an Agent, or a Team** (a 1:1 Team shadow Actor makes `task.assigneeId`, `project.leadId`, `initiative.ownerId`, and `program.ownerId` uniformly target Teams without extra FK columns). There's also an optional **delegate**: you can stay the owner of a task and hand the _doing_ of it to an agent ("you own it, the agent does it").

### 4.1 Agents are execution muscle; sessions are the point

The important reframing: **Docket is not a place to curate a roster of AI "teammates" with elaborate personalities and settings.** Agents are simply how some work gets done. The brand barely matters (realistically: Athena, Claude, maybe Codex). What matters is **seeing the work** — transparently, with a human in control.

So the first‑class thing isn't the agent — it's the **Session**: one episode of an agent doing a job. A Session shows a live, plain‑English stream of what the agent is thinking and doing, asks you questions when it's unsure, and pauses for your approval before it commits changes. You can watch it, steer it, approve or reject its work, or take over.

```
   You delegate a task ─►  a SESSION opens ─►  you watch / approve / take over
                          (live activity + approval checkpoint)
```

For Athena specifically, this lives in one place: a single conversation in a resizable rail beside whatever page you're on. Delegated work shows up as an entry in that same thread rather than a separate screen, a pending change previews on the page itself as a ghost row until you act on it, and an in‑Docket change you already approved carries its own Undo. Athena speaks first with a short heads‑up when something needs you, instead of waiting for you to go looking.

After a quiet period, the rail opens on a fresh view of that same conversation. Earlier messages remain one upward pull away. People can save a named starting point on a message, mark where that work finishes, and jump back to it without splitting the conversation into separate chats.

- **The human checkpoint (approval gate).** Docket owns whether an agent's actions apply directly or need your sign‑off — independent of how capable the agent is. There are **two separate dials**: _what an agent may touch_ (it starts **read‑only** and asks for more access when it needs it) and _whether its actions need sign‑off_ (**suggest** = proposes only · **apply‑after‑approval** · **apply‑directly**). Pending approvals show up _in the session_ and also mirror to your cross‑org **Inbox/Today**, so you can sign off from wherever you are. By default the **approver is whoever assigned or delegated the task**, configurable per organization or team.
- **Accountability.** Every agent action is attributed to the agent _and_ records who set it in motion ("Athena, on behalf of you").
- **Domain‑neutral by design.** An agent might draft and queue a batch of donor thank‑you notes, update next quarter's budget across line items, or reschedule a week of meetings. The session and approval experience is the same regardless of the kind of work — it is never code‑specific.
- **Setup is light.** Athena is built in. Connecting another provider is a short flow in Settings. Agents start **read‑only** and ask for more access in the moment when they need it.
- **Guidance.** Agents automatically follow written instructions you set at the **organization and team level** (team instructions override the org's) — e.g. "always draft, never send, without my OK," or "match our brand voice."

---

## 5. The Command Center (multi‑org)

Picture the first thing you open each morning when you run more than one venture at once. Not a single startup's task list, and not a generic to-do app that flattens everything into one undifferentiated pile — but a personal command center that holds every world you're responsible for and lays the day out in front of you. This is the Hub: your private home base inside Docket, the one place that belongs to you rather than to any single organization. There is exactly one of these per person, and it is where you stand when you want to see the whole picture before you dive in.

The magic of the Hub is that it does two opposite things at once, and never confuses them. It keeps each venture's world cleanly separated — your startup's fundraising push never bleeds into your nonprofit's donor outreach, and a half-finished budget for one org never shows up tangled with a hiring plan for another. Yet it also lets you reach across all of them from a single vantage point: you can pull the three tasks that actually matter today out of four different organizations and set them side by side, see every approval an agent is waiting on no matter which venture it came from, and look at all your ventures' efforts on one shared timeline. Every item you pull in wears a small label telling you which organization it belongs to, so even when work from different worlds sits next to each other, you always know exactly whose it is. Nothing is merged; everything is gathered.

That is the heart of what makes Docket different from a spreadsheet, a generic planner, or a workspace built for one team. You don't have to log out of one tool and into another, or keep five browser tabs straight in your head, or mentally re-orient every time you switch from your company to your cause. You plan your whole day in one calm view, then drop into a single venture when it's time to do the focused work — at which point the entire app rebinds to that world, speaking its language and showing its people and tools — and step back up to the command center whenever you want the wide view again. The separation protects you from chaos; the unification gives you back the leverage of seeing everything you're carrying in one place.

The Hub is what makes Docket _yours_ rather than a nicer single‑workspace tool.

- **Today** — your daily cockpit: a personal plan you build by pulling tasks from any organization, beside your calendar, beside a "needs attention" column (agent approvals, blockers, due items). Every item is **org‑chipped** so you always know which venture it belongs to.
- **Inbox** — everything that needs a response across all your orgs (notifications, agent approvals), separate from a quieter **Activity feed** for passive awareness.
- **Portfolio** — a single cross‑org roadmap of every venture's Programs and Projects on one timeline.
- **Search / Command** — one `Cmd+K` palette that fuses search, navigation, actions, and switching orgs.

Drop into an organization and the whole app rebinds to that context. Step back to the Hub and you're aggregated again. (See §7 for the navigation model.)

---

## 6. Integrations

Every organization you run already lives in a scatter of tools. A startup keeps its planning in Linear, its code in GitHub, and its messages and meetings in Google Workspace. A nonprofit might run almost entirely out of Gmail, Google Calendar, and Google Tasks. Docket sits on top of those tools and connects to them one organization at a time, so the morning you sign up it can already show you real work pulled in from where it lives today.

From there, two kinds of connection exist, and the difference is about ownership. Linear is the migration source for planning work. Gmail, Google Tasks, Google Calendar, and GitHub remain authoritative for the data they own; Docket links to them and turns relevant signals into work.

Each organization connects **its own** toolstack (a startup's GitHub + Linear + Google Workspace; a nonprofit's Google Workspace). Docket sits _above_ those tools.

- **The end game: Docket becomes the source of truth — for the _work_ layer.** Like Linear, Docket aims to be where your planning and tasks truly live. Code stays in GitHub, while Gmail and Google Calendar remain authoritative — Docket _links_ to them.
- **Federation is the on‑ramp.** You start by importing/mirroring from the tools a team already uses, so Docket is useful on day one; over time it becomes the home.
- **Two ways to connect a tool:**
  - **Migration (`Settings -> Import`)** (`linear`, `gtasks`): Docket _takes over_ — a one-time import pulls work in with `writeBack: false` so Docket becomes the source of truth (warning first if a live connector already exists for the same account).
  - **Connector (`Settings -> Connections`)** (`github`, `linear`, `gmail`, `calendar`, `drive`, `gtasks`, `notion`): Docket _complements_ — live sync where external tools contribute `work`, `context` (Drive, Notion), `signal` (Gmail), `time` (Calendar), `code` (GitHub), or `agent` entry points (Linear Agent).
- **What integrations contribute:** **Work** → tasks; **Context** → linked docs; **Signal** (email/chat) → things that can become tasks/updates; **Time** (calendar) → deadlines; **Code** (pull requests/commits — the one explicitly software‑specific role) → links on a task.
- **Signal, concretely:** connect Gmail with one consent, and relevant messages land in your personal Stream next to everything else, each linking back to the thread.
- **Shipped sync depth:** one-time takeover import for `migratable` providers (`linear`, `gtasks`) plus ongoing two-way sync where supported (Google Tasks `writeBack`, Notion two-way mirror, Google Calendar outbox write-back, Gmail/Microsoft mail actions, and opt-in Linear write-back).

Linked work carries its **provenance** (where it came from, with a live link), so the unified views always show one clean picture, labeled by source.

---

## 7. Information Architecture

Docket only ever shows you one of two altitudes at a time, and a thin strip down the left edge of the screen is how you move between them. At the top sits your Hub — the bird's-eye view that gathers every venture you run into one place. Below it is a row of small avatars, one for each organization you belong to: a startup, a nonprofit, your own personal space. Tap the Hub and the whole app speaks in the language of "all your worlds at once" — your day laid out across ventures, everything waiting on you, the full roadmap of every campaign and project on a single timeline. Tap an organization's avatar and the entire app quietly re-aims at that one venture: the menu, the lists, the people, the connected tools all swap to belong to it and it alone. There is no half-in, half-out state and no risk of mixing a donor's name into a product launch — at any moment you are unambiguously either above everything or fully inside one thing.

**Two altitudes, one rail.** A Material 3 `NavigationRail` / `ExpandedSidebar` pairs global Hub navigation (`Today`, `Tasks`, `Calendar`, `Inbox`, `Stream`, `Portfolio`, `Time`, `Plan`, `Drafts`, `Athena`, `Search`) with a `WorkspaceSwitcher` dropdown carrying per-organization attention counts (unread + pending approvals). Selecting the Hub or an Organization **rebinds** the sidebar and main content — you're always unambiguously in one context.

- The **Hub is the unified layer** — its surfaces aggregate across orgs (not a merged tree).
- **Fluid drill‑down:** click a cross‑org item in the Hub and it rebinds you into that org's context, right at the item.
- **Landing is configurable** (`HubPreferences.landing`: Hub Today, a specific org, or last-used).

**Inside an Organization**, the sidebar includes: `My Work`, `Triage`, `Initiatives`, `Programs`, `Projects`, `Cycles`, `Teams`, `Views`, `Work templates`, `Library`, `People`, `Graph`, and `Settings`. Sidebar labels honor the org's **vocabulary skin** (a nonprofit's may read "Campaigns / Programs / Seasons / Chapters").

**View types** reused throughout: **List** with Linear‑style grouping/sub‑grouping (lists are the default; **kanban** — drag‑cards‑between‑columns boards — is de‑emphasized), **Timeline/Roadmap**, **Detail** pages, the **Session** view, and the **Daily Plan**.

---

## 8. The Screens

Each screen below records the decided layout and key behaviors. Flagship screens include a domain‑neutral wireframe.

### 8.1 Hub — Today (+ Inbox, Search)

Today is the screen you open first every morning, and it answers two questions. _Where does everything stand?_ — what an agent is holding for your sign-off, what is stuck, what you meant to do. And _what am I starting now?_ — because the other reason you open it is that you arrived with something already in your head.

If you run more than one venture you know the failure mode: a startup tab, a nonprofit spreadsheet, a personal to-do list, and a calendar that is a separate app entirely, with the real plan living only in your head. Today collapses that into one place, with every line carrying a small coloured chip naming the venture it belongs to, so the contexts sit side by side without blurring together. It is deliberately a calm, finite page — what you have chosen and what is waiting on you, not an anxious dump of everything that exists.

**One column, two states.** The prompt sits first, under the date. Below it, and only when they hold something: Athena's proposals, then what needs you, then the day's work. A clear day is a short page — nothing renders a heading over an empty list.

```
┌───┬──────────────┬──────────────────────────────────────────┬────────────┐
│ ◉ │  HUB          │  Today  Thu Jun 5                        │  AGENDA    │
│   │  ──────────── │  ─────────────────────────────────────   │  ────────  │
│ Ⓐ │ ▸ Today       │  What needs doing?                       │  9  standup│
│ Ⓝ │   Inbox       │  ─────────────────── [ ☑ Add task ⌄ ]    │ 10  deep   │
│ Ⓟ │   Portfolio   │                                          │ 12  lunch  │
│   │   Search      │  PROPOSED BY ATHENA                       │  1  board  │
│ + │              │   ⬚ Draft donor notes        [Approve 4]  │  3  1:1    │
│   │              │                                          │            │
│   │              │  NEEDS YOU                                │            │
│   │              │   Waiting on your approval  2             │            │
│   │              │   ◷ Send the donor notes            Ⓝ    │            │
│   │              │   Blocked  3                              │            │
│   │              │   ◷ Ship the rollout                Ⓐ    │            │
│   │              │                                          │            │
│   │              │  TODAY                                    │            │
│   │              │  Acme Ⓐ                                   │            │
│   │              │   ☐ Q3 budget                  Jun 5  Ⓐ  │            │
│   │              │  Hope Fund Ⓝ                              │            │
│   │              │   ☐ Grant report               Jun 5  Ⓝ  │            │
└───┴──────────────┴──────────────────────────────────────────┴────────────┘
  rail   Hub sidebar        Ⓐ Acme · Ⓝ Hope Fund · Ⓟ Personal      shell rail
```

- **There is no Calendar pane.** The shell's agenda rail renders the day on _every_ route, so a calendar column here would be the same grid twice on one screen. Today shows the day's _work_; the rail shows its _shape_.
- **The prompt names its destination.** Capture and Athena are not a preference between two flavours of the same thing: capture is a deterministic insert (first line becomes the title, the rest becomes the description — no parsing), while Athena spawns a task, an agent, and an approval loop. The control says which one it will do; it never infers.
- **Starting with Athena opens the companion rail.** Submitting an Athena prompt from Today opens the single shared Athena conversation in the companion rail (also reachable via `⌘J` and `/athena`). Voice is a mode of that conversation, so `Talk` sits in its header.
- **Approvals lead.** They come first under the prompt because an agent is holding for a human — nothing else on the page is waiting on you in that sense. The full diff or question is still handled in the Inbox.
- **Cross-org pull:** resting Today includes a quick pull control alongside `/plan/day` for adding Tasks from any accessible organization.
- **Inbox is split** from a passive **Activity feed** (action vs. awareness).
- **Search:** one `Cmd+K` unified command palette (entities + navigation + actions + org‑switch; Hub‑global vs. org‑local toggle).

> **Updated (2026-12-25):** Today uses one stacked column beside the global agenda rail, opens Athena in the companion rail (leaving Today visible behind it), and integrates with `/plan/day` and resting cross-org task pulling.

### 8.2 Portfolio — cross‑org roadmap

Portfolio is the wide-angle view, the answer to "across everything I'm running, what's in flight and when does it land?" Today is about this morning; Portfolio is about the next few months. It lays out a single timeline where each venture gets its own horizontal band, and inside that band the venture's ongoing areas of operation (a nonprofit's mentorship work, a startup's customer success) form lanes, while the bounded efforts inside them (a spring fundraising gala, a paid product launch) appear as bars stretched across the weeks they'll take. A diamond on a bar marks a checkpoint worth hitting; a small robot mark flags where an AI worker is active or waiting on you. Crucially, the bands stay separate: you see your startup's launch and your nonprofit's gala on the same screen, on the same calendar, without their data ever mixing. Strategic themes that cut across ventures ("grow revenue," "reach more families") aren't drawn as more bars cluttering the picture; they're filter chips you toggle to spotlight just the efforts tied to a theme and dim the rest. It's shaped as one continuous timeline because the thing a multi-venture operator most often gets wrong is timing collisions, two big pushes landing in the same week, and the only way to catch that is to see them all on one ruler.

One timeline across every venture.

```
┌────────────────┬──────────────────────────────────────────────── now ─────┐
│ ▾ Acme  Ⓐ      │            ┃                                                │
│   Cust. Success│  ▐███ onboarding ▌  ▐██ retention ▌●          ┃ (Program   │
│   Growth       │       ▐████ paid launch ▌◆◆                   ┃  = lane,    │
│ ▾ Hope Fund Ⓝ  │            ┃                                   ┃  Project   │
│   Mentorship   │  ▐█████ spring cohort ▌◆        ▐██ gala ▌🤖   ┃  = bar)    │
│   Operations   │  ▐ grants (ongoing) … ──────────────────────► ┃            │
└────────────────┴───────────────────────────────────────────────────────────┘
  rows = org swimlanes → Program lanes → Project bars
  bars: name + health tint + milestone ◆ + agent/approval 🤖 signal
  Initiatives = filter chips (dim non-members) · adaptive-density time scale
```

- Rows are **org swimlanes** (default). Within each, **Programs are lane containers** (no bar — they never end) and **Projects are bars** inside their Program lane.
- **Initiatives are filter chips** that highlight/dim, not drawn geometry.
- Time scale auto‑picks granularity from what's visible (manual override).

### 8.3 Org work views — My Work, Task list, Triage, Views

When you step out of the bird's-eye Hub and drop into a single organization, the work views are where you actually live inside that venture. My Work is your personal slice of it, and it's split in a way that reflects how Docket really operates: one side is what's assigned to you to do yourself, the other is what you've handed to an AI worker and what's now waiting for your approval, so delegated work never silently disappears. The Task list is the main workhorse, organized first by which effort each task belongs to and then by how far along it is, so a long list stays legible instead of becoming a wall. Where an AI worker is running a task, its row shows a small live pill, and you can tap straight into watching that work happen. Triage is the holding pen for everything that arrives unsorted, a forwarded email that should become a task, a request from a teammate, a suggestion an agent surfaced, presented as one plain newest-first list, each item tagged with where it came from, so nothing falls through the cracks before you've decided what it is. And because the same view can be shared with collaborators, every shared view quietly respects each person's access: a volunteer with limited permissions opening your shared list simply never sees the work they aren't allowed to see. The whole area is shaped to move incoming chaos toward decided, organized work without forcing you to file everything the moment it appears.

- **My Work** is an **agent‑aware split**: "Assigned to me" vs. "Delegated to my agents / awaiting my approval."
- The **Task list** defaults to **group by Project → sub‑group by Status** (Linear‑style nesting; lists preferred over boards). Agent‑run rows show a **live‑session pill** (running / awaiting‑approval / paused / errored) that opens the Session.
- **Triage** (the holding pen for unsorted incoming work — from integrations, other teams, or agent proposals) is an **org‑level aggregate that drills into per‑Team queues**, shown as one simple newest‑first list, each item source‑tagged.
- **Saved Views** are shareable but **permission‑filtered** — a shared view always respects each person's access (a guest never sees hidden work).

### 8.4 Project / Program / Initiative detail

This is the page you open when you want to understand one effort deeply, and Docket deliberately gives it three different shapes depending on what kind of effort it is, because a bounded project and an endless operation are honestly different animals. A Project, something with a finish line like a product launch or a gala, opens like an operating brief: its identity, outcome summary, people, health, and target stay visible while secondary properties remain one click away. A latest update sits above the permanent Markdown document; Tasks, Updates, and Resources each have a dedicated working tab. Progress, milestones, agent activity, and dependency context remain part of the overview without pushing the Project's actual brief below a wall of metadata. A Program, the ongoing kind of work that never finishes, like a customer-support function or a nonprofit's after-school program, drops the progress bar entirely (there's no 100% to reach) and instead shows a health-and-flow snapshot, with its long history organized by time period so it stays usable even after years of accumulation. An Initiative, which is purely a strategic theme rather than a container of tasks, uses a document-first strategic brief with connected-work rollups. The page is shaped this way so the headline you see always matches the question you'd actually ask about that kind of work.

```
┌──────────────────────────────────────────────────────────────┬────────────┐
│ Paid Launch  ●On track   ▓▓▓▓▓▓░░ 68%   target Jun 30          │ PROPERTIES │
│ [ Overview ]  Tasks   Updates                                  │ Lead  …    │
│ ───────────────────────────────────────────────────────────── │ Dates …    │
│ ▾ Milestone: Beta (done)                                       │ Program …  │
│    ☑ pricing page     ☑ checkout flow                          │ Initiative…│
│ ▾ Milestone: GA (now)                                          │ ────────── │
│    ☐ onboarding emails     ☐ launch post                       │ AGENTS HERE│
│ 🤖 Agents here: Athena · last: drafted launch post · ⚠ 1 appr  │ comments + │
│                                                                │ activity ▾ │
└──────────────────────────────────────────────────────────────┴────────────┘
```

- **Project:** a document-like operating brief with one unified people set, health and target in the
  primary header, and secondary properties in an anchored disclosure. Overview keeps the latest
  update, Markdown document, weighted progress, agents, activity, and dependencies together;
  Tasks, Updates, and Resources have dedicated tabs. Projects may support several Initiatives,
  carry organization-global Labels, and use display metadata stored separately from the work row.
- **Projects overview:** one filter/group/sort model drives dense List, Task graph, and
  timeline lenses. Medium widths retain the complete roster in a local horizontal scroller rather
  than collapsing columns into ambiguous inline metadata.
- **Program** (ongoing commitment, no % bar): five tabs (`Overview`, `Projects`, `Work`, `Updates`, `Resources`). Its headline is a **health + flow snapshot** reporting rolling 28-day completions and open Tasks in any Team's current Cycle (never all-time historical counters). Its `Projects` and `Work` tabs surface repeating Projects and repeating Tasks inline with their cadence and pause/history controls rather than hiding them in a separate `Schedules` tab, and `Work` supports grouping by `Project` or `Cycle`.
- **Initiative:** a **document-first strategic brief** with a manual lifecycle, independently
  writable health, latest narrative update, generated document contents, sub-Initiatives, and
  deduplicated connected Programs/Projects. Connected-work health is a supporting rollup rather
  than the Initiative's status or health. The overview surfaces off-track, at-risk, and stale
  Initiatives before the dense hierarchy roster.
- **Resources** (the same tab on Tasks, Projects, Programs, and Initiatives): the links, files,
  and received email that the work depends on. Each resource carries a purpose (guidance, a
  decision, reference material, or an open question) and an optional note on why it matters
  here, and anyone who can contribute can change both later. Files and links can be dropped
  anywhere on the tab. Images open in an in-app viewer, and PDFs open in the browser's own
  viewer; every other file downloads. Below the work's own resources, the tab lists the resources
  of the records directly above it, each under the parent's name and linked to it: a Task shows
  its Project's, a Project shows its Program's and Initiatives', and a Program shows its
  Initiatives'. Those rows are read from the parent and are edited there. Links mentioned in the
  work's own description follow, minus any link already listed above.
  A child reads its parents' resources by reference, so an edit on the parent shows up in every
  child at once, while attaching a file from the Library copies it, because the copy leaves the
  Library's owner and becomes the destination's own.

### 8.5 Cycle detail + Task detail

These two detail screens sit at the most granular level, where planning meets the actual doing. A Cycle is a fixed stretch of time, often two weeks, that a team commits a batch of work to and then reviews, like a marketing team's content push or a monthly giving drive. Its screen is a focused list of the committed tasks (grouped by which effort each belongs to) topped by a collapsible stats banner that answers "are we on pace?": a line tracking how much of the planned work is done versus still remaining, alongside the team's capacity and any scope that crept in. And because real work always overruns, the close of a cycle isn't automatic, you're walked through each leftover task and decide, one by one, whether to keep it, move it forward, or send it back to be re-sorted, so nothing rolls over by accident. The Task screen is the smallest unit, and it's built so the human and the AI worker share one timeline: when you delegate the task, the agent's live activity streams right inside the same comment-and-activity feed where your own notes go, so watching the work is the same surface as discussing it. The to-do steps within the task sit as a simple inline checklist under the description, and because something blocking this task might live in an entirely different effort, a dedicated section shows those dependencies and names which effort each one comes from. It's shaped this way so the unit where work actually gets done never hides what an agent is doing or what's standing in the way.

- **Cycle:** a **list with a collapsible stats banner** (a **burn‑up line** — planned work done vs. remaining — plus capacity, scope changes, carryover); tasks **grouped by Project/Program**; carryover is **reviewed before it rolls** (at cycle close, keep / move / return‑to‑Triage each leftover). That "nothing rolls by accident" posture is specific to _closing_ a cycle; _filling_ one is opt-in the other direction — an **Assign backlog** action on the detail screen sweeps the team's still-unscoped, open tasks in explicitly, and a team can enable an automation rule so every new task lands straight into whichever cycle is current the moment it's created.
  A manager sets each team's cadence from 1 through 365 calendar days in the Team Settings tab.
  Changing that cadence preserves every existing assignment and starts the new schedule only after
  the last old cycle that contains planned work. Task creation, task detail, and Canvas use the
  same assignment picker. It prepares the next calendar quarter when opened and can generate the
  cycle containing any later date through **Go to date…**, so the product imposes no planning
  horizon.
- **Task:** delegated agent work renders above the paginated oldest-first comment+activity feed (`TaskDelegatedWork`, collapsing to a jump link when the companion rail is open); **subtasks are an inline hierarchy** under the description and can be created from existing work through the shared parent picker or task-on-task drag; the **Task graph** keeps this hierarchy visible while a dedicated dependency section names the other task's project; provenance link appears in properties while arbitrary external links live in the **Resources** tab.

### 8.6 Agents — sessions‑first

> **Build status (2026-07-03)**: shipped end-to-end. The agentic loop (multi-turn tool use
> over the same MCP catalog third-party agents get), the three-dial approval policy,
> durable pause/resume transcripts, batch proposals with the ghost grammar
> (`docs/design/ghost-grammar.md`), the SSE live tail, the Athena chat thread (⌘J), remote
> MCP connections, the paid-plan gate, and the firehose-onboarding prompt are all live —
> see `docs/engineering/specs/athena-agent.md`.

This is where you go to watch the work happen. When you hand a job to an agent, what you really want isn't a folder of robot profiles to manage — it's a window into what is being done on your behalf right now, with the power to step in. So Athena isn't a roster of AI helpers or a ticket queue; it's one ongoing conversation, open in a resizable rail beside whatever page you're on. Delegated work — drafting a batch of donor thank-you notes, reconciling next quarter's budget, rescheduling a week of meetings — shows up as an entry in that same thread: what it's doing and deciding as it happens, its steps, and, once something changes, a receipt with Undo. A pending change on the page you're already viewing previews there directly as a ghost row until you act on it. Crucially, the agent can't quietly send those fourteen notes or move that money — it proposes, right there in the thread, and the proposal waits for your tap. Athena speaks first when something needs you, with one line above the conversation rather than a badge you have to notice; that same pending approval also mirrors to your cross-org Inbox and Today, so you're never forced to camp out on this rail to keep things moving. The point is calm visibility: the work is transparent, you stay in control, and the brand of the agent doing it barely matters.

Opening Athena full (`/athena`) keeps the same conversation and adds a **Work ledger** beside it — Running, Needs you, Done, across everything you've delegated — where each row jumps to its entry in the thread:

```
┌───────────────────────────────┬──────────────────────────────────────────┐
│ WORK LEDGER                    │ ATHENA                                    │
│ Running · Needs you · Done     │ 🤖 on behalf of you                        │
│                                 │                                            │
│ • Send donor thank-you notes ▸ │ 💭 Pulling the 14 donors from last week…  │
│ • Reschedule the offsite       │ 💬 "Drafts ready. Tone: warm, brief."      │
│                                 │ ⚠ Send 14 thank-you notes                 │
│                                 │   [ Approve & send ▸ ]  [ Review each ]   │
│                                 │ ❓ "Include the year-end event invite?"    │
│                                 │   [ reply ────────────────────][ Send ]─┘ │
└───────────────────────────────┴──────────────────────────────────────────┘
```

- **Approval flow:** pending actions appear inline in the thread **and** mirror to your Inbox/Today.
- Provider (Athena/Claude/Codex) is a minor chip. **Setup lives in Settings** (connect a provider; Athena built‑in). Permissions start **read‑only, grant‑on‑request**.

### 8.7 Settings (user-owned, with workspace administration)

Settings belongs to the user because Athena is the user's digital chief of staff and Docket is a centralized place to view data from many streams. It opens as a large modal over the app — a "Preferences" panel in the Notion/Claude Desktop sense, not a page you navigate to — since that maps onto the native desktop convention (open it, make a change, close it, land back exactly where you were) better than a full-page navigation would. The Personal group covers Profile, Athena, Connections, Connected accounts, Connected apps, Notifications, Calendar, Work schedule, Places, Security, and Data & privacy. Connections are outbound (apps Docket and Athena read/sync with); Connected accounts are linked external identities; Connected apps are inbound OAuth clients authorized to access Docket. Workspace administration is reached from the workspace-switcher chip inside the same modal (`General`, `Members & Access`, `Billing`, `Statuses`, `Work structure`, `Labels`, `Template permissions`, `Import`, `Automations`, `Connections`, and `Publishing`).

- **One "Members & Access" area** — people are primary; access is editable per‑person and from each resource. Granular permissions are shown as **plain‑language roles** (Owner/Admin/Member/Guest), with the detailed capability grid behind an "advanced" option for custom roles. **Guests** sit in the same list with a "Guest" badge and see nothing until granted.
- **Connections** — a **categorized directory** of the external services Athena can use; connecting a tool is a **wizard that picks Migration vs. Connector up front**, consequences spelled out.
- **Vocabulary skins** — chosen from **preset themes** (Startup / Nonprofit / Agency) that remap Docket's words for that org.

### 8.8 Landing + Sign‑up + Onboarding _(top priority)_

This is the most important moment in the entire product, because it's where a curious visitor decides whether Docket is for them — and the answer has to be obviously yes within minutes. The landing page makes a confident, Linear-grade promise: one calm command center for running everything you're responsible for. Signing up is deliberately frictionless — you use your device's face or fingerprint instead of inventing yet another password, and if you'd rather sign in with an account you already have, that same choice quietly doubles as connecting a tool Docket can pull real work from. Personal planning starts on free Docket without a payment method. Docket asks for a payment method only when an administrator chooses Docket Pro for an organization, including a personal workspace that needs Pro capabilities. The first thing Docket asks after you're in is simply who this is for — a startup, a nonprofit, or just you — and that single fork quietly tailors everything that follows, including the words the product uses, which we present not as a buried setting but as a point of pride. Then comes the move that earns trust: instead of dropping you into an empty, intimidating blank slate, Docket connects to a tool you already live in and imports your actual work, so the very first screen you see is filled with your real tasks, your real deadlines, your real venture. That's the "oh, this is genuinely useful" beat. Meeting Athena and discovering the multi-organization Hub come later, gently, once your first organization has enough substance to make them feel earned rather than overwhelming.

A Linear‑grade marketing landing flows into:

- **Verified-email-first sign-up** with a 6-digit verification code and passkey enrollment at the end of onboarding, plus Google, Linear, GitHub, and ATProto OAuth options.
- One **14-day Docket Pro trial** per eligible organization (cardless `POST /trial` or Stripe Checkout trial). Personal baseline features remain writable when Pro ends. Shared work becomes read-only after the paid period or the seven-day payment-recovery deadline. Administrators can export or reactivate at any time, and ending Pro never schedules data deletion.
- **First screen after sign‑in: a three-way intent fork** — `Just me`, `Startup or business`, or `Nonprofit or community` — that branches defaults and vocabulary (`presetStartup` / `presetNonprofit`).
- A focused workspace-name step that uses Docket's standard product terminology.
- **First work = connect a tool and import real work**, so the first screen shows _your_ actual work — the strongest "this is useful" moment.
- An **optional, skippable "Meet Athena" step.**
- The Hub/multi‑org model is revealed progressively, once the first org has substance.

### 8.9 Service Admin dashboard (operator back‑office)

This screen is the only one in the plan that customers never see. It is the back office our team uses to answer support questions, reconcile billing, and monitor service health without changing database columns by hand. It is organized around people because one person may run several Docket organizations. Support and finance staff can inspect provider state, retry safe synchronization, extend an eligible Stripe trial, preview and issue credits, and review discount applications according to their roles. Every action requires a reason and enters the audit log. Subscription cancellation and payment failure change Pro access only. They never start account deletion. A confirmed account deletion through the customer's Danger Zone remains the only product action that starts the separate deletion process. Support staff may temporarily view the product as a customer only through the warning-wrapped, time-limited, reason-logged, and audited flow. The agent-oversight view shows aggregate health signals and never exposes session contents.

For _our_ team running the hosted business (not a customer surface) — "Stripe's dashboard, but for Docket":

- **Split metrics + queues** home; **user‑primary** navigation (a person spans many orgs; reach orgs from a user).
- **Safe billing actions inline** (reconcile Stripe, extend an eligible Stripe trial, preview or issue a credit, and review discounts), with provider-confirmed results and a full audit trail.
- A **billing-access view** for trial, active, grace, cancellation, read-only, discount, and complimentary states. Account deletion remains a separate confirmed Danger Zone flow.
- Staff roles: **Support / Finance / Superadmin**; support **"View as"** is banner‑wrapped, time‑boxed, reason‑logged, audited.
- Agent oversight: **health signals only** (aggregate volume, errors, stuck approvals).
- Additional shipped operator surfaces: **Costs**, **Service status**, **Announcements**, **Approvals**, **Retention markers / Lifecycle**, and **Service controls**.

---

## 9. Out of Scope (for the MVP, or deliberately not owned)

- **Native documents** — document storage is outside the current provider allowlist and is not a Docket integration surface.
- **An agent marketplace** — agents are execution muscle; keep the built-in experience centered on Athena plus connected MCP/Lattice runtimes.
- **Owning code, files, calendar, or email** — these stay in their authoritative tools; Docket links or syncs through explicit connector policies.
- **Capacity/load planning that mixes agent cost with human hours** — post-MVP.
- **Post-launch org-scale extensions** — nested Teams, `parentOrganizationId`, multi-org consolidated Stripe billing, and multi-agent swarm budget caps are deliberately deferred until after paid MVP launch.

---

## 10. Open Questions

- **Hub naming** — "Hub" is a working name (alternatives: "Home", "your Docket").
- **Program label** vs. vocabulary skins — Program is its own entity; confirm how skins rename it per org.
- **MVP scope line** — how much of granular permissions, the multi‑org breadth, and the MCP/agent surface ships in v1 (a dedicated scope‑cut pass; several items above are clearly post‑MVP).
- **Cross‑org daily plan** edge cases (e.g. a personal task with no org).

---

_Engineering architecture, the data model, the stack, and infrastructure decisions live in `docs/engineering/docket-engineering-plan.md`._
