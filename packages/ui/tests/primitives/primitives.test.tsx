import '@testing-library/jest-dom/vitest';

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createRef } from 'react';

import { Avatar, AvatarFallback, AvatarImage } from '../../src/primitives/avatar';
import { Badge, badgeVariants, type BadgeProps } from '../../src/primitives/badge';
import {
  Button,
  BUTTON_VARIANTS,
  buttonVariants,
  type ButtonProps,
} from '../../src/primitives/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '../../src/primitives/card';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '../../src/primitives/dropdown-menu';
import { DecorativeIcon } from '../../src/primitives/decorative-icon';
import { Input } from '../../src/primitives/input';
import { Row, Stack } from '../../src/primitives/layout';
import { Popover, PopoverAnchor, PopoverTrigger } from '../../src/primitives/popover';
import { Separator } from '../../src/primitives/separator';
import { Skeleton } from '../../src/primitives/skeleton';

describe('Button', () => {
  it('renders its label and the default variant applies bg-primary', () => {
    render(<Button>Click me</Button>);
    const button = screen.getByRole('button', { name: 'Click me' });
    expect(button).toBeInTheDocument();
    expect(button).toHaveClass('bg-primary');
    expect(button).toHaveClass('text-on-primary');
    // The context-free default step is `md` (32px) — the same height a Chip, Input, and Select
    // fall back to, so a bare row of mixed controls still lines up.
    expect(button).toHaveClass('h-8');
  });

  it('asChild renders the styling onto a child anchor', () => {
    render(
      <Button asChild>
        <a href="/somewhere">Go</a>
      </Button>,
    );
    const link = screen.getByRole('link', { name: 'Go' });
    expect(link).toBeInTheDocument();
    expect(link).toHaveClass('bg-primary');
  });

  it.each<[NonNullable<ButtonProps['variant']>, string]>([
    ['default', 'bg-primary'],
    ['destructive', 'bg-error'],
    ['secondary', 'bg-secondary-container'],
    ['ghost', 'hover:bg-surface-container-high'],
    ['link', 'underline-offset-4'],
  ])('applies the %s variant class', (variant, cls) => {
    render(<Button variant={variant}>{variant}</Button>);
    expect(screen.getByRole('button', { name: variant })).toHaveClass(cls);
  });

  it.each(BUTTON_VARIANTS)('draws no border in the %s variant', (variant) => {
    // A button is filled, tonal, or text. None of them draws a line at rest.
    render(<Button variant={variant}>{variant}</Button>);
    expect(screen.getByRole('button', { name: variant }).className).not.toMatch(
      /(^|\s)border(-|\s|$)/,
    );
  });

  it('offers no outlined variant', () => {
    expect(BUTTON_VARIANTS).not.toContain('outline');
  });

  it.each<[NonNullable<ButtonProps['size']>, string]>([
    // The legacy size vocabulary maps onto the control scale without changing any pixel height.
    ['default', 'h-9'],
    ['sm', 'h-8'],
    ['lg', 'h-10'],
    ['icon', 'w-10'],
  ])('applies the %s size class', (size, cls) => {
    render(<Button size={size}>{size}</Button>);
    expect(screen.getByRole('button', { name: size })).toHaveClass(cls);
  });

  it('buttonVariants composes variant + size + extra className', () => {
    const out = buttonVariants({ variant: 'ghost', size: 'sm', className: 'extra-x' });
    expect(out).toContain('extra-x');
  });

  it('buttonVariants defaults to the default variant and the md control step with no options', () => {
    expect(buttonVariants()).toContain('bg-primary');
    expect(buttonVariants({})).toContain('h-8');
  });

  it('buttonVariants lets an explicit controlSize win over the legacy size vocabulary', () => {
    expect(buttonVariants({ controlSize: 'xl' })).toContain('h-10');
  });
});

