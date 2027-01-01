/** Named timings of one request's stages, for the log of a slow one. */

/** Milliseconds by stage name. */
export type StageTimes = Record<string, number>;

/** Await one stage and record how long it took. */
export async function timed<T>(times: StageTimes, name: string, stage: Promise<T>): Promise<T> {
  const started = performance.now();
  const value = await stage;
  times[name] = Math.round(performance.now() - started);
  return value;
}
