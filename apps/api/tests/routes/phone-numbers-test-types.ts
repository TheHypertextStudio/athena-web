/** Helper types for `phone-numbers.test.ts`. */

/** Verification availability state returned on phone number list payloads. */
export interface PhoneVerificationWire {
  readonly available: boolean;
  readonly reason: 'rollout_restricted' | 'temporarily_unavailable' | null;
}
