/** Rule-level enforcement for shared UI ownership. */
import { fileURLToPath } from 'node:url';

import { Linter, RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { afterAll, describe, expect, it } from 'vitest';

import {
  baseConfig,
  complexityDebtConfig,
  INVERTED_PYRAMID_MODULE_ORDER,
  NO_NESTED_INLINE_OBJECT_TYPE,
  perfectionistPlugin as perfectionist,
} from '../../tooling/eslint-config/index.js';
import plugin from '../../tooling/eslint-config/plugin.js';

// ESLint publishes `describe`/`it`/`itOnly` as assignable statics but omits `afterAll`, which
// the runtime does honor — RuleTester calls it to flush its unused-fixture check.
(RuleTester as unknown as { afterAll: typeof afterAll }).afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      ecmaFeatures: { jsx: true },
      projectService: false,
    },
  },
});

describe('docket-ui/no-app-owned-columnheader export', () => {
  it('publishes the roster ownership rule through the shared plugin', () => {
    expect(plugin.rules['no-app-owned-columnheader']).toBeDefined();
  });
});

ruleTester.run('docket-ui/no-app-owned-columnheader', plugin.rules['no-app-owned-columnheader'], {
  valid: [
    { code: '<div role="status" />;' },
    { code: '<EntityTable {...props} />;' },
    {
      code: 'function GenericPassthrough(props) { return <div {...props} />; }',
      options: [{ allowPassthroughIn: ['GenericPassthrough'] }],
    },
    { code: "React.createElement('div', { role: 'row' });" },
    { code: 'React.createElement(EntityTable, props);' },
    {
      code: 'const GenericPassthrough = (props) => React.createElement("div", props);',
      options: [{ allowPassthroughIn: ['GenericPassthrough'] }],
    },
  ],
  invalid: [
    {
      code: '<div role="columnheader" />;',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'const role = "columnheader"; <div role={role} />;',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'function Header({ role }) { return <div role={role} />; }',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: '<div role={`columnheader`} />;',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: '<div {...{ role: "columnheader" }} />;',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'const props = { role: "columnheader" }; <div {...props} />;',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'function Surface(props) { return <div {...props} />; }',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'import props from "./props"; <div {...props} />;',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: '<div {...getProps()} />;',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'React.createElement("div", { role: "columnheader" });',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'const role = "columnheader"; createElement("div", { role });',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'function Surface(props) { return React.createElement("div", props); }',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'import props from "./props"; React.createElement("div", props);',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'React.createElement("div", getProps());',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'function Surface(props) { return createElement("div", props); }',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'import props from "./props"; createElement("div", props);',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'createElement("div", getProps());',
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'function GenericPassthrough(props) { return <div role="columnheader" {...props} />; }',
      options: [{ allowPassthroughIn: ['GenericPassthrough'] }],
      errors: [{ messageId: 'useEntityTable' }],
    },
    {
      code: 'function OtherSurface(props) { return <div {...props} />; }',
      options: [{ allowPassthroughIn: ['GenericPassthrough'] }],
      errors: [{ messageId: 'useEntityTable' }],
    },
  ],
});

ruleTester.run('docket-ui/no-bespoke-overlay', plugin.rules['no-bespoke-overlay'], {
  valid: [
    { code: "import { DialogContent } from '@docket/ui/primitives'; <DialogContent />;" },
    { code: '<div role="status" />;' },
  ],
  invalid: [
    {
      code: '<div role="dialog" aria-modal="true" className="fixed inset-0" />;',
      errors: [{ messageId: 'usePresentation' }],
    },
    {
      code: '<ul role="menu"><li role="menuitem">Archive</li></ul>;',
      errors: [{ messageId: 'usePresentation' }, { messageId: 'usePresentation' }],
    },
    {
      code: '<div {...{ role: "alertdialog", "aria-modal": true }} />;',
      errors: [{ messageId: 'usePresentation' }],
    },
  ],
});

