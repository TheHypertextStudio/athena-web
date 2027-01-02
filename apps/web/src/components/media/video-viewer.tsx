'use client';

/** A video over the whole screen. */
import { type JSX, type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

import { PlayerControls, type Player, toggle, usePlayback } from './media-player';
import { MediaViewer } from './media-viewer';

/** Props for {@link VideoViewer}. */
export interface VideoViewerProps {
  readonly src: string;
  readonly name: string;
  readonly facts: readonly string[];
  readonly fileName: string;
  readonly downloadHref?: string | undefined;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The player in the card, which this one carries on from and hands back to. */
  readonly inline: RefObject<HTMLVideoElement | null>;
}

/**
 * The video in the {@link MediaViewer}, over the whole display where the browser allows it.
 *
 * @remarks
 * Its controls stay while it is paused. A click, or a double tap on a touch screen, plays or pauses.
 */
export function VideoViewer(props: VideoViewerProps): JSX.Element {
  const { src, name, open, onOpenChange, inline } = props;
  const media = useRef<HTMLVideoElement>(null);
  const player = usePlayback(media);
  return (
    <MediaViewer
      open={open}
      onOpenChange={onOpenChange}
      name={name}
      facts={props.facts}
      downloadHref={props.downloadHref}
      fileName={props.fileName}
      controls={player.playback.playing ? 'fade' : 'stay'}
      wideTools
      tools={<PlayerControls media={media} playback={player.playback} label={name} />}
      onPress={() => {
        toggle(media.current);
      }}
    >
      <FullScreenVideo
        src={src}
        label={name}
        media={media}
        player={player}
        inline={inline}
        onLeave={() => {
          onOpenChange(false);
        }}
      />
    </MediaViewer>
  );
}

interface FullScreenVideoProps {
  readonly src: string;
  readonly label: string;
  readonly media: RefObject<HTMLVideoElement | null>;
  readonly player: Player;
  readonly inline: RefObject<HTMLVideoElement | null>;
  /** Called when the person leaves the full display with the browser's own key or gesture. */
  readonly onLeave: () => void;
}

/** The video itself, mounted only while the view is open. */
function FullScreenVideo(props: FullScreenVideoProps): JSX.Element {
  const { media, inline } = props;
  useLayoutEffect(() => {
    const large = media.current;
    const small = inline.current;
    if (!large || !small) return undefined;
    carryOn(small, large);
    return () => {
      carryOn(large, small);
    };
  }, [media, inline]);
  useFullDisplay(props.onLeave);
  return (
    <video
      ref={props.player.attach}
      playsInline
      preload="auto"
      src={props.src}
      aria-label={props.label}
      className="size-full object-contain"
    />
  );
}

/** Move playback from one player to the other, at the same moment and the same volume. */
function carryOn(from: HTMLVideoElement, to: HTMLVideoElement): void {
  const playing = !from.paused;
  to.currentTime = from.currentTime;
  to.muted = from.muted;
  from.pause();
  if (playing) void to.play();
}

/**
 * Hide the browser's own bars while mounted, where the browser can. Safari on iPhone cannot, and the
 * video still fills the page there.
 */
function useFullDisplay(onLeave: () => void): void {
  const leave = useRef(onLeave);
  useEffect(() => {
    leave.current = onLeave;
  });
  useEffect(() => {
    const page = document.documentElement;
    if (!('requestFullscreen' in page) || document.fullscreenElement) return undefined;
    let entered = false;
    const changed = (): void => {
      if (document.fullscreenElement) entered = true;
      else if (entered) leave.current();
    };
    document.addEventListener('fullscreenchange', changed);
    // A refusal changes nothing: the video already fills the page.
    void page.requestFullscreen().catch(() => undefined);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      if (document.fullscreenElement === page) void document.exitFullscreen();
    };
  }, []);
}
