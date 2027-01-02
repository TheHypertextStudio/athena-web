import { meteredSummarizer, meteredTaskSynthesizer } from './services/usage-cost/provider-adapters';
import { MockAgentRuntime, RealProviderRuntime } from '@docket/athena/agent-session';
import type { AgentRuntime } from '@docket/athena/agent-session';
import type { AnthropicClientConfig } from '@docket/athena/anthropic';
import { MockSummarizer } from '@docket/athena/digest';
import type { Summarizer } from '@docket/athena/digest';
import { MockTaskSynthesizer } from '@docket/athena/task-drafting/adapters/deterministic';

import type { TaskExpansionSynthesizer } from '@docket/athena/task-expansion';
import type { AgentTurnRuntime } from '@docket/athena/turn';
import { resolveModelBackend } from '@docket/athena/turn/model-backend';
import type { ModelBackendEnv } from '@docket/athena/turn/model-backend';
import { InMemoryBillingGateway } from '@docket/billing/adapters/in-memory';
import { RealStripeGateway } from '@docket/billing/adapters/stripe';
import type { BillingGateway } from '@docket/billing/contracts';
import type { BlobStore } from '@docket/blob-store';
import { MockNotionMirror } from '@docket/connections/notion/adapters/in-memory';
import { NotionMirrorClient } from '@docket/connections/notion/adapters/notion-sdk';
import type { NotionMirrorPort } from '@docket/connections/notion/mirror-port';
import { isRealValue } from '@docket/env';
import {
  CapturePushSender,
  CaptureSmsSender,
  LinearAgentClient,
  MockLinearAgent,
  MockMcpConnector,
  MockConnector,
  MockObserver,
  MockUnfurler,
  RealLinearAgentPort,
  RealMcpConnector,
  RealPushSender,
  RealConnector,
  RealGitHubObserver,
  RealNotionObserver,
  RealLinearObserver,
  RealSlackObserver,
  RealSmsSender,
  RealUnfurler,
  pushConfigFromEnv,
  smsConfigFromEnv,
} from '@docket/integrations';
import type {
  Connector,
  ConnectorProvider,
  LinearAgentPort,
  McpConnector,
  Observer,
  ObserverProvider,
  PushSender,
  SmsSender,
  Unfurler,
} from '@docket/integrations';
import { buildInboundReceiverFromEnv, buildMailerFromEnv } from '@docket/mail';
import type { InboundMailReceiver, Mailer } from '@docket/mail';
import { configureNotificationTransports } from '@docket/notifications/dispatch';
import type { TaskSynthesizer } from '@docket/work/task-drafting';

import { buildBlobStore } from './container-blob-store';
import { toAppRuntimeEnv, type AppRuntimeEnv } from './container-runtime-env';
import { observeMailer } from './services/mail-observability';
import {
  CapturePhoneVerificationProvider,
  type PhoneVerificationProvider,
  TwilioVerifyProvider,
} from './routes/phone-verification-provider';
import {
  CaptureTelephonyProvider,
  type TelephonyProvider,
  TwilioTelephony,
} from './routes/twilio-telephony';
import { resolveVoiceProvider, type VoiceRealtimeProvider } from './routes/voice-provider';
import {
  DeterministicPlaceGeocoder,
  MapboxPlaceGeocoder,
  type PlaceGeocoder,
} from './services/work-location/place-geocoder';
import { configureDayBoundaryPort } from './container-day-boundary';

export { toAppRuntimeEnv } from './container-runtime-env';
export type { AppRuntimeEnv } from './container-runtime-env';

