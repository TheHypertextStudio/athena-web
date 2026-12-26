import { describe, expect, it } from 'vitest';

import {
  GOOGLE_CONNECTOR_SCOPES,
  googleScopesForConnector,
  oauthScopesForConnector,
  parseOAuthScopes,
  parseWithheldConnectors,
  withheldConnectorsRequested,
} from '../../src/contracts/google-oauth';

describe('Google OAuth scope helpers', () => {
  it('parses comma- and whitespace-separated provider storage', () => {
    expect(parseOAuthScopes('openid,email  profile\ntasks')).toEqual([
      'openid',
      'email',
      'profile',
      'tasks',
    ]);
    expect(parseOAuthScopes(null)).toEqual([]);
  });

  it('returns only the scopes owned by the selected connector', () => {
    expect(googleScopesForConnector('calendar')).toEqual(GOOGLE_CONNECTOR_SCOPES.calendar);
    expect(googleScopesForConnector('calendarSourceManagement')).toEqual([
      'https://www.googleapis.com/auth/calendar.calendarlist',
    ]);
    expect(googleScopesForConnector('gmail')).toEqual([
      'https://www.googleapis.com/auth/gmail.modify',
    ]);
    expect(oauthScopesForConnector('linear')).toEqual(['read', 'write']);
    expect(oauthScopesForConnector('calendar')).toEqual(GOOGLE_CONNECTOR_SCOPES.calendar);
    expect(oauthScopesForConnector('github')).toEqual([]);
  });
});

describe('withheld connectors', () => {
  it('reads a comma-separated setting and treats blank as none', () => {
    expect(parseWithheldConnectors(' gmail, drive ,gmail')).toEqual(['gmail', 'drive']);
    expect(parseWithheldConnectors('')).toEqual([]);
    expect(parseWithheldConnectors(undefined)).toEqual([]);
  });

  it('names only the withheld connectors whose scopes were requested', () => {
    const requested = [...GOOGLE_CONNECTOR_SCOPES.calendar, ...GOOGLE_CONNECTOR_SCOPES.gmail];
    expect(withheldConnectorsRequested(requested, ['gmail', 'drive'])).toEqual(['gmail']);
    expect(withheldConnectorsRequested(GOOGLE_CONNECTOR_SCOPES.calendar, ['gmail'])).toEqual([]);
    expect(withheldConnectorsRequested(requested, [])).toEqual([]);
  });
});
