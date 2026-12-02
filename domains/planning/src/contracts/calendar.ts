/**
 * `domain packages` — first-party Calendar DTOs.
 *
 * @remarks
 * Calendar is user-scoped: one Docket account can link multiple Google accounts, each
 * account exposes selectable calendars, and selected events can appear in any agenda
 * context without becoming imported integration tasks.
 */
export { CalendarProviderEventType } from './calendar-provider-semantics';
export * from './calendar/primitives';
export * from './calendar/provider-events';
export * from './calendar/layers';
export * from './calendar/items';
export * from './calendar/item-mutations';
export * from './calendar/links-and-relations';
export * from './calendar/sharing-and-comparison';
export * from './calendar/sync-and-settings';
