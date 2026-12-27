'use client';

/**
 * `@docket/ui` — ambient default layout preference for {@link TextDiff}.
 */
import * as React from 'react';

/** Preferred default layout for long text diffs such as task descriptions. */
export type TextDiffStyle = 'inline' | 'unified';

const DiffPreferencesContext = React.createContext<TextDiffStyle>('inline');

/** Props for {@link DiffPreferencesProvider}. */
export interface DiffPreferencesProviderProps {
  /** Default text diff layout used when a diff has no local override. */
  readonly defaultStyle: TextDiffStyle;
  readonly children: React.ReactNode;
}

/**
 * Publishes the signed-in person's default text diff layout to descendant diff components.
 */
export function DiffPreferencesProvider({
  defaultStyle,
  children,
}: DiffPreferencesProviderProps): React.JSX.Element {
  return (
    <DiffPreferencesContext.Provider value={defaultStyle}>
      {children}
    </DiffPreferencesContext.Provider>
  );
}

/**
 * Reads the ambient default text diff layout, falling back to `'inline'`.
 */
export function useDefaultTextDiffStyle(): TextDiffStyle {
  return React.useContext(DiffPreferencesContext);
}
