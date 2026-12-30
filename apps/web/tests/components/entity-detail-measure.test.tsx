import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntityDocument } from '@/components/editor/entity-document';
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

  it('keeps EntityDocument @container on an ancestor of its @4xl contents grid', () => {
    vi.stubGlobal(
      'IntersectionObserver',
      class IntersectionObserverMock {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
        takeRecords = (): IntersectionObserverEntry[] => [];
        readonly root = null;
        readonly rootMargin = '';
        readonly thresholds: readonly number[] = [];
      },
    );
    const { container } = render(
      <EntityDocument
        value={'# Overview\n\nBody text.\n\n# Motivation\n\nMore text.'}
        canEdit={false}
        onSave={() => undefined}
      />,
    );
    const grid = container.querySelector('.\\@4xl\\:grid-cols-\\[minmax\\(0\\,1fr\\)_11rem\\]');
    expect(grid).not.toBeNull();
    expect(grid?.classList.contains('@container')).toBe(false);
    expect(grid?.parentElement?.classList.contains('@container')).toBe(true);
  });
});
