import { describe, expect, it } from 'vitest';

interface ComponentSchema {
  properties?: Record<string, unknown>;
}

interface PublicDocumentComponents {
  schemas?: Record<string, ComponentSchema>;
}

interface PublicDocument {
  components?: PublicDocumentComponents;
}

describe('public OpenAPI recursive schemas', () => {
  it('names every recursive schema so no two of them share a component', async () => {
    const { openapiDocument } = await import('../../src/openapi');
    const { app, adminApp } = await import('../../src/app');
    const spec = (await openapiDocument(app, adminApp)) as PublicDocument;
    const schemas = spec.components?.schemas ?? {};

    // Zod names an unnamed cycle `__schema0`, `__schema1`, … separately in every conversion, so
    // two recursive schemas would overwrite each other's component under the same name.
    expect(Object.keys(schemas).filter((name) => name.startsWith('__schema'))).toEqual([]);
    expect(Object.keys(schemas)).toEqual(
      expect.arrayContaining([
        'AutomationPredicate',
        'ElicitationControl',
        'TaskViewFilter',
        'ProjectViewFilter',
      ]),
    );
  });
});
