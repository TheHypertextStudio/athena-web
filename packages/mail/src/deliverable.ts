/**
 * Addresses mail must never be sent to.
 *
 * @remarks
 * RFC 2606 reserves the `.invalid` top-level domain: no address under it can ever be delivered.
 * Accounts that have no email yet (an ATProto account created without one,
 * docs/engineering/specs/atproto-sign-in.md) carry such an address, so the delivering transports
 * skip it instead of each caller remembering to.
 */

/**
 * Whether an address can never be delivered (its domain is `invalid` or under `.invalid`).
 *
 * @param address - A bare email address.
 * @returns True for addresses under the reserved `.invalid` domain.
 */
export function isUndeliverableAddress(address: string): boolean {
  const at = address.lastIndexOf('@');
  if (at < 0) return false;
  const domain = address
    .slice(at + 1)
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  return domain === 'invalid' || domain.endsWith('.invalid');
}

