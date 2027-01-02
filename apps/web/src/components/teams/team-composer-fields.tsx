'use client';

/**
 * The team composer's own fields: the key beside its name, the Triage choice, and agent guidance.
 *
 * @remarks
 * The key is part of the team's identity, so it sits with the name. Triage is a setting, so it
 * sits with the other properties. Guidance is a document, so it gets a section of its own beside
 * the description. Editing the key marks it as taken over, after which the name stops deriving it
 * (see `teamNamePatch`).
 */
import { FieldError, Input, Switch, Textarea } from '@docket/ui/primitives';
import { type JSX, useId } from 'react';

import type { ComposerSupplementalSection } from '@/components/composer/composer-shell';
import { EntityMetadataItem } from '@/components/views/entity-detail-layout';

/** Props for {@link TeamKeyField}. */
export interface TeamKeyFieldProps {
  readonly value: string;
  /** The singular, vocabulary-skinned team noun, for the field's accessible name. */
  readonly teamNoun: string;
  readonly disabled: boolean;
  /** Why the key was refused, shown at the field. */
  readonly error: string | null;
  readonly onChange: (key: string) => void;
}

/** The short prefix that fronts the team's work, directly under its name. */
export function TeamKeyField({
  value,
  teamNoun,
  disabled,
  error,
  onChange,
}: TeamKeyFieldProps): JSX.Element {
  const fieldId = useId();
  const errorId = useId();

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 py-1">
      <label htmlFor={fieldId} className="text-on-surface-variant text-label-large">
        Key
      </label>
      <Input
        id={fieldId}
        aria-label={`${teamNoun} key`}
        aria-invalid={error === null ? undefined : true}
        aria-describedby={error === null ? undefined : errorId}
        placeholder="ENG"
        value={value}
        maxLength={10}
        disabled={disabled}
        controlSize="sm"
        className="w-28 uppercase"
        onChange={(event) => {
          onChange(event.target.value.toUpperCase());
        }}
      />
      {error === null ? null : <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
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
    <EntityMetadataItem priority={0} className="flex max-w-none items-center gap-2">
      <Switch
        aria-label="Triage queue"
        checked={enabled}
        disabled={disabled}
        onCheckedChange={onChange}
      />
      <span className="text-on-surface text-label-large whitespace-nowrap">Triage queue</span>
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
