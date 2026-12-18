'use client';

/** Quiet controls for marking and returning to chapters in one conversation. */
import { History, MoreHorizontal } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
} from '@docket/ui/primitives';
import { type JSX, useId, useState } from 'react';

import type { ConversationChapter } from '@/lib/athena/chapters';

/** Commands available on a persisted conversation message. */
export interface ChapterActions {
  readonly chapters: readonly ConversationChapter[];
  readonly openChapterId: string | null;
  readonly pending: boolean;
  readonly canEndAt: (activityId: string) => boolean;
  readonly onStart: (activityId: string, text: string) => void;
  readonly onEnd: (activityId: string) => void;
  readonly onRemove: (chapterId: string) => void;
}

interface ChapterNameFieldProps {
  readonly title: string;
  readonly onChange: (title: string) => void;
}

/** The name a new chapter is saved under, typed inside the marker menu. */
function ChapterNameField({ title, onChange }: ChapterNameFieldProps): JSX.Element {
  const nameId = useId();
  return (
    <label
      htmlFor={nameId}
      className="text-label-medium text-on-surface-variant flex flex-col gap-1 px-2 py-1"
    >
      Name
      <Input
        id={nameId}
        value={title}
        maxLength={80}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onKeyDown={(event) => {
          // Keeps the menu's typeahead from taking the letters typed into the name.
          event.stopPropagation();
        }}
        aria-label="Name this place"
      />
    </label>
  );
}

/** A message's start or end marker, visible on focus and touch as well as hover. */
export function ChapterMarkerMenu({
  activityId,
  text,
  actions,
}: {
  readonly activityId: string;
  readonly text: string;
  readonly actions: ChapterActions;
}): JSX.Element | null {
  const startingHere = actions.chapters.find((chapter) => chapter.startActivityId === activityId);
  const active = actions.chapters.find((chapter) => chapter.id === actions.openChapterId);
  const canFinishHere = active !== undefined && actions.canEndAt(activityId);
  const [title, setTitle] = useState(() => text.replace(/\s+/g, ' ').trim().slice(0, 80));
  if (active && !startingHere && !canFinishHere) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          controlSize="sm"
          iconOnly
          disabled={actions.pending}
          aria-label={startingHere ? `Options for ${startingHere.title}` : 'Save or finish here'}
          className={cn(
            'absolute -top-3 right-0 group-hover:opacity-100 focus-visible:opacity-100',
            startingHere ? 'opacity-60' : 'opacity-0 [@media(hover:none)]:opacity-40',
          )}
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {!active && !startingHere ? <ChapterNameField title={title} onChange={setTitle} /> : null}
        {startingHere ? (
          <DropdownMenuItem
            onSelect={() => {
              actions.onRemove(startingHere.id);
            }}
          >
            Remove {startingHere.title}
          </DropdownMenuItem>
        ) : active && canFinishHere ? (
          <DropdownMenuItem
            onSelect={() => {
              actions.onEnd(activityId);
            }}
          >
            Finish {active.title} here
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem
            disabled={!title.trim()}
            onSelect={() => {
              actions.onStart(activityId, title.trim());
            }}
          >
            Save this place
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One quiet entry point for earlier messages and saved places. */
export function ConversationHistoryMenu({
  chapters,
  onJump,
  hasEarlier,
  collapsed,
  onToggleEarlier,
}: {
  readonly chapters: readonly ConversationChapter[];
  readonly onJump: (activityId: string) => void;
  readonly hasEarlier: boolean;
  readonly collapsed: boolean;
  readonly onToggleEarlier: () => void;
}): JSX.Element | null {
  if (!hasEarlier && chapters.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" controlSize="sm" className="gap-2 self-start">
          <History aria-hidden="true" className="size-4" />
          {hasEarlier ? 'Earlier messages' : 'Saved places'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {hasEarlier ? (
          <DropdownMenuItem onSelect={onToggleEarlier}>
            {collapsed ? 'Show earlier messages' : 'Back to recent messages'}
          </DropdownMenuItem>
        ) : null}
        {hasEarlier && chapters.length > 0 ? <DropdownMenuSeparator /> : null}
        {chapters.map((chapter) => (
          <DropdownMenuItem
            key={chapter.id}
            onSelect={() => {
              onJump(chapter.startActivityId);
            }}
          >
            {chapter.title}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
