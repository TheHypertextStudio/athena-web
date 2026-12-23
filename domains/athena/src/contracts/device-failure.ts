/** Wire contracts for work held up or stopped by the person's own device. */
import { z } from 'zod';

/** Why the person's own device has not done the work it was given. */
export const AthenaDeviceFailureReason = z
  .enum(['offline', 'missing', 'unavailable', 'no_reply'])
  .meta({
    id: 'AthenaDeviceFailureReason',
    description:
      '`offline` when the device could not be reached, `missing` when it is no longer on the Lovelace account, `unavailable` when it could not take the work, `no_reply` when it took the work and never answered.',
  });
/** Device failure reason value. */
export type AthenaDeviceFailureReason = z.infer<typeof AthenaDeviceFailureReason>;

/** Work held up or stopped by the device it was sent to. */
export const AthenaDeviceFailureOut = z
  .object({
    reason: AthenaDeviceFailureReason.describe('What was wrong with the device.'),
    deviceName: z
      .string()
      .nullable()
      .describe('The device’s name when the work was sent, or null when it was not recorded.'),
    waiting: z
      .boolean()
      .describe('Whether Docket is still waiting for the device; false once the work has stopped.'),
    canResend: z
      .boolean()
      .describe('Whether the work can be sent again; false once it already has been.'),
  })
  .meta({
    id: 'AthenaDeviceFailureOut',
    description:
      'Why the person’s own device has not done this work, and whether it can be sent again.',
  });
/** Device failure value. */
export type AthenaDeviceFailureOut = z.infer<typeof AthenaDeviceFailureOut>;

/** The device to send held-up work to. */
export const AthenaSessionResendBody = z
  .object({
    deviceId: z
      .string()
      .min(1)
      .describe('A ready device from `GET /v1/me/athena/lattice/devices`.'),
  })
  .meta({ id: 'AthenaSessionResendBody', description: 'Send held-up work to a device.' });
/** Resend request value. */
export type AthenaSessionResendBody = z.infer<typeof AthenaSessionResendBody>;
