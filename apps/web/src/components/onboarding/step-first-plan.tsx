'use client';

/**
 * `onboarding/step-first-plan` — capture one or two starter tasks before landing on Today.
 */
import { Plus, X } from '@docket/ui/icons';
import { Button, Chip, Input, Surface, Text } from '@docket/ui/primitives';
import { type JSX, type SubmitEvent, useState } from 'react';

const STARTER_SUGGESTIONS: readonly string[] = [
  'Outline priorities for this week',
  'Prep for my next meeting',
  'Clear inbox before end of day',
];

/** Props for {@link StepFirstPlan}. */
export interface StepFirstPlanProps {
  /** Starter tasks queued to add to Today's plan. */
  readonly tasks: readonly string[];
  /** Add a task title to Today's starter queue. */
  readonly onAdd: (title: string) => void;
  /** Remove a task from Today's starter queue by index. */
  readonly onRemove: (index: number) => void;
}

/**
 * Final onboarding step letting the user add a task or pick suggestions so Today opens ready.
 */
export function StepFirstPlan({ tasks, onAdd, onRemove }: StepFirstPlanProps): JSX.Element {
  const [draft, setDraft] = useState('');

  function handleSubmit(event: SubmitEvent): void {
    event.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned) return;
    onAdd(cleaned);
    setDraft('');
  }

  return (
    <div className="max-w-lg space-y-4">
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <label htmlFor="starter-task-input" className="sr-only">
          Add a task for today
        </label>
        <Input
          id="starter-task-input"
          type="text"
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
          placeholder="Add a task for today…"
        />
        <Button type="submit" variant="secondary" disabled={!draft.trim()}>
          Add
        </Button>
      </form>

      <div className="flex flex-wrap items-center gap-2">
        {STARTER_SUGGESTIONS.map((suggestion) => {
          const alreadyAdded = tasks.includes(suggestion);
          return (
            <Chip
              key={suggestion}
              variant="assist"
              icon={<Plus />}
              disabled={alreadyAdded}
              onClick={() => {
                if (!alreadyAdded) onAdd(suggestion);
              }}
            >
              {suggestion}
            </Chip>
          );
        })}
      </div>

      {tasks.length > 0 ? (
        <ul className="space-y-2" aria-label="Tasks queued for today">
          {tasks.map((title, index) => (
            <li key={`${title}:${String(index)}`}>
              <Surface
                tone="card"
                shape="medium"
                pad="comfortable"
                className="flex items-center justify-between gap-3"
              >
                <Text as="span" token="body-medium">
                  {title}
                </Text>
                <Button
                  type="button"
                  variant="ghost"
                  iconOnly
                  controlSize="sm"
                  aria-label={`Remove ${title}`}
                  onClick={() => {
                    onRemove(index);
                  }}
                >
                  <X aria-hidden="true" />
                </Button>
              </Surface>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
