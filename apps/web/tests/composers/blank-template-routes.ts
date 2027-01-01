/** Templates a test offers beside the blank base. */
export const offeredTemplates: object[] = [];

/** What one offered template is. */
export interface OfferedTemplate {
  readonly name: string;
  readonly scope?: 'organization' | 'personal' | 'team';
  readonly teamId?: string | null;
}

/** Offer published templates in the composer's picker. Call with nothing to offer none. */
export function offerTemplates(...templates: readonly OfferedTemplate[]): void {
  offeredTemplates.splice(0);
  for (const { name, scope = 'organization', teamId = null } of templates) {
    const id = `${name.replaceAll(' ', '_')}_id`;
    offeredTemplates.push({ id, isBase: false, scope, teamId, offeredTeamIds: [], name });
  }
}

/** An offered template before the request says which kind it creates. */
interface OfferedRow {
  readonly id: string;
  readonly name: string;
}

/** The published definition the API would list for an offered template. */
function publishedAs(offered: OfferedRow, kind: string): object {
  const definition = {
    name: offered.name,
    payload: { targetType: kind },
    blueprint: { steps: [], dependencies: [] },
    defaultSchedules: [],
  };
  return {
    ...offered,
    status: 'published',
    definition,
    latestVersion: { id: `${offered.id}_v1`, number: 1, definition },
  };
}

/** Empty published base templates used by composer tests whose subject is ordinary root fields. */
export const blankTemplateRoutes = {
  $get: async ({ query }: { query: { targetType?: string } }) => {
    const kind = query.targetType ?? 'task';
    const definition = {
      name: 'Blank work',
      payload: { targetType: kind },
      blueprint: { steps: [], dependencies: [] },
    };
    return Response.json({
      items: [
        {
          id: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
          isBase: true,
          offeredTeamIds: [],
          status: 'published',
          definition,
          latestVersion: { id: '01ARZ3NDEKTSV4RRFFQ69G5FAW', number: 1, definition },
        },
        ...offeredTemplates.map((offered) => publishedAs(offered as OfferedRow, kind)),
      ],
    });
  },
  ':id': {
    'blueprint-preview': {
      $post: async () =>
        Response.json({
          workTypeId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
          workTypeVersionId: '01ARZ3NDEKTSV4RRFFQ69G5FAW',
          previewToken: `sha256:${'a'.repeat(64)}`,
          resolvedManifest: [],
          descendants: [],
          descendantCount: 0,
          selectedCount: 1,
          additionalMilestoneCount: 0,
          summaryOffset: 0,
          nextSummaryOffset: null,
          warnings: [],
        }),
    },
  },
};

/** No saved statuses: the picker only needs the read to answer. */
export const emptyStatusRoutes = {
  $get: async () => Response.json({ items: [] }),
};