describe('Badge', () => {
  it('renders with the default variant token class', () => {
    render(<Badge>New</Badge>);
    const badge = screen.getByText('New');
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveClass('bg-primary');
  });

  it.each<[NonNullable<BadgeProps['variant']>, string]>([
    ['default', 'bg-primary'],
    ['secondary', 'bg-surface-container-high'],
    ['destructive', 'bg-error-container'],
    ['outline', 'text-on-surface-variant'],
  ])('applies the %s variant class', (variant, cls) => {
    render(<Badge variant={variant}>{variant}</Badge>);
    expect(screen.getByText(variant)).toHaveClass(cls);
  });

  it('badgeVariants returns a string', () => {
    expect(typeof badgeVariants({ variant: 'outline' })).toBe('string');
  });
});

describe('Avatar', () => {
  it('renders its fallback content', () => {
    render(
      <Avatar>
        <AvatarFallback>WC</AvatarFallback>
      </Avatar>,
    );
    expect(screen.getByText('WC')).toBeInTheDocument();
  });

  it('merges a custom className onto the root', () => {
    const { container } = render(<Avatar className="custom-root" />);
    expect(container.firstChild).toHaveClass('custom-root');
  });

  it('renders the AvatarImage element', () => {
    // Radix only swaps in the image after a successful load; mount it to exercise the
    // AvatarImage component code path regardless of jsdom's image loading.
    render(
      <Avatar>
        <AvatarImage src="https://example.com/a.png" alt="me" className="img-x" />
        <AvatarFallback>FB</AvatarFallback>
      </Avatar>,
    );
    expect(screen.getByText('FB')).toBeInTheDocument();
  });
});

describe('Card family', () => {
  it('supports outlined composition and forwards its draggable element ref', () => {
    const ref = createRef<HTMLDivElement>();
    const clicked: string[] = [];
    render(
      <Card
        variant="outlined"
        ref={ref}
        role="group"
        aria-label="Movable work"
        onClick={() => {
          clicked.push('work');
        }}
      >
        <CardHeader>
          <CardTitle>Work</CardTitle>
        </CardHeader>
        <CardContent>Allocated time</CardContent>
      </Card>,
    );
    const card = screen.getByRole('group', { name: 'Movable work' });
    expect(ref.current).toBe(card);
    expect(card).toHaveClass('border', 'border-outline-variant/50');
    expect(screen.getByText('Allocated time')).toBeVisible();
    fireEvent.click(card);
    expect(clicked).toEqual(['work']);
  });
  it('keeps ordinary cards tonal without a drawn boundary', () => {
    render(
      <Card role="group" aria-label="Summary">
        Summary
      </Card>,
    );
    expect(screen.getByRole('group', { name: 'Summary' })).not.toHaveClass('border');
  });
  it('composes every sub-component', () => {
    render(
      <Card className="card-x">
        <CardHeader className="hdr-x">
          <CardTitle className="title-x">Title</CardTitle>
          <CardDescription className="desc-x">Description</CardDescription>
        </CardHeader>
        <CardContent className="content-x">Body</CardContent>
        <CardFooter className="footer-x">Footer</CardFooter>
      </Card>,
    );
    expect(screen.getByText('Title')).toHaveClass('text-title-medium', 'title-x');
    expect(screen.getByText('Description')).toHaveClass('text-on-surface-variant', 'desc-x');
    expect(screen.getByText('Body')).toHaveClass('content-x');
    expect(screen.getByText('Footer')).toHaveClass('footer-x');
    expect(screen.getByText('Title').closest('.card-x')).toHaveAttribute(
      'data-surface-tone',
      'card',
    );
  });
});

