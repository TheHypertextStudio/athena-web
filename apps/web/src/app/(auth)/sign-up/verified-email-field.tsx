import { Verified } from '@docket/ui/icons';
import { Input, Text } from '@docket/ui/primitives';
import type { JSX } from 'react';

/** Props for {@link VerifiedEmailField}. */
export interface VerifiedEmailFieldProps {
  /** The address the browser's email provider vouched for. */
  readonly email: string;
}

/**
 * The email the browser proved through the Email Verification Protocol, shown read-only with the
 * verified badge, so the person can see why sign-up skipped the emailed code.
 */
export function VerifiedEmailField({ email }: VerifiedEmailFieldProps): JSX.Element {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="verified-email" className="text-on-surface text-label-large">
        Email
      </label>
      <Input
        id="verified-email"
        type="email"
        readOnly
        value={email}
        aria-describedby="verified-email-note"
        leading={<Verified aria-hidden="true" className="text-primary size-5" />}
      />
      <Text as="p" id="verified-email-note" token="body-small" tone="muted">
        Verified by your email provider
      </Text>
    </div>
  );
}
