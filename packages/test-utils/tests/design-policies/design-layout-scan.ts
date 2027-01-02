/**
 * Layout, motion and stylesheet conformance scanner.
 *
 * @remarks
 * `design-token-scan.ts` holds colour, type, radius, shadow and borders to the token set. It says
 * nothing about how far apart two things sit, how tall a touch target is, how long a transition
 * runs, or what a stylesheet or an inline `style` contains. Those were the values every screen
 * picked for itself: the 2027-01-01 audit counted seven ways to size a control for touch and 233
 * hand-typed lengths, none of which any check could see. This module is the same mechanical scan
 * for those values. It reports into the same ledger and is gated by the same ratchet.
 *
 * ## The rules
 *
 * | Rule | Fails on | Because |
 * |---|---|---|
 * | `off-scale-spacing` | `p-5`, `gap-2.5`, `mt-10`, `-mx-px`, `pb-[max(0.75rem,env(…))]` | Padding, margin and gap come from eight steps: 0, 2, 4, 6, 8, 12, 16, 24 and 32px ({@link SPACING_STEPS}). A ninth value is a distance nothing else in the product shares. |
 * | `hand-rolled-touch-size` | `coarse:min-h-10`, `pointer-coarse:size-10`, `min-h-11`, `max-sm:min-w-10` | How large a control is under a finger is decided once, by the control scale in `primitives/control.tsx` and `.touch-target`. A screen that adds its own floor makes that control a different height from its neighbours. |
 * | `arbitrary-length` | `w-[37rem]`, `max-h-[420px]`, `top-[3.25rem]`, `grid-cols-[12rem_1fr]` | A bracketed length is a number with no name. Widths, heights and offsets that repeat belong in a token or a shared component; a proportion (`%`, `fr`, viewport units) or a token reference stays legal. |
 * | `raw-motion-value` | `duration-200`, `delay-150`, `ease-in`, `ease-[cubic-bezier(…)]`, a stylesheet's `320ms` or `ease-out` keyword | Three durations (`--dur-fast`, `--dur-base`, `--dur-slow`) and the named curves are the whole motion vocabulary. Anything else is a fourth speed. |
 * | `untokened-z-layer` | `z-20` … `z-50`, a stylesheet's `z-index: 40` | The layering scale starts at `--z-canvas-chrome: 20`. A stock value at or above it competes with a named layer without naming one. Ordinals below 20 order siblings inside one surface and stay legal. |
 * | `inline-style-literal` | `style={{ width: 320 }}`, `style={{ fontSize: '13px' }}` | An inline style is invisible to every class rule. A literal length there is the same magic number written where nothing reads it. A computed value or a named constant stays legal. |
 *
 * Stylesheets are also held to two existing rules: `hardcoded-color` (a literal colour outside the
 * token files) and `raw-type-utility` (a literal `font-size`).
 *
 * ## What is deliberately legal
 *
 * - `env(safe-area-inset-*)` alone, percentages, `fr`, viewport units and `calc()` over tokens:
 *   none of them picks a length.
 * - `ease-out`, `ease-in-out` and `ease-linear` as utilities. The theme redefines the first two as
 *   the product curves, and linear is the absence of a curve.
 * - `0`, `0s`, `0ms` and the reduced-motion idiom `0.01ms` in a stylesheet: each asserts that
 *   nothing moves, the way `shadow-none` asserts that nothing floats.
 * - Everything in {@link TOKEN_DEFINITION_STYLESHEETS}, whose job is to hold the raw values.
 *
 * ## Scope
 *
 * Each rule's roots are declared in `RULE_ROOTS` in `design-token-scan.ts`, beside the reason.
 *
 * @see `docs/design/design-system.md` for the contract these rules enforce.
 */
import { readFileSync } from 'node:fs';

import ts from 'typescript';

import { relativeToWorkspaceRoot } from '../workspace';

import {
  collectDesignSourceFiles,
  type DesignTokenRule,
  type DesignTokenViolation,
  RULE_ROOTS,
  scanDesignTokens,
} from './design-token-scan';

