/** Rule-level enforcement that a screen cannot restyle a shared control. */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { afterAll, describe, expect, it } from 'vitest';

import plugin from '../../tooling/eslint-config/plugin.js';

// ESLint publishes `describe`/`it`/`itOnly` as assignable statics but omits `afterAll`, which
// the runtime does honor — RuleTester calls it to flush its unused-fixture check.
(RuleTester as unknown as { afterAll: typeof afterAll }).afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const ROOT = resolve(import.meta.dirname, '../..');
const LEDGER = resolve(ROOT, 'tooling/eslint-config/control-geometry-debt.json');

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true }, projectService: false },
  },
});

const rule = plugin.rules['no-control-geometry-override'];
const SCREEN = 'apps/web/src/components/settings/example.tsx';

ruleTester.run('docket-ui/no-control-geometry-override', rule, {
  valid: [
    // A size prop, and classes that place the control without resizing it.
    {
      code: 'import { Button } from \'@docket/ui/primitives\'; <Button controlSize="sm" className="w-full shrink-0 justify-start sm:w-auto" />;',
    },
    // A local component that happens to share a control's name is not the shared control.
    { code: 'const Button = () => <button />; <Button className="h-7 px-2" />;' },
    // A primitive the control scale does not size.
    {
      code: 'import { Textarea, Text } from \'@docket/ui/primitives\'; <><Textarea className="min-h-24" /><Text className="px-2" /></>;',
    },
    // A recorded override is spared, once per entry.
    {
      filename: SCREEN,
      code: 'import { Button } from \'@docket/ui/primitives\'; <Button className="h-auto px-0" />;',
      options: [{ debt: { [SCREEN]: ['Button:h-auto', 'Button:px-0'] } }],
    },
    // Another file's record does not leak into this one, and is not reported as stale here.
    {
      filename: SCREEN,
      code: "import { Button } from '@docket/ui/primitives'; <Button />;",
      options: [{ debt: { 'apps/web/src/components/other.tsx': ['Button:h-7'] } }],
    },
  ],
  invalid: [
    {
      code: 'import { Button } from \'@docket/ui/primitives\'; <Button className="h-7 px-2 text-label-medium" />;',
      errors: [
        { messageId: 'useScale', data: { control: 'Button', token: 'h-7' } },
        { messageId: 'useScale', data: { control: 'Button', token: 'px-2' } },
        { messageId: 'useScale', data: { control: 'Button', token: 'text-label-medium' } },
      ],
    },
    // Through an alias, a namespace, the package root and the components barrel.
    {
      code: 'import { IconButton as Close } from \'@docket/ui\'; <Close className="size-10" />;',
      errors: [{ messageId: 'useScale', data: { control: 'IconButton', token: 'size-10' } }],
    },
    {
      code: "import * as UI from '@docket/ui/primitives'; <UI.Input className={cn('w-64', compact && 'h-7')} />;",
      errors: [{ messageId: 'useScale', data: { control: 'Input', token: 'h-7' } }],
    },
    {
      code: 'import { PropertyTrigger } from \'@docket/ui/components\'; <PropertyTrigger className="rounded-full" />;',
      errors: [{ messageId: 'useScale' }],
    },
    // Behind a variant, and as an inline style.
    {
      code: 'import { DropdownMenuItem } from \'@docket/ui/primitives\'; <DropdownMenuItem className="coarse:min-h-11" style={{ height: 28 }} />;',
      errors: [
        { messageId: 'useScale', data: { control: 'DropdownMenuItem', token: 'coarse:min-h-11' } },
        { messageId: 'useScale', data: { control: 'DropdownMenuItem', token: 'style.height' } },
      ],
    },
    // The record is by identity: a different override in a recorded file still fails, and the
    // entry that no longer matches anything is reported so the record shrinks.
    {
      filename: SCREEN,
      code: 'import { Button } from \'@docket/ui/primitives\'; <Button className="h-9" />;',
      options: [{ debt: { [SCREEN]: ['Button:h-7'] } }],
      errors: [
        { messageId: 'staleDebt', data: { identity: 'Button:h-7' } },
        { messageId: 'useScale', data: { control: 'Button', token: 'h-9' } },
      ],
    },
    // One entry spares one occurrence.
    {
      filename: SCREEN,
      code: 'import { Button } from \'@docket/ui/primitives\'; <><Button className="px-0" /><Button className="px-0" /></>;',
      options: [{ debt: { [SCREEN]: ['Button:px-0'] } }],
      errors: [{ messageId: 'useScale', data: { control: 'Button', token: 'px-0' } }],
    },
  ],
});

describe('control-geometry-debt.json', () => {
  const ledger = JSON.parse(readFileSync(LEDGER, 'utf8')) as Record<string, string[]>;

  it('lists only files that exist, since ESLint cannot report an entry for a deleted file', () => {
    const missing = Object.keys(ledger).filter((file) => !existsSync(resolve(ROOT, file)));
    expect(missing, 'Run `pnpm control-geometry:ledger` to drop them.').toEqual([]);
  });

  it('records each override as Control:class, and never an empty file entry', () => {
    const malformed = Object.entries(ledger).flatMap(([file, identities]) =>
      identities.length === 0
        ? [`${file} has no entries`]
        : identities.filter((identity) => !/^[A-Z]\w+:\S+$/u.test(identity)),
    );
    expect(malformed).toEqual([]);
  });
});
