import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import js from '@eslint/js';
import perfectionist from 'eslint-plugin-perfectionist';
import sonarjs from 'eslint-plugin-sonarjs';
import tseslint from 'typescript-eslint';

import uiOwnershipPlugin from './plugin.js';

/** Escape a literal path so minimatch reads it as a path and not as a pattern. */
function escapeGlob(path) {
  return path.replace(/[*?[\]{}!]/g, (character) => `\\${character}`);
}

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));

const inlineParamTypeDebt = JSON.parse(
  readFileSync(new URL('./inline-param-type-debt.json', import.meta.url), 'utf8'),
);

const invertedPyramidDebt = JSON.parse(
  readFileSync(new URL('./inverted-pyramid-debt.json', import.meta.url), 'utf8'),
);

const controlGeometryDebt = JSON.parse(
  readFileSync(new URL('./control-geometry-debt.json', import.meta.url), 'utf8'),
);

/** Built-in `no-restricted-syntax` entry banning nested inline object types in interfaces and type aliases. */
export const NO_NESTED_INLINE_OBJECT_TYPE = Object.freeze({
  selector:
    ':matches(TSInterfaceBody, TSTypeAliasDeclaration :matches(TSPropertySignature, TSIndexSignature, TSMethodSignature)) TSTypeLiteral',
  message:
    'Do not nest inline object types inside an interface or type alias. Extract a named interface or type declaration.',
});

/** Re-exported plugin instance so repo tests can exercise `perfectionist/sort-modules` without duplicating the dependency. */
export { perfectionist as perfectionistPlugin };

/** `perfectionist/sort-modules` configuration enforcing top-down (inverted-pyramid) ordering with autofix. */
export const INVERTED_PYRAMID_MODULE_ORDER = Object.freeze({
  type: 'unsorted',
  newlinesBetween: 'ignore',
  sortArrowFunctions: true,
  useExperimentalDependencyDetection: true,
  groups: [
    ['declare-enum', 'declare-interface', 'declare-type', 'declare-class', 'declare-function'],
    ['export-enum', 'export-interface', 'export-type', 'export-class', 'export-function'],
    ['enum', 'interface', 'type', 'class', 'function'],
  ],
});

/**
 * Shared flat ESLint config for all Docket workspace members (ESLint 9).
 *
 * Consumers import this and spread it into their own `eslint.config.js`,
 * optionally appending package-specific overrides. The preset is
 * type-checked-lint by default; packages that opt into it must point
 * `parserOptions.projectService` at their own tsconfig (done here via
 * `projectService: true`, which discovers the nearest tsconfig).
 *
 * @type {import('typescript-eslint').ConfigArray}
 */
