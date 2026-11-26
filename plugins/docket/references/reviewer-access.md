# Docket reviewer access standard

Run automated acceptance in staging. Give marketplace reviewers an isolated demo environment and
a dedicated account. Never use an operator's account, production customer records or copied grants.
A shared recovery code, imported browser session or disabled authentication is not reviewer access.

## Separate acceptance from review

For engineering acceptance, use ordinary staging sign-in and the native host OAuth flow. Passkeys
remain valid here: the operator completes their own identity ceremony. Create all sample work in a
dedicated staging workspace. Record the deployed service, database boundary and tested endpoint
privately before writes. Real local OAuth can establish development behavior; label it development,
not hosted staging or production acceptance.

For marketplace review, provide reusable sign-in that works on a reviewer's device without an
operator, passkey transfer, one-time code, MFA approval or private network. The current passkey-only
sign-in does not meet that requirement. Provide an explicit reviewer password sign-in in an isolated
review deployment; do not change the production account policy to satisfy a review form.

## Reviewer sign-in contract

Use the existing authentication library's password verification, session handling, rate limits and
OAuth authorization flow. Enable reviewer password sign-in only in an explicitly configured staging
review deployment. Reject configuration that enables it in production. Keep it off by default.

Provision named review principals administratively from an allowlist; disable public password
signup and password recovery for this route. Store only password hashes in the identity store and
keep generated credentials in the approved secret store. Show a clear review-environment label.
Account creation, password setting and OAuth consent must not grant workspace administration.

Give each marketplace its own review principal, synthetic workspace and normal member role. Grant
only the work reads and writes needed by the submitted cases. Do not connect real mail, calendars,
payments, devices or other customer systems. Disable billing, invitations, administration and agent
execution for those principals unless a submitted case explicitly requires an isolated fixture.

Test the login from a fresh browser and both hosts. A wrong password, an unlisted identity, an expired
session and a read-only OAuth grant must fail through normal authentication or authorization. The
read-only grant must be unable to update the disposable task; inspect the saved task afterwards.

## Keep review reproducible

Seed meaningful work that supports the packaged review cases. Provide the exact login URL,
workspace name and short case instructions through the portal's private fields. Keep passwords,
passkeys, codes, session tokens and private host traces outside source and release ZIPs.

Assign an operator to maintain access throughout active review and future reviews. Rotate exposed
or replaced credentials, update the portal's private details, revoke obsolete OAuth grants and reset
sample data through a bounded fixture procedure. Preserve the named review environment and source
revision so results can be compared without rebuilding a personal account setup.

## Match the submitted endpoint

The review account must authenticate to the server declared in the submitted draft. A staging
account cannot authenticate to production. Confirm that the marketplace supports the dedicated
review environment before using it for review. If it requires the production server, obtain an
explicitly approved demo-tenant arrangement; do not silently run acceptance in production or relabel
a staging connection as the published service. Keep the submission gate open until that arrangement
and its real account are verified.

The plugin does not implement this sign-in capability. Reviewer password sign-in requires a bounded
authentication feature with production-rejection tests and a reviewed deployment. This standard
defines the required result; it does not claim that an account or login route has been provisioned.

Reference: [OpenAI reviewer-access requirements](https://developers.openai.com/plugins/deploy/submission).
