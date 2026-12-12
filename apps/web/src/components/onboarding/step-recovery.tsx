'use client';

/**
 * `onboarding/step-recovery` — generate and present single-use recovery codes right after sign-up.
 */
import { Check } from '@docket/ui/icons/check';
import { Copy, Download } from '@docket/ui/icons';
import { Button, Skeleton, Surface, Text } from '@docket/ui/primitives';
import { type JSX, useEffect, useState } from 'react';

import { api } from '@/lib/api';

/** Props for {@link StepRecovery}. */
export interface StepRecoveryProps {
  /** Cached codes owned by the wizard so navigating back keeps the same set visible. */
  readonly codes: readonly string[] | null;
  /** Invoked once recovery codes are generated or loaded. */
  readonly onCodesReady: (codes: readonly string[]) => void;
  /** Invoked when the user downloads or copies their recovery codes. */
  readonly onSavedChange?: (saved: boolean) => void;
}

async function fetchOrGenerateRecoveryCodes(): Promise<{
  codes: readonly string[] | null;
  alreadyEnabled: boolean;
}> {
  const statusRes = await api.v1.me['recovery-codes'].$get();
  if (statusRes.ok) {
    const status = (await statusRes.json()) as { enabled?: boolean };
    if (status.enabled) {
      return { codes: null, alreadyEnabled: true };
    }
  }
  const genRes = await api.v1.me['recovery-codes'].$post();
  if (!genRes.ok) return { codes: null, alreadyEnabled: false };
  const payload = (await genRes.json()) as { codes?: string[] };
  return {
    codes: Array.isArray(payload.codes) ? payload.codes : null,
    alreadyEnabled: false,
  };
}

function downloadCodesFile(codes: readonly string[]): void {
  const content = [
    'Docket recovery codes',
    'Keep each one-time code in a safe place.',
    '',
    ...codes,
    '',
  ].join('\n');
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'docket-recovery-codes.txt';
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

interface RecoveryStatusCardProps {
  readonly title: string;
  readonly body: string;
}

function RecoveryStatusCard({ title, body }: RecoveryStatusCardProps): JSX.Element {
  return (
    <Surface tone="card" shape="large" pad="roomy" className="max-w-lg space-y-2">
      <Text as="p" token="title-small">
        {title}
      </Text>
      <Text as="p" token="body-medium" tone="muted">
        {body}
      </Text>
    </Surface>
  );
}

interface RecoveryCodeGridProps {
  readonly codes: readonly string[];
  readonly downloaded: boolean;
  readonly copied: boolean;
  readonly onDownload: () => void;
  readonly onCopy: () => void;
}

function RecoveryCodeGrid({
  codes,
  downloaded,
  copied,
  onDownload,
  onCopy,
}: RecoveryCodeGridProps): JSX.Element {
  return (
    <div className="max-w-lg space-y-4">
      <Surface tone="card" shape="large" pad="roomy">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {codes.map((code) => (
            <Surface
              key={code}
              tone="well"
              shape="small"
              pad="tight"
              className="text-center font-mono"
            >
              <Text token="body-medium" className="font-mono">
                {code}
              </Text>
            </Surface>
          ))}
        </div>
      </Surface>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onDownload}>
          {downloaded ? <Check className="size-4" /> : <Download className="size-4" />}
          {downloaded ? 'Downloaded .txt' : 'Download .txt'}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCopy}>
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
    </div>
  );
}

/**
 * Recovery-codes step: automatically mints 8 backup codes on a fresh passkey session and lets
 * the user download `.txt` or copy them cleanly before continuing.
 */
export function StepRecovery({
  codes,
  onCodesReady,
  onSavedChange,
}: StepRecoveryProps): JSX.Element {
  const [loading, setLoading] = useState(codes === null);
  const [alreadyEnabled, setAlreadyEnabled] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (codes !== null) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    void fetchOrGenerateRecoveryCodes()
      .then((result) => {
        if (cancelled) return;
        if (result.codes) onCodesReady(result.codes);
        else if (result.alreadyEnabled) {
          setAlreadyEnabled(true);
          onSavedChange?.(true);
        } else setUnavailable(true);
      })
      .catch(() => {
        if (!cancelled) setUnavailable(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [codes, onCodesReady, onSavedChange]);

  if (loading) {
    return (
      <div className="max-w-lg space-y-4">
        <Skeleton className="h-36 w-full rounded-xl" />
      </div>
    );
  }
  if (alreadyEnabled) {
    return (
      <RecoveryStatusCard
        title="Recovery codes are already active"
        body="You can view your remaining count or regenerate fresh codes anytime in Settings → Security."
      />
    );
  }
  if (unavailable || !codes || codes.length === 0) {
    return (
      <RecoveryStatusCard
        title="Set up recovery codes in Settings"
        body="You can generate your one-time recovery codes from Settings → Security once inside your workspace."
      />
    );
  }

  return (
    <RecoveryCodeGrid
      codes={codes}
      downloaded={downloaded}
      copied={copied}
      onDownload={() => {
        downloadCodesFile(codes);
        setDownloaded(true);
        onSavedChange?.(true);
      }}
      onCopy={() => {
        void navigator.clipboard
          .writeText(codes.join('\n'))
          .then(() => {
            setCopied(true);
            onSavedChange?.(true);
          })
          .catch(() => undefined);
      }}
    />
  );
}