ruleTester.run('docket-ui/no-overlay-style-override', plugin.rules['no-overlay-style-override'], {
  valid: [
    {
      code: "import { DialogContent } from '@docket/ui/primitives'; <DialogContent presentation={{ kind: 'centered', size: 'wide' }} />;",
    },
    { code: 'const DialogContent = () => <div />; <DialogContent className="grid gap-3" />;' },
    {
      code: 'import { DialogHeader } from \'@docket/ui/primitives\'; <DialogHeader className="border-outline-variant border-b" />;',
    },
  ],
  invalid: [
    {
      code: 'import { DialogContent as Pane } from \'@docket/ui/primitives\'; <Pane className="fixed max-w-4xl bg-surface p-8 shadow-xl" />;',
      errors: [{ messageId: 'usePresentation' }],
    },
    {
      code: "import * as UI from '@docket/ui/primitives'; <UI.PopoverBody className={cn('overflow-auto', active && 'px-4')} />;",
      errors: [{ messageId: 'useSection' }],
    },
    {
      code: "import { SheetContent } from '../../primitives'; <SheetContent style={{ maxHeight: 400, borderRadius: 12 }} />;",
      errors: [{ messageId: 'usePresentation' }],
    },
    {
      code: 'import { SheetBody } from \'@docket/ui/primitives\'; <SheetBody className="p-5" />;',
      errors: [{ messageId: 'useSection' }],
    },
  ],
});

ruleTester.run('docket-ui/no-raw-surface-role', plugin.rules['no-raw-surface-role'], {
  valid: [
    { code: '<button className="hover:bg-surface-container-high">Open</button>;' },
    { code: '<Surface tone="floating" />;' },
  ],
  invalid: [
    {
      code: "<section className={cn('bg-surface-container-high', active && 'opacity-100')} />;",
      errors: [{ messageId: 'useSurface' }],
    },
    {
      code: '<div className={`bg-surface`} />;',
      errors: [{ messageId: 'useSurface' }],
    },
    {
      code: '<div style={{ background: "var(--color-surface-container)" }} />;',
      errors: [{ messageId: 'useSurface' }],
    },
  ],
});

ruleTester.run('docket-ui/no-server-query-import', plugin.rules['no-server-query-import'], {
  valid: [
    { code: "'use client'; import { useApiQuery } from '@/lib/query'; useApiQuery;" },
    { code: "import { query } from '@/lib/query-server'; query;" },
  ],
  invalid: [
    {
      code: "import { useApiQuery } from '@/lib/query'; useApiQuery;",
      errors: [{ messageId: 'useServerQuery' }],
    },
  ],
});

ruleTester.run('docket-ui/no-inline-param-type', plugin.rules['no-inline-param-type'], {
  valid: [
    {
      code: 'interface FooProps { readonly a: string; } function Foo({ a }: FooProps) { return a; }',
    },
    { code: 'type Opts = { readonly flag: boolean }; const fn = (opts?: Opts) => opts;' },
  ],
  invalid: [
    {
      code: 'function Foo({ a }: { readonly a: string }) { return a; }',
      errors: [{ messageId: 'noInlineParamType' }],
    },
    {
      code: 'const fn = (opts: { readonly flag: boolean }) => opts;',
      errors: [{ messageId: 'noInlineParamType' }],
    },
    {
      code: 'function Bar({ a }: { readonly a: string } | null) { return a; }',
      errors: [{ messageId: 'noInlineParamType' }],
    },
  ],
});