/** Service dependencies shared by API route handlers and background execution paths. */
export interface AppContainer {
  readonly billing: BillingGateway;
  readonly agentRuntime: AgentRuntime;
  readonly agentTurn: AgentTurnRuntime;
  readonly summarizer: Summarizer;
  readonly taskSynthesizer: TaskSynthesizer;
  /** The task-description expansion boundary. */
  readonly taskExpander: TaskExpansionSynthesizer;
  readonly mailer: Mailer;
  /** The receiving edge: authenticates and normalizes one inbound-mail webhook request. */
  readonly inboundMail: InboundMailReceiver;
  readonly mcpConnector: McpConnector;
  readonly sms: SmsSender;
  /** Provider-owned phone-number verification boundary. */
  readonly phoneVerification: PhoneVerificationProvider;
  /** Outbound calls and active-call termination. */
  readonly telephony: TelephonyProvider;
  readonly push: PushSender;
  /** The realtime speech backend behind Athena's browser voice mode. */
  readonly voice: VoiceRealtimeProvider;
  readonly blob: BlobStore;
  readonly unfurler: Unfurler;
  /** Address-search provider for user-owned saved places. */
  readonly placeGeocoder: PlaceGeocoder;
}

/**
 * Project the container's runtime configuration onto the model-backend seam's own input.
 *
 * @remarks
 * The seam reads a deliberately small slice — which tier, which endpoint, which credential — so
 * that adding a backend never means widening this container's environment surface.
 */
export function toModelBackendEnv(runtimeEnv: AppRuntimeEnv): ModelBackendEnv {
  return {
    ...(runtimeEnv.APP_MODE ? { APP_MODE: runtimeEnv.APP_MODE } : {}),
    ...(runtimeEnv.ANTHROPIC_API_KEY ? { ANTHROPIC_API_KEY: runtimeEnv.ANTHROPIC_API_KEY } : {}),
    ...(runtimeEnv.CLOUDFLARE_AI_GATEWAY_BASE_URL
      ? { CLOUDFLARE_AI_GATEWAY_BASE_URL: runtimeEnv.CLOUDFLARE_AI_GATEWAY_BASE_URL }
      : {}),
    ...(runtimeEnv.CLOUDFLARE_AI_GATEWAY_TOKEN
      ? { CLOUDFLARE_AI_GATEWAY_TOKEN: runtimeEnv.CLOUDFLARE_AI_GATEWAY_TOKEN }
      : {}),
    ...(runtimeEnv.GOOGLE_CLOUD_PROJECT
      ? { GOOGLE_CLOUD_PROJECT: runtimeEnv.GOOGLE_CLOUD_PROJECT }
      : {}),
    ...(runtimeEnv.GOOGLE_CLOUD_LOCATION
      ? { GOOGLE_CLOUD_LOCATION: runtimeEnv.GOOGLE_CLOUD_LOCATION }
      : {}),
    ...(runtimeEnv.ATHENA_MODEL ? { ATHENA_MODEL: runtimeEnv.ATHENA_MODEL } : {}),
  };
}

/** Resolve the shared direct-or-Gateway Anthropic configuration for live Athena adapters. */
export function anthropicConfigFromEnv(runtimeEnv: AppRuntimeEnv): AnthropicClientConfig {
  const apiKey = required('ANTHROPIC_API_KEY', runtimeEnv.ANTHROPIC_API_KEY);
  const baseURL = runtimeEnv.CLOUDFLARE_AI_GATEWAY_BASE_URL;
  const gatewayToken = runtimeEnv.CLOUDFLARE_AI_GATEWAY_TOKEN;
  return baseURL && gatewayToken ? { apiKey, baseURL, gatewayToken } : { apiKey };
}

