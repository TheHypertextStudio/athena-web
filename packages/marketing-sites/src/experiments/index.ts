export {
  escapeHtml,
  findCampaign,
  findVariant,
  getDefaultVariant,
  isAutomatedAgent,
  parseCookie,
  pickVariant,
  renderHeadlineHtml,
  resolveAssignment,
  sanitizeUtmValue,
} from './assign.ts';
export { initializeHeadlineExperiment, type ExperimentClientConfig } from './client.ts';
export type {
  AssignmentResult,
  AssignmentSource,
  CampaignVariant,
  ExperimentBeaconPayload,
  ExperimentEventKind,
  HeadlineExperiment,
  HeroVariant,
} from './types.ts';