/**
 * The rules this module implements, in the order its documentation lists them.
 *
 * @remarks
 * `design-token-policy.test.ts` proves that each token rule fires, and
 * `design-layout-policy.test.ts` proves it for these. Each reads this list to know which are its.
 */
export const DESIGN_LAYOUT_RULES: readonly DesignTokenRule[] = [
  'off-scale-spacing',
  'hand-rolled-touch-size',
  'arbitrary-length',
  'raw-motion-value',
  'untokened-z-layer',
  'inline-style-literal',
];

/**
 * The spacing scale, as Tailwind step names: 0, 2, 4, 6, 8, 12, 16, 24 and 32px.
 *
 * @remarks
 * Approved with the design system plan on 2027-01-01. `auto` is legal too; it is not a distance.
 */
export const SPACING_STEPS: readonly string[] = ['0', '0.5', '1', '1.5', '2', '3', '4', '6', '8'];

/**
 * Stylesheets whose job is to define the raw values every other file must reference.
 *
 * @remarks
 * An allow-set by identity, not a ledger. A file belongs here only when it declares tokens:
 * the two colour ramps and the Tailwind theme mapping that names type, radius, elevation and
 * motion. A component stylesheet never qualifies.
 */
export const TOKEN_DEFINITION_STYLESHEETS: readonly string[] = [
  'packages/ui/src/styles/theme.css',
  'packages/ui/src/styles/tokens-dark.css',
  'packages/ui/src/styles/tokens-light.css',
];

/**
 * A literal length: a non-zero number with an absolute or font-relative unit.
 *
 * @remarks
 * The boundaries name letters and digits instead of using `\b`, because Tailwind joins the parts of
 * a bracketed value with underscores and `_` is a word character: `grid-cols-[12rem_1fr]`.
 */
const LENGTH_LITERAL = String.raw`(?<![a-zA-Z0-9.#])(?!0(?:\.0+)?(?:px|rem|em|ch))\d*\.?\d+(?:px|rem|em|ch)(?![a-zA-Z0-9])`;

/** Padding, margin and gap utility prefixes, longest first so `gap-x` wins over `gap`. */
const SPACING_PREFIXES =
  'space-x|space-y|gap-x|gap-y|gap|px|py|pt|pr|pb|pl|ps|pe|p|mx|my|mt|mr|mb|ml|ms|me|m';

/** Sizing and offset utility prefixes, longest first. */
const LENGTH_PREFIXES =
  'translate-x|translate-y|grid-cols|grid-rows|auto-cols|auto-rows|inset-x|inset-y|inset|' +
  'min-w|max-w|min-h|max-h|basis|size|top|right|bottom|left|w|h';

/** Variants that select on the pointer rather than on the viewport. */
const POINTER_VARIANTS =
  'any-pointer-coarse|any-pointer-fine|pointer-coarse|pointer-fine|coarse|fine';