/** Build the real Stripe boundary without consulting the public Checkout feature flag. */
export function buildStripeBillingGateway(runtimeEnv: AppRuntimeEnv): BillingGateway {
  const priceKey =
    runtimeEnv.STRIPE_PRICE_DOCKET_PRO ??
    runtimeEnv.DOCKET_PRICE_LOOKUP_DOCKET_PRO ??
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- One-release compatibility for the former Docket Team configuration.
    runtimeEnv.STRIPE_PRICE_TEAM ??
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- One-release compatibility for the former Docket Team configuration.
    runtimeEnv.DOCKET_PRICE_LOOKUP_TEAM;
  return new RealStripeGateway({
    secretKey: required('STRIPE_SECRET_KEY', runtimeEnv.STRIPE_SECRET_KEY),
    expectedAccountId: required(
      'STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID',
      runtimeEnv.STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID,
    ),
    ...(priceKey ? { priceKey } : {}),
    ...(runtimeEnv.STRIPE_WEBHOOK_SECRET
      ? { webhookSecret: runtimeEnv.STRIPE_WEBHOOK_SECRET }
      : {}),
    ...(runtimeEnv.STRIPE_BILLING_PORTAL_CONFIG_ID
      ? { portalConfigId: runtimeEnv.STRIPE_BILLING_PORTAL_CONFIG_ID }
      : {}),
  });
}

/**
 * Build the Notion mirror client for one integration.
 *
 * @param token - The provider access token used outside local/test mode.
 * @param options - Runtime override and local integration scope.
 * @returns the real provider client or an integration-scoped local adapter.
 */
export function buildNotionMirror(
  token: string | undefined,
  options: NotionMirrorBuildOptions = {},
): NotionMirrorPort {
  const runtimeEnv = options.runtimeEnv ?? toAppRuntimeEnv();
  // Same seam as `buildConnector`: the whole provision → project → pull-back flow has to run on a
  // laptop with no Notion workspace, per the zero-external-accounts rule.
  if (localMode(runtimeEnv)) {
    const { integrationId } = options;
    if (integrationId === undefined) return new MockNotionMirror();
    const existing = localNotionMirrors.get(integrationId);
    if (existing !== undefined) return existing;
    const created = new MockNotionMirror();
    localNotionMirrors.set(integrationId, created);
    return created;
  }
  return new NotionMirrorClient(required('NOTION_ACCESS_TOKEN', token));
}

/**
 * Build the connector for a provider, mocked in local/test mode.
 *
 * @param provider - The connector provider.
 * @param token - The OAuth access token.
 * @param runtimeEnv - Optional runtime configuration override for tests.
 */
export function buildConnector(
  provider: ConnectorProvider,
  token: string | undefined,
  runtimeEnv: AppRuntimeEnv = toAppRuntimeEnv(),
): Connector {
  // `now` is supplied in local mode so the mock's activity fixtures land in *today's* window.
  // Without it the mock anchors to its fixed sample instant, and the whole offline pipeline —
  // poll, narrate, review — would correctly find nothing every day after the fixtures were written.
  if (localMode(runtimeEnv)) return new MockConnector({ provider, now: new Date().toISOString() });
  return new RealConnector({
    provider,
    accessToken: required(`${provider.toUpperCase()}_ACCESS_TOKEN`, token),
    ...(connectorApiBase(provider, runtimeEnv)
      ? { apiBase: connectorApiBase(provider, runtimeEnv) }
      : {}),
  });
}

/**
 * Build a webhook observer for a provider.
 *
 * @param provider - The observer provider whose webhook payloads are handled.
 * @param runtimeEnv - Optional runtime configuration override for tests.
 */
export function buildObserver(
  provider: ObserverProvider,
  runtimeEnv: AppRuntimeEnv = toAppRuntimeEnv(),
): Observer {
  if (localMode(runtimeEnv)) return new MockObserver({ provider });
  switch (provider) {
    case 'linear':
      return new RealLinearObserver({
        signingSecret: required('LINEAR_WEBHOOK_SECRET', runtimeEnv.LINEAR_WEBHOOK_SECRET),
      });
    case 'github':
      return new RealGitHubObserver({
        signingSecret: required('GITHUB_APP_WEBHOOK_SECRET', runtimeEnv.GITHUB_APP_WEBHOOK_SECRET),
      });
    case 'notion':
      return new RealNotionObserver({
        verificationToken: required('NOTION_WEBHOOK_TOKEN', runtimeEnv.NOTION_WEBHOOK_TOKEN),
      });
    case 'slack':
      return new RealSlackObserver({
        signingSecret: required('SLACK_SIGNING_SECRET', runtimeEnv.SLACK_SIGNING_SECRET),
      });
    default:
      throw new Error(`No active observer implementation for legacy provider: ${provider}`);
  }
}

