'use client';

/** A video in the same card as every other kind of media. */
import { type JSX, type ReactNode, useRef } from 'react';

import { FileCard } from './file-card';
import { type VideoHandle, VideoPlayer } from './media-player';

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

/** The video's header, with full screen in the same place as other media, then its player. */
export function VideoCard(props: VideoCardProps): JSX.Element {
  const player = useRef<VideoHandle>(null);
  return (
    <FileCard
      name={props.name}
      fileName={props.fileName}
      mimeType={props.mimeType}
      byteSize={props.byteSize}
      downloadHref={props.downloadHref}
      trailing={props.trailing}
      onView={() => {
        player.current?.fillScreen();
      }}
    >
      <VideoPlayer src={props.src} label={props.name} framed={false} handle={player} />
    </FileCard>
  );
}
