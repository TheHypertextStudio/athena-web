import { describe, expect, it } from 'vitest';

import {
  evaluateReleaseMonotonicity,
  parseArgs,
  parseLiveRevisionHeader,
} from '../../scripts/verify-release-monotonicity';

const LIVE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const RELEASE = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

describe('verify-release-monotonicity', () => {
  it('allows a release that matches the live revision', () => {
    const decision = evaluateReleaseMonotonicity({
      releaseSha: LIVE,
      liveSha: LIVE,
      liveCommitKnown: true,
      releaseCommitKnown: true,
      isAncestor: true,
      missingCommits: [],
      allowRollback: false,
    });
    expect(decision.kind).toBe('allow');
  });

  it('allows a release that contains the live revision', () => {
    const decision = evaluateReleaseMonotonicity({
      releaseSha: RELEASE,
      liveSha: LIVE,
      liveCommitKnown: true,
      releaseCommitKnown: true,
      isAncestor: true,
      missingCommits: [],
      allowRollback: false,
    });
    expect(decision.kind).toBe('allow');
  });

  it('refuses an older release and lists every live commit it lacks', () => {
    const missing = ['1111111 fix(auth): Keep session cookie', '2222222 feat(hub): Speed up Today'];
    const decision = evaluateReleaseMonotonicity({
      releaseSha: RELEASE,
      liveSha: LIVE,
      liveCommitKnown: true,
      releaseCommitKnown: true,
      isAncestor: false,
      missingCommits: missing,
      allowRollback: false,
    });
    expect(decision.kind).toBe('refused');
    if (decision.kind === 'refused') {
      expect(decision.reason).toContain(RELEASE);
      expect(decision.reason).toContain(LIVE);
      expect(decision.missingCommits).toEqual(missing);
    }
  });

  it('permits an older release only when rollback override is explicit', () => {
    const missing = ['1111111 fix(auth): Keep session cookie'];
    const decision = evaluateReleaseMonotonicity({
      releaseSha: RELEASE,
      liveSha: LIVE,
      liveCommitKnown: true,
      releaseCommitKnown: true,
      isAncestor: false,
      missingCommits: missing,
      allowRollback: true,
    });
    expect(decision.kind).toBe('rollback_override');
    if (decision.kind === 'rollback_override') {
      expect(decision.missingCommits).toEqual(missing);
    }
  });

  it('refuses when the live commit is missing from local history or invalid', () => {
    expect(
      evaluateReleaseMonotonicity({
        releaseSha: RELEASE,
        liveSha: 'dev',
        liveCommitKnown: false,
        releaseCommitKnown: true,
        isAncestor: false,
        missingCommits: [],
        allowRollback: true,
      }).kind,
    ).toBe('refused');

    expect(
      evaluateReleaseMonotonicity({
        releaseSha: RELEASE,
        liveSha: LIVE,
        liveCommitKnown: false,
        releaseCommitKnown: true,
        isAncestor: false,
        missingCommits: [],
        allowRollback: true,
      }).kind,
    ).toBe('refused');
  });

  it('parses the last docket-revision header case-insensitively', () => {
    const headers = ['HTTP/2 200', 'Docket-Revision: ' + LIVE, 'docket-revision: ' + RELEASE].join(
      '\r\n',
    );
    expect(parseLiveRevisionHeader(headers)).toBe(RELEASE);
  });

  it('parses CLI arguments and rejects unknown flags', () => {
    expect(parseArgs(['--release-sha', RELEASE, '--allow-rollback'])).toMatchObject({
      releaseSha: RELEASE,
      allowRollback: true,
    });
    expect(() => parseArgs(['--unknown'])).toThrow(/Unknown argument/);
    expect(() => parseArgs([])).toThrow(/Missing required --release-sha/);
  });
});