const CLASS_PATTERNS: readonly { readonly rule: DesignTokenRule; readonly pattern: RegExp }[] = [
  {
    rule: 'off-scale-spacing',
    // A stock step outside the scale, the 1px step, or a bracket that contains a literal length.
    // A token reference (`px-(--control-px)`), `auto`, and a bracket with no length in it
    // (`pt-[env(safe-area-inset-top)]`) match nothing.
    pattern: new RegExp(
      String.raw`(?<![\w-])-?(?:${SPACING_PREFIXES})-` +
        String.raw`(?!(?:${SPACING_STEPS.map((step) => step.replace('.', String.raw`\.`)).join('|')})(?![\w.]))` +
        String.raw`(?:\d+(?:\.\d+)?|px|\[[^\]]*?${LENGTH_LITERAL}[^\]]*\])(?![\w.-])`,
      'g',
    ),
  },
  {
    rule: 'hand-rolled-touch-size',
    // Either a size behind a pointer variant, or one of the three floors that only ever mean "make
    // this tappable": 40, 44 and 48px as a minimum height or width. The first alternative consumes
    // the whole token, so `coarse:min-h-10` is one violation and not two.
    pattern: new RegExp(
      String.raw`(?<![\w-])(?:${POINTER_VARIANTS}):(?:[\w-]+:)*!?(?:min-|max-)?(?:h|w|size)-(?:\[[^\]]*\]|[\w.]+)` +
        String.raw`|(?<![\w-])min-[hw]-(?:10|11|12)(?![\w.-])`,
      'g',
    ),
  },
  {
    rule: 'arbitrary-length',
    pattern: new RegExp(
      String.raw`(?<![\w-])-?(?:${LENGTH_PREFIXES})-\[[^\]]*?${LENGTH_LITERAL}[^\]]*\]`,
      'g',
    ),
  },
  {
    rule: 'raw-motion-value',
    // A stock or bracketed duration or delay, the one stock curve the theme does not redefine, a
    // bracketed curve, or a curve spelled out in any string. `duration-(--dur-base)` and
    // `duration-[var(--dur-fast)]` are token references and match nothing.
    pattern: new RegExp(
      String.raw`(?<![\w-])(?:duration|delay)-(?:\d+|\[(?!var\(|--)[^\]]*\])(?![\w-])` +
        String.raw`|(?<![\w-])ease-(?:in(?![\w-])|\[(?!var\(|--)[^\]]*\])` +
        String.raw`|cubic-bezier\(`,
      'g',
    ),
  },
  {
    rule: 'untokened-z-layer',
    // Positive stock values only. A negative one (`-z-10`) sits behind its own surface and can
    // never meet a named layer, all of which are positive.
    pattern: /(?<![\w-])z-(?:[2-9]\d|\d{3,})(?![\w-])/g,
  },
];

/**
 * Inline `style` properties that take a length or a type size.
 *
 * @remarks
 * SVG presentation properties (`strokeWidth`, `strokeOpacity`) and properties that take a unitless
 * ratio (`opacity`, `flex`, `zIndex`, `lineHeight`) are absent: a number there is not a length.
 */
const INLINE_STYLE_LENGTH_PROPERTIES: ReadonlySet<string> = new Set([
  'width',
  'height',
  'minWidth',
  'minHeight',
  'maxWidth',
  'maxHeight',
  'top',
  'right',
  'bottom',
  'left',
  'inset',
  'gap',
  'rowGap',
  'columnGap',
  'padding',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'paddingInline',
  'paddingBlock',
  'margin',
  'marginTop',
  'marginRight',
  'marginBottom',
  'marginLeft',
  'marginInline',
  'marginBlock',
  'fontSize',
  'letterSpacing',
  'borderRadius',
  'flexBasis',
]);

const STYLE_LENGTH_STRING = /^-?\d*\.?\d+(?:px|rem|em|ch)$/;

/**
 * Scan one `.ts`/`.tsx` file for layout and motion values that do not come from the design system.
 *
 * @param filePath - Absolute path, used for reporting and for rule scoping.
 * @param sourceText - The file's contents.
 * @returns Every violation, in source order.
 */
