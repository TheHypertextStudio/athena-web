'use client';

/** A video in the same card as every other kind of media. */
import { type JSX, type ReactNode, useRef, useState } from 'react';

import { FileCard } from './file-card';
import { clock, type VideoHandle, VideoPlayer } from './media-player';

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
 * The video's header, with full screen in the same place as other media, then its player.
 *
 * @remarks
 * The header gives the length, as an audio card does, once the player has read the file.
 */
export function VideoCard(props: VideoCardProps): JSX.Element {
  const player = useRef<VideoHandle>(null);
  const [length, setLength] = useState(0);
  return (
    <FileCard
      name={props.name}
      fileName={props.fileName}
      mimeType={props.mimeType}
      byteSize={props.byteSize}
      facts={length > 0 ? `Video · ${clock(length)}` : 'Video'}
      downloadHref={props.downloadHref}
      trailing={props.trailing}
      onView={() => {
        player.current?.fillScreen();
      }}
    >
      <VideoPlayer
        src={props.src}
        label={props.name}
        framed={false}
        handle={player}
        onLength={setLength}
      />
    </FileCard>
  );
}
