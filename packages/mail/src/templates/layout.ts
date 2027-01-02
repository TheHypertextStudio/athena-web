/** Unified blueprint HTML and plain-text email renderer for Docket transactional mail. */
import type { MailSenderRole } from '../senders';

/** Fully rendered email ready to pass to the {@link Mailer} port. */
export interface RenderedEmail {
  /** Subject line. */
  readonly subject: string;
  /** Table-based, email-client-safe HTML body. */
  readonly html: string;
  /** Plain-text body derived from the exact same structured blocks. */
  readonly text: string;
  /** Sender role used to route the `From` header to a real mailbox. */
  readonly senderRole: MailSenderRole;
}

/** Plain text span inside a paragraph or callout block. */
export interface EmailPlainSpan {
  readonly kind: 'text';
  readonly value: string;
}

/** Bold text span inside a paragraph or callout block. */
export interface EmailStrongSpan {
  readonly kind: 'strong';
  readonly value: string;
}

/** Hyperlink span inside a paragraph or callout block. */
export interface EmailLinkSpan {
  readonly kind: 'link';
  readonly label: string;
  readonly url: string;
}

/** Safe inline text span rendered identically into HTML and plain text. */
export type EmailTextSegment = EmailPlainSpan | EmailStrongSpan | EmailLinkSpan;

/** Paragraph block with safe inline segments. */
export interface EmailParagraphBlock {
  readonly type: 'paragraph';
  readonly segments: readonly EmailTextSegment[];
  readonly tone?: 'normal' | 'muted';
}

/** Monospace one-time code highlight block. */
export interface EmailCodeBlock {
  readonly type: 'code';
  readonly label: string;
  readonly code: string;
  readonly hint?: string;
}

/** Primary action button block with a plain-text fallback URL. */
export interface EmailButtonBlock {
  readonly type: 'button';
  readonly label: string;
  readonly url: string;
}

/** Tinted callout card for security warnings or helpful context. */
export interface EmailCalloutBlock {
  readonly type: 'callout';
  readonly tone: 'info' | 'warning';
  readonly title?: string;
  readonly segments: readonly EmailTextSegment[];
}

/** Single label/value row inside {@link EmailDetailsBlock}. */
export interface EmailDetailRow {
  readonly label: string;
  readonly value: string;
}

/** Structured key/value metadata block. */
export interface EmailDetailsBlock {
  readonly type: 'details';
  readonly rows: readonly EmailDetailRow[];
}

/** Pre-escaped digest content block inserted directly into the Docket sheet. */
export interface EmailDigestBlock {
  readonly type: 'digest';
  readonly html: string;
  readonly text: string;
}

/** One structured section of an {@link EmailDocument}. */
export type EmailBlock =
  | EmailParagraphBlock
  | EmailCodeBlock
  | EmailButtonBlock
  | EmailCalloutBlock
  | EmailDetailsBlock
  | EmailDigestBlock;

/** Complete input document rendered by {@link renderEmailDocument}. */
export interface EmailDocument {
  /** Email subject line. */
  readonly subject: string;
  /** Short inbox preview snippet shown beside the subject. */
  readonly preheader: string;
  /** Short category label above the heading (e.g. `Security`, `Invitation`). */
  readonly eyebrow: string;
  /** Primary sheet heading. */
  readonly heading: string;
  /** Recipient name for the greeting line; `null` emits `Hi,`; `undefined` omits greeting. */
  readonly greetingName?: string | null;
  /** Role selecting the real replyable `From` address. */
  readonly senderRole: MailSenderRole;
  /** Ordered content blocks inside the paper sheet. */
  readonly blocks: readonly EmailBlock[];
  /** Footer sentence explaining that replies reach a real person. */
  readonly replyNote?: string;
  /** Support email linked in the footer. */
  readonly supportEmail?: string;
}

/** Create a plain text inline span. */
export function textSpan(value: string): EmailPlainSpan {
  return { kind: 'text', value };
}

/** Create a bold inline span. */
export function strongSpan(value: string): EmailStrongSpan {
  return { kind: 'strong', value };
}

/** Create a hyperlink inline span. */
export function linkSpan(label: string, url: string): EmailLinkSpan {
  return { kind: 'link', label, url };
}

/** Escape arbitrary text for safe HTML interpolation. */
export function escapeEmailHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Validate an outbound email URL against safe schemes (`https:`, `http:`, `mailto:`).
 *
 * @throws {Error} When the URL uses an unsafe or unparseable scheme.
 */