export function scanDesignLayout(filePath: string, sourceText: string): DesignTokenViolation[] {
  const relativePath = relativeToWorkspaceRoot(filePath);
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const activePatterns = CLASS_PATTERNS.filter(({ rule }) => ruleApplies(rule, relativePath));
  const inlineStyleActive = ruleApplies('inline-style-literal', relativePath);
  const violations: DesignTokenViolation[] = [];

  function report(rule: DesignTokenRule, value: string, node: ts.Node): void {
    const location = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    violations.push({
      file: relativePath,
      line: location.line + 1,
      column: location.character + 1,
      rule,
      value,
    });
  }

  function inspect(text: string, node: ts.Node): void {
    for (const { rule, pattern } of activePatterns) {
      for (const match of text.matchAll(pattern)) report(rule, match[0], node);
    }
  }

  function visit(node: ts.Node): void {
    if (ts.isStringLiteralLike(node)) {
      inspect(node.text, node);
    } else if (ts.isTemplateExpression(node)) {
      // Only the literal spans are authored class text; the substitutions are values.
      inspect(node.head.text, node);
      for (const span of node.templateSpans) inspect(span.literal.text, node);
    } else if (inlineStyleActive && ts.isJsxAttribute(node) && node.name.getText() === 'style') {
      for (const value of inlineStyleLiterals(node)) report('inline-style-literal', value, node);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return violations;
}

/** Whether a rule applies to a file, by the prefixes `RULE_ROOTS` declares for it. */
function ruleApplies(rule: DesignTokenRule, relativePath: string): boolean {
  const roots = RULE_ROOTS[rule];
  return roots === undefined || roots.some((root) => relativePath.startsWith(root));
}

/** The literal a style property is set to, or `undefined` when the value is computed or zero. */
function literalStyleLength(initializer: ts.Expression): string | undefined {
  if (ts.isNumericLiteral(initializer)) {
    return Number(initializer.text) === 0 ? undefined : initializer.text;
  }
  if (
    ts.isPrefixUnaryExpression(initializer) &&
    initializer.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(initializer.operand)
  ) {
    return `-${initializer.operand.text}`;
  }
  if (ts.isStringLiteralLike(initializer) && STYLE_LENGTH_STRING.test(initializer.text)) {
    return Number.parseFloat(initializer.text) === 0 ? undefined : `'${initializer.text}'`;
  }
  return undefined;
}

/** Every `property: literal` pair in one `style={{ … }}` attribute that sets a literal length. */
function inlineStyleLiterals(attribute: ts.JsxAttribute): string[] {
  const expression =
    attribute.initializer && ts.isJsxExpression(attribute.initializer)
      ? attribute.initializer.expression
      : undefined;
  if (!expression || !ts.isObjectLiteralExpression(expression)) return [];

  return expression.properties.flatMap((property) => {
    if (!ts.isPropertyAssignment(property)) return [];
    const name =
      ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)
        ? property.name.text
        : undefined;
    if (name === undefined || !INLINE_STYLE_LENGTH_PROPERTIES.has(name)) return [];
    const literal = literalStyleLength(property.initializer);
    return literal === undefined ? [] : [`${name}: ${literal}`];
  });
}

/** A literal colour in any notation a stylesheet accepts. */
const CSS_COLOR =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|\b(?:rgba?|hsla?|oklch|oklab|lch|lab)\(/g;

/** A time with a unit. `0.01ms` is the reduced-motion idiom and zero moves nothing. */
const CSS_TIME = /(?<![\w.-])(\d*\.?\d+)(?:ms|s)\b/g;

/** The CSS timing keywords. They are the browser's curves, not the theme's `--ease-*` tokens. */
const CSS_EASING_KEYWORD = /(?<![\w-])(?:ease-in-out|ease-in|ease-out|ease)(?![\w-])/g;

const CSS_CURVE = /cubic-bezier\(/g;

/** A `font-size` set to a literal instead of a type token. */
const CSS_LITERAL_FONT_SIZE = /^\d*\.?\d+(?:px|rem|em)\b/;

/**
 * Scan one stylesheet for raw colours, motion values, stacking values and type sizes.
 *
 * @param filePath - Absolute path, used for reporting, rule scoping and the token-file exemption.
 * @param sourceText - The stylesheet's contents.
 * @returns Every violation, in source order. Always empty for {@link TOKEN_DEFINITION_STYLESHEETS}.
 */
export function scanDesignStylesheet(filePath: string, sourceText: string): DesignTokenViolation[] {
  const relativePath = relativeToWorkspaceRoot(filePath);
  if (TOKEN_DEFINITION_STYLESHEETS.includes(relativePath)) return [];

  return readCssDeclarations(sourceText).flatMap((declaration) =>
    cssDeclarationFindings(declaration)
      .filter(({ rule }) => ruleApplies(rule, relativePath))
      .map(({ rule, value }) => ({
        file: relativePath,
        line: declaration.line,
        column: declaration.column,
        rule,
        value,
      })),
  );
}

/** Collect the stylesheets under a directory. */
export function collectDesignStylesheets(directory: string): string[] {
  return ts.sys.readDirectory(directory, ['.css'], undefined, undefined);
}

/**
 * Run every design policy scan over the given roots: the token rules and the layout rules on
 * production `.ts`/`.tsx`, and the stylesheet rules on `.css`.
 *
 * @param absoluteRoots - Directories to walk.
 * @returns Every violation from all three scans. The policy test and the ledger writer both call
 * this, so the number in `design-token-debt.json` is always the number the gate compares against.
 */
export function scanDesignPolicyRoots(absoluteRoots: readonly string[]): DesignTokenViolation[] {
  return absoluteRoots.flatMap((root) => [
    ...collectDesignSourceFiles(root).flatMap((file) => {
      const sourceText = readFileSync(file, 'utf8');
      return [...scanDesignTokens(file, sourceText), ...scanDesignLayout(file, sourceText)];
    }),
    ...collectDesignStylesheets(root).flatMap((file) =>
      scanDesignStylesheet(file, readFileSync(file, 'utf8')),
    ),
  ]);
}

/** One `property: value` declaration, with the line it starts on. */
interface CssDeclaration {
  readonly property: string;
  readonly value: string;
  readonly line: number;
  readonly column: number;
}

/**
 * Split a stylesheet into its declarations.
 *
 * @remarks
 * Deliberately not a CSS parser. Comments are blanked first, keeping every newline so line numbers
 * survive. The text is then cut at every `{`, `}` and `;`. A piece that ends at `;` or `}` and
 * reads `property: value` is a declaration; a piece that ends at `{` is a selector or an at-rule
 * prelude and is skipped, which is what keeps `a:hover`, an id selector that looks like a hex
 * colour, and a media query's `(min-width: 40rem)` from being read as values. The fixture in
 * `design-layout-policy.test.ts` pins each of those cases.
 */
function readCssDeclarations(sourceText: string): CssDeclaration[] {
  const text = sourceText.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
  const declarations: CssDeclaration[] = [];
  let pieceStart = 0;

  for (const delimiter of text.matchAll(/[{};]/g)) {
    const piece = text.slice(pieceStart, delimiter.index);
    const match =
      delimiter[0] === '{' ? null : /^(\s*)(-{0,2}[a-zA-Z][\w-]*)\s*:\s*([\s\S]+?)\s*$/.exec(piece);
    if (match?.[2] && match[3]) {
      const offset = pieceStart + (match[1]?.length ?? 0);
      const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
      declarations.push({
        property: match[2],
        value: match[3],
        line: text.slice(0, offset).split('\n').length,
        column: offset - lineStart + 1,
      });
    }
    pieceStart = delimiter.index + 1;
  }
  return declarations;
}

/** The raw motion values in one declaration: timed durations and delays, curves, and keywords. */
function cssMotionValues({ property, value }: CssDeclaration): string[] {
  const timed = [...value.matchAll(CSS_TIME)]
    .filter((match) => {
      const amount = Number(match[1]);
      return amount !== 0 && match[0] !== '0.01ms';
    })
    .map((match) => match[0]);
  const curves = [...value.matchAll(CSS_CURVE)].map(() => 'cubic-bezier(');
  const keywords = /^(?:transition|animation)/.test(property)
    ? [...value.matchAll(CSS_EASING_KEYWORD)].map((match) => match[0])
    : [];
  return [...timed, ...curves, ...keywords];
}

/** The rule and offending text for every raw value in one declaration. */
function cssDeclarationFindings(
  declaration: CssDeclaration,
): { readonly rule: DesignTokenRule; readonly value: string }[] {
  const { property, value } = declaration;
  const findings: { rule: DesignTokenRule; value: string }[] = [];
  for (const match of value.matchAll(CSS_COLOR)) {
    findings.push({ rule: 'hardcoded-color', value: match[0] });
  }
  for (const motion of cssMotionValues(declaration)) {
    findings.push({ rule: 'raw-motion-value', value: motion });
  }
  if (property === 'z-index' && /^-?\d+$/.test(value) && Math.abs(Number(value)) >= 20) {
    findings.push({ rule: 'untokened-z-layer', value: `z-index: ${value}` });
  }
  if (property === 'font-size' && CSS_LITERAL_FONT_SIZE.test(value)) {
    findings.push({ rule: 'raw-type-utility', value: `font-size: ${value}` });
  }
  return findings;
}
