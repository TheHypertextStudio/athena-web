'use client';

import { Button, Text } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { interpolate, stepCopy } from '@/components/onboarding/onboarding-copy';
import { StepAthena } from '@/components/onboarding/step-athena';
import { StepConnect } from '@/components/onboarding/step-connect';
import { StepFirstPlan } from '@/components/onboarding/step-first-plan';
import { StepIntent } from '@/components/onboarding/step-intent';
import { StepInvite } from '@/components/onboarding/step-invite';
import { StepPasskey } from '@/components/onboarding/step-passkey';
import { StepPlan } from '@/components/onboarding/step-plan';
import { StepRecovery } from '@/components/onboarding/step-recovery';
import { StepSchedule } from '@/components/onboarding/step-schedule';
import { useOnboardingFlow } from '@/components/onboarding/use-onboarding-flow';
import { WizardShell } from '@/components/onboarding/wizard-shell';
import { WorkspaceNameField } from '@/components/workspace-creation/workspace-name-field';

type Flow = ReturnType<typeof useOnboardingFlow>;

interface OnboardingStepBodyProps {
  readonly flow: Flow;
}

function OnboardingStepBody({ flow }: OnboardingStepBodyProps): JSX.Element | null {
  switch (flow.step) {
    case 'recovery':
      return (
        <StepRecovery
          codes={flow.recoveryCodes}
          onCodesReady={flow.setRecoveryCodes}
          onSavedChange={flow.setRecoverySaved}
        />
      );
    case 'intent':
      return <StepIntent value={flow.intent} onChange={flow.setIntent} />;
    case 'plan':
      return <StepPlan value={flow.planTier} onChange={flow.setPlanTier} />;
    case 'name':
      return (
        <WorkspaceNameField
          value={flow.orgName}
          onChange={flow.setOrgName}
          onSubmit={flow.onPrimary}
          canSubmit={flow.nameReady}
        />
      );
    case 'invite':
      return (
        <StepInvite
          emails={flow.inviteEmails}
          onAdd={flow.addInviteEmail}
          onRemove={flow.removeInviteEmail}
        />
      );
    case 'connect':
      return flow.orgId !== null ? (
        <StepConnect
          orgId={flow.orgId}
          onMirroredTotalChange={flow.setMirroredTotal}
          onCalendarConnected={flow.markCalendarConnected}
        />
      ) : null;
    case 'schedule':
      return (
        <StepSchedule
          value={flow.schedule}
          onChange={flow.setSchedule}
          editing={flow.scheduleEditing}
          onEditingChange={flow.setScheduleEditing}
          calendarConnected={flow.calendarConnected}
        />
      );
    case 'athena':
      return <StepAthena value={flow.athenaMode} onChange={flow.setAthenaMode} />;
    case 'first_plan':
      return (
        <StepFirstPlan
          tasks={flow.starterTasks}
          onAdd={flow.addStarterTask}
          onRemove={flow.removeStarterTask}
        />
      );
    case 'passkey':
      return <StepPasskey />;
  }
}

/**
 * First-run onboarding orchestrator delivering one decision per full-bleed screen, turnkey
 * 14-day Docket Pro trial activation, workday setup, and Athena introduction.
 */
export default function OnboardingPage(): JSX.Element {
  const flow = useOnboardingFlow();
  const copy = stepCopy(flow.step, {
    calendarConnected: flow.calendarConnected,
    orgName: flow.orgName,
  });
  const secondaryFooterButton =
    (flow.step === 'connect' && flow.mirroredTotal === 0) ||
    (flow.step === 'invite' && flow.inviteEmails.length === 0);

  return (
    <WizardShell
      stepKey={flow.step}
      stepNumber={flow.stepNumber}
      totalSteps={flow.totalSteps}
      totalKnown={flow.totalKnown}
      eyebrow={interpolate(copy.eyebrow, flow.firstName)}
      title={interpolate(copy.title, flow.firstName)}
      subtitle={copy.subtitle}
      onBack={flow.onBack}
      footer={
        <>
          {flow.error ? (
            <Text as="p" token="body-medium" tone="error" role="alert">
              {flow.error}
            </Text>
          ) : null}
          {flow.step === 'recovery' ? (
            <Button
              type="button"
              variant="ghost"
              disabled={flow.pending}
              onClick={flow.skipRecovery}
            >
              Skip for now
            </Button>
          ) : null}
          {flow.step === 'passkey' ? (
            <Button
              type="button"
              variant="ghost"
              disabled={flow.pending}
              onClick={flow.skipPasskey}
            >
              Skip for now
            </Button>
          ) : null}
          <Button
            type="button"
            variant={secondaryFooterButton ? 'secondary' : 'default'}
            disabled={flow.primaryDisabled}
            onClick={flow.onPrimary}
          >
            {flow.ctaLabel}
          </Button>
        </>
      }
    >
      <OnboardingStepBody flow={flow} />
    </WizardShell>
  );
}