export const baseConfig = tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: process.cwd(),
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      '@typescript-eslint/prefer-nullish-coalescing': 'error',
      '@typescript-eslint/prefer-optional-chain': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      // Async methods that implement an async port/interface need not `await` (the
      // contract is async even when a mock is synchronous).
      '@typescript-eslint/require-await': 'off',
      // Interpolating numbers/booleans into template strings is intentional + safe.
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: true },
      ],
      // TS's noPropertyAccessFromIndexSignature REQUIRES bracket access for index-signature
      // properties (TS4111); without this, the dot-notation autofix rewrites them to dot
      // access and breaks typecheck. Allow bracket access on index signatures.
      '@typescript-eslint/dot-notation': ['error', { allowIndexSignaturePropertyAccess: true }],
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
    plugins: { 'docket-ui': uiOwnershipPlugin, perfectionist },
    rules: {
      'docket-ui/no-inline-param-type': 'error',
      'no-restricted-syntax': ['error', NO_NESTED_INLINE_OBJECT_TYPE],
      'perfectionist/sort-modules': ['error', INVERTED_PYRAMID_MODULE_ORDER],
    },
  },
  ...(inlineParamTypeDebt.length > 0
    ? [
        {
          basePath: repositoryRoot,
          files: inlineParamTypeDebt.map(escapeGlob),
          rules: { 'docket-ui/no-inline-param-type': 'off' },
        },
      ]
    : []),
  ...(invertedPyramidDebt.length > 0
    ? [
        {
          basePath: repositoryRoot,
          files: invertedPyramidDebt.map(escapeGlob),
          rules: { 'perfectionist/sort-modules': 'off' },
        },
      ]
    : []),
  {
    // Tests exercise `any`-typed fixture/driver values; keep the strict rules
    // everywhere else. Non-null assertions are NOT exempted here — use
    // `assertDefined` from `@docket/test-utils` instead, which throws a
    // descriptive error instead of letting `undefined` flow through silently.
    files: [
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/*.spec.ts',
      '**/*.spec.tsx',
      // e2e helper glue (CDP sessions, in-page `evaluate`) is legitimately `any`-adjacent.
      '**/e2e/helpers/**/*.ts',
    ],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
    },
  },
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      // Next.js build output is never linted. Cover backup/corrupt variants the
      // dev server can leave behind (e.g. `.next.corrupt-bak`) as well.
      '**/.next.*/**',
      '**/.turbo/**',
      '**/.wrangler/**',
      '**/.cloudflare/**',
      '**/.open-next/**',
      '**/.artifact/**',
      '**/.studio-engine/**',
      '**/.studio-source/**',
      '**/coverage/**',
      // Generated build output, like `.next` above: the service worker is authored as typechecked
      // ES modules under `apps/web/service-worker` (linted there) and bundled to this file. The
      // bundle is not in any tsconfig, so the type-aware parser cannot resolve it.
      '**/public/sw.js',
      '**/drizzle/**',
      '**/.claude/**',
      '**/.lova/**',
      '**/.lova.disabled/**',
      '**/*.config.js',
      '**/*.config.ts',
      '**/*.config.mjs',
      '**/postcss.config.js',
      '**/next-env.d.ts',
      '**/tooling/eslint-config/**',
      '**/tooling/vitest/**',
    ],
  },
);

/**
 * Data-layer enforcement for the web app (`docs/engineering/specs/data-layer.md`).
 *
 * In `apps/web` pages and components, never hand-roll data fetching inside a `useEffect` (the
 * `useEffect` + `api.v1`/`fetch` + `setState` pattern the query layer replaces). Reads go through
 * `useApiQuery`/`useApiListQuery`/`useLiveApiQuery`; writes through `useApiMutation`
 * (`apps/web/src/lib/query.ts`). Enforced as ERROR (data-layer plan, Phase 6) so no new
 * fetch-in-effect can merge.
 *
 * Deliberately scoped to the fetch-in-effect anti-pattern: a blanket `api.v1`/`fetch` ban is
 * deferred to Phase 6, because today the toolkit legitimately calls `api.v1` inside
 * `apiQueryOptions` within page/component files, and the only bare `fetch` calls are auth/OAuth
 * flows (passkey intent, consent) that are not query-layer concerns. The ban broadens once query
 * definitions are relocated into `lib/**` / `*.query.ts` data modules.
 *
 * @type {import('typescript-eslint').ConfigArray}
 */
// The authed product app only — the `(app)` route group plus product components. Auth/OAuth/
// onboarding flows (`(auth)`, `oauth`, `onboarding`) legitimately `fetch` in effects (passkey
// ceremonies, consent) and are not product-data surfaces, so they are intentionally out of scope.
const DATA_LAYER_SURFACES = [
  'apps/web/src/app/(app)/**/*.{ts,tsx}',
  'apps/web/src/components/**/*.{ts,tsx}',
  // The operator console reads through its own typed layer (`apps/admin/src/lib/query.ts`) for the
  // same reasons. It followed the rule by convention until now, which is exactly how the console
  // drifted off the design system: a standard nothing checks is a standard until someone is busy.
  'apps/admin/src/app/**/*.{ts,tsx}',
  'apps/admin/src/components/**/*.{ts,tsx}',
];

/** esquery selectors for the fetch-in-effect anti-pattern, with their guidance messages. */
const SPEC_REF = 'See docs/engineering/specs/data-layer.md.';
// `useEffect` is imported bare in some files and reached through the namespace in others, and the
// namespaced form is the codebase's own dominant idiom — a selector matching only the bare callee
// leaves the more common spelling unpoliced.
const USE_EFFECT =
  ":matches(CallExpression[callee.name='useEffect'], CallExpression[callee.property.name='useEffect'])";
