/**
 * The motion stories Docket plays for release collateral, keyed by the matrix story id.
 *
 * @remarks
 * A story is a script a person could perform by hand on the demo workspace: wait for the screen,
 * click the controls they would click, linger where they would read. `beat` marks a keyframe the
 * collateral tool extracts. Story ids match `collateral/matrix.json`.
 */

/** One step of a collateral story. */
export type CollateralStep =
  | {
      readonly do: 'wait' | 'click' | 'reveal';
      readonly text?: string;
      readonly label?: string;
      readonly selector?: string;
      readonly block?: ScrollLogicalPosition;
    }
  | { readonly do: 'pause'; readonly seconds: number }
  | { readonly do: 'beat'; readonly id: string };

/** Every story the matrix declares. */
export const COLLATERAL_STORIES: Readonly<Record<string, readonly CollateralStep[]>> = {
  /** Robin reads the paid-teams outcome, then opens the launch and billing work under it. */
  'walk-outcome-plan': [
    { do: 'wait', text: 'Ready for paid teams' },
    { do: 'wait', selector: 'html[data-collateral-settled]' },
    { do: 'pause', seconds: 1.4 },
    { do: 'beat', id: 'outcome' },
    {
      do: 'click',
      selector: '[aria-label^="Northline Pro launch, project"] [data-testid="plan-mini-tasks"]',
    },
    { do: 'pause', seconds: 1.8 },
    { do: 'beat', id: 'launch-tasks' },
    {
      do: 'click',
      selector: '[aria-label^="Northline Pro launch, project"] button[aria-expanded="true"]',
    },
    { do: 'pause', seconds: 0.8 },
    {
      do: 'click',
      selector: '[aria-label^="Team billing, project"] [data-testid="plan-mini-tasks"]',
    },
    { do: 'pause', seconds: 1.8 },
    { do: 'beat', id: 'billing-tasks' },
    { do: 'pause', seconds: 1 },
  ],
};