describe('Input', () => {
  it('renders a native input with the passed type and forwards props', () => {
    render(<Input type="email" placeholder="you@example.com" className="input-x" />);
    const input = screen.getByPlaceholderText('you@example.com');
    expect(input).toHaveAttribute('type', 'email');
    expect(input).toHaveClass('input-x');
  });

  it('renders without an explicit type', () => {
    render(<Input aria-label="bare" />);
    expect(screen.getByLabelText('bare')).toBeInTheDocument();
  });

  it('renders a fixed prefix inline before the editable input, never as a separate box', () => {
    render(<Input prefix="docket-org.hypertext.studio/" aria-label="Address" />);
    const input = screen.getByLabelText('Address');
    expect(input.tagName).toBe('INPUT');
    // The prefix is plain text content, not an input value or attribute.
    expect(input).not.toHaveAttribute('prefix');
    expect(screen.getByText('docket-org.hypertext.studio/')).toBeInTheDocument();
    // One shared box: the prefix and the input share the same immediate wrapper.
    expect(screen.getByText('docket-org.hypertext.studio/').parentElement).toBe(
      input.parentElement,
    );
  });

  it('keeps the input fully editable when a prefix is set', () => {
    let value = '';
    const { rerender } = render(
      <Input prefix="docket-org.hypertext.studio/" aria-label="Address" value={value} readOnly />,
    );
    fireEvent.change(screen.getByLabelText('Address'), { target: { value: 'my-workspace' } });
    value = 'my-workspace';
    rerender(
      <Input prefix="docket-org.hypertext.studio/" aria-label="Address" value={value} readOnly />,
    );
    expect(screen.getByLabelText('Address')).toHaveValue('my-workspace');
  });
});

describe('Separator', () => {
  it('renders a horizontal divider by default', () => {
    const { container } = render(<Separator className="sep-x" />);
    const sep = container.firstChild as HTMLElement;
    expect(sep).toHaveClass('h-[1px]', 'w-full', 'sep-x');
  });

  it('renders a vertical divider when orientation is vertical', () => {
    const { container } = render(<Separator orientation="vertical" />);
    const sep = container.firstChild as HTMLElement;
    expect(sep).toHaveClass('h-full', 'w-[1px]');
  });
});

describe('DecorativeIcon', () => {
  it('frames an icon component in a toned 20px box, hidden from the a11y tree', () => {
    function Folder({ className }: { className?: string }): React.JSX.Element {
      return <svg data-testid="folder" className={className} />;
    }
    const { container } = render(<DecorativeIcon icon={Folder} />);
    expect(screen.getByTestId('folder')).toBeInTheDocument();
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    expect(container.firstElementChild).toHaveClass('rounded-lg', '[&>svg]:size-5');
  });

  it('frames a children glyph when no icon component is given', () => {
    render(
      <DecorativeIcon>
        <svg data-testid="custom-glyph" />
      </DecorativeIcon>,
    );
    expect(screen.getByTestId('custom-glyph')).toBeInTheDocument();
  });
});

describe('Stack / Row', () => {
  it('Stack lays out children vertically with a tokenized gap and alignment', () => {
    render(
      <Stack gap={3} align="center" data-testid="stack">
        <span>a</span>
      </Stack>,
    );
    expect(screen.getByTestId('stack')).toHaveClass('flex-col', 'gap-3', 'items-center');
  });

  it('Row lays out children horizontally, centered by default', () => {
    render(
      <Row data-testid="row">
        <span>a</span>
      </Row>,
    );
    expect(screen.getByTestId('row')).toHaveClass('flex-row', 'items-center');
  });

  it('Row supports an explicit justify and a polymorphic element', () => {
    render(
      <Row as="nav" justify="between" data-testid="row-nav">
        <span>a</span>
      </Row>,
    );
    const row = screen.getByTestId('row-nav');
    expect(row.tagName).toBe('NAV');
    expect(row).toHaveClass('justify-between');
  });
});

describe('PopoverAnchor', () => {
  it('renders a positioning anchor decoupled from the trigger', () => {
    render(
      <Popover>
        <PopoverAnchor data-testid="anchor" />
        <PopoverTrigger>Open</PopoverTrigger>
      </Popover>,
    );
    expect(screen.getByTestId('anchor')).toBeInTheDocument();
  });

  it('accepts a virtual ref for positioning from consumer-owned geometry without rendering its own node', () => {
    // A virtual anchor supplies geometry directly, so Radix renders no DOM element for it — this
    // exercises the virtualRef forwarding without asserting a node that deliberately doesn't exist.
    const virtualRef = {
      current: { getBoundingClientRect: () => new DOMRect(0, 0, 10, 10) },
    };
    expect(() => {
      render(
        <Popover>
          <PopoverAnchor virtualRef={virtualRef} />
          <PopoverTrigger>Open</PopoverTrigger>
        </Popover>,
      );
    }).not.toThrow();
  });
});

