import { EntitySelect } from '@docket/ui/components';
import { Button, DecorativeIcon } from '@docket/ui/primitives';
import type { IdentityOut } from '@docket/identity-access/identity-contract';
import NextLink from '@/components/docket-link';
import { Layers } from '@docket/ui/icons';
import type { JSX } from 'react';

import { connectionCardCopy } from './integrations-config';

/** The "connect another Linear account" affordance, shown once under the Linear category. */
export interface LinearAddModel {
  available: readonly IdentityOut[];
  selectedId: string;
  setSelectedId: (id: string) => void;
  busy: boolean;
  connect: () => void;
  addAccountsHref: string;
  /** Existing Linear connections, used to distinguish the first account from another one. */
  connectedCount: number;
  /** Optional heading override (used by Import). */
  title?: string;
  /** Optional descriptor override (used by Import). */
  description?: string;
  /** Optional button label override (used by Import). */
  actionLabel?: string;
  /** Optional busy button label override (used by Import). */
  busyLabel?: string;
  /** Optional link label override when no linked Linear identities are available. */
  linkLabel?: string;
}

/** Props for {@link LinearAddAccountRow}. */
export interface LinearAddAccountRowProps {
  /** The add-account state and callbacks from the controller. */
  model: LinearAddModel;
}

/**
 * The "connect another Linear account" row — Linear is multi-account, so it always offers one more.
 *
 * @remarks
 * Pure content: it renders whichever affordance the model implies — a picker over already-linked
 * Linear identities when some are available, or a link to link one first when none are. It never
 * fetches; the caller decides whether this row appears at all (only under the Linear category, and
 * only when the viewer can manage connections).
 */
export function LinearAddAccountRow({ model }: LinearAddAccountRowProps): JSX.Element {
  const title =
    model.title ??
    (model.connectedCount === 0 ? 'Connect Linear' : 'Connect another Linear account');
  const description = model.description ?? connectionCardCopy('linear').effect;
  const actionLabel = model.actionLabel ?? 'Connect';
  const busyLabel = model.busyLabel ?? 'Connecting…';
  const linkLabel =
    model.linkLabel ??
    (model.connectedCount === 0
      ? 'Link a Linear account first'
      : 'Link another Linear account first');
  return (
    <li className="bg-surface-container-low grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-xl p-4">
      <DecorativeIcon icon={Layers} className="bg-surface-container shrink-0" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <label className="text-on-surface text-label-large" htmlFor="linear-identity">
          {title}
        </label>
        <span className="text-on-surface-variant text-body-medium">{description}</span>
      </div>
      {model.available.length > 0 ? (
        <div className="col-span-2 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:col-span-1 sm:col-start-2">
          <EntitySelect
            id="linear-identity"
            value={model.selectedId}
            onChange={(next) => {
              model.setSelectedId(next);
            }}
            className="min-w-0"
            placeholder="Choose an account"
            options={model.available.map((identity) => ({
              value: identity.accountId,
              label:
                identity.email ??
                identity.name ??
                `Linear account …${identity.accountId.slice(-8)}`,
            }))}
          />
          <Button
            controlSize="md"
            variant="secondary"
            disabled={model.selectedId.length === 0 || model.busy}
            onClick={model.connect}
          >
            {model.busy ? busyLabel : actionLabel}
          </Button>
        </div>
      ) : (
        <NextLink
          href={model.addAccountsHref}
          className="text-primary text-body-medium col-start-2 hover:underline"
        >
          {linkLabel}
        </NextLink>
      )}
    </li>
  );
}
