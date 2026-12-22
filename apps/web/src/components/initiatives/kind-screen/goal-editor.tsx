'use client';

/** The form that records an Initiative's goal amount, opened from the amount itself. */
import type { WorkGoal, WorkMeasure } from '@docket/work/work-screen-contract';
import {
  Button,
  Field,
  Input,
  Popover,
  PopoverBody,
  PopoverContent,
  PopoverFooter,
  PopoverTrigger,
  Select,
} from '@docket/ui/primitives';
import { type JSX, type ReactElement, useState, type SubmitEvent } from 'react';

import { parseAmount } from './goal-pace';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'CHF', 'JPY', 'INR', 'NGN', 'ZAR'];

/** Props for {@link GoalEditor}. */
export interface GoalEditorProps {
  readonly measure: WorkMeasure;
  readonly goal: WorkGoal | null;
  readonly onSave: (goal: WorkGoal) => void;
  /** The control that opens the form. */
  readonly children: ReactElement;
}

/** Props for {@link GoalForm}. */
interface GoalFormProps {
  readonly measure: WorkMeasure;
  readonly goal: WorkGoal | null;
  readonly onSave: (goal: WorkGoal) => void;
}

/** Props for {@link CurrencyField}. */
interface CurrencyFieldProps {
  readonly value: string;
  readonly onChange: (currency: string) => void;
}

function CurrencyField({ value, onChange }: CurrencyFieldProps): JSX.Element {
  const codes = CURRENCIES.includes(value) ? CURRENCIES : [value, ...CURRENCIES];
  return (
    <Field label="Currency">
      <Select
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {codes.map((code) => (
          <option key={code} value={code}>
            {code}
          </option>
        ))}
      </Select>
    </Field>
  );
}

function GoalForm({ measure, goal, onSave }: GoalFormProps): JSX.Element {
  const [current, setCurrent] = useState(String(goal?.current ?? 0));
  const [target, setTarget] = useState(goal ? String(goal.target) : '');
  const [currency, setCurrency] = useState(goal?.currency ?? 'USD');
  const [checked, setChecked] = useState(false);
  const currentAmount = parseAmount(current);
  const targetAmount = parseAmount(target);
  const targetValid = targetAmount !== null && targetAmount > 0;

  const submit = (event: SubmitEvent): void => {
    event.preventDefault();
    setChecked(true);
    if (currentAmount === null || !targetValid) return;
    onSave({
      current: currentAmount,
      target: targetAmount,
      currency: measure.format === 'money' ? currency : null,
    });
  };

  return (
    <form onSubmit={submit} noValidate className="contents">
      <PopoverBody>
        <div className="flex flex-col gap-4">
          <Field
            label={measure.label}
            {...(checked && currentAmount === null ? { error: 'Enter an amount.' } : {})}
          >
            <Input
              inputMode="decimal"
              value={current}
              onChange={(event) => {
                setCurrent(event.target.value);
              }}
            />
          </Field>
          <Field
            label="Goal"
            {...(checked && !targetValid ? { error: 'Enter an amount above zero.' } : {})}
          >
            <Input
              inputMode="decimal"
              value={target}
              onChange={(event) => {
                setTarget(event.target.value);
              }}
            />
          </Field>
          {measure.format === 'money' ? (
            <CurrencyField value={currency} onChange={setCurrency} />
          ) : null}
        </div>
      </PopoverBody>
      <PopoverFooter>
        <Button type="submit">Save</Button>
      </PopoverFooter>
    </form>
  );
}

/** Open the goal form from its trigger, and close it once the amounts are saved. */
export function GoalEditor({ measure, goal, onSave, children }: GoalEditorProps): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent presentation="panel" width="lg" aria-label={`${measure.label} and goal`}>
        <GoalForm
          measure={measure}
          goal={goal}
          onSave={(next) => {
            onSave(next);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
