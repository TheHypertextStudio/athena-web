import { formatUsdCents, PLAN_CATALOG } from '@docket/billing/catalog';
import type { OnboardingStep } from './types';

/** Optional runtime context used to specialize step header copy. */
export interface StepCopyContext {
  readonly calendarConnected?: boolean;
  readonly orgName?: string;
}

interface StepCopy {
  readonly eyebrow: string;
  readonly title: string;
  readonly subtitle: string;
}

const STEP_COPY: Readonly<Record<OnboardingStep, StepCopy>> = {
  recovery: {
    eyebrow: 'Account backup',
    title: 'Save your recovery codes',
    subtitle:
      'Because Docket has no passwords, these one-time codes are your backup way back into your account if you lose this device.',
  },
  intent: {
    eyebrow: 'Welcome{name}',
    title: 'How will you use Docket?',
    subtitle: 'Choose a personal workspace or a shared organization.',
  },
  plan: {
    eyebrow: 'Personal workspace',
    title: 'Choose your plan',
    subtitle: `Start free forever, or try ${PLAN_CATALOG.docket_pro.name} free for ${String(PLAN_CATALOG.docket_pro.trialDays)} days with no card required.`,
  },
  name: {
    eyebrow: 'Shared organization',
    title: 'Name your organization',
    subtitle: `Your team starts with a ${String(PLAN_CATALOG.docket_teams.trialDays)}-day ${PLAN_CATALOG.docket_teams.name} trial (from ${formatUsdCents(PLAN_CATALOG.docket_teams.monthlyPriceCents)}/mo for up to ${String(PLAN_CATALOG.docket_teams.includedMembers)} people after).`,
  },
  invite: {
    eyebrow: 'Your team',
    title: 'Invite your team',
    subtitle:
      'Add teammates by email so you can assign tasks and share projects right away, or skip for now.',
  },
  connect: {
    eyebrow: 'Connect a source',
    title: 'Import existing work',
    subtitle:
      'Connect your calendar, tasks, issues, or docs to bring work into Docket. Imported records stay linked to their source.',
  },
  schedule: {
    eyebrow: 'Work schedule',
    title: 'Your workday',
    subtitle:
      'Docket only schedules tasks inside your working hours so evenings and days off stay protected.',
  },
  athena: {
    eyebrow: 'Meet Athena',
    title: 'Meet Athena, your AI planning assistant',
    subtitle:
      'Athena reads your tasks, work hours, and calendar to draft realistic daily plans, break down rough notes, and reschedule slipped work.',
  },
  first_plan: {
    eyebrow: 'Your first day',
    title: 'What matters most today?',
    subtitle:
      'Today is your daily focus view. Add a task or two now so it opens ready for you, or jump straight in.',
  },
  passkey: {
    eyebrow: 'Secure your account',
    title: 'Add a passkey',
    subtitle: 'Your device will ask you to confirm. You can skip and add one later.',
  },
};

/** Per-step header copy for {@link WizardShell}. `{name}` is interpolated when known. */
export function stepCopy(step: OnboardingStep, context: StepCopyContext = {}): StepCopy {
  const base = STEP_COPY[step];
  if (step === 'invite' && context.orgName?.trim()) {
    return { ...base, eyebrow: context.orgName.trim() };
  }
  if (step === 'schedule' && context.calendarConnected) {
    return { ...base, title: 'Confirm your workday' };
  }
  return base;
}

/** Replace a `{name}` token in header copy with `, <firstName>` when the name is known. */
export function interpolate(template: string, firstName: string | undefined): string {
  return template.replace('{name}', firstName ? `, ${firstName}` : '');
}