/**
 * Build a Linear **Agent** platform client for one workspace's install.
 *
 * @remarks
 * Distinct from {@link buildConnector}'s `linear` case: that builds the data-sync connector
 * client, this builds the app-level Agent boundary client an org's stored `linear_agent`
 * credential authenticates. Returns the {@link LinearAgentPort} interface rather than the
 * concrete real/mock class: the real {@link LinearAgentClient} is a thin GraphQL transport
 * (`client.query(...)`) that the free functions `agentActivityCreate`/`agentSessionUpdate` from
 * `@docket/integrations` wrap, while {@link MockLinearAgent} exposes those same names directly as
 * instance methods (no `client` argument, no network) — {@link RealLinearAgentPort} adapts the
 * former to the latter's shape so every caller (the webhook receiver, the outbound relay) calls
 * `client.agentActivityCreate(input)`/`client.agentSessionUpdate(input)` uniformly, real or mock,
 * with no `instanceof` branching.
 *
 * @param accessToken - The workspace's unsealed Agent install access token (required in
 *   production; ignored in local/test mode, where the mock needs no credential).
 * @param runtimeEnv - Optional runtime configuration override for tests.
 */
export function buildLinearAgentClient(
  accessToken: string | undefined,
  runtimeEnv: AppRuntimeEnv = toAppRuntimeEnv(),
): LinearAgentPort {
  if (localMode(runtimeEnv)) return new MockLinearAgent();
  return new RealLinearAgentPort(
    new LinearAgentClient(required('LINEAR_AGENT_ACCESS_TOKEN', accessToken)),
  );
}

/**
 * Construct the API dependency container for the current runtime mode.
 *
 * @param runtimeEnv - Optional runtime configuration override for tests.
 */
export function buildAppContainer(runtimeEnv: AppRuntimeEnv = toAppRuntimeEnv()): AppContainer {
  const mock = localMode(runtimeEnv);
  // Athena's turns go through the model-backend seam rather than being constructed here, so
  // "which model, reached how, paid for by whom" is one decision with one implementation:
  // Cloudflare's model router on Docket's keys by default, an operator's own Lovelace Lattice
  // instance when they configure one, and the deterministic script locally.
  const modelBackend = lazyValue(() => resolveModelBackend(toModelBackendEnv(runtimeEnv)));
  const resolvers: ContainerResolvers = {
    billing: lazyValue(() =>
      usesRealBilling(runtimeEnv)
        ? buildStripeBillingGateway(runtimeEnv)
        : new InMemoryBillingGateway(),
    ),
    agentRuntime: lazyValue(() =>
      mock ? new MockAgentRuntime() : new RealProviderRuntime(anthropicConfigFromEnv(runtimeEnv)),
    ),
    agentTurn: lazyValue(() => modelBackend().turnRuntime()),
    summarizer: lazyValue(() =>
      mock ? new MockSummarizer() : meteredSummarizer(anthropicConfigFromEnv(runtimeEnv)),
    ),
    taskSynthesizer: lazyValue(() =>
      mock ? new MockTaskSynthesizer() : meteredTaskSynthesizer(anthropicConfigFromEnv(runtimeEnv)),
    ),
    taskExpander: lazyValue(() =>
      mock ? new MockTaskSynthesizer() : meteredTaskSynthesizer(anthropicConfigFromEnv(runtimeEnv)),
    ),
    mailer: lazyValue(() => buildMailer(runtimeEnv)),
    // The receiving edge is lazy for the same reason the sending one is: production refuses to
    // build it without a signing secret, and a deploy that never receives mail should not be
    // blocked at boot by a credential it does not use.
    inboundMail: lazyValue(() => buildInboundReceiver(runtimeEnv)),
    mcpConnector: lazyValue(() => (mock ? new MockMcpConnector() : new RealMcpConnector())),
    sms: lazyValue(() => buildSmsSender(runtimeEnv)),
    phoneVerification: lazyValue(() => buildPhoneVerificationProvider(runtimeEnv)),
    telephony: lazyValue(() => buildTelephonyProvider(runtimeEnv)),
    // Voice resolves through the same real/mock seam every other boundary uses, and is lazy for
    // the same reason the mailer is: a deploy that never opens a voice session must not be blocked
    // at boot by a credential it does not use.
    voice: lazyValue(() => resolveVoiceProvider(runtimeEnv)),
    push: lazyValue(() => buildPushSender(runtimeEnv)),
    unfurler: lazyValue(() => (mock ? new MockUnfurler() : new RealUnfurler())),
    blob: lazyValue(() => buildBlobStore(runtimeEnv)),
    placeGeocoder: lazyValue(() => buildPlaceGeocoder(runtimeEnv)),
  };

  // `@docket/notifications/dispatch`'s adapters have no DI container of their own — register this
  // container's own lazy mailer/sms/push accessors once so a dispatch from ANY caller in this
  // process (this app's routes, or `@docket/auth`'s recovery hooks) resolves the same transports
  // this container itself would, without forcing early construction of ones nothing uses yet.
  configureNotificationTransports({
    mailer: resolvers.mailer,
    sms: resolvers.sms,
    push: resolvers.push,
  });
  configureDayBoundaryPort(runtimeEnv.DAY_BOUNDARY_MCP_URL);

  return createLazyContainer(resolvers);
}

