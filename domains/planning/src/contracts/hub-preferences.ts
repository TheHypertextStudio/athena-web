/**
 * `domain packages` — the canonical Zod source for Hub preferences.
 */
import { z } from 'zod';

import { CalendarItemCreateIntent } from './calendar';
import { CalendarLayerId } from '../ids';
import { PersonalWorkViewState } from '@docket/work/work-view-contract';

/** Where the Hub lands on open: the Hub, the last-used context, or a specific org. */
export const HubLanding = z
  .union([z.literal('hub'), z.literal('last'), z.object({ orgId: z.string() })])
  .describe(
    'The surface the Hub opens to. `"hub"`: the cross-org Hub home. `"last"`: the most recently used context. `{ orgId }`: always land in a specific org.',
  );
/** Hub landing value. */
export type HubLanding = z.infer<typeof HubLanding>;

/** Continuous scheduling-canvas preferences and quick-create defaults. */
export const CalendarPreferences = z
  .object({
    pixelsPerHour: z
      .number()
      .min(24)
      .max(240)
      .optional()
      .describe('Continuous vertical zoom in pixels per hour (default: 72).'),
    minLaneWidth: z
      .number()
      .min(160)
      .max(640)
      .optional()
      .describe('Minimum date-lane width in pixels before horizontal scrolling (default: 160).'),
    defaultCreateIntent: CalendarItemCreateIntent.optional().describe(
      'Whether new selected regions default to events or timeboxes (default: event).',
    ),
    defaultLayerId: CalendarLayerId.nullable()
      .optional()
      .describe(
        'Preferred destination layer for new events, whether native or writable provider-backed; null returns to the Docket fallback.',
      ),
  })
  .describe('Personal defaults for the continuous scheduling canvas.');
/** Calendar preferences value. */
export type CalendarPreferences = z.infer<typeof CalendarPreferences>;

/** How much autonomy Athena has when turning the user's preferences into action. */
export const AthenaApprovalMode = z
  .enum(['ask_before_acting', 'routine_autonomy', 'suggest_only'])
  .describe(
    'Approval policy for Athena. Ask before acting requires confirmation, routine autonomy permits reversible routine work, and suggest only never acts directly.',
  );
/** Athena approval-mode value. */
export type AthenaApprovalMode = z.infer<typeof AthenaApprovalMode>;

/** User-owned instructions and approval policy for Athena. */
export const AthenaPreferences = z
  .object({
    instructions: z
      .string()
      .max(4000)
      .optional()
      .describe('Persistent personal instructions Athena follows across every workspace.'),
    approvalMode: AthenaApprovalMode.optional().describe(
      'How Athena handles work that could change external or Docket state.',
    ),
  })
  .describe('Personal preferences controlling how Athena works for the signed-in user.');
/** Athena preferences value. */
export type AthenaPreferences = z.infer<typeof AthenaPreferences>;

/**
 * A navigation destination id, `home:<key>` or `workspace:<key>`. The shell owns the list of
 * destinations (`NAVIGATION_DESTINATION_IDS` in `@docket/ui`); clients ignore ids they do not know,
 * so a destination can be added or retired without migrating stored preferences.
 */
export const NavigationDestinationRef = z
  .string()
  .regex(/^(home|workspace):[a-z][a-z-]*$/)
  .describe('A navigation destination id such as `workspace:projects` or `home:calendar`.');

/** How the signed-in person arranged the sidebar; every client's navigation follows it. */
export const NavigationPreferences = z
  .object({
    hidden: z
      .array(NavigationDestinationRef)
      .max(64)
      .optional()
      .describe(
        'Destinations the person removed from the sidebar. Required destinations ignore it.',
      ),
    order: z
      .array(NavigationDestinationRef)
      .max(64)
      .optional()
      .describe(
        'Preferred destination order. Listed destinations come first within their group, in this order; the rest keep the product order.',
      ),
  })
  .describe('Sidebar customization shared by web, mobile and every other navigation surface.');
/** Navigation preferences value. */
export type NavigationPreferences = z.infer<typeof NavigationPreferences>;

/**
 * A property an entity page can show beside its body, such as `assignee` or `estimate`. Clients
 * ignore keys they do not know, so a property can be added without migrating stored preferences.
 */
export const DetailPropertyKey = z
  .string()
  .regex(/^[a-z][a-zA-Z]*$/)
  .describe('A detail-page property key such as `assignee`, `milestone` or `estimate`.');

/** Which properties the person chose to see on Task pages, on every client. */
export const TaskPropertyPreferences = z
  .object({
    hidden: z
      .array(DetailPropertyKey)
      .max(32)
      .optional()
      .describe('Properties the person hid from Task pages. Status always shows.'),
    order: z
      .array(DetailPropertyKey)
      .max(32)
      .optional()
      .describe(
        'Preferred property order; listed properties come first, the rest keep product order.',
      ),
  })
  .describe('Task-page property choices shared by web, mobile and every other client.');