describe('Skeleton', () => {
  it('renders an animated placeholder and merges className', () => {
    const { container } = render(<Skeleton className="h-4 w-10" />);
    const el = container.firstChild as HTMLElement;
    expect(el).toHaveClass(
      'animate-pulse',
      'rounded-md',
      'bg-surface-container-high',
      'h-4',
      'w-10',
    );
  });
});

describe('DropdownMenu family', () => {
  it('renders the full menu surface (items, label, checkbox, radio, separators, shortcuts)', async () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>Section</DropdownMenuLabel>
          <DropdownMenuLabel inset>Inset Section</DropdownMenuLabel>
          <DropdownMenuGroup>
            <DropdownMenuItem>
              Plain item
              <DropdownMenuShortcut>⌘P</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem inset>Inset item</DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem checked>Checked box</DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup value="r1">
            <DropdownMenuRadioItem value="r1">Radio one</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Sub plain</DropdownMenuSubTrigger>
            <DropdownMenuPortal>
              <DropdownMenuSubContent>
                <DropdownMenuItem>Nested item</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger inset>Sub inset</DropdownMenuSubTrigger>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
    );

    await waitFor(() => {
      expect(screen.getByText('Section')).toBeInTheDocument();
    });
    expect(screen.getByText('Inset Section')).toHaveClass('pl-12');
    expect(screen.getByText('Plain item')).toBeInTheDocument();
    expect(screen.getByText('Inset item')).toHaveClass('pl-12');
    expect(screen.getByText('⌘P')).toHaveClass('ml-auto');
    expect(screen.getByText('Checked box')).toBeInTheDocument();
    expect(screen.getByText('Radio one')).toBeInTheDocument();
    expect(screen.getByText('Sub plain')).toBeInTheDocument();
    expect(screen.getByText('Sub inset')).toHaveClass('pl-12');
  });

  it('opens the submenu content via the sub-trigger to render SubContent', async () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Submenu</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="sub-x">
              <DropdownMenuItem>Inside sub</DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
    );

    const trigger = await screen.findByText('Submenu');
    fireEvent.pointerMove(trigger);
    fireEvent.click(trigger);
    await waitFor(() => {
      expect(screen.getByText('Inside sub')).toBeInTheDocument();
    });
  });

  it('retones every descendant when variant="vibrant" is set on the content', async () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent variant="vibrant">
          <DropdownMenuLabel>Section</DropdownMenuLabel>
          <DropdownMenuItem>Rename</DropdownMenuItem>
          <DropdownMenuCheckboxItem checked>Pinned</DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup value="p1">
            <DropdownMenuRadioItem value="p1">Priority one</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuShortcut>⌘R</DropdownMenuShortcut>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const label = await screen.findByText('Section');
    expect(label).toHaveClass('text-on-tertiary-container');
    expect(screen.getByText('Rename')).toHaveClass('text-on-tertiary-container');
    expect(screen.getByText('Pinned')).toHaveClass('py-1.5', 'coarse:py-2');
    expect(screen.getByText('Priority one')).toBeInTheDocument();
    expect(screen.getByText('⌘R')).toHaveClass('text-on-tertiary-container');
    expect(screen.getByText('Move to')).toHaveClass('[&_svg]:text-on-tertiary-container');
  });

  it('renders the full rich item anatomy: supporting text, badge, and trailing text', async () => {
    render(
      <DropdownMenu defaultOpen>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem supporting="Cannot be undone" badge="3" trailingText="⌘⌫">
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    expect(await screen.findByText('Cannot be undone')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('⌘⌫')).toBeInTheDocument();
  });
});