const fetchInEffectRules = [
  {
    selector: `${USE_EFFECT} MemberExpression[object.name='api'][property.name='v1']`,
    message: `Do not fetch with \`api.v1.*\` inside a useEffect — read through useApiQuery/useApiListQuery/useLiveApiQuery and write through useApiMutation (apps/web/src/lib/query.ts). ${SPEC_REF}`,
  },
  {
    selector: `${USE_EFFECT} MemberExpression[object.name='api'][property.name='admin']`,
    message: `Do not fetch with \`api.admin.*\` inside a useEffect — read through the console's typed layer (apps/admin/src/lib/query.ts). ${SPEC_REF}`,
  },
  {
    selector: `${USE_EFFECT} CallExpression[callee.name='fetch']`,
    message: `Do not \`fetch\` inside a useEffect — go through the typed query layer. ${SPEC_REF}`,
  },
];

export const dataLayerConfig = [
  {
    files: DATA_LAYER_SURFACES,
    rules: {
      'no-restricted-syntax': ['error', NO_NESTED_INLINE_OBJECT_TYPE, ...fetchInEffectRules],
    },
  },
];

/**
 * Location enforcement for the web app (`docs/engineering/specs/offline.md`).
 *
 * Inside the authenticated app, the URL is read through `apps/web/src/lib/app-location.tsx`, never
 * through Next's router. Offline the service worker answers a navigation it has no document for
 * with a *different* route's cached document, so Next's router reports the route that document was
 * rendered for while the address bar holds the route the person asked for. Anything reading
 * `usePathname`, `useParams` or `useSearchParams` directly resolves the wrong route, looks up the
 * wrong workspace, and fetches the wrong entity — and it does so only offline, which is where
 * nobody is watching.
 *
 * `useRouter` is deliberately **not** restricted here. Navigation is a separate concern with its own
 * offline path; this rule is about reading the current URL.
 *
 * @type {import('typescript-eslint').ConfigArray}
 */
// The three trees the location provider covers. Everything else — `(auth)`, `(marketing)`,
// `(public)`, `onboarding` — renders outside it and correctly keeps Next's own hooks.
const APP_LOCATION_SURFACES = [
  'apps/web/src/app/(app)/**/*.{ts,tsx}',
  'apps/web/src/components/**/*.{ts,tsx}',
  'apps/web/src/lib/**/*.{ts,tsx}',
];

export const appLocationConfig = [
  {
    files: APP_LOCATION_SURFACES,
    // The module that implements the replacement is the one place Next's hooks are the right answer.
    ignores: ['apps/web/src/lib/app-location.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'next/navigation',
              importNames: ['useParams', 'usePathname', 'useSearchParams'],
              message:
                "Read the URL through useAppParams/useAppPathname/useAppSearchParams from @/lib/app-location. Next's router reports the route the cached document was rendered for, not the route the person is on. See docs/engineering/specs/offline.md.",
            },
          ],
        },
      ],
    },
  },
];

/** Product trees where a shared primitive must own overlay and surface infrastructure. */
const UI_OWNERSHIP_SURFACES = [
  'packages/ui/src/components/**/*.{ts,tsx}',
  'apps/web/src/components/**/*.{ts,tsx}',
  'apps/web/src/app/(app)/**/*.{ts,tsx}',
  // The operator console. It sat outside this list until its screens were migrated onto the shared
  // shell, rows, and surface ramp, which is how it drifted into a different-looking product in the
  // first place: three rules that hold the main app to the design system had never applied to it.
  'apps/admin/src/**/*.{ts,tsx}',
];

/** Keep every choice of a project, person, workspace or other record searchable. */
const entityChoiceConfig = [
  {
    files: ['apps/web/src/**/*.tsx'],
    // Short lists the product defines, which happen to be keyed by `id`.
    ignores: [
      'apps/web/src/components/editor/code-block-frame.tsx',
      'apps/web/src/components/onboarding/step-schedule.tsx',
      'apps/web/src/components/settings/add-person-card.tsx',
      'apps/web/src/components/settings/mcp-setup-panels.tsx',
    ],
    plugins: { 'docket-ui': uiOwnershipPlugin },
    rules: { 'docket-ui/no-unsearchable-entity-option': 'error' },
  },
];

