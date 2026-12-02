/**
 * `@docket/ui` — shared shell vocabulary for the sidebar's navigation model.
 *
 * @remarks
 * Defines the workspace descriptor consumed by the {@link WorkspaceSwitcher} and the stable
 * nav keys used by the {@link Sidebar}'s two sections — the cross-org **Home** section and the
 * org-scoped **Workspace** section. Keeping the keys here (rather than inside the components)
 * lets the host app map each key to a route and resolve the active highlight in lockstep,
 * so the sidebar highlight and the navigation target never drift apart.
 */

/**
 * A workspace the caller can switch into: a concrete org.
 *
 * @remarks
 * Every org is presented uniformly in the {@link WorkspaceSwitcher} — there is no personal/
 * shared partition — so this descriptor is purely presentational. Whether an org is the
 * caller's personal space (used by the host to pick a sensible default workspace) is resolved
 * from the host's org data, not from this descriptor.
 */
export interface Workspace {
  /** The org's id; drives the deterministic accent and the switch target. */
  readonly id: string;
  /** The org's display name. */
  readonly name: string;
  /** Optional avatar image URL. */
  readonly avatar?: string | null | undefined;
  /** An attention count for this workspace, surfaced as a switcher badge. */
  readonly attentionCount?: number | undefined;
}

/**
 * The cross-org **Home** destinations, always available regardless of the active context.
 *
 * @remarks
 * `today`, `tasks`, `calendar`, `time`, `inbox`, `drafts`, `athena`, `stream`, and `portfolio`
 * map 1:1 to their cross-org routes. `search` is not a route but the command-palette opener.
 * `drafts` is listed only while the person has a draft to return to.
 */
export type HomeNavKey =
  | 'today'
  | 'tasks'
  | 'calendar'
  | 'time'
  | 'plan'
  | 'inbox'
  | 'drafts'
  | 'athena'
  | 'stream'
  | 'portfolio'
  | 'search';

/**
 * The org-scoped **Workspace** destinations, in mvp-plan §7 order.
 *
 * @remarks
 * Each key maps 1:1 to its route segment under `/orgs/[orgId]/…`, so the host's navigation
 * table and active-key resolution stay in lockstep with the real route tree. The destinations are
 * `my-work`, `triage`, `tasks`, `stream`, `initiatives`, `programs`, `projects`, `cycles`,
 * `work-templates`, `library`, `teams`, `people`, `views`, `graph`, and `settings`.
 *
 * `library` is the workspace's material — the documents, files, and external pages its work
 * refers back to — as opposed to the work objects that surround it. It is not vocabulary-skinned,
 * because it names a place rather than an entity an org has its own word for.
 *
 * `tasks` is deliberately *also* a {@link HomeNavKey}: the cross-org Home row answers "what is on
 * my plate anywhere", while this one answers "what work exists in this workspace". They are two
 * different altitudes over the same noun, exactly as `stream` already is, so a workspace's task
 * roster is reachable beside its Projects and Initiatives rather than only through them.
 */
export type WorkspaceNavKey =
  | 'my-work'
  | 'triage'
  | 'tasks'
  | 'stream'
  | 'initiatives'
  | 'programs'
  | 'projects'
  | 'cycles'
  | 'work-templates'
  | 'library'
  | 'teams'
  | 'people'
  | 'views'
  | 'graph'
  | 'settings';

/** The org-scoped nav keys whose labels are vocabulary-skinned per org. */
export type EntityWorkspaceNavKey = 'initiatives' | 'programs' | 'projects' | 'cycles' | 'teams';
