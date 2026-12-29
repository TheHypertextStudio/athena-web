export const CONTAINER_PORT: number;
export const IDLE_TIMEOUT_MS: number;
export const PRIMARY_IDLE_TIMEOUT_MS: number;
export const STANDBY_IDLE_TIMEOUT_MS: number;
export const FINAL_STARTUP_BUDGET_MS: number;
export const STARTUP_POLL_INITIAL_MS: number;
export const STARTUP_POLL_MAX_MS: number;
export const MAX_FAILOVER_CLONE_BYTES: number;

export const HEADER_FAILOVER_ALLOWED: string;
export const HEADER_CONTAINER_SLOT: string;
export const HEADER_CONTAINER_UNAVAILABLE: string;
export const HEADER_SLOT_PROBE: string;

export type ContainerSlot = 'primary' | 'standby';

export const CONTAINER_SLOTS: readonly ContainerSlot[];

export class ContainerUnavailableError extends Error {
  constructor(message: string, options?: ErrorOptions);
}

export interface ContainerTcpPort {
  fetch(request: Request): Promise<Response>;
}

export interface ContainerStartOptions {
  enableInternet: boolean;
  env: Record<string, string>;
}

export interface ContainerBinding {
  running: boolean;
  start(options: ContainerStartOptions): Promise<void> | void;
  getTcpPort(port: number): ContainerTcpPort;
  monitor?(): Promise<void>;
}

export interface ContainerControllerTimings {
  idleTimeoutMs?: number;
  primaryIdleTimeoutMs?: number;
  standbyIdleTimeoutMs?: number;
  finalStartupBudgetMs?: number;
  pollInitialMs?: number;
  pollMaxMs?: number;
}

export interface ContainerLogger {
  warn(message: string, context?: Record<string, unknown>): void;
}

export interface ContainerControllerOptions {
  container: ContainerBinding | undefined;
  env: Record<string, unknown>;
  routeMail(): Promise<void>;
  keepWarm(timeoutMs: number): Promise<void>;
  now?(): number;
  sleep?(ms: number): Promise<void>;
  portNumber?: number;
  timings?: ContainerControllerTimings;
  logger?: ContainerLogger;
}

export interface EnsureRunningOptions {
  budgetMs?: number;
  idleTimeoutMs?: number;
  slot?: string;
}

export interface ContainerController {
  ensureRunning(options?: EnsureRunningOptions): Promise<ContainerTcpPort>;
  handleRequest(request: Request): Promise<Response>;
  attachMonitor(): void;
  isReady(): boolean;
}

export interface UnavailableResponseOptions {
  internal?: boolean;
}

export interface DurableObjectStubLike {
  fetch(request: Request): Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

export interface FailoverWorkerEnv {
  DOCKET_API_CONTAINER: DurableObjectNamespaceLike;
}

export interface FailoverRouter {
  fetch(request: Request, env: FailoverWorkerEnv): Promise<Response>;
  getPreferredSlot(): ContainerSlot;
}

export function isRetryableContainerError(error: unknown): boolean;
export function isAlreadyRunningError(error: unknown): boolean;
export function collectContainerEnv(env: Record<string, unknown>): Record<string, string>;
export function buildContainerUnavailableResponse(options?: UnavailableResponseOptions): Response;
export function createContainerController(options: ContainerControllerOptions): ContainerController;
export function createFailoverRouter(initialSlot?: ContainerSlot): FailoverRouter;
export function routeWithFailover(request: Request, env: FailoverWorkerEnv): Promise<Response>;
