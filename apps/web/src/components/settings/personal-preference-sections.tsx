'use client';

import type { JSX } from 'react';
import { ComposerPreferencesSection } from './composer-preferences-section';
import { DiffPreferencesSection } from './diff-preferences-section';
import { LandingPreferencesSection } from './landing-preferences-section';
import { SidebarPreferencesSection } from './sidebar-preferences-section';

/**
 * The preferences that belong to the person rather than a workspace, shown
 * together on the profile page.
 *
 * @returns The landing, diff, composer, and sidebar preference sections.
 */
export function PersonalPreferenceSections(): JSX.Element {
  return (
    <>
      <LandingPreferencesSection />
      <DiffPreferencesSection />
      <ComposerPreferencesSection />
      <SidebarPreferencesSection />
    </>
  );
}
