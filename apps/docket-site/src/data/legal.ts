/** Operator identity for official legal notices and privacy requests. */
export const LEGAL_OPERATOR = 'Hypertext Studio';

/** Mailing address for legal notices; separate from product support configuration. */
export const LEGAL_ADDRESS = '1810 East Sahara Avenue, STE 75246, Las Vegas, NV 89104';

/** Official legal and privacy-request mailbox. */
export const LEGAL_EMAIL = 'legal@hypertext.studio';

/** General product inquiries mailbox. */
export const CONTACT_EMAIL = 'contact@clearthedocket.com';

/** Product support mailbox. */
export const SUPPORT_EMAIL = 'support@clearthedocket.com';

/** Stable index path for prior policy versions. */
export const LEGAL_HISTORY_PATH = '/legal/history/';

/** Entry in a legal document's table of contents. */
export interface LegalTocItem {
  readonly id: string;
  readonly title: string;
}
