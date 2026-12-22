/** The screens Docket's own templates give their kinds of work. */
import type { WorkScreen } from '../contracts/work-screen';

/** A launch is judged by its date and by how ready each Project is. */
export const PRODUCT_LAUNCH_SCREEN: WorkScreen = { dateLabel: 'Launch date', measure: null };

/** A campaign is judged by the money raised before it ends. */
export const FUNDRAISING_CAMPAIGN_SCREEN: WorkScreen = {
  dateLabel: 'End date',
  measure: { label: 'Raised', format: 'money' },
};
