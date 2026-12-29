'use client';

/** Slash commands for inserting uploaded video, audio, downloadable files, and Mermaid diagrams. */
import { Code, FileGeneric, FileVideo, Mic } from '@docket/ui/icons';
import type { Editor } from '@tiptap/core';
import type { RefObject } from 'react';

import type { SlashCommand } from './slash-commands';

/** Options passed to {@link createMediaSlashCommands}. */
export interface MediaSlashCommandOptions {
  readonly mediaInputRef: RefObject<HTMLInputElement | null>;
  readonly mediaAcceptRef: RefObject<string>;
  readonly mediaPositionRef: RefObject<number | undefined>;
}

interface SlashRange {
  readonly from: number;
  readonly to: number;
}

const STARTER_MERMAID = 'flowchart LR\n  A[Start] --> B[Review]\n  B --> C[Ship]';

/** Build the four built-in non-image media and diagram slash commands. */
export function createMediaSlashCommands(
  options: MediaSlashCommandOptions,
): readonly SlashCommand[] {
  return [
    {
      id: 'video',
      label: 'Video',
      hint: 'Upload an MP4, WebM, or OGG clip',
      keywords: ['movie', 'clip', 'recording', 'mp4', 'webm'],
      icon: FileVideo,
      run: (instance, range) => {
        openMediaPicker(instance, range, 'video/mp4,video/webm,video/ogg', options);
      },
    },
    {
      id: 'audio',
      label: 'Audio',
      hint: 'Upload an MP3, WAV, or OGG recording',
      keywords: ['voice', 'sound', 'recording', 'mp3', 'wav'],
      icon: Mic,
      run: (instance, range) => {
        openMediaPicker(
          instance,
          range,
          'audio/mpeg,audio/mp4,audio/ogg,audio/wav,audio/webm',
          options,
        );
      },
    },
    {
      id: 'file',
      label: 'File',
      hint: 'Insert a downloadable file card',
      keywords: ['attachment', 'pdf', 'document', 'spreadsheet', 'deck', 'zip'],
      icon: FileGeneric,
      run: (instance, range) => {
        openMediaPicker(instance, range, '', options);
      },
    },
    {
      id: 'diagram',
      label: 'Diagram',
      hint: 'Insert a Mermaid flowchart or diagram',
      keywords: ['mermaid', 'flowchart', 'sequence', 'architecture', 'chart'],
      icon: Code,
      run: (instance, range) => {
        instance
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({
            type: 'codeBlock',
            attrs: { language: 'mermaid' },
            content: [{ type: 'text', text: STARTER_MERMAID }],
          })
          .run();
      },
    },
  ];
}

function openMediaPicker(
  instance: Editor,
  range: SlashRange,
  accept: string,
  options: MediaSlashCommandOptions,
): void {
  instance.chain().focus().deleteRange(range).run();
  options.mediaPositionRef.current = instance.state.selection.from;
  options.mediaAcceptRef.current = accept;
  const input = options.mediaInputRef.current;
  if (!input) return;
  input.accept = accept;
  input.click();
}
