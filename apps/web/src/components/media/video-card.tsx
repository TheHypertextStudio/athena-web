'use client';

/** A video in the same card as every other kind of media. */
import { type JSX, type ReactNode, useRef, useState } from 'react';

import { FileCard } from './file-card';
import { clock, usePlayback, VideoPlayer } from './media-player';
import { VideoViewer } from './video-viewer';

/** Props for {@link VideoCard}. */
export interface VideoCardProps {
  readonly name: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
  /** Where it plays from. */
  readonly src: string;
  /** Where it downloads from; omitted where a reader is only meant to watch. */
  readonly downloadHref?: string | undefined;
  /** One more icon button after view and download. */
  readonly trailing?: ReactNode;
}

/**
 * The video's header, with the full-size view in the same place as other media, then its player.
 *
 * @remarks
 * The header gives the length, as an audio card does, once the player has read the file.
 */
export function VideoCard(props: VideoCardProps): JSX.Element {
  const { name, fileName, src, downloadHref } = props;
  const media = useRef<HTMLVideoElement>(null);
  const player = usePlayback(media);
  const [open, setOpen] = useState(false);
  const { duration } = player.playback;
  const facts = duration > 0 ? ['Video', clock(duration)] : ['Video'];
  return (
    <>
      <FileCard
        name={name}
        fileName={fileName}
        mimeType={props.mimeType}
        byteSize={props.byteSize}
        facts={facts}
        downloadHref={downloadHref}
        trailing={props.trailing}
        onView={() => {
          setOpen(true);
        }}
      >
        <VideoPlayer src={src} label={name} media={media} player={player} />
      </FileCard>
      <VideoViewer
        src={src}
        name={name}
        facts={facts}
        fileName={fileName}
        downloadHref={downloadHref}
        open={open}
        onOpenChange={setOpen}
        inline={media}
      />
    </>
  );
}
