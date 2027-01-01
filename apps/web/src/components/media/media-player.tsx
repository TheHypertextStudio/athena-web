'use client';

/** The video player and the audio card, with Docket's own controls. */
import { Maximize, Pause, Play, VolumeOff, VolumeOn } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import {
  type JSX,
  type ReactNode,
  type Ref,
  type RefObject,
  type SyntheticEvent,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';

import { DownloadAction } from './download-action';
import { MediaShell } from './media-row';

/** Props for {@link VideoPlayer}. */
export interface MediaPlayerProps {
  /** Authorized address of the uploaded bytes. */
  readonly src: string;
  /** What the player is called for assistive technology, usually the file name. */
  readonly label: string;
  /** Whether the player draws its own container. */
  readonly framed?: boolean | undefined;
  /**
   * Lets a card around a {@link VideoPlayer} offer full screen in its header. The player then leaves
   * that button out of its own controls.
   */
  readonly handle?: Ref<VideoHandle> | undefined;
  /** Told the length in seconds once a {@link VideoPlayer} has read it. */
  readonly onLength?: ((seconds: number) => void) | undefined;
}

/** What a card can ask of the video inside it. */
export interface VideoHandle {
  readonly fillScreen: () => void;
}

/** One tonal container around a picture and the controls that belong to it. */
const BOX = 'bg-surface-container-low border-outline-variant overflow-hidden rounded-lg border';

/**
 * A video with its controls below it, so they never cover the picture.
 *
 * @remarks
 * `framed` puts both in one container. A player inside a file's row is not framed, because the row
 * is already the container.
 */
export function VideoPlayer(props: MediaPlayerProps): JSX.Element {
  const { src, label, framed = true, handle, onLength } = props;
  const frame = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLVideoElement>(null);
  const { playback, read } = usePlayback(media);
  const { duration } = playback;
  useEffect(() => {
    if (duration > 0) onLength?.(duration);
  }, [duration, onLength]);
  const fill = (): void => {
    fillScreen(frame.current, media.current);
  };
  useImperativeHandle(handle, () => ({ fillScreen: fill }));
  return (
    <div
      ref={frame}
      className={cn(
        'fullscreen:bg-surface fullscreen:justify-center fullscreen:p-4 flex min-w-0 flex-col',
        framed && BOX,
      )}
    >
      <video
        ref={media}
        playsInline
        preload="metadata"
        src={src}
        aria-label={label}
        onClick={() => {
          toggle(media.current);
        }}
        className="bg-surface-container-highest max-h-[60dvh] w-full cursor-pointer"
        onLoadedMetadata={read}
        onDurationChange={read}
        onTimeUpdate={read}
        onPlay={read}
        onPause={read}
        onVolumeChange={read}
      />
      <div className="px-2 py-1">
        <PlayerBar
          media={media}
          playback={playback}
          label={label}
          onFullscreen={handle ? undefined : fill}
        />
      </div>
    </div>
  );
}

/** Props for {@link AudioCard}. */
export interface AudioCardProps {
  /** Authorized address of the uploaded bytes. */
  readonly src: string;
  /** What the recording is called on screen. */
  readonly name: string;
  /** What it is saved as. */
  readonly fileName: string;
  /** Where it downloads from; omitted where a reader is only meant to listen. */
  readonly downloadHref?: string | undefined;
  /** One more icon button after download. */
  readonly trailing?: ReactNode;
}

/**
 * An audio file as one compact card: play, then the name over the position, then download.
 *
 * @remarks
 * The play button stands where other cards show a type icon, and the length stands in for the size.
 */
export function AudioCard(props: AudioCardProps): JSX.Element {
  const { src, name, fileName, downloadHref } = props;
  const media = useRef<HTMLAudioElement>(null);
  const { playback, read } = usePlayback(media);
  return (
    <MediaShell>
      <div className="flex min-w-0 items-center gap-2.5">
        <Button
          type="button"
          variant="secondary"
          controlSize="sm"
          iconOnly
          className="rounded-full"
          aria-label={playback.playing ? `Pause ${name}` : `Play ${name}`}
          onClick={() => {
            toggle(media.current);
          }}
        >
          <PlayGlyph playing={playback.playing} />
        </Button>
        <div className="min-w-0 flex-1">
          <span className="text-on-surface text-title-small block wrap-anywhere">{name}</span>
          <div className="flex min-w-0 items-center gap-2">
            <Clock playback={playback} />
            <SeekBar media={media} playback={playback} label={name} />
          </div>
        </div>
        {downloadHref ? (
          <DownloadAction name={name} fileName={fileName} href={downloadHref} />
        ) : null}
        {props.trailing}
      </div>
      <audio
        ref={media}
        preload="metadata"
        src={src}
        aria-label={name}
        onLoadedMetadata={read}
        onDurationChange={read}
        onTimeUpdate={read}
        onPlay={read}
        onPause={read}
        onVolumeChange={read}
      />
    </MediaShell>
  );
}

/** What the controls read from the media element. */
interface Playback {
  readonly playing: boolean;
  readonly muted: boolean;
  readonly time: number;
  /** Zero until the file reports a length. */
  readonly duration: number;
}

const STOPPED: Playback = { playing: false, muted: false, time: 0, duration: 0 };

/** `1:05` for 65 seconds. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(whole / 60))}:${String(whole % 60).padStart(2, '0')}`;
}

/** Mirror the element's state, and keep the controls honest however playback changes. */
function usePlayback(media: RefObject<HTMLMediaElement | null>): {
  readonly playback: Playback;
  readonly read: (event: SyntheticEvent<HTMLMediaElement>) => void;
} {
  const [playback, setPlayback] = useState(STOPPED);
  // A server-rendered player can load its length before React is listening for it.
  useEffect(() => {
    const element = media.current;
    if (element && element.readyState > 0) setPlayback(playbackOf(element));
  }, [media]);
  const read = (event: SyntheticEvent<HTMLMediaElement>): void => {
    setPlayback(playbackOf(event.currentTarget));
  };
  return { playback, read };
}

function playbackOf(media: HTMLMediaElement): Playback {
  return {
    playing: !media.paused,
    muted: media.muted,
    time: media.currentTime,
    duration: Number.isFinite(media.duration) ? media.duration : 0,
  };
}

function toggle(media: HTMLMediaElement | null): void {
  if (!media) return;
  if (media.paused) void media.play();
  else media.pause();
}

interface PlayerBarProps {
  readonly media: RefObject<HTMLMediaElement | null>;
  readonly playback: Playback;
  readonly label: string;
  readonly onFullscreen?: (() => void) | undefined;
}

function PlayerBar({ media, playback, label, onFullscreen }: PlayerBarProps): JSX.Element {
  const { playing, muted } = playback;
  return (
    // Pulled out by the buttons' own padding, so their glyphs sit on the column's edges.
    <div className="-mx-1.5 flex min-w-0 items-center gap-2">
      <Button
        type="button"
        variant="ghost"
        controlSize="sm"
        iconOnly
        aria-label={playing ? `Pause ${label}` : `Play ${label}`}
        onClick={() => {
          toggle(media.current);
        }}
      >
        <PlayGlyph playing={playing} />
      </Button>
      <Clock playback={playback} />
      <SeekBar media={media} playback={playback} label={label} />
      <Button
        type="button"
        variant="ghost"
        controlSize="sm"
        iconOnly
        aria-label={muted ? `Unmute ${label}` : `Mute ${label}`}
        onClick={() => {
          if (media.current) media.current.muted = !media.current.muted;
        }}
      >
        {muted ? (
          <VolumeOff aria-hidden className="size-5" />
        ) : (
          <VolumeOn aria-hidden className="size-5" />
        )}
      </Button>
      {onFullscreen ? (
        <Button
          type="button"
          variant="ghost"
          controlSize="sm"
          iconOnly
          aria-label={`Play ${label} full screen`}
          onClick={onFullscreen}
        >
          <Maximize aria-hidden className="size-5" />
        </Button>
      ) : null}
    </div>
  );
}

interface PlayGlyphProps {
  readonly playing: boolean;
}

function PlayGlyph({ playing }: PlayGlyphProps): JSX.Element {
  const Glyph = playing ? Pause : Play;
  return <Glyph aria-hidden className="size-5" />;
}

interface ClockProps {
  readonly playback: Playback;
}

/** "0:12 / 1:30". */
function Clock({ playback }: ClockProps): JSX.Element {
  return (
    <span className="text-on-surface-variant text-label-medium shrink-0 tabular-nums">
      {clock(playback.time)} / {clock(playback.duration)}
    </span>
  );
}

/** The position, filled up to where playback is, which can be dragged. */
function SeekBar({ media, playback, label }: Omit<PlayerBarProps, 'onFullscreen'>): JSX.Element {
  const { time, duration } = playback;
  const played = duration > 0 ? (time / duration) * 100 : 0;
  return (
    <input
      type="range"
      aria-label={`Position in ${label}`}
      aria-valuetext={`${clock(time)} of ${clock(duration)}`}
      min={0}
      max={duration || 1}
      step="any"
      value={time}
      disabled={duration === 0}
      onChange={(event) => {
        if (media.current) media.current.currentTime = Number(event.target.value);
      }}
      style={{
        backgroundImage: `linear-gradient(to right, var(--color-primary) ${String(played)}%, var(--color-outline-variant) ${String(played)}%)`,
      }}
      className="focus-visible:ring-primary [&::-moz-range-thumb]:bg-primary [&::-webkit-slider-thumb]:bg-primary h-1 min-w-0 flex-1 cursor-pointer appearance-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-offset-2 [&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full"
    />
  );
}

/** A video element with the one full-screen call Safari on iPhone offers. */
interface IosVideo extends HTMLVideoElement {
  readonly webkitEnterFullscreen?: () => void;
}

/** Fill the screen with the player, controls included where the browser allows it. */
function fillScreen(frame: HTMLElement | null, video: IosVideo | null): void {
  if (frame && 'requestFullscreen' in frame) {
    void frame.requestFullscreen();
    return;
  }
  // Safari on iPhone can only put the video itself on the full screen.
  video?.webkitEnterFullscreen?.();
}