/**
 * Keep every application roster on the one table primitive that owns column-header semantics, and
 * every choice of a record on the searchable pickers.
 */
export const rosterOwnershipConfig = [
  ...entityChoiceConfig,
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    plugins: { 'docket-ui': uiOwnershipPlugin },
    rules: {
      'docket-ui/no-app-owned-columnheader': [
        'error',
        {
          // These components forward typed host-element props or owned interaction bindings. The
          // rule still rejects explicit and statically resolved columnheader roles inside them.
          allowPassthroughIn: [
            'CanvasSelectionFrame',
            'DetailHeader',
            'MentionTextarea',
            'PasskeyMark',
            'ProjectNodeComponent',
            'SchedulingRelationSlotLane',
            'SidebarDestinationRow',
            'StatusSettingsRow',
            'SubtaskRow',
            'TaskNodeComponent',
          ],
        },
      ],
    },
  },
];

/** Radix packages may only appear in the primitives that wrap their accessibility behavior. */
const RADIX_OVERLAY_PACKAGES = [
  '@radix-ui/react-dialog',
  '@radix-ui/react-popover',
  '@radix-ui/react-dropdown-menu',
  '@radix-ui/react-context-menu',
  '@radix-ui/react-hover-card',
  '@radix-ui/react-tooltip',
];

const MENU_STYLE_EXPORTS = [
  'menuBadge',
  'menuCheckedItemClass',
  'menuContentClass',
  'menuDestructiveItem',
  'menuFocusRing',
  'menuGroup',
  'menuItemClass',
  'menuLabel',
  'menuSeparator',
  'menuSupporting',
  'menuTrailingText',
];

/**
 * Keep product overlay behavior inside the shared primitive layer.
 *
 * This policy is ready to enable for every product tree after the remaining menu-style builder
 * imports migrate. The primitive implementation is deliberately exempt because it is the one
 * layer that owns Radix and visual geometry.
 */
export const overlayPrimitiveConfig = [
  {
    files: UI_OWNERSHIP_SURFACES,
    ignores: ['packages/ui/src/primitives/**/*'],
    plugins: { 'docket-ui': uiOwnershipPlugin },
    rules: {
      'docket-ui/no-bespoke-overlay': 'error',
      'docket-ui/no-overlay-style-override': 'error',
      'no-restricted-imports': [
        'error',
        {
          paths: [
            ...RADIX_OVERLAY_PACKAGES.map((name) => ({
              name,
              message:
                'Use the typed overlay exported by @docket/ui/primitives. Radix belongs inside packages/ui/src/primitives.',
            })),
          ],
        },
      ],
    },
  },
];

/** Keep feature code from rebuilding the MD3 menu system from low-level class helpers. */
export const menuStyleBoundaryConfig = [
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@docket/ui/primitives',
              importNames: MENU_STYLE_EXPORTS,
              message:
                'Use DropdownMenu, ContextMenu, PickerList, MenuListbox, MenuActionRow, or VirtualMenuSurface instead of menu style builders.',
            },
          ],
        },
      ],
    },
  },
];

/** Require product resting regions to name a semantic owner rather than a raw tonal token. */
export const semanticSurfaceConfig = [
  {
    files: UI_OWNERSHIP_SURFACES,
    ignores: ['packages/ui/src/primitives/**/*'],
    plugins: { 'docket-ui': uiOwnershipPlugin },
    rules: { 'docket-ui/no-raw-surface-role': 'error' },
  },
];

/**
 * Keep a shared control's size, padding, corner and type inside the control scale.
 *
 * A screen that passes `h-7 px-2` to `Button` has made a control no other screen has. The rule
 * reads every product tree and the shared components above the primitives; the primitives are
 * exempt because they are where the scale is applied. Overrides that predate the rule are listed
 * per file, by identity, in `control-geometry-debt.json`, which `pnpm control-geometry:ledger`
 * regenerates and which may only shrink. See `rules/no-control-geometry-override.js`.
 */
