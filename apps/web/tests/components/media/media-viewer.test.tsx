import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PictureCard } from '@/components/media/picture-card';
import { VideoCard } from '@/components/media/video-card';

/** Press the media the way a finger does, which a mouse click is told apart from. */
function tap(target: Element): void {
  fireEvent.pointerDown(target, { pointerType: 'touch' });
  fireEvent.click(target);
}

function pass(milliseconds: number): void {
  act(() => {
    vi.advanceTimersByTime(milliseconds);
  });
}

function controls(): HTMLElement {
  return screen.getByRole('toolbar', { name: 'Viewer controls' });
}

/** The bar that fades, which is what holds the toolbar. */
function bar(): HTMLElement {
  const holder = controls().parentElement;
  if (!holder) throw new Error('Expected the toolbar to sit in a bar.');
  return holder;
}

function openPicture(): HTMLElement {
  render(<PictureCard src="/v1/orgs/o1/images/i1" alt="Sample chart" />);
  fireEvent.click(screen.getByRole('button', { name: 'View Sample chart full size' }));
  return within(screen.getByRole('dialog', { name: 'Sample chart' })).getByRole('img');
}

describe('full-size viewer controls', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('fade after a moment and come back when the mouse moves', () => {
    const picture = openPicture();
    expect(bar()).not.toHaveClass('opacity-0');
    pass(4000);
    expect(bar()).toHaveClass('opacity-0');
    fireEvent.pointerMove(picture, { pointerType: 'mouse' });
    expect(bar()).not.toHaveClass('opacity-0');
  });

  it('hide and show with a tap, and stay reachable while hidden', () => {
    const picture = openPicture();
    tap(picture);
    expect(bar()).toHaveClass('opacity-0');
    expect(within(controls()).getByRole('button', { name: 'Zoom in' })).toBeInTheDocument();
    pass(1000);
    tap(picture);
    expect(bar()).not.toHaveClass('opacity-0');
  });

  it('stay while a video is paused', () => {
    render(
      <VideoCard
        name="Walkthrough"
        fileName="walkthrough.mp4"
        mimeType="video/mp4"
        byteSize={10}
        src="/v1/orgs/o1/document-media/m1"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'View Walkthrough full size' }));
    pass(60_000);
    expect(bar()).not.toHaveClass('opacity-0');
  });

  it('come back when a playing video stops', () => {
    render(
      <VideoCard
        name="Walkthrough"
        fileName="walkthrough.mp4"
        mimeType="video/mp4"
        byteSize={10}
        src="/v1/orgs/o1/document-media/m1"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'View Walkthrough full size' }));
    const video = screen.getByRole('dialog').querySelector('video');
    if (!video) throw new Error('Expected the viewer to hold a video.');
    Object.defineProperty(video, 'paused', { value: false, configurable: true });
    fireEvent.play(video);
    pass(4000);
    expect(bar()).toHaveClass('opacity-0');
    Object.defineProperty(video, 'paused', { value: true, configurable: true });
    fireEvent.pause(video);
    expect(bar()).not.toHaveClass('opacity-0');
  });

  it('stay while the keyboard is on one of them', () => {
    openPicture();
    const close = screen.getByRole('button', { name: 'Close' });
    act(() => {
      close.focus();
    });
    fireEvent.keyDown(close, { key: 'Tab' });
    pass(4000);
    expect(bar()).not.toHaveClass('opacity-0');
  });
});

describe('video viewer', () => {
  it('carries on from the card and hands the position back', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue();
    const { container } = render(
      <VideoCard
        name="Walkthrough"
        fileName="walkthrough.mp4"
        mimeType="video/mp4"
        byteSize={10}
        src="/v1/orgs/o1/document-media/m1"
      />,
    );
    const inline = container.querySelector('video');
    if (!inline) throw new Error('Expected the card to hold a video.');
    inline.currentTime = 12;
    Object.defineProperty(inline, 'paused', { value: false, configurable: true });

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'View Walkthrough full size' }));
    const dialog = screen.getByRole('dialog', { name: 'Walkthrough' });
    const large = dialog.querySelector('video');
    if (!large) throw new Error('Expected the viewer to hold a video.');
    expect(large.currentTime).toBe(12);
    expect(play.mock.contexts).toContain(large);

    large.currentTime = 20;
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(inline.currentTime).toBe(20);
    vi.restoreAllMocks();
  });
});
