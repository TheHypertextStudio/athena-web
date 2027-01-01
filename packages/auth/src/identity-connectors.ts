/** The connectors that sign in through each identity provider, so losing one pauses them. */
export const CONNECTORS_BY_IDENTITY: Readonly<Record<string, readonly string[]>> = {
  google: ['calendar', 'drive', 'gmail', 'gtasks'],
  github: ['github'],
  linear: ['linear'],
  microsoft: ['outlook'],
  notion: ['notion'],
};
