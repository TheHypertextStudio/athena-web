#!/usr/bin/env node
// Print a fresh ES256 private JWK for ATPROTO_OAUTH_PRIVATE_JWK, on one line, with a dated kid.
// Store it as a secret (for example `cf workers secrets update ATPROTO_OAUTH_PRIVATE_JWK`); never commit it.
import { generateKeyPairSync } from 'node:crypto';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const kid = `atproto-${new Date().toISOString().slice(0, 10)}`;
process.stdout.write(
  `${JSON.stringify({ ...privateKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig' })}\n`,
);
