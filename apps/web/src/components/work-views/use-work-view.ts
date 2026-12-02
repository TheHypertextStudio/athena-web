'use client';

/**
 * Public entrypoint for the shared work-view controller hook, contracts, and facet request builder.
 */
export {
  buildWorkViewFacetRequest,
  type BuildWorkViewFacetRequestInput,
  type SaveWorkViewInput,
  type UseWorkViewOptions,
  type WorkViewController,
} from './use-work-view/contracts';
export { useWorkView } from './use-work-view/controller';
