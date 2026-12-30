import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ENTITY_DETAIL_ASIDE_MIN_WIDTH,
  EntityDetailLayout,
} from '@/components/views/entity-detail-layout';

let paneWidth = ENTITY_DETAIL_ASIDE_MIN_WIDTH;
let callbacks = new Set<ResizeObserverCallback>();

beforeEach(() => {
  paneWidth = 700;
  callbacks = new Set();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    width: paneWidth,
    height: 600,
    top: 0,
    left: 0,
    right: paneWidth,
    bottom: 600,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class ResizeObserverMock {
      readonly callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element): void {
        if (target.hasAttribute('data-detail-panel-scroll')) callbacks.add(this.callback);
      }
      unobserve = vi.fn();
      disconnect(): void {
        callbacks.delete(this.callback);
      }
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('EntityDetailLayout contentMeasure', () => {
  it('sets data-page-measure from contentMeasure and docked aside state', () => {
    const { container, rerender } = render(
      <EntityDetailLayout
        icon={<span>icon</span>}
        title="Launch"
        tabs={<div>tabs</div>}
        aside={<div>secondary properties</div>}
      >
        <div>body</div>
      </EntityDetailLayout>,
    );
    expect(container.querySelector('[data-detail-panel-scroll]')).toHaveAttribute(
      'data-page-measure',
      'reading',
    );

    paneWidth = 1000;
    act(() => {
      for (const cb of callbacks) {
        cb([{ contentRect: { width: 1000 } } as ResizeObserverEntry], {} as ResizeObserver);
      }
    });
    expect(container.querySelector('[data-detail-panel-scroll]')).toHaveAttribute(
      'data-page-measure',
      'reading-with-aside',
    );
    expect(screen.getByRole('complementary')).toBeInTheDocument();

    rerender(
      <EntityDetailLayout
        contentMeasure="wide"
        icon={<span>icon</span>}
        title="Launch"
        tabs={<div>tabs</div>}
        aside={<div>secondary properties</div>}
      >
        <div>body</div>
      </EntityDetailLayout>,
    );
    expect(container.querySelector('[data-detail-panel-scroll]')).toHaveAttribute(
      'data-page-measure',
      'wide',
    );
  });
});
