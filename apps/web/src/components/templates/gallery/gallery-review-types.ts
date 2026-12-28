import type {
  CopyReferenceBinding,
  WorkTemplateSourceCopyPreview,
} from '@docket/work/template-copy';

/** Exact checked slot-to-source relation; reservation details remain private to the canonical service. */
export type TemplateCopyReferenceBinding = Pick<CopyReferenceBinding, 'slot' | 'target'>;
/** Single copy entry in a template review preview, with optional exact reference bindings. */
export interface TemplateCopyReviewItem extends Omit<
  WorkTemplateSourceCopyPreview['copies'][number],
  'referenceBindings'
> {
  readonly referenceBindings?: readonly TemplateCopyReferenceBinding[];
}

/** Common checked presentation: catalog reviews keep their original contract, saved sources carry exact bindings. */
export type TemplateCopyReview = Omit<WorkTemplateSourceCopyPreview, 'copies'> & {
  readonly copies: TemplateCopyReviewItem[];
};
