import noBespokeOverlay from './rules/no-bespoke-overlay.js';
import noControlGeometryOverride from './rules/no-control-geometry-override.js';
import noAppOwnedColumnheader from './rules/no-app-owned-columnheader.js';
import noInlineParamType from './rules/no-inline-param-type.js';
import noOverlayStyleOverride from './rules/no-overlay-style-override.js';
import noRawErrorText from './rules/no-raw-error-text.js';
import noRawSurfaceRole from './rules/no-raw-surface-role.js';
import noServerQueryImport from './rules/no-server-query-import.js';
import noUnsearchableEntityOption from './rules/no-unsearchable-entity-option.js';

/** Custom policy rules that keep Docket UI composition inside shared primitives. */
export default {
  rules: {
    'no-app-owned-columnheader': noAppOwnedColumnheader,
    'no-bespoke-overlay': noBespokeOverlay,
    'no-control-geometry-override': noControlGeometryOverride,
    'no-inline-param-type': noInlineParamType,
    'no-overlay-style-override': noOverlayStyleOverride,
    'no-raw-error-text': noRawErrorText,
    'no-raw-surface-role': noRawSurfaceRole,
    'no-server-query-import': noServerQueryImport,
    'no-unsearchable-entity-option': noUnsearchableEntityOption,
  },
};
