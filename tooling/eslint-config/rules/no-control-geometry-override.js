import { classTokens, jsxName, styleProperties, tailwindToken } from './jsx-class-utils.js';

/**
 * The shared controls whose size, padding, corner and type belong to the control scale.
 *
 * `Textarea` is absent on purpose: its height is its content, so a caller sizing one is not
 * overriding a scale. Overlay shells are absent because `no-overlay-style-override` owns them.
 */
export const GEOMETRY_OWNING_CONTROLS = new Set([
  'ActionButton',
  'Badge',
  'Button',
  'Checkbox',
  'Chip',
  'ContextMenuCheckboxItem',
  'ContextMenuItem',
  'ContextMenuRadioItem',
  'ContextMenuSubTrigger',
  'DropdownMenuCheckboxItem',
  'DropdownMenuItem',
  'DropdownMenuRadioItem',
  'DropdownMenuSubTrigger',
  'EntitySelect',
  'ExclusiveChoice',
  'IconButton',
  'Input',
  'LabelChip',
  'PropertyTrigger',
  'Select',
  'Switch',
  'Tab',
  'TabList',
  'Tabs',
]);

/**
 * Class prefixes that set what the control scale sets: height, square size, padding, the gap
 * between icon and label, the corner, and the type role. Width is absent: how wide a control runs
 * is the layout's decision (`w-full`, `flex-1`, `min-w-0`), and the design-token scan already
 * refuses the touch floors (`min-w-10`).
 */
const CONTROLLED_CLASS =
  /^(?:h-|min-h-|max-h-|size-|p[xytrblse]?-|gap(?:-[xy])?-|rounded(?:-|$)|leading-|text-(?:display|headline|title|body|label)-)/u;

const CONTROLLED_STYLE =
  /^(?:height|minHeight|maxHeight|padding|gap|borderRadius|fontSize|lineHeight)/u;

/** Whether an import source is the shared design system or one of its control modules. */
function sharedControlSource(source) {
  return (
    source === '@docket/ui' ||
    source === '@docket/ui/primitives' ||
    source === '@docket/ui/components' ||
    /^@docket\/ui\/primitives\//u.test(source) ||
    /(?:^|\/)primitives(?:\/|$)/u.test(source)
  );
}

/** The exported control name an element resolves to, or `null` for a local or unrelated one. */
function importedControl(opening, imports, namespaces) {
  const name = jsxName(opening.name);
  if (!name) return null;
  if (name.includes('.')) {
    const [namespace, exported] = name.split('.');
    return namespaces.has(namespace) ? exported : null;
  }
  return imports.get(name) ?? null;
}

/** The `Control:value` identity of every geometry override on one element. */
function overridesOn(opening, control) {
  const classes = classTokens(opening)
    .filter((token) => CONTROLLED_CLASS.test(tailwindToken(token).base))
    .map((token) => `${control}:${token}`);
  const styles = styleProperties(opening)
    .filter(({ name }) => CONTROLLED_STYLE.test(name))
    .map(({ name }) => `${control}:style.${name}`);
  return [...classes, ...styles];
}

/**
 * Reject size, padding, corner and type classes passed to a shared control by a call site.
 *
 * A control has one height per size step, and the step is a prop. A screen that writes
 * `<Button className="h-7 px-2">` has made a control no other screen has: it sits a few pixels off
 * its neighbours and misses every later change to the scale. This is the rule the design system
 * audit of 2027-01-01 found missing; it counted 777 class overrides on shared controls.
 *
 * Existing overrides are recorded per file by identity in the `debt` option (`Button:h-7`), not by
 * count, so an old override cannot be traded for a different new one. An entry that no longer
 * matches anything is reported too, which is what makes the record shrink.
 */
export default {
  meta: {
    type: 'problem',
    docs: { description: 'Keep control size, padding, corner and type inside the control scale.' },
    schema: [
      {
        type: 'object',
        properties: {
          debt: {
            type: 'object',
            additionalProperties: { type: 'array', items: { type: 'string' } },
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      useScale:
        '`{{token}}` overrides the size, padding, corner or type of the shared {{control}}. Choose a size or variant prop; if none fits, add one to the control instead of restyling it here.',
      staleDebt:
        'control-geometry-debt.json still lists `{{identity}}` for this file, and the override is gone. Remove the entry.',
    },
  },
  create(context) {
    const imports = new Map();
    const namespaces = new Set();
    const debt = context.options[0]?.debt ?? {};
    const filename = context.filename.replaceAll('\\', '/');
    const recorded = Object.entries(debt).find(
      ([file]) => filename === file || filename.endsWith(`/${file}`),
    );
    // A multiset: the same override written twice in one file needs two entries.
    const remaining = [...(recorded?.[1] ?? [])];

    return {
      ImportDeclaration(node) {
        if (!sharedControlSource(node.source.value)) return;
        for (const specifier of node.specifiers) {
          if (specifier.type === 'ImportSpecifier')
            imports.set(specifier.local.name, specifier.imported.name);
          if (specifier.type === 'ImportNamespaceSpecifier') namespaces.add(specifier.local.name);
        }
      },
      JSXOpeningElement(node) {
        const control = importedControl(node, imports, namespaces);
        if (!control || !GEOMETRY_OWNING_CONTROLS.has(control)) return;
        for (const identity of overridesOn(node, control)) {
          const index = remaining.indexOf(identity);
          if (index === -1) {
            context.report({
              node,
              messageId: 'useScale',
              data: { control, token: identity.slice(control.length + 1) },
            });
          } else {
            remaining.splice(index, 1);
          }
        }
      },
      'Program:exit'() {
        // Reported at the top of the file: the entry names an override that is no longer anywhere.
        const loc = { line: 1, column: 0 };
        for (const identity of remaining) {
          context.report({ loc, messageId: 'staleDebt', data: { identity } });
        }
      },
    };
  },
};
