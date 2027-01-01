'use client';

/** A scrolling part of the graph's details that fades out where more of it is hidden. */
import { cn } from '@docket/ui/lib/utils';
import { type JSX, type ReactNode, useEffect, useState } from 'react';

/** Props for {@link ScrollFade}. */
export interface ScrollFadeProps {
  readonly axis: 'x' | 'y';
  readonly className?: string;
  readonly children: ReactNode;
}

/** How far the fade reaches into the content, in pixels. */
const FADE = 24;

/** Scroll along one axis, and fade each end that hides something. Nothing fades when it all fits. */
export function ScrollFade({ axis, className, children }: ScrollFadeProps): JSX.Element {
  const [outer, setOuter] = useState<HTMLElement | null>(null);
  const [inner, setInner] = useState<HTMLElement | null>(null);
  const [[start, end], setHidden] = useState<readonly [number, number]>([0, 0]);
  useEffect(() => {
    if (outer === null || inner === null) return undefined;
    const measure = (): void => {
      const next = hiddenPast(outer, axis);
      setHidden((now) => (now[0] === next[0] && now[1] === next[1] ? now : next));
    };
    measure();
    outer.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(outer);
    observer?.observe(inner);
    return () => {
      outer.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, [axis, inner, outer]);
  const side = axis === 'x' ? 'right' : 'bottom';
  const mask = `linear-gradient(to ${side}, transparent, black ${String(start)}px, black calc(100% - ${String(end)}px), transparent)`;
  return (
    <div
      ref={setOuter}
      className={cn(axis === 'x' ? 'scrollbar-none overflow-x-auto' : 'overflow-y-auto', className)}
      style={start + end === 0 ? undefined : { maskImage: mask }}
    >
      <div ref={setInner} className={axis === 'x' ? 'w-max' : undefined}>
        {children}
      </div>
    </div>
  );
}

/** Pixels hidden past each end of a scrolling element, up to {@link FADE}. */
function hiddenPast(node: HTMLElement, axis: 'x' | 'y'): readonly [number, number] {
  const [at, all, shown] =
    axis === 'x'
      ? [node.scrollLeft, node.scrollWidth, node.clientWidth]
      : [node.scrollTop, node.scrollHeight, node.clientHeight];
  return [Math.min(FADE, Math.max(0, at)), Math.min(FADE, Math.max(0, all - shown - at))];
}