export function assertSafeEmailUrl(url: string): string {
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Unsafe email URL: "${trimmed}" is not a valid absolute URL.`);
  }
  if (
    parsed.protocol !== 'https:' &&
    parsed.protocol !== 'http:' &&
    parsed.protocol !== 'mailto:'
  ) {
    throw new Error(`Unsafe email URL protocol: "${parsed.protocol}" is not permitted.`);
  }
  return trimmed;
}

/** Build the greeting line (`Hi Ada,` or `Hi,`) matching Docket's calm voice. */
export function formatGreeting(name: string | null): string {
  const cleaned = name?.trim() ?? '';
  return cleaned.length > 0 ? `Hi ${cleaned},` : 'Hi,';
}

/** Render a complete {@link EmailDocument} into synchronized HTML and plain text. */
export function renderEmailDocument(doc: EmailDocument): RenderedEmail {
  const supportEmail = doc.supportEmail ?? DEFAULT_SUPPORT_EMAIL;
  const replyNote = doc.replyNote ?? DEFAULT_REPLY_NOTE;
  const greeting = doc.greetingName === undefined ? null : formatGreeting(doc.greetingName);

  const htmlBlocks = doc.blocks.map(renderBlockHtml).join('\n');
  const htmlGreeting = greeting
    ? `<p style="margin:0 0 16px 0;font-size:15px;line-height:24px;color:${COLORS.ink};">${escapeEmailHtml(greeting)}</p>`
    : '';
  const safeSupportMailto = escapeEmailHtml(assertSafeEmailUrl(`mailto:${supportEmail}`));

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta name="color-scheme" content="light" />
<title>${escapeEmailHtml(doc.subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:${COLORS.page};color:${COLORS.ink};font-family:${FONT_STACK};-webkit-font-smoothing:antialiased;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeEmailHtml(doc.preheader)}</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;background-color:${COLORS.page};">
<tr>
<td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;border-collapse:separate;border-spacing:0;">
<tr>
<td style="padding:0 4px 16px 4px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;">
<tr>
<td style="font-size:17px;font-weight:700;letter-spacing:-0.02em;color:${COLORS.ink};">Docket</td>
<td align="right" style="font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${COLORS.muted};">${escapeEmailHtml(doc.eyebrow)}</td>
</tr>
</table>
</td>
</tr>
<tr>
<td style="background-color:${COLORS.sheet};border:1px solid ${COLORS.edge};border-radius:12px;padding:32px 28px;">
<h1 style="margin:0 0 18px 0;font-size:22px;line-height:28px;font-weight:600;letter-spacing:-0.015em;color:${COLORS.ink};">${escapeEmailHtml(doc.heading)}</h1>
${htmlGreeting}
${htmlBlocks}
</td>
</tr>
<tr>
<td style="padding:20px 8px 0 8px;font-size:12px;line-height:19px;color:${COLORS.muted};">
<p style="margin:0 0 6px 0;">${escapeEmailHtml(replyNote)}</p>
<p style="margin:0;">Docket &middot; Hypertext Studio &middot; <a href="${safeSupportMailto}" style="color:${COLORS.accent};text-decoration:underline;">${escapeEmailHtml(supportEmail)}</a></p>
</td>
</tr>
</table>
</td>
</tr>
</table>
</body>
</html>`;

  const textParts: string[] = [];
  if (greeting) textParts.push(greeting);
  for (const block of doc.blocks) {
    textParts.push(renderBlockText(block));
  }
  textParts.push('— Docket');
  textParts.push(`${replyNote}\n${supportEmail}`);

  return {
    subject: doc.subject,
    html,
    text: textParts.join('\n\n'),
    senderRole: doc.senderRole,
  };
}

const DEFAULT_SUPPORT_EMAIL = 'support@clearthedocket.com';
const DEFAULT_REPLY_NOTE = 'Questions or feedback? Reply directly to this email to reach our team.';
const FONT_STACK =
  "'Onest',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO_STACK = "ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,'Liberation Mono',monospace";

const COLORS = {
  page: '#f0f5f6',
  sheet: '#fbfcf8',
  plane: '#e2ecf0',
  edge: '#93b2bf',
  ink: '#234858',
  muted: '#466573',
  accent: '#255e7a',
  warningBg: '#fdf6ec',
  warningBorder: '#d9a45b',
  warningInk: '#5c3c10',
  white: '#ffffff',
} as const;

function renderSegmentsHtml(segments: readonly EmailTextSegment[]): string {
  return segments
    .map((segment) => {
      if (segment.kind === 'strong') {
        return `<strong style="font-weight:600;color:${COLORS.ink};">${escapeEmailHtml(segment.value)}</strong>`;
      }
      if (segment.kind === 'link') {
        const safeUrl = escapeEmailHtml(assertSafeEmailUrl(segment.url));
        return `<a href="${safeUrl}" style="color:${COLORS.accent};text-decoration:underline;">${escapeEmailHtml(segment.label)}</a>`;
      }
      return escapeEmailHtml(segment.value);
    })
    .join('');
}

function renderSegmentsText(segments: readonly EmailTextSegment[]): string {
  return segments
    .map((segment) => {
      if (segment.kind === 'link') {
        const safeUrl = assertSafeEmailUrl(segment.url);
        return segment.label === safeUrl ? safeUrl : `${segment.label} (${safeUrl})`;
      }
      return segment.value;
    })
    .join('');
}

