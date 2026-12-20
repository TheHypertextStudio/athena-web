export {
  escapeHtml,
  findVariant,
  getDefaultVariant,
  isAutomatedAgent,
  parseCookie,
  pickVariant,
  renderHeadlineHtml,
  resolveAssignment,
  resolveQueryVariant,
} from './assign.ts';
export { initializeHeadlineExperiment } from './client.ts';
export type {
  AssignmentResult,
  AssignmentSource,
  ExperimentBeaconPayload,
  ExperimentEventKind,
  HeadlineExperiment,
  HeroVariant,
} from './types.ts';
