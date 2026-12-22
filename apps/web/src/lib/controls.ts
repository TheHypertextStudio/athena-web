/**
 * The names of Docket's controls: what flows, tests, and release captures operate.
 *
 * @remarks
 * A name is the thing and its purpose, such as `request.approve`, and Docket for Android uses the
 * same one for the same control, so one flow file runs on both. A name stays when the wording,
 * layout, or position changes, and never holds a record's id, a person's name, or anything they
 * wrote. Render it as `data-testid`. The standard is product-standards' `docs/app-control.md`.
 */
export const CONTROLS = {
  /** Something an agent waits on the person for, wherever it shows. */
  request: {
    title: 'request.title',
    /** Opens what a request sends outside Docket, which has to be read before approving. */
    review: 'request.review',
    approve: 'request.approve',
    reject: 'request.reject',
    answer: 'request.answer',
  },
} as const;
