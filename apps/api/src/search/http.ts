import { LibraryType } from '../contracts/library';
import { SearchDocumentFamily, SearchDocumentKind } from '../contracts/search';
import { SourceSystemKind } from '@docket/connections/event-contract';
import { z } from 'zod';
import { WorkTypeId } from '@docket/work/ids';

function csvEnum<T extends z.ZodEnum>(schema: T) {
  return z
    .string()
    .optional()
    .transform((value, ctx): z.infer<T>[] => {
      if (!value) return [];
      const parts = value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      const parsed = z.array(schema).safeParse(parts);
      if (!parsed.success) {
        ctx.addIssue({ code: 'custom', message: 'Invalid comma-separated filter value.' });
        return z.NEVER;
      }
      return parsed.data;
    });
}

function csvStringList() {
  return z
    .string()
    .optional()
    .transform((value) =>
      value
        ? value
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
        : [],
    );
}

/**
 * HTTP query params accepted by Hub and org-scoped search endpoints.
 *
 * @remarks
 * An absent or blank `q` selects browse mode rather than failing validation, so `?q=` from a
 * cleared search box behaves the same as omitting it entirely.
 */
export const SearchHttpQuery = z.object({
  q: z
    .string()
    .trim()
    .optional()
    // A cleared search box sends `?q=`; collapsing that to absent means it browses rather than
    // searching for the empty string.
    .transform((value) => (value === undefined || value.length === 0 ? undefined : value)),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().optional(),
  families: csvEnum(SearchDocumentFamily),
  kinds: csvEnum(SearchDocumentKind),
  sources: csvEnum(SourceSystemKind),
  orgIds: csvStringList(),
  ownerIds: csvStringList(),
  assigneeIds: csvStringList(),
  labelIds: csvStringList(),
  workTypeIds: csvStringList().pipe(z.array(WorkTypeId)),
  /** Library types, matched against files and links only. */
  libraryTypes: csvEnum(LibraryType),
  /** Resolve specific source entity ids, for a deep link to a row that is not on the first page. */
  ids: csvStringList(),
  statuses: csvStringList(),
  healths: csvStringList(),
  activeOrgId: z.string().optional(),
  surface: z.enum(['page', 'palette']).default('page'),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  includeArchived: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
});
/** Parsed search HTTP query params. */
export type SearchHttpQuery = z.infer<typeof SearchHttpQuery>;