/** Return the memoized process-wide API dependency container. */
export function getContainer(): AppContainer {
  return (cached ??= buildAppContainer());
}

interface NotionMirrorBuildOptions {
  readonly runtimeEnv?: AppRuntimeEnv;
  readonly integrationId?: string;
}

interface TwilioVoiceConfig {
  readonly accountSid: string;
  readonly authToken: string;
  readonly phoneNumber: string;
}

interface TwilioVerifyConfig {
  readonly apiKeySid: string;
  readonly apiKeySecret: string;
  readonly serviceSid: string;
}

type ContainerResolvers = {
  readonly [K in keyof AppContainer]: () => AppContainer[K];
};

const localNotionMirrors = new Map<string, MockNotionMirror>();
let cached: AppContainer | undefined;

function localMode(runtimeEnv: AppRuntimeEnv): boolean {
  return runtimeEnv.APP_MODE === 'local' || runtimeEnv.APP_MODE === 'test';
}

function required(name: string, value: string | undefined): string {
  if (!isRealValue(value)) throw new Error(`Missing required production config: ${name}`);
  return value;
}

function connectorApiBase(
  provider: ConnectorProvider,
  runtimeEnv: AppRuntimeEnv,
): string | undefined {
  switch (provider) {
    case 'github':
      return runtimeEnv.GITHUB_API_BASE;
    case 'linear':
      return runtimeEnv.LINEAR_API_BASE;
    case 'gmail':
      return runtimeEnv.GOOGLE_GMAIL_API_BASE;
    case 'calendar':
      return runtimeEnv.GOOGLE_CALENDAR_API_BASE;
    case 'gtasks':
      return runtimeEnv.GOOGLE_TASKS_API_BASE;
    default:
      return undefined;
  }
}