/** Task property preferences value. */
export type TaskPropertyPreferences = z.infer<typeof TaskPropertyPreferences>;

/**
 * A card a person can add to Today: a built-in one such as `open-time`, or an entity's as
 * `<kind>:<organizationId>:<id>`. Clients skip cards they do not know and keep them when they write,
 * so a card can be added on one client without migrating the others.
 */
export const TodayCardRef = z
  .string()
  .max(160)
  .regex(/^[a-z][a-z-]*(:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+)?$/)
  .describe('A Today card such as `open-time` or `project:<organizationId>:<projectId>`.');

/** The cards the person added to Today, beside the ones every Today shows. */
export const TodayPreferences = z
  .object({
    cards: z
      .array(TodayCardRef)
      .max(32)
      .optional()
      .describe('Added cards in the order they show. The current task and the plan always show.'),
  })
  .describe('What the person added to Today, shared by every client.');
/** Today preferences value. */
export type TodayPreferences = z.infer<typeof TodayPreferences>;

/** Default layout for long text diffs such as task descriptions. */
export const TextDiffStyle = z
  .enum(['inline', 'unified'])
  .describe(
    'Default layout for long text diffs such as descriptions. `inline`: struck-through removals and highlighted additions in flowing text while code blocks stay line-by-line. `unified`: line-by-line `−`/`+` blocks.',
  );
/** Text diff style value. */
export type TextDiffStyle = z.infer<typeof TextDiffStyle>;

/** Personal Hub preferences. */
export const HubPreferences = z
  .object({
    landing: HubLanding.optional().describe('Where the Hub lands on open (default: the Hub home).'),
    density: z
      .enum(['comfortable', 'compact'])
      .optional()
      .describe('Row density for lists. `comfortable`: roomier; `compact`: denser.'),
    theme: z
      .enum(['system', 'light', 'dark'])
      .optional()
      .describe('Color theme. `system` follows the OS setting; `light`/`dark` force one.'),
    diffStyle: TextDiffStyle.optional().describe(
      'Default layout for long text diffs such as descriptions. `inline`: struck-through removals and highlighted additions in flowing text while code blocks stay line-by-line. `unified`: line-by-line `−`/`+` blocks.',
    ),
    timezone: z
      .string()
      .optional()
      .describe(
        "IANA timezone (e.g. `America/Chicago`) anchoring the daily plan — also the digest's day boundary and send time.",
      ),
    calendar: CalendarPreferences.optional().describe('Continuous calendar-canvas preferences.'),
    athena: AthenaPreferences.optional().describe(
      'Personal instructions and approval policy that follow the user across workspaces.',
    ),
    navigation: NavigationPreferences.optional().describe(
      'Which destinations the sidebar shows and in what order, on every client.',
    ),
    taskProperties: TaskPropertyPreferences.optional().describe(
      'Which properties Task pages show and in what order, on every client.',
    ),
    today: TodayPreferences.optional().describe('Which cards the person added to Today.'),
    viewState: z
      .array(PersonalWorkViewState)
      .optional()
      .describe(
        'Sparse personal work-view overrides, collapsed groups, hidden columns, favorites, and last-used layouts keyed by a stable view instance.',
      ),
    digest: z
      .object({
        enabled: z
          .boolean()
          .optional()
          .describe('Whether the daily digest is generated and delivered.'),
        sendAtLocalTime: z
          .string()
          .optional()
          .describe('Local clock time to send, `"HH:MM"` 24-hour, interpreted in `timezone`.'),
        channels: z
          .array(z.enum(['email', 'inApp']))
          .optional()
          .describe('Where to deliver the digest: any of `email`, `inApp`.'),
      })
      .optional()
      .describe('Daily-digest delivery settings (the Sunsama-style end-of-day summary).'),
    proactive: z
      .object({
        enabled: z
          .boolean()
          .optional()
          .describe(
            'When true, a mention/assignment observation spawns an approval-gated agent plan.',
          ),
      })
      .optional()
      .describe(
        'Proactive-agent settings — whether incoming mentions/assignments auto-draft a plan.',
      ),
    composer: z
      .object({
        resumeDrafts: z
          .boolean()
          .optional()
          .describe(
            'When true, opening a create composer reopens the newest pending draft of that kind in that workspace.',
          ),
      })
      .optional()
      .describe('Create-composer settings — how a composer behaves when it opens.'),
  })
  .describe(
    "A user's personal Hub preferences (cross-org UI + daily-plan/digest/proactive settings).",
  );
/** Hub preferences value. */
export type HubPreferences = z.infer<typeof HubPreferences>;
