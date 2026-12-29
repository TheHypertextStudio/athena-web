/**
 * `@docket/db` — crosscutting schema island barrel (data-model §6).
 *
 * @remarks
 * Preserves all canonical permission, display, daily-plan, notification, integration, label,
 * collaboration, and saved-view exports from `./crosscutting/*` plus the work-template
 * compatibility re-export.
 */
export {
  dailyPlanItem,
  entityDisplay,
  grant,
  organizationWorkViewDefault,
  role,
  savedView,
} from './crosscutting/permissions-and-views';
export {
  contactPoint,
  notification,
  notificationDelivery,
  notificationInboundEvent,
  notificationIntent,
  notificationPreference,
  notificationRecipient,
} from './crosscutting/notifications';
export {
  automationRule,
  emailSuggestion,
  externalActor,
  integration,
  integrationCredential,
  syncRun,
} from './crosscutting/integrations';
export {
  attachment,
  attachmentBlobCleanup,
  comment,
  documentImage,
  documentMedia,
  label,
  labelGroup,
  update,
} from './crosscutting/collaboration';
/** Compatibility export for the canonical work-template definition. */
export { template } from './work-template';