function buildMailer(runtimeEnv: AppRuntimeEnv): Mailer {
  const mailer = buildMailerFromEnv({
    APP_MODE: runtimeEnv.APP_MODE ?? 'production',
    ...(runtimeEnv.RESEND_API_KEY ? { RESEND_API_KEY: runtimeEnv.RESEND_API_KEY } : {}),
    ...(runtimeEnv.SMTP_HOST ? { SMTP_HOST: runtimeEnv.SMTP_HOST } : {}),
    ...(runtimeEnv.SMTP_PORT ? { SMTP_PORT: runtimeEnv.SMTP_PORT } : {}),
    ...(runtimeEnv.SMTP_SECURE ? { SMTP_SECURE: runtimeEnv.SMTP_SECURE } : {}),
    ...(runtimeEnv.SMTP_USER ? { SMTP_USER: runtimeEnv.SMTP_USER } : {}),
    ...(runtimeEnv.SMTP_PASS ? { SMTP_PASS: runtimeEnv.SMTP_PASS } : {}),
    ...(runtimeEnv.MAIL_FROM ? { MAIL_FROM: runtimeEnv.MAIL_FROM } : {}),
    ...(runtimeEnv.MAIL_SUPPORT_FROM ? { MAIL_SUPPORT_FROM: runtimeEnv.MAIL_SUPPORT_FROM } : {}),
    ...(runtimeEnv.MAIL_SECURITY_FROM ? { MAIL_SECURITY_FROM: runtimeEnv.MAIL_SECURITY_FROM } : {}),
  });
  return localMode(runtimeEnv) ? mailer : observeMailer(mailer);
}

/**
 * Build the inbound-mail receiver for the current mode.
 *
 * @remarks
 * The receiving mirror of {@link buildMailer}. Local and test always get the offline fixture
 * adapter, so the whole delivery pipeline runs with no provider account; production requires
 * both the API key and the webhook signing secret and refuses to construct without them, because
 * an unauthenticated receiving endpoint is worse than no receiving endpoint.
 */
function buildInboundReceiver(runtimeEnv: AppRuntimeEnv): InboundMailReceiver {
  return buildInboundReceiverFromEnv({
    APP_MODE: runtimeEnv.APP_MODE ?? 'production',
    ...(runtimeEnv.RESEND_API_KEY ? { RESEND_API_KEY: runtimeEnv.RESEND_API_KEY } : {}),
    ...(runtimeEnv.RESEND_RECEIVING_API_KEY
      ? { RESEND_RECEIVING_API_KEY: runtimeEnv.RESEND_RECEIVING_API_KEY }
      : {}),
    ...(runtimeEnv.RESEND_INBOUND_WEBHOOK_SECRET
      ? { RESEND_INBOUND_WEBHOOK_SECRET: runtimeEnv.RESEND_INBOUND_WEBHOOK_SECRET }
      : {}),
    ...(runtimeEnv.RESEND_RECEIVING_API_BASE
      ? { RESEND_RECEIVING_API_BASE: runtimeEnv.RESEND_RECEIVING_API_BASE }
      : {}),
  });
}

function buildSmsSender(runtimeEnv: AppRuntimeEnv): SmsSender {
  if (localMode(runtimeEnv)) return new CaptureSmsSender();
  const smsConfig = smsConfigFromEnv(runtimeEnv);
  if (!smsConfig) {
    throw new Error('Missing required production SMS config: SMS_ENDPOINT, SMS_API_KEY, SMS_FROM');
  }
  return new RealSmsSender(smsConfig);
}

function buildPhoneVerificationProvider(runtimeEnv: AppRuntimeEnv): PhoneVerificationProvider {
  if (localMode(runtimeEnv)) return new CapturePhoneVerificationProvider();
  const config = twilioVerifyConfig(runtimeEnv);
  return new TwilioVerifyProvider({
    apiKeySid: config.apiKeySid,
    apiKeySecret: config.apiKeySecret,
    serviceSid: config.serviceSid,
  });
}

function buildTelephonyProvider(runtimeEnv: AppRuntimeEnv): TelephonyProvider {
  if (localMode(runtimeEnv)) return new CaptureTelephonyProvider();
  const config = twilioVoiceConfig(runtimeEnv);
  return new TwilioTelephony({
    accountSid: config.accountSid,
    authToken: config.authToken,
    from: config.phoneNumber,
  });
}