describe('no-restricted-syntax nested inline object type ban', () => {
  const linter = new Linter({ configType: 'flat' });
  const config: Linter.Config[] = [
    {
      files: ['**/*.ts'],
      languageOptions: { parser: tseslint.parser },
      rules: {
        'no-restricted-syntax': ['error', NO_NESTED_INLINE_OBJECT_TYPE],
      },
    },
  ];

  it.each([
    ['nested interface property', 'interface A { prop: { thing: string } }', 1],
    ['nested array element in interface', 'interface A { items: { id: string }[] }', 1],
    ['nested union member in interface', 'interface A { prop: { a: string } | null }', 1],
    [
      'nested generic argument in interface',
      'interface A { map: Record<string, { n: number }> }',
      1,
    ],
    ['nested property in type alias', 'type A = { prop: { thing: string } }', 1],
    ['multi-level nesting in interface', 'interface A { p: { q: { r: number } } }', 2],
  ])('rejects %s', (_label, code, expectedCount) => {
    const messages = linter.verify(code, config, 'fixture.ts');
    expect(messages).toHaveLength(expectedCount);
    expect(messages[0]?.message).toBe(NO_NESTED_INLINE_OBJECT_TYPE.message);
  });

  it.each([
    [
      'flat interface referencing named type',
      'interface Sub { thing: string }\ninterface A { prop: Sub }',
    ],
    ['flat type alias', 'type A = { thing: string }'],
    ['flat discriminated union', "type A = { kind: 'a'; x: number } | { kind: 'b'; y: string }"],
    [
      'generic parameter constraint on interface',
      'interface A<T extends { id: string }> { item: T }',
    ],
  ])('allows %s', (_label, code) => {
    expect(linter.verify(code, config, 'fixture.ts')).toHaveLength(0);
  });
});

describe('perfectionist/sort-modules inverted-pyramid ordering', () => {
  const linter = new Linter({ configType: 'flat' });
  const config: Linter.Config[] = [
    {
      files: ['**/*.ts'],
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { sourceType: 'module' },
      },
      plugins: { perfectionist },
      rules: {
        'perfectionist/sort-modules': ['error', INVERTED_PYRAMID_MODULE_ORDER],
      },
    },
  ];

  it('allows exported declarations above private helpers and respects TDZ dependencies', () => {
    for (const code of [
      'export interface Foo { a: string }\nexport function main(): Foo { return helper(); }\nfunction helper(): Foo { return { a: "ok" }; }',
      'const helper = () => 1;\nexport const VALUE = helper();',
      'class Base {}\nexport class Sub extends Base {}',
    ]) {
      expect(linter.verify(code, config, 'fixture.ts')).toHaveLength(0);
    }
  });

  it('rejects and auto-fixes exported declarations placed after private helpers', () => {
    const fixed = linter.verifyAndFix(
      'function helper() { return 1; }\nexport function main() { return helper(); }\n',
      config,
      'fixture.ts',
    );
    expect(fixed.fixed).toBe(true);
    expect(fixed.messages).toHaveLength(0);
    expect(fixed.output).toBe(
      'export function main() { return helper(); }\nfunction helper() { return 1; }\n',
    );
  });

  it('rejects and auto-fixes exported default functions placed after private arrows', () => {
    const fixed = linter.verifyAndFix(
      'const helper = () => 1;\nexport default function Main() { return helper(); }\n',
      config,
      'fixture.ts',
    );
    expect(fixed.fixed).toBe(true);
    expect(fixed.messages).toHaveLength(0);
    expect(fixed.output).toBe(
      'export default function Main() { return helper(); }\nconst helper = () => 1;\n',
    );
  });
});

describe('debt config basePath anchoring', () => {
  const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));

  it('anchors debt exemption globs to the repository root for package-local configs', () => {
    const inlineParamDebtEntry = baseConfig.find(
      (entry) => entry.rules?.['docket-ui/no-inline-param-type'] === 'off',
    );
    const invertedPyramidDebtEntry = baseConfig.find(
      (entry) => entry.rules?.['perfectionist/sort-modules'] === 'off',
    );

    expect(inlineParamDebtEntry?.basePath).toBe(repositoryRoot);
    expect(invertedPyramidDebtEntry?.basePath).toBe(repositoryRoot);
    expect(complexityDebtConfig.length).toBeGreaterThan(0);
    for (const entry of complexityDebtConfig) {
      expect(entry.basePath).toBe(repositoryRoot);
    }
  });
});
