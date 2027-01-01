/**
 * What a Docket card's page gives the graph.
 *
 * @remarks
 * Every card is one HTML document with a small script, `window.docket`, that talks to the assistant
 * and builds the parts all cards share. It is written in `apps/api/src/mcp/apps/runtime*.ts`. These
 * types cover only the parts the graph uses.
 */

/** A tool's result, as an assistant passes it on. */
export interface ToolResult {
  readonly isError?: boolean;
  readonly structuredContent?: unknown;
  readonly _meta?: Readonly<Record<string, unknown>>;
}

/** What the assistant's app says about the space a card has. */
export interface HostContext {
  /** The language its person reads, such as `en-US`. */
  readonly locale?: string;
  readonly containerDimensions?: ContainerDimensions;
}

/** A card's heading. */
export interface HeaderOptions {
  readonly kind?: string;
  readonly title: string;
  readonly lede?: string;
  readonly actions?: readonly (Node | null)[];
}

/** One line of a list. */
export interface RowOptions {
  readonly anchor?: Node | null;
  readonly title: string;
  readonly meta?: readonly string[];
  readonly href?: string;
}

/** A titled group of rows. */
export interface SectionOptions {
  readonly label?: string;
  readonly action?: Node | null;
}

/** One choice in a row of tabs. */
export interface TabOption {
  readonly value: string;
  readonly label: string;
}

/** The arguments of {@link CardHost.tabs}, in order. */
export type TabsArguments = [
  options: readonly TabOption[],
  current: string | null,
  onSelect: (value: string) => void,
  label: string,
  segmented?: boolean,
];

/** Extra settings for a button. */
export interface ButtonOptions {
  readonly tonal?: boolean;
  readonly label?: string;
}

/** `window.docket`. */
export interface CardHost {
  readonly fullscreen: boolean;
  readonly hostContext: HostContext;
  readonly result: ToolResult;
  readonly el: (tag: string, className?: string, text?: string) => HTMLElement;
  readonly header: (options: HeaderOptions) => HTMLElement;
  readonly button: (text: string, onClick: () => void, options?: ButtonOptions) => HTMLElement;
  readonly iconOnly: (icon: string, label: string, onClick: () => void) => HTMLElement;
  readonly stateGlyph: (category: string) => HTMLElement | null;
  readonly priorityGlyph: (priority: string) => HTMLElement;
  readonly kindIcon: (kind: string) => HTMLElement | null;
  readonly section: (options: SectionOptions) => CardSection;
  readonly row: (options: RowOptions) => HTMLElement;
  /** Make a row do something inside the card. The hint is the word seen under a pointer. */
  readonly actionRow: (
    node: HTMLElement,
    label: string,
    hint: string,
    onAct: () => void,
  ) => HTMLElement;
  readonly tabs: (...args: TabsArguments) => HTMLElement;
  readonly search: (label: string, value: string, onInput: (value: string) => void) => HTMLElement;
  readonly filterChip: (icon: string, text: string, onClear: () => void) => HTMLElement;
  readonly footer: (actions: readonly (Node | null)[]) => HTMLElement | null;
  /** Empty the card and return the element to draw in. */
  readonly canvas: () => HTMLElement;
  /** Write a date the way the person's language does. */
  readonly label: (value: string) => string;
  readonly call: (tool: string, args: unknown) => Promise<ToolResult>;
  readonly link: (href: string) => unknown;
  readonly notice: (text: string, tone?: 'error') => void;
  /** Tell the assistant what the person is looking at. */
  readonly updateContext: (context: unknown) => Promise<unknown>;
  readonly canDisplay: (mode: 'fullscreen') => boolean;
  readonly requestDisplayMode: (mode: 'fullscreen') => Promise<string>;
}

/** The room the assistant's app gives a card. */
interface ContainerDimensions {
  readonly maxHeight?: number;
}

/** A section of a card and the element its content goes in. */
interface CardSection {
  readonly node: HTMLElement;
  readonly body: HTMLElement;
}
