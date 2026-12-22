/**
 * Reads the flows in `flows/`, the steps a person takes through Docket, written once for the web
 * and for Android. The format is defined in product-standards' `docs/app-control.md`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parse } from 'yaml';
import { z } from 'zod';

const FLOWS = join(import.meta.dirname, '../../../../flows');

/** Every step a flow may hold. An unknown step or field fails the read, so none is passed over. */
const Step = z.union([
  z.strictObject({ tap: z.string() }),
  z.strictObject({ type: z.strictObject({ control: z.string(), text: z.string() }) }),
  z.strictObject({ 'scroll-to': z.string() }),
  z.strictObject({
    expect: z.strictObject({
      control: z.string(),
      text: z.string().optional(),
      gone: z.literal(true).optional(),
    }),
  }),
  z.strictObject({ beat: z.string() }),
  z.literal('back'),
]);

const Flow = z.strictObject({
  flow: z.string(),
  scenario: z.literal('northline'),
  open: z.string(),
  steps: z.array(Step).min(1),
});

/** One step of a flow. */
export type FlowStep = z.infer<typeof Step>;

/** What a person does in Docket, starting on the screen `open` names. */
export type Flow = z.infer<typeof Flow>;

/** The names of every flow, from their files. */
export function flowNames(): readonly string[] {
  return readdirSync(FLOWS)
    .filter((file) => file.endsWith('.yaml'))
    .map((file) => file.slice(0, -'.yaml'.length))
    .sort();
}

/**
 * Read one flow.
 *
 * @param name - The flow's name, which is also its file's.
 * @returns the flow.
 * @throws When the file holds a step this version does not know, or is not named after its flow.
 */
export function readFlow(name: string): Flow {
  const flow = Flow.parse(parse(readFileSync(join(FLOWS, `${name}.yaml`), 'utf8')));
  if (flow.flow !== name) throw new Error(`${name}.yaml holds a flow named ${flow.flow}.`);
  return flow;
}
