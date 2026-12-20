import { createMarketingExperimentWorker } from '@docket/marketing-sites/experiments-worker';
import { HERO_TITLE_EXPERIMENT } from './data/experiments.ts';

export default createMarketingExperimentWorker({
  experiments: [HERO_TITLE_EXPERIMENT],
});
