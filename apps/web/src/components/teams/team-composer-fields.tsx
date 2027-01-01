'use client';

/**
 * The team composer's own fields: the key beside its name, the Triage choice, and agent guidance.
 *
 * @remarks
 * The key is part of the team's identity, so it shares the name's line. Triage is a setting, so it
 * sits with the other properties. Guidance is a document, so it gets a section of its own beside
 * the description. Editing the key marks it as taken over, after which the name stops deriving it
 * (see `teamNamePatch`).
 */
import { FieldError, Switch, TagInput, Textarea } from '@docket/ui/primitives';
import { type JSX, useId } from 'react';

import type { ComposerSupplementalSection } from '@/components/composer/composer-shell';
import type { ComposerIdentityDetail } from '@/components/composer/composer-shell-regions';
import { EntityMetadataItem } from '@/components/views/entity-detail-layout';

/** Props for {@link useTeamKeyDetail}. */
export interface TeamKeyFieldProps {
  readonly value: string;
  /** The singular, vocabulary-skinned team noun, for the field's accessible name. */
  readonly teamNoun: string;
  readonly disabled: boolean;
  /** Why the key was refused, shown at the field. */
  readonly error: string | null;
  readonly onChange: (key: string) => void;
}

/**
 * The team's key, drawn like the key on a team card: the field goes at the end of the name's line,
 * and a refused key turns it red, with the reason after the summary.
 */
export function useTeamKeyDetail({
  value,
  teamNoun,
  disabled,
  error,
  onChange,
}: TeamKeyFieldProps): ComposerIdentityDetail {
  const errorId = useId();

  return {
    beside: (
      <TagInput
        aria-label={`${teamNoun} key`}
        aria-describedby={error === null ? undefined : errorId}
        invalid={error !== null}
        placeholder="KEY"
        value={value}
        maxLength={10}
        disabled={disabled}
        onChange={(event) => {
          onChange(event.target.value.toUpperCase());
        }}
      />
    ),
    after: error === null ? null : <FieldError id={errorId}>{error}</FieldError>,
  };
}

/** Props for {@link TeamTriageProperty}. */
export interface TeamTriagePropertyProps {
  readonly enabled: boolean;
  readonly disabled: boolean;
  readonly onChange: (enabled: boolean) => void;
}

/** Whether the team takes new work into a Triage queue first. */
export function TeamTriageProperty({
  enabled,
  disabled,
  onChange,
}: TeamTriagePropertyProps): JSX.Element {
  return (
    <EntityMetadataItem priority={0} className="max-w-none">
      <label className="text-on-surface text-label-large inline-flex items-center gap-2 whitespace-nowrap">
        <Switch checked={enabled} disabled={disabled} onCheckedChange={onChange} />
        Triage queue
      </label>
    </EntityMetadataItem>
  );
}

/** The guidance the team's agents follow, as a section beside the description. */
export function teamGuidanceSection(
  value: string,
  onChange: (guidance: string) => void,
): ComposerSupplementalSection {
  return {
    id: 'agent-guidance',
    label: 'Agent guidance',
    accessibleLabel: 'Agent guidance',
    dirty: value.trim().length > 0,
    body: (
      <Textarea
        aria-label="Guidance for agents"
        placeholder="How agents should work in this team…"
        value={value}
        className="min-h-28 flex-1 resize-none"
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    ),
  };
}
