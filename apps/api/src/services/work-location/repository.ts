/**
 * Hub-owned persistence entrypoint for canonical work location.
 *
 * Re-exports cohesive repository modules under `./repository/`:
 * - `shared`: Hub ownership resolution
 * - `places`: saved work places and independent home designation
 * - `assertions`: explicit work-location assertions and weekly occurrence exceptions
 * - `observations`: foreground device observations and manual overrides
 * - `resolution`: canonical evidence assembly for the pure resolver
 * - `sync`: provider sync-account state and outbound projection queueing
 */
export {
  archiveWorkLocationAssertion,
  clearWorkLocationOccurrence,
  createWorkLocationAssertion,
  listWorkLocationAssertions,
  setWorkLocationOccurrence,
  updateWorkLocationAssertion,
  type WorkLocationAssertionPatch,
} from './repository/assertions';
export {
  clearManualCurrentWorkLocation,
  recordDeviceWorkLocation,
  setManualCurrentWorkLocation,
} from './repository/observations';
export {
  archiveWorkPlace,
  createWorkPlace,
  listWorkPlaces,
  updateWorkLocationProfile,
  updateWorkPlace,
} from './repository/places';
export { loadWorkLocationResolutionState } from './repository/resolution';
export { resolveWorkLocationHubId } from './repository/shared';
export {
  enqueuePlaceWorkLocationProjections,
  enqueueProfileWorkLocationProjections,
  enqueueWorkLocationProjection,
  listWorkLocationSync,
  workLocationProjectionStates,
  type WorkLocationProjectionOperation,
  type WorkLocationProjectionTrailingArgs,
} from './repository/sync';
