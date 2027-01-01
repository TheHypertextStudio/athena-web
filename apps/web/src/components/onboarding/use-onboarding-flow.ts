'use client';

/**
 * State machine and mutation orchestration hook for {@link OnboardingPage}.
 */
import type { AthenaApprovalMode } from '@docket/planning/hub-preferences-contract';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { failureMessage } from '@/lib/failure-presentation';
import { useAuthenticationRecovery } from '@/components/authentication-interlock';
import {
  activateProTrial,
  dispatchInvitations,
  joinInvitedWorkspace,
  persistAthenaMode,
  persistFirstPlanTasks,
} from '@/components/onboarding/onboarding-actions';
import {
  createDefaultScheduleDraft,
  saveOnboardingSchedule,
  type ScheduleDraft,
} from '@/components/onboarding/schedule-model';
import type {
  OnboardingIntent,
  OnboardingPlanTier,
  OnboardingStep,
} from '@/components/onboarding/types';
import {
  isStepTotalKnown,
  previousStepFor,
  primaryButtonLabel,
  resolveInvitedSteps,
  resolveOnboardingSteps,
} from '@/components/onboarding/wizard-flow';
import { api } from '@/lib/api';
import type { OrgCreate } from '@/lib/contracts/organization';
import { currentReturnTarget, invitationReturnPath } from '@/lib/auth-navigation';
import { passkey, useSession } from '@/lib/auth-client';
import { useAppRouter } from '@/lib/interactions/navigation';
import { apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';
import { createWorkspace } from '@/lib/workspace-creation';

function firstNameOf(name: string | undefined): string | undefined {
  const trimmed = name?.trim();
  if (!trimmed) return undefined;
  return trimmed.split(/\s+/)[0];
}

function readStepOffset(): number {
  if (typeof window === 'undefined') return 0;
  const raw = Number(new URLSearchParams(window.location.search).get('stepOffset'));
  return Number.isInteger(raw) && raw >= 0 && raw <= 5 ? raw : 0;
}

type AsyncStepRunner = (task: () => Promise<void>, fallback: string) => Promise<boolean>;

interface PrimaryActionContext {
  readonly step: OnboardingStep;
  readonly orgId: string | null;
  readonly inviteEmails: readonly string[];
  readonly schedule: ScheduleDraft;
  readonly athenaMode: AthenaApprovalMode;
  readonly starterTasks: readonly string[];
  readonly runAsyncStep: AsyncStepRunner;
  readonly provisionWorkspace: () => Promise<void>;
  readonly advanceToNext: (fromStep: OnboardingStep) => void;
  readonly setScheduleEditing: (editing: boolean) => void;
  readonly onFinish: () => void;
}

const PRIMARY_STEP_HANDLERS: Partial<
  Record<OnboardingStep, (ctx: PrimaryActionContext) => Promise<void>>
> = {
  plan: (ctx) => ctx.provisionWorkspace(),
  name: (ctx) => ctx.provisionWorkspace(),
  invite: async (ctx) => {
    const orgId = ctx.orgId;
    if (!orgId) return;
    const ok = await ctx.runAsyncStep(
      () => dispatchInvitations(orgId, ctx.inviteEmails),
      'Could not send workspace invitations.',
    );
    if (ok) ctx.advanceToNext('invite');
  },
  schedule: async (ctx) => {
    const ok = await ctx.runAsyncStep(
      () => saveOnboardingSchedule(ctx.schedule),
      'Could not save your work schedule.',
    );
    if (ok) {
      ctx.setScheduleEditing(false);
      ctx.advanceToNext('schedule');
    }
  },
  athena: async (ctx) => {
    const ok = await ctx.runAsyncStep(
      () => persistAthenaMode(ctx.athenaMode),
      'Could not save your Athena preference.',
    );
    if (ok) ctx.advanceToNext('athena');
  },
  first_plan: async (ctx) => {
    const orgId = ctx.orgId;
    if (!orgId) return;
    const ok = await ctx.runAsyncStep(
      () => persistFirstPlanTasks(orgId, ctx.starterTasks, ctx.schedule.timezone),
      'Could not add your starter tasks.',
    );
    if (ok) ctx.advanceToNext('first_plan');
  },
  passkey: async (ctx) => {
    const ok = await ctx.runAsyncStep(async () => {
      const result = await passkey.addPasskey();
      if (result.error)
        throw new Error(
          failureMessage(result.error, 'Could not add a passkey. You can add one later.'),
        );
    }, 'Could not add a passkey. You can add one later in Settings.');
    if (ok) ctx.onFinish();
  },
};

function useOnboardingDraftState() {
  const [step, setStep] = useState<OnboardingStep>('recovery');
  const [recoveryCodes, setRecoveryCodes] = useState<readonly string[] | null>(null);
  const [recoverySaved, setRecoverySaved] = useState(false);
  const [intent, setIntent] = useState<OnboardingIntent | null>(null);
  const [planTier, setPlanTier] = useState<OnboardingPlanTier>('pro_trial');
  const [orgName, setOrgName] = useState('');
  const [orgId, setOrgId] = useState<string | null>(null);
  const [inviteEmails, setInviteEmails] = useState<string[]>([]);
  const [mirroredTotal, setMirroredTotal] = useState(0);
  const [calendarConnected, setCalendarConnected] = useState(false);
  const [schedule, setSchedule] = useState<ScheduleDraft>(() => createDefaultScheduleDraft());
  const [scheduleEditing, setScheduleEditing] = useState(false);
  const [athenaMode, setAthenaMode] = useState<AthenaApprovalMode>('ask_before_acting');
  const [starterTasks, setStarterTasks] = useState<string[]>([]);
  return {
    step,
    setStep,
    recoveryCodes,
    setRecoveryCodes,
    recoverySaved,
    setRecoverySaved,
    intent,
    setIntent,
    planTier,
    setPlanTier,
    orgName,
    setOrgName,
    orgId,
    setOrgId,
    inviteEmails,
    setInviteEmails,
    mirroredTotal,
    setMirroredTotal,
    calendarConnected,
    setCalendarConnected,
    schedule,
    setSchedule,
    scheduleEditing,
    setScheduleEditing,
    athenaMode,
    setAthenaMode,
    starterTasks,
    setStarterTasks,
  };
}

function buildDraftListHandlers(s: ReturnType<typeof useOnboardingDraftState>) {
  return {
    addInviteEmail: (email: string) => {
      s.setInviteEmails((prev) => [...prev, email]);
    },
    removeInviteEmail: (index: number) => {
      s.setInviteEmails((prev) => prev.filter((_, i) => i !== index));
    },
    markCalendarConnected: () => {
      s.setCalendarConnected(true);
    },
    addStarterTask: (title: string) => {
      s.setStarterTasks((prev) => [...prev, title]);
    },
    removeStarterTask: (index: number) => {
      s.setStarterTasks((prev) => prev.filter((_, i) => i !== index));
    },
  };
}

interface BuildOnboardingReturnInput {
  s: ReturnType<typeof useOnboardingDraftState>;
  firstName: string | undefined;
  stepNumber: number;
  totalSteps: number;
  invited: boolean;
  backTarget: OnboardingStep | undefined;
  error: string | null;
  pending: boolean;
  setError: (value: string | null) => void;
  advanceToNext: (fromStep: OnboardingStep) => void;
  onPrimary: () => Promise<void>;
  onFinish: () => void;
}

function buildOnboardingReturn(params: BuildOnboardingReturnInput) {
  const {
    s,
    firstName,
    stepNumber,
    totalSteps,
    invited,
    backTarget,
    error,
    pending,
    setError,
    advanceToNext,
    onPrimary,
    onFinish,
  } = params;
  return {
    ...s,
    ...buildDraftListHandlers(s),
    firstName,
    stepNumber,
    totalSteps,
    totalKnown: invited || isStepTotalKnown(s.step, s.intent),
    backTarget,
    setIntent: (next: OnboardingIntent) => {
      setError(null);
      s.setIntent(next);
    },
    nameReady: s.orgName.trim().length > 0,
    error,
    pending,
    primaryDisabled:
      pending ||
      (s.step === 'intent' && s.intent === null) ||
      (s.step === 'name' && s.orgName.trim().length === 0),
    ctaLabel: primaryButtonLabel({
      step: s.step,
      pending,
      recoverySaved: s.recoverySaved,
      inviteCount: s.inviteEmails.length,
      mirroredTotal: s.mirroredTotal,
      scheduleEditing: s.scheduleEditing,
      starterCount: s.starterTasks.length,
    }),
    onBack: backTarget
      ? () => {
          setError(null);
          if (backTarget === 'intent' && s.orgId === null) s.setIntent(null);
          s.setStep(backTarget);
        }
      : undefined,
    skipRecovery: () => {
      setError(null);
      advanceToNext('recovery');
    },
    skipPasskey: onFinish,
    onPrimary: () => {
      void onPrimary();
    },
  };
}

interface UseProvisioningHelpersInput {
  s: ReturnType<typeof useOnboardingDraftState>;
  steps: readonly OnboardingStep[];
  pending: boolean;
  setPending: (value: boolean) => void;
  setError: (value: string | null) => void;
  onFinish: () => void;
}

function useProvisioningHelpers(params: UseProvisioningHelpersInput) {
  const { s, steps, pending, setPending, setError, onFinish } = params;
  const recoverAuthentication = useAuthenticationRecovery();
  const isPersonal = s.intent === 'personal';

  const advanceToNext = useCallback(
    (fromStep: OnboardingStep): void => {
      const next = steps[steps.indexOf(fromStep) + 1];
      if (next) s.setStep(next);
      else onFinish();
    },
    [steps, onFinish, s],
  );

  const runAsyncStep = useCallback(
    async (task: () => Promise<void>, fallback: string): Promise<boolean> => {
      if (pending) return false;
      setError(null);
      setPending(true);
      try {
        await task();
        return true;
      } catch (caught) {
        setError(failureMessage(caught, fallback));
        return false;
      } finally {
        setPending(false);
      }
    },
    [pending, setError, setPending],
  );

  const provisionWorkspace = useCallback(async (): Promise<void> => {
    const currentIntent = s.intent;
    if (currentIntent === null) return;
    if (s.orgId !== null) {
      advanceToNext(s.step);
      return;
    }
    const ok = await runAsyncStep(async () => {
      const body: OrgCreate = isPersonal
        ? { isPersonal: true, intent: 'personal', vocabulary: 'startup' }
        : {
            isPersonal: false,
            name: s.orgName.trim(),
            intent: currentIntent,
            vocabulary: currentIntent === 'nonprofit' ? 'nonprofit' : 'startup',
          };
      const { organization } = await recoverAuthentication(() => createWorkspace(body));
      if (!isPersonal || s.planTier === 'pro_trial')
        await recoverAuthentication(() => activateProTrial(organization.id));
      s.setOrgId(organization.id);
    }, 'Could not finish setting up your workspace. Please try again.');
    if (ok) advanceToNext(s.step);
  }, [s, runAsyncStep, isPersonal, recoverAuthentication, advanceToNext]);

  return { advanceToNext, runAsyncStep, provisionWorkspace };
}

/** What finishing setup does: open Today, or join the workspace whose invitation brought them. */
function useFinishSetup(
  invitationPath: string | null,
  setPending: (value: boolean) => void,
): () => void {
  const router = useAppRouter();
  return useCallback(() => {
    if (invitationPath === null) {
      router.push('/today');
      return;
    }
    setPending(true);
    void joinInvitedWorkspace(invitationPath).then((destination) => {
      router.push(destination);
    });
  }, [router, invitationPath, setPending]);
}

/** Encapsulates onboarding step state, workspace provisioning, and step persistence. */
export function useOnboardingFlow() {
  const { data: session } = useSession();
  const s = useOnboardingDraftState();
  const [stepOffset, setStepOffset] = useState(0);
  const [invitationPath, setInvitationPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setStepOffset(readStepOffset());
    setInvitationPath(invitationReturnPath(currentReturnTarget()));
  }, []);
  const passkeysQ = useApiQuery(
    apiQueryOptions(
      queryKeys.passkeys(),
      () => api.v1.me.passkeys.$get({ query: {} }),
      'Could not check your passkeys.',
    ),
  );
  const invited = invitationPath !== null;
  const needsPasskey = passkeysQ.data?.items.length === 0;
  const steps = useMemo(
    () =>
      invited
        ? resolveInvitedSteps(needsPasskey)
        : resolveOnboardingSteps(s.intent, s.planTier, needsPasskey),
    [invited, needsPasskey, s.intent, s.planTier],
  );
  const stepIndex = Math.max(0, steps.indexOf(s.step));
  const backTarget = previousStepFor(steps, stepIndex, s.orgId !== null);
  const onFinish = useFinishSetup(invitationPath, setPending);
  const { advanceToNext, runAsyncStep, provisionWorkspace } = useProvisioningHelpers({
    s,
    steps,
    pending,
    setPending,
    setError,
    onFinish,
  });

  const onPrimary = useCallback((): Promise<void> => {
    setError(null);
    const handler = PRIMARY_STEP_HANDLERS[s.step];
    if (!handler) {
      advanceToNext(s.step);
      return Promise.resolve();
    }
    return handler({
      step: s.step,
      orgId: s.orgId,
      inviteEmails: s.inviteEmails,
      schedule: s.schedule,
      athenaMode: s.athenaMode,
      starterTasks: s.starterTasks,
      runAsyncStep,
      provisionWorkspace,
      advanceToNext,
      setScheduleEditing: s.setScheduleEditing,
      onFinish,
    });
  }, [s, runAsyncStep, provisionWorkspace, advanceToNext, onFinish]);

  return buildOnboardingReturn({
    s,
    firstName: firstNameOf(session?.user.name),
    stepNumber: stepOffset + stepIndex + 1,
    totalSteps: stepOffset + steps.length,
    invited,
    backTarget,
    error,
    pending,
    setError,
    advanceToNext,
    onPrimary,
    onFinish,
  });
}
