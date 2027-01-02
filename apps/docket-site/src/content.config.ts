import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// Only uniform chronological release notes use a content collection; audience pages are bespoke.
const changelog = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/changelog' }),
  schema: z.object({
    version: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
    date: z.string(),
    title: z.string(),
    summary: z.string(),
    athenaNote: z.string().optional(),
  }),
});

/** Astro content collections exposed for Docket site release notes. */
export const collections = { changelog };
