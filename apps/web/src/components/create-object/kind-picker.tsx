'use client';

import { OptionPicker } from '@docket/ui/components';
import { useVocabulary } from '@docket/ui/hooks';
import { ChevronDown, ChevronRight } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

import type { ComposerDraftControls } from '@/components/composer/use-composer-draft-persistence';
import { EntityMetadataItem } from '@/components/views/entity-detail-layout';

import type { ComposerText } from './composer-text';
import { useCreationContext } from './creation-context';
import { useCreateObject } from './create-object-provider';
import { WORK_KIND_ICON, WORK_KINDS, type WorkKind } from './work-kind';

/** Props for {@link KindPicker}. */
export interface KindPickerProps {
  /** The text to carry into the composer for the chosen kind. */
  readonly text: ComposerText;
  /** Whether the draft holds typed work, such as milestones, that no other kind can take. */
  readonly hasKindOnlyWork: boolean;
  /** The saved-draft controls of the composer being left. */
  readonly drafts: ComposerDraftControls | undefined;
  /** Lock the kind while the composer is submitting or finished. */
  readonly disabled: boolean;
}

/**
 * Choose which kind of work the open composer creates.
 *
 * @remarks
 * Renders nothing unless the launcher made the request switchable. A launcher that asked for one
 * particular kind, such as "add a task to this project", has follow-up work only that kind can
 * satisfy.
 */
export function KindPicker(props: KindPickerProps): JSX.Element | null {
  const { request } = useCreateObject();
  if (request === null || request.kind === 'team' || !request.kindSwitchable) return null;
  return <KindPickerControl {...props} kind={request.kind} />;
}

interface KindPickerControlProps extends KindPickerProps {
  readonly kind: WorkKind;
}

/** The picker itself, once the open request is known to allow it. */
function KindPickerControl({
  kind,
  text,
  hasKindOnlyWork,
  drafts,
  disabled,
}: KindPickerControlProps): JSX.Element {
  const { permissions } = useCreationContext();
  const { switchKind } = useCreateObject();
  const nouns: Readonly<Record<WorkKind, string>> = {
    task: useVocabulary('task'),
    project: useVocabulary('project'),
    initiative: useVocabulary('initiative'),
    program: useVocabulary('program'),
  };

  const KindIcon = WORK_KIND_ICON[kind];

  const choose = (next: WorkKind | null): void => {
    if (next === null || next === kind) return;
    // The text moves to the next composer, which saves it as its own draft, so the draft left
    // behind is a duplicate. Keep it only when it holds something the next kind has no field for.
    const losesWork = hasKindOnlyWork || (next === 'task' && text.summary.trim().length > 0);
    void (losesWork ? drafts?.onKeep() : drafts?.onDiscard());
    switchKind(next, text);
  };

  return (
    <EntityMetadataItem priority={0} className="flex max-w-none gap-2">
      <OptionPicker<WorkKind>
        ariaLabel="Kind of work"
        placeholder="Kind of work"
        searchable={false}
        value={kind}
        onChange={choose}
        disabled={disabled}
        trigger={
          <Button
            type="button"
            variant="ghost"
            controlSize="sm"
            disabled={disabled}
            aria-label={`Kind of work: ${nouns[kind]}`}
          >
            <KindIcon aria-hidden="true" />
            {nouns[kind]}
            <ChevronDown aria-hidden="true" />
          </Button>
        }
        options={WORK_KINDS.filter(
          (option) => option === kind || option !== 'program' || permissions.canManage,
        ).map((option) => {
          const Icon = WORK_KIND_ICON[option];
          return {
            value: option,
            label: nouns[option],
            icon: <Icon aria-hidden="true" className="text-on-surface-variant size-4 shrink-0" />,
          };
        })}
      />
      <ChevronRight aria-hidden className="text-on-surface-variant size-4 shrink-0" />
    </EntityMetadataItem>
  );
}
