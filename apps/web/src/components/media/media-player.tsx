'use client';

/** The video player and the audio card, with Docket's own controls. */
import { Pause, Play, VolumeOff, VolumeOn } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import {
  type JSX,
  type ReactNode,
  type RefCallback,
  type RefObject,
  useCallback,
  useRef,
  useState,
} from 'react';

import { DownloadAction } from './download-action';
import { MediaShell } from './media-row';

/** Props for {@link VideoPlayer}. */
export interface VideoPlayerProps {
  /** Authorized address of the uploaded bytes. */
  readonly src: string;
  /** What the player is called for assistive technology, usually the file name. */
  readonly label: string;
  /** The video element, which the full-size view takes over from. */
  readonly media: RefObject<HTMLVideoElement | null>;
  readonly player: Player;
}

/** A video in its card, with the controls below it so they never cover the picture. */
export function VideoPlayer({ src, label, media, player }: VideoPlayerProps): JSX.Element {
  const { playback, attach } = player;
  return (
    <div className="flex min-w-0 flex-col">
      <video
        ref={attach}
        playsInline
        preload="metadata"
        src={src}
        aria-label={label}
        onClick={() => {
          toggle(media.current);
        }}
        className="bg-scrim max-h-[60dvh] w-full cursor-pointer"
      />
      <div className="flex min-w-0 items-center gap-2 px-0.5 py-1">
        <PlayerControls media={media} playback={playback} label={label} />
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
  const { playback, attach } = usePlayback(media);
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
      <audio ref={attach} preload="metadata" src={src} aria-label={name} />
    </MediaShell>
  );
}

/** What the controls read from the media element. */
export interface Playback {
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

/** What a media element is doing, and the ref that keeps it known. */
export interface Player {
  readonly playback: Playback;
  /** The ref for the element, which also fills the ref given to {@link usePlayback}. */
  readonly attach: RefCallback<HTMLMediaElement>;
}

/** Mirror the element's state, and keep the controls honest however playback changes. */
export function usePlayback(media: RefObject<HTMLMediaElement | null>): Player {
  const [playback, setPlayback] = useState(STOPPED);
  const attach = useCallback(
    (element: HTMLMediaElement | null) => {
      if (!element) return undefined;
      media.current = element;
      const read = (): void => {
        setPlayback(playbackOf(element));
      };
      // A server-rendered player can load its length before anything is listening for it.
      if (element.readyState > 0) read();
      for (const event of PLAYBACK_EVENTS) element.addEventListener(event, read);
      return () => {
        for (const event of PLAYBACK_EVENTS) element.removeEventListener(event, read);
        media.current = null;
      };
    },
    [media],
  );
  return { playback, attach };
}

/** Play what is paused, and pause what plays. */
export function toggle(media: HTMLMediaElement | null): void {
  if (!media) return;
  if (media.paused) void media.play();
  else media.pause();
}

const PLAYBACK_EVENTS = [
  'loadedmetadata',
  'durationchange',
  'timeupdate',
  'play',
  'pause',
  'volumechange',
] as const;

/** Props for {@link PlayerControls}. */
export interface PlayerControlsProps {
  readonly media: RefObject<HTMLMediaElement | null>;
  readonly playback: Playback;
  readonly label: string;
}

/** Play, time, position and sound, for a row that the caller draws. */
export function PlayerControls({ media, playback, label }: PlayerControlsProps): JSX.Element {
  const { playing, muted } = playback;
  return (
    <>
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
    </>
  );
}

function playbackOf(media: HTMLMediaElement): Playback {
  return {
    playing: !media.paused,
    muted: media.muted,
    time: media.currentTime,
    duration: Number.isFinite(media.duration) ? media.duration : 0,
  };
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
function SeekBar({ media, playback, label }: PlayerControlsProps): JSX.Element {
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
        backgroundImage: `linear-gradient(to right, var(--primary) ${String(played)}%, var(--outline-variant) ${String(played)}%)`,
      }}
      className="focus-visible:ring-primary [&::-moz-range-thumb]:bg-primary [&::-webkit-slider-thumb]:bg-primary h-1 min-w-0 flex-1 cursor-pointer appearance-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-offset-2 [&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full"
    />
  );
}