export const controlGeometryConfig = [
  {
    files: [
      'packages/ui/src/components/**/*.{ts,tsx}',
      'apps/web/src/**/*.{ts,tsx}',
      'apps/admin/src/**/*.{ts,tsx}',
    ],
    ignores: ['packages/ui/src/primitives/**/*', '**/*.{test,spec}.{ts,tsx}'],
    plugins: { 'docket-ui': uiOwnershipPlugin },
    rules: {
      'docket-ui/no-control-geometry-override': ['error', { debt: controlGeometryDebt }],
    },
  },
];

/**
 * Keep failure presentation inside the feedback primitives.
 *
 * The primitives that paint error state on purpose are exempt: `@docket/ui`'s primitives and
 * feedback components, `EmptyState` (its critical tone), and the app's `components/feedback`.
 * Everything else routes a failure through them; see `docs/engineering/specs/error-presentation.md`.
 */
export const errorPresentationConfig = [
  {
    files: [...UI_OWNERSHIP_SURFACES, 'apps/web/src/lib/**/*.{ts,tsx}'],
    ignores: [
      'packages/ui/src/primitives/**/*',
      'packages/ui/src/components/feedback/**/*',
      'packages/ui/src/components/atoms/EmptyState.tsx',
      'apps/web/src/components/feedback/**/*',
    ],
    plugins: { 'docket-ui': uiOwnershipPlugin },
    rules: { 'docket-ui/no-raw-error-text': 'error' },
  },
];

/** Turn on the semantic-surface rule for a migrated directory without grandfathering old callers. */
export function semanticSurfaceCohortConfig(files) {
  return [
    {
      files,
      ignores: ['packages/ui/src/primitives/**/*'],
      plugins: { 'docket-ui': uiOwnershipPlugin },
      rules: { 'docket-ui/no-raw-surface-role': 'error' },
    },
  ];
}

/** Keep server route modules away from client query hooks. */
export const serverComponentBoundaryConfig = [
  {
    files: ['apps/web/src/app/**/{page,layout}.tsx'],
    plugins: { 'docket-ui': uiOwnershipPlugin },
    rules: {
      'docket-ui/no-server-query-import': 'error',
    },
  },
];

/** The complete UI ownership policy once all migrated product surfaces are clean. */
export const uiOwnershipConfig = [
  ...overlayPrimitiveConfig,
  ...menuStyleBoundaryConfig,
  ...rosterOwnershipConfig,
  ...semanticSurfaceConfig,
  ...serverComponentBoundaryConfig,
];

/**
 * Control-flow limits: the complexity gate.
 *
 * @remarks
 * The preset is strict about types and imports and was, until this landed, silent about control
 * flow — a function could grow to any shape and pass every gate. These four rules are the shape
 * check. `sonarjs/cognitive-complexity` earns its dependency by weighting nesting and charging a
 * nested closure to the function that holds it, which catches what cyclomatic complexity does not:
 * `packages/ui/src/components/views/flatten-groups.ts` scores 21 on cognitive complexity with no
 * function over the cyclomatic target at all.
 *
 * Only that one sonarjs rule is enabled. The plugin's recommended preset carries roughly three
 * hundred, which is a different decision that nobody has made.
 *
 * Violations that predate the gate are not held to these numbers — see
 * {@link complexityDebtConfig}. Full rationale in `docs/engineering/complexity-ratchet.md`.
 */
export const COMPLEXITY_TARGETS = Object.freeze({
  complexity: 12,
  'max-depth': 4,
  'max-params': 5,
  'sonarjs/cognitive-complexity': 15,
  'max-lines': 500,
  'max-lines-per-function': 80,
});

/**
 * Extra options per rule, beyond the limit itself.
 *
 * @remarks
 * Size is measured in code, not in prose. This repo writes long TSDoc deliberately, and a rule that
 * counted it would push authors to explain less in order to satisfy a number about length.
 */
const RULE_OPTIONS = Object.freeze({
  'max-lines': { skipBlankLines: true, skipComments: true },
  'max-lines-per-function': { skipBlankLines: true, skipComments: true },
});

