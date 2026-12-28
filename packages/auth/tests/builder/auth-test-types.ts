/** Helper types for `packages/auth/tests/builder/auth.test.ts`. */

/** Minimal request context passed to registration verification hooks. */
export interface RegistrationCtx {
  headers: Headers;
}

/** Registration info shape verified in passkey registration tests. */
export interface RegistrationInfoShape {
  aaguid: string;
  userVerified: boolean;
  credentialDeviceType: 'singleDevice' | 'multiDevice';
  credentialBackedUp: boolean;
}

/** Verification wrapper passed to passkey registration hooks. */
export interface RegistrationVerificationShape {
  registrationInfo: RegistrationInfoShape;
}

/** User identity passed to passkey registration hooks. */
export interface RegistrationUserShape {
  id: string;
  name: string;
}

/** Client data response fields inspected in registration tests. */
export interface RegistrationClientResponse {
  transports?: string[];
}

/** Client data payload passed to passkey registration hooks. */
export interface RegistrationClientDataShape {
  response: RegistrationClientResponse;
}

/** Arguments passed to passkey registration `afterVerification`. */
export interface RegistrationAfterVerificationArgs {
  ctx: RegistrationCtx;
  verification: RegistrationVerificationShape;
  user: RegistrationUserShape;
  clientData: RegistrationClientDataShape;
}

/** Authentication info fields inspected in passkey sign-in tests. */
export interface AuthenticationInfoShape {
  userVerified: boolean;
}

/** Verification wrapper passed to passkey authentication hooks. */
export interface AuthenticationVerificationShape {
  authenticationInfo: AuthenticationInfoShape;
}

/** Client data payload passed to passkey authentication hooks. */
export interface AuthenticationClientDataShape {
  id: string;
}

/** Arguments passed to passkey authentication `afterVerification`. */
export interface AuthenticationAfterVerificationArgs {
  ctx: unknown;
  verification: AuthenticationVerificationShape;
  clientData: AuthenticationClientDataShape;
}

/** Internal adapter context passed to `resolveUser`. */
export interface ResolveUserContext {
  internalAdapter: unknown;
}

/** Request context wrapper passed to `resolveUser`. */
export interface ResolveUserCtx {
  context: ResolveUserContext;
}

/** Arguments passed to passkey `resolveUser`. */
export interface ResolveUserArgs {
  ctx: ResolveUserCtx;
  context: string;
}