/** Validate the production voice configuration independently from Verify. */
function twilioVoiceConfig(runtimeEnv: AppRuntimeEnv): TwilioVoiceConfig {
  return {
    accountSid: required('TWILIO_ACCOUNT_SID', runtimeEnv.TWILIO_ACCOUNT_SID),
    authToken: required('TWILIO_AUTH_TOKEN', runtimeEnv.TWILIO_AUTH_TOKEN),
    phoneNumber: required('TWILIO_PHONE_NUMBER', runtimeEnv.TWILIO_PHONE_NUMBER),
  };
}

/** Validate the production Verify credentials without requiring a voice number. */
function twilioVerifyConfig(runtimeEnv: AppRuntimeEnv): TwilioVerifyConfig {
  return {
    apiKeySid: required('TWILIO_VERIFY_API_KEY_SID', runtimeEnv.TWILIO_VERIFY_API_KEY_SID),
    apiKeySecret: required('TWILIO_VERIFY_API_KEY_SECRET', runtimeEnv.TWILIO_VERIFY_API_KEY_SECRET),
    serviceSid: required('TWILIO_VERIFY_SERVICE_SID', runtimeEnv.TWILIO_VERIFY_SERVICE_SID),
  };
}

function buildPushSender(runtimeEnv: AppRuntimeEnv): PushSender {
  if (localMode(runtimeEnv)) return new CapturePushSender();
  const pushConfig = pushConfigFromEnv(runtimeEnv);
  if (!pushConfig) {
    throw new Error(
      'Missing required production push config: PUSH_ENDPOINT, PUSH_API_KEY, PUSH_APP_ID',
    );
  }
  return new RealPushSender(pushConfig);
}

function usesRealBilling(runtimeEnv: AppRuntimeEnv): boolean {
  if (!localMode(runtimeEnv)) return true;
  if (runtimeEnv.APP_MODE !== 'local') return false;
  const hasCanary =
    runtimeEnv.BILLING_CANARY_EMAILS?.split(',').some((email) => email.trim().length > 0) ?? false;
  return runtimeEnv.BILLING_ENABLED === true || hasCanary;
}

function buildPlaceGeocoder(runtimeEnv: AppRuntimeEnv): PlaceGeocoder {
  if (localMode(runtimeEnv)) return new DeterministicPlaceGeocoder();
  return new MapboxPlaceGeocoder({
    accessToken: required('MAPBOX_ACCESS_TOKEN', runtimeEnv.MAPBOX_ACCESS_TOKEN),
  });
}

function createLazyContainer(resolvers: ContainerResolvers): AppContainer {
  return {
    get billing() {
      return resolvers.billing();
    },
    get agentRuntime() {
      return resolvers.agentRuntime();
    },
    get agentTurn() {
      return resolvers.agentTurn();
    },
    get summarizer() {
      return resolvers.summarizer();
    },
    get taskSynthesizer() {
      return resolvers.taskSynthesizer();
    },
    get taskExpander() {
      return resolvers.taskExpander();
    },
    get mailer() {
      return resolvers.mailer();
    },
    get inboundMail() {
      return resolvers.inboundMail();
    },
    get mcpConnector() {
      return resolvers.mcpConnector();
    },
    get sms() {
      return resolvers.sms();
    },
    get phoneVerification() {
      return resolvers.phoneVerification();
    },
    get telephony() {
      return resolvers.telephony();
    },
    get voice() {
      return resolvers.voice();
    },
    get push() {
      return resolvers.push();
    },
    get blob() {
      return resolvers.blob();
    },
    get unfurler() {
      return resolvers.unfurler();
    },
    get placeGeocoder() {
      return resolvers.placeGeocoder();
    },
  };
}

function lazyValue<T>(create: () => T): () => T {
  let value: T | undefined;
  return () => (value ??= create());
}
