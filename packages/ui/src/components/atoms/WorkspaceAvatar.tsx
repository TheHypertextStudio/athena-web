'use client';

/**
 * `@docket/ui` — the workspace avatar atom.
 *
 * @remarks
 * A rounded square marked with the workspace's own accent, holding its picture or its initials. The
 * square is what separates a workspace from a person, whose avatar is a circle.
 */
import * as React from 'react';

import { avatarInitials } from '../../lib/avatar-initials';
import { getOrgAccent } from '../../lib/org-accent';
import { cn } from '../../lib/utils';
import { Avatar, AvatarFallback, AvatarImage } from '../../primitives';

/** Box and initials together, so the initials always suit the box. */
const WORKSPACE_AVATAR_SIZE = {
  small: {
    box: 'size-6 rounded-md',
    initials: 'text-label-small-emphasized bg-(--workspace-accent) text-white',
  },
  medium: {
    box: 'size-8 rounded-md',
    initials: 'text-label-small-emphasized bg-(--workspace-accent) text-white',
  },
  // A thin ring disappears at this size, so the accent fills the box instead.
  large: {
    box: 'size-16 rounded-xl',
    initials: 'text-title-large bg-(--workspace-accent) text-white',
  },
} as const;

/** Props for {@link WorkspaceAvatar}. */
export interface WorkspaceAvatarProps {
  /** The organization id, which decides the accent. */
  readonly id: string;
  /** The workspace name; used for the initials. */
  readonly name: string;
  /** Optional picture URL. */
  readonly avatarUrl?: string | null | undefined;
  /** `small` in rows, `medium` alone in a rail, `large` as a heading. Defaults to `small`. */
  readonly size?: keyof typeof WORKSPACE_AVATAR_SIZE | undefined;
  /** Extra classes merged onto the box. */
  readonly className?: string | undefined;
}

/** A workspace's picture or initials. Decorative: the name always appears beside it. */
export function WorkspaceAvatar({
  id,
  name,
  avatarUrl,
  size = 'small',
  className,
}: WorkspaceAvatarProps): React.JSX.Element {
  const { box, initials } = WORKSPACE_AVATAR_SIZE[size];
  return (
    <Avatar
      data-slot="workspace-avatar"
      className={cn(box, className)}
      style={{ '--workspace-accent': getOrgAccent(id) } as React.CSSProperties}
    >
      {avatarUrl ? <AvatarImage src={avatarUrl} alt="" /> : null}
      <AvatarFallback className={cn(initials, 'rounded-none')}>
        {avatarInitials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