function renderParagraphHtml(block: EmailParagraphBlock): string {
  const isMuted = block.tone === 'muted';
  const size = isMuted ? '13px' : '15px';
  const line = isMuted ? '20px' : '24px';
  const color = isMuted ? COLORS.muted : COLORS.ink;
  return `<p style="margin:0 0 16px 0;font-size:${size};line-height:${line};color:${color};">${renderSegmentsHtml(block.segments)}</p>`;
}

function renderCodeHtml(block: EmailCodeBlock): string {
  const hint = block.hint
    ? `<p style="margin:8px 0 0 0;font-size:12px;line-height:18px;color:${COLORS.muted};">${escapeEmailHtml(block.hint)}</p>`
    : '';
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:separate;border-spacing:0;margin:4px 0 20px 0;">
<tr>
<td align="center" style="background-color:${COLORS.plane};border:1px solid ${COLORS.edge};border-radius:10px;padding:18px 16px;">
<p style="margin:0 0 6px 0;font-size:11px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${COLORS.muted};">${escapeEmailHtml(block.label)}</p>
<p style="margin:0;font-family:${MONO_STACK};font-size:28px;line-height:34px;font-weight:700;letter-spacing:0.22em;color:${COLORS.ink};">${escapeEmailHtml(block.code)}</p>
${hint}
</td>
</tr>
</table>`;
}

function renderButtonHtml(block: EmailButtonBlock): string {
  const safeUrl = escapeEmailHtml(assertSafeEmailUrl(block.url));
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="border-collapse:separate;border-spacing:0;margin:8px 0 20px 0;">
<tr>
<td style="background-color:${COLORS.accent};border-radius:8px;">
<a href="${safeUrl}" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:600;line-height:18px;color:${COLORS.white};text-decoration:none;border-radius:8px;">${escapeEmailHtml(block.label)}</a>
</td>
</tr>
</table>`;
}

function renderCalloutHtml(block: EmailCalloutBlock): string {
  const isWarning = block.tone === 'warning';
  const bg = isWarning ? COLORS.warningBg : COLORS.plane;
  const border = isWarning ? COLORS.warningBorder : COLORS.edge;
  const titleColor = isWarning ? COLORS.warningInk : COLORS.ink;
  const title = block.title
    ? `<p style="margin:0 0 6px 0;font-size:13px;font-weight:600;color:${titleColor};">${escapeEmailHtml(block.title)}</p>`
    : '';
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:separate;border-spacing:0;margin:4px 0 18px 0;">
<tr>
<td style="background-color:${bg};border-left:3px solid ${border};border-radius:6px;padding:14px 16px;font-size:14px;line-height:21px;color:${COLORS.ink};">
${title}
<p style="margin:0;">${renderSegmentsHtml(block.segments)}</p>
</td>
</tr>
</table>`;
}

function renderDetailsHtml(block: EmailDetailsBlock): string {
  const rows = block.rows
    .map(
      (row) => `<tr>
<td style="width:112px;padding:6px 16px 6px 0;font-size:13px;color:${COLORS.muted};white-space:nowrap;vertical-align:top;">${escapeEmailHtml(row.label)}</td>
<td style="padding:6px 0;font-size:13px;font-weight:600;color:${COLORS.ink};vertical-align:top;">${escapeEmailHtml(row.value)}</td>
</tr>`,
    )
    .join('\n');
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:separate;border-spacing:0;background-color:${COLORS.plane};border:1px solid ${COLORS.edge};border-radius:8px;margin:4px 0 20px 0;">
<tr><td style="padding:12px 16px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;border-collapse:collapse;">${rows}</table></td></tr>
</table>`;
}

function renderBlockHtml(block: EmailBlock): string {
  if (block.type === 'paragraph') return renderParagraphHtml(block);
  if (block.type === 'code') return renderCodeHtml(block);
  if (block.type === 'button') return renderButtonHtml(block);
  if (block.type === 'callout') return renderCalloutHtml(block);
  if (block.type === 'details') return renderDetailsHtml(block);
  return `<div style="font-size:15px;line-height:24px;color:${COLORS.ink};">${block.html}</div>`;
}

function renderBlockText(block: EmailBlock): string {
  if (block.type === 'paragraph') return renderSegmentsText(block.segments);
  if (block.type === 'code') {
    const lines = [`${block.label}: ${block.code}`];
    if (block.hint) lines.push(block.hint);
    return lines.join('\n');
  }
  if (block.type === 'button') return `${block.label}: ${assertSafeEmailUrl(block.url)}`;
  if (block.type === 'callout') {
    const body = renderSegmentsText(block.segments);
    return block.title ? `${block.title}\n${body}` : body;
  }
  if (block.type === 'details') return block.rows.map((r) => `${r.label}: ${r.value}`).join('\n');
  return block.text;
}
