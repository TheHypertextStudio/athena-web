import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

import type { Environment } from './integration-providers';

/**
 * Turn what the user provides for Apple's Sign-in key — a path to the downloaded `.p8`, or pasted
 * PEM text — into the single-line, `\n`-escaped form `APPLE_PRIVATE_KEY` stores. Unlike GitHub's
 * key (base64), Apple's is stored with literal `\n` escapes so `generateAppleClientSecret` can
 * un-escape and parse it directly. An already-escaped value passes through unchanged (idempotent).
 *
 * @param raw - What the user typed: a file path, PEM text, or an existing escaped value.
 * @returns the single-line, `\n`-escaped PEM (or the input unchanged when already escaped).
 */
export function encodeApplePrivateKeyInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  if (trimmed.includes('-----BEGIN')) {
    return trimmed.replace(/\r\n/g, '\n').replace(/\n/g, '\\n');
  }
  try {
    const path = trimmed.startsWith('~/')
      ? resolve(process.env['HOME'] ?? '', trimmed.slice(2))
      : trimmed;
    const fromFile = readFileSync(path, 'utf8');
    if (!fromFile.includes('-----BEGIN')) return trimmed;
    return fromFile.trim().replace(/\r\n/g, '\n').replace(/\n/g, '\\n');
  } catch {
    return trimmed;
  }
}

/**
 * Turn a GitHub App private key the user provides — a path to the downloaded `.pem`, or pasted PEM
 * text — into the single-line base64 the env contract stores. An already-base64 value passes
 * through unchanged (so re-runs are idempotent), making the prompt fully turnkey.
 *
 * @param raw - What the user typed: a file path, PEM text, or an existing base64 value.
 * @returns the base64-encoded PEM (or the input unchanged when it is already base64).
 */
export function encodePrivateKeyInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  // Pasted PEM text → encode the original bytes as-is.
  if (trimmed.includes('-----BEGIN')) return Buffer.from(raw, 'utf8').toString('base64');
  // Otherwise treat it as a path to the downloaded .pem and read it.
  try {
    const path = trimmed.startsWith('~/')
      ? resolve(process.env['HOME'] ?? '', trimmed.slice(2))
      : trimmed;
    const fromFile = readFileSync(path, 'utf8');
    if (!fromFile.includes('-----BEGIN')) return trimmed; // not a key file → assume already base64
    return Buffer.from(fromFile, 'utf8').toString('base64');
  } catch {
    return trimmed; // not a readable path and not PEM → assume the value is already base64
  }
}

/** Suggested OAuth-app name so each environment gets its own clearly-labelled app. */
export function appName(env: Environment): string {
  return `Docket (${env})`;
}
