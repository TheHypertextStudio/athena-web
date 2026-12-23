/**
 * Whether the device a delegation is addressed to can take work now, and which settlement codes
 * mean that it could not.
 *
 * @module
 */
import type { RelayRuntimeRegistrationView } from '@lovelace-ai/compute';
import type { AthenaDeviceFailureReason } from '@docket/athena/agent-contract';

import { usableWorkKey } from './keys';
import type { DelegationRow } from './types';

/** The device and account a delegation was prepared for. */
export interface DeviceTarget {
  readonly latticeId: string;
  readonly accountId: string | null;
}

/** Why the relay's current registrations rule a device out. */
export type DeviceRefusalCode = 'runtime_not_found' | 'device_offline' | 'runtime_key_expired';

/** A device that can take work now, or the code that says why it cannot. */
export type DeviceCheck =
  | {
      readonly ok: true;
      readonly runtime: RelayRuntimeRegistrationView;
      readonly workKey: RelayRuntimeRegistrationView['workKeys'][number];
    }
  | { readonly ok: false; readonly code: DeviceRefusalCode };

/**
 * Check one device against the account's current registrations.
 *
 * @remarks
 * A sleeping device is reported before an expired key, because sleeping is what lets the key
 * expire and waking the device is what renews it. A device whose reachability the relay does not
 * report is given the benefit of the doubt.
 *
 * @param runtimes - Every device registered to the owner's Lovelace account.
 * @param target - The device the work is addressed to.
 * @param now - The instant its encryption key has to be valid at.
 */
export function checkDevice(
  runtimes: readonly RelayRuntimeRegistrationView[],
  target: DeviceTarget,
  now: Date,
): DeviceCheck {
  const runtime = runtimes.find((candidate) => candidate.latticeId === target.latticeId);
  if (runtime?.accountId !== target.accountId) {
    return { ok: false, code: 'runtime_not_found' };
  }
  if (runtime.reachability === 'unreachable') return { ok: false, code: 'device_offline' };
  const workKey = usableWorkKey(runtime, now);
  return workKey ? { ok: true, runtime, workKey } : { ok: false, code: 'runtime_key_expired' };
}

/**
 * The settlement codes another device could fix, and what each one says about the first device.
 *
 * @remarks
 * `execution_failed` is left out on purpose: the device answered and the work itself failed, so
 * another device is not the remedy. `oauth_invalid` is included because it also settles work whose
 * owner switched devices while it was waiting.
 */
const DEVICE_FAILURE_REASONS: Readonly<Record<string, AthenaDeviceFailureReason>> = {
  device_offline: 'offline',
  runtime_not_found: 'missing',
  runtime_key_expired: 'unavailable',
  submission_rejected: 'unavailable',
  oauth_invalid: 'unavailable',
  work_expired: 'no_reply',
};

/**
 * What a settlement code says about the device, or `null` when the device was not the problem.
 *
 * @param code - The delegation's stored failure code.
 */
export function deviceFailureReason(code: string | null): AthenaDeviceFailureReason | null {
  return code !== null && Object.hasOwn(DEVICE_FAILURE_REASONS, code)
    ? (DEVICE_FAILURE_REASONS[code] ?? null)
    : null;
}

/**
 * Whether work is being held for an offline device instead of having been sent or stopped.
 *
 * @param delegation - The delegation's stored state.
 */
export function isWaitingForDevice(
  delegation: Pick<DelegationRow, 'status' | 'runtimeReachability' | 'cancellationRequestedAt'>,
): boolean {
  return (
    delegation.status === 'prepared' &&
    delegation.runtimeReachability === 'unreachable' &&
    delegation.cancellationRequestedAt === null
  );
}