/** The rule entry each rule wants: sonarjs takes a bare number, the core rules take `{ max }`. */
function complexityRuleEntry(rule, limit) {
  if (rule === 'sonarjs/cognitive-complexity') return ['error', limit];
  return ['error', { max: limit, ...(RULE_OPTIONS[rule] ?? {}) }];
}

/** Specs whose outermost `describe` callback is the whole file. */
const TEST_FILES = ['**/*.test.ts', '**/*.test.tsx', '**/*.spec.ts', '**/*.spec.tsx'];

/** @type {import('typescript-eslint').ConfigArray} */
export const complexityConfig = [
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
    plugins: { sonarjs },
    rules: Object.fromEntries(
      Object.entries(COMPLEXITY_TARGETS).map(([rule, target]) => [
        rule,
        complexityRuleEntry(rule, target),
      ]),
    ),
  },
  {
    // A spec's outermost `describe` callback spans the file, so `max-lines-per-function` measures
    // the file a second time and reports a "2,987-line function" that is really forty small tests.
    // `max-lines` still applies, and is the rule that actually says a spec has grown too large.
    files: TEST_FILES,
    rules: { 'max-lines-per-function': 'off' },
  },
  {
    // Generated route manifests scale linearly with the page tree and are checked by policy tests.
    files: ['**/*.generated.ts'],
    rules: { 'max-lines': 'off' },
  },
];

/**
 * Escape a literal path so minimatch reads it as a path and not as a pattern.
 *
 * @remarks
 * Sixteen ledgered paths carry a Next.js dynamic segment. Left alone, `orgs/[id]/page.tsx` is a
 * character class: it matches `orgs/i/page.tsx` and `orgs/d/page.tsx` and never the file itself, so
 * the relaxation would land on files that do not exist while the real file failed the gate.
 *
 * Nothing tests this. It fails in both directions and only one of them is loud: under-escaping
 * makes a relaxation miss, and the file then fails lint at the target, which someone notices;
 * over-escaping, or widening the character class, makes a pattern match files that were never
 * ledgered, and lint stays green while the gate quietly stops applying to them.
 */
const complexityDebt = JSON.parse(
  readFileSync(new URL('./complexity-debt.json', import.meta.url), 'utf8'),
);

/**
 * Per-file relaxations for size and complexity that predate the gate.
 *
 * @remarks
 * Turning these rules on with no relaxations fails every file that already exceeded them, and a
 * gate that lands red gets disabled. `complexity-debt.json` records each such file's current worst
 * value and this block pins the file to it, so its worst function cannot get worse while new and
 * already-clean files are held to {@link COMPLEXITY_TARGETS}. The numbers may only ever be lowered —
 * `pnpm complexity:ledger` rewrites them from a measurement. Sign-off is an empty ledger.
 *
 * Each entry also records `excess`, the total overshoot across every violation in that file, because
 * the ceiling alone left a hole wide enough to drive the whole codebase through: a file pinned at
 * complexity 18 accepted *any number* of new functions up to 18, so the several hundred gnarliest
 * files in the repo were exactly the ones where new complexity was free. ESLint cannot express a
 * budget, so `pnpm complexity:check` re-measures and fails when a file's worst value or its total
 * overshoot rises. Overshoot rather than a count, so splitting one over-target function into two
 * smaller ones registers as the improvement it is.
 *
 * Grouped by `(rule, limit)` rather than one object per file: ESLint walks the whole config array
 * for every linted file, so several hundred single-file objects is a cost for no benefit.
 *
 * @type {import('typescript-eslint').ConfigArray}
 */
export const complexityDebtConfig = (() => {
  /** @type {Map<string, string[]>} */
  const groups = new Map();
  for (const [file, rules] of Object.entries(complexityDebt)) {
    for (const [rule, entry] of Object.entries(rules)) {
      const key = `${rule} ${String(entry.max)}`;
      const files = groups.get(key);
      if (files === undefined) groups.set(key, [escapeGlob(file)]);
      else files.push(escapeGlob(file));
    }
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, files]) => {
      const [rule, limit] = key.split(' ');
      return {
        basePath: repositoryRoot,
        files: files.sort(),
        rules: { [rule]: complexityRuleEntry(rule, Number(limit)) },
      };
    });
})();

export default baseConfig;
