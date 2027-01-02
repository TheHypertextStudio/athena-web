import {
  appLocationConfig,
  baseConfig,
  complexityConfig,
  complexityDebtConfig,
  controlGeometryConfig,
  dataLayerConfig,
  errorPresentationConfig,
  menuStyleBoundaryConfig,
  overlayPrimitiveConfig,
  rosterOwnershipConfig,
  semanticSurfaceCohortConfig,
  serverComponentBoundaryConfig,
} from './tooling/eslint-config/index.js';

/**
 * Root flat ESLint config. Kept thin: the shared Docket preset (`@docket/eslint-config`,
 * `tooling/eslint-config`) is the single source of truth for rules and ignores, and the
 * data-layer enforcement lives there too. Compose them here; add repo-specific overrides
 * (if any) after the spreads.
 *
 * `complexityDebtConfig` comes last on purpose: it relaxes the four complexity rules for the
 * files that already exceeded them when the gate landed, and a relaxation only works if it wins.
 * See docs/engineering/complexity-ratchet.md.
 *
 * @type {import('typescript-eslint').ConfigArray}
 */
export default [
  ...baseConfig,
  ...dataLayerConfig,
  ...appLocationConfig,
  ...overlayPrimitiveConfig,
  ...controlGeometryConfig,
  ...rosterOwnershipConfig,
  ...menuStyleBoundaryConfig,
  ...serverComponentBoundaryConfig,
  ...errorPresentationConfig,
  ...semanticSurfaceCohortConfig([
    'apps/admin/src/**/*.{ts,tsx}',
    'apps/web/src/components/athena/**/*.{ts,tsx}',
    'apps/web/src/components/agenda/**/*.{ts,tsx}',
    'apps/web/src/components/calendar/**/*.{ts,tsx}',
    'apps/web/src/components/canvas/**/*.{ts,tsx}',
    'apps/web/src/components/time-tracking/**/*.{ts,tsx}',
  ]),
  ...complexityConfig,
  ...complexityDebtConfig,
  // Vendored verbatim from TheHypertextStudio/product-standards until GitHub Packages quota is raised.
  { ignores: ['packages/auth/src/vendor/**'] },
];
