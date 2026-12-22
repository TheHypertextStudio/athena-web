import { fireEvent, screen, within } from '@testing-library/react';

/** Choose a picker option by its label text, clicking the option's inner button. */
export function choosePickerOption(label: RegExp | string): void {
  const option = screen.getByRole('option', { name: label });
  fireEvent.click(within(option).getByRole('button'));
}

/** Wait for a picker option to load, then choose it by its label text. */
export async function findAndChooseOption(label: RegExp | string): Promise<void> {
  await screen.findByRole('option', { name: label });
  choosePickerOption(label);
}

/**
 * Open a searchable form field and choose the option that holds a value.
 *
 * @param control - The field's button, as found by its role or label.
 * @param value - The option's value, or an empty string for the field's "none" choice.
 * @throws When the open list has no such option.
 */
export function chooseEntity(control: HTMLElement, value: string): void {
  fireEvent.click(control);
  const suffix = value === '' ? '-option-clear' : `-option-value-${encodeURIComponent(value)}`;
  const option = screen.getAllByRole('option').find((row) => row.id.endsWith(suffix));
  if (!option) throw new Error(`No option holds ${value || 'the empty choice'}`);
  fireEvent.click(within(option).getByRole('button'));
}

/** Set any form control by value, whether it is a native field or a searchable one. */
export function changeControl(control: HTMLElement, value: string): void {
  if (control instanceof HTMLButtonElement) chooseEntity(control, value);
  else fireEvent.change(control, { target: { value } });
}

/**
 * Read the value behind an option in the open list.
 *
 * @param label - The option's visible name.
 * @returns the value the option stands for.
 */
export function optionValue(label: string): string {
  const { id } = screen.getByRole('option', { name: label });
  return decodeURIComponent(id.slice(id.indexOf('-option-value-') + '-option-value-'.length));
}
