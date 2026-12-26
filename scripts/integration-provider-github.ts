import { randomBytes } from 'node:crypto';

import { appName, encodePrivateKeyInput } from './integration-provider-inputs';
import type { ProviderGroup, ProviderStep } from './integration-providers';

/** A fresh 48-hex-char secret (24 random bytes) — the GitHub webhook signing secret. */
function generateHexSecret(): string {
  return randomBytes(24).toString('hex');
}

/** Where the finished app shows the two values sign-in needs. */
const SIGN_IN_KEY_STEPS: readonly ProviderStep[] = [
  {
    note: [
      'Back on the General tab under "About", right below the App ID, there is a',
      '"Client ID:" that starts with "Iv" (for example, Iv23liaJucynJMw2pdf3).',
      '',
      'Copy it and paste it here.',
    ],
    var: 'GITHUB_APP_CLIENT_ID',
  },
  {
    note: [
      'Still on the General tab, scroll down to the "Client secrets" section and click',
      '"Generate a new client secret". GitHub shows the secret once and warns you that you',
      'will not be able to see it again — so copy it right away and paste it here.',
    ],
    var: 'GITHUB_APP_CLIENT_SECRET',
  },
];

/** GitHub App setup metadata and operator instructions. */
export const GITHUB_PROVIDER_GROUP: ProviderGroup = {
  id: 'github',
  title: 'GitHub Integration Set-up',
  label: 'GitHub App',
  consoleUrl: 'https://github.com/settings/apps',
  vars: [
    'GITHUB_APP_ID',
    'GITHUB_APP_SLUG',
    'GITHUB_APP_CLIENT_ID',
    'GITHUB_APP_CLIENT_SECRET',
    'GITHUB_APP_PRIVATE_KEY',
    'GITHUB_APP_WEBHOOK_SECRET',
  ],
  requiredVars: ['GITHUB_APP_CLIENT_ID', 'GITHUB_APP_CLIENT_SECRET'],
  optionalVars: [
    'GITHUB_APP_ID',
    'GITHUB_APP_SLUG',
    'GITHUB_APP_PRIVATE_KEY',
    'GITHUB_APP_WEBHOOK_SECRET',
  ],
  optionalLabel: 'GitHub connector and webhook firehose',
  steps: (env, urls) => {
    // Homepage + the OAuth/connect callbacks are browser-facing (product origin); only the
    // webhook is the API origin (GitHub's servers POST it directly).
    const homepage = urls.webBases[0] ?? urls.apiBase;
    return [
      {
        note: [
          'GitHub uses one GitHub App for Docket sign-in. The same app can later power the',
          'issue and pull-request connector plus its real-time webhook firehose; those optional',
          'settings are handled in a separate section after the app exists.',
          '',
          'Setting up locally? This is optional — local dev runs against a built-in mock, so you',
          'can press Enter past these prompts to skip and wire up GitHub later.',
          '',
          'Otherwise, open the New GitHub App page and click "New GitHub App":',
          '',
          '  https://github.com/organizations/<your-org>/settings/apps',
          '',
          "(Can't find it? Organization settings → Developer settings → GitHub Apps.) Leave that",
          'tab open — the next steps walk straight down the form.',
        ],
      },
      {
        note: [
          'Up top, give it a name and a homepage.',
          '',
          '  • GitHub App name: Docket  (or "Docket (your-org)" if that name is taken)',
          `  • Homepage URL:    ${homepage}`,
        ],
      },
      {
        note: [
          'Find the "Identifying and authorizing users" section — this is how sign-in returns',
          'the user to Docket. This is browser-facing, so it goes',
          'on the product origin(s), not the API host.',
          '',
          'In "Callback URL", add the sign-in callback for every Docket frontend:',
          '',
          ...urls.webBases.map((web) => `  • ${web}/api/auth/callback/github`),
          '',
          `For ${env}, use the ${appName(env)} app. In prod, oAuthProxy means you register ONLY`,
          'the production callbacks and previews proxy through them — see the env-and-bootstrap spec.',
          '',
          'Under "Post installation", clear "Request user authorization (OAuth) during',
          'installation". Then set the Setup URL to:',
          '',
          ...urls.webBases.map((web) => `  • ${web}/internal/integrations/github/callback`),
          '',
          'and select:',
          '',
          '  • "Redirect on update" under the Post installation section',
          '',
          "The Setup URL receives GitHub's installation id after the person chooses an account",
          'and repositories. It is separate from the sign-in callback above.',
        ],
      },
      {
        note: [
          'Create the app now. At the bottom, under "Where can this GitHub App be installed?",',
          'choose "Any account", then click the big green "Create GitHub App" button. This',
          'lets each workspace choose the GitHub account or organization and repositories it',
          'wants Docket to access during the one-click connection ceremony.',
          '',
          "GitHub drops you on the app's General settings tab. The sign-in credentials come next;",
          'optional connector and webhook settings are handled separately after that.',
        ],
      },
      ...SIGN_IN_KEY_STEPS,
    ];
  },
  optionalSteps: (env, urls) => [
    {
      note: [
        'Now configure the optional GitHub connector in the app settings sidebar.',
        '',
        'Open "Permissions & events" in the sidebar. Docket only reads — keep it least-privilege:',
        '',
        '  • Repository permissions → Issues:         Read-only',
        '  • Repository permissions → Pull requests:  Read-only',
        '  • Repository permissions → Contents:       Read-only',
        '  • Account permissions → Email addresses:   Read-only',
        '',
        'GitHub turns Metadata to Read-only automatically when repository access is configured.',
      ],
    },
    {
      note: [
        'In the same "Permissions & events" section, enable only these webhook events:',
        '',
        '  • Issues',
        '  • Issue comment',
        '  • Pull request',
        '  • Pull request review comment',
        '  • Push',
        '',
        'The event checkboxes appear in this sidebar after the permissions are set.',
      ],
    },
    {
      note:
        env === 'local'
          ? [
              'Skip the webhook for local development. Leave "Active" unchecked; local Docket',
              'uses a built-in mock and does not need a public webhook target.',
            ]
          : [
              'Configure the optional webhook firehose:',
              '',
              '  • Tick "Active".',
              `  • Webhook URL:  ${urls.apiBase}/internal/ingest/github`,
              '  • Secret: use the generated value Docket copies for you below.',
              '  • Leave "Enable SSL verification" on.',
            ],
      var: 'GITHUB_APP_WEBHOOK_SECRET',
    },
    {
      note: [
        'Collect the remaining connector values from the app settings:',
        '',
        '  • General → About → App ID (the numeric value)',
        '  • Sidebar → Public page → the final segment of github.com/apps/<slug>',
        '  • General → Private keys → Generate a private key; provide the downloaded .pem path',
        '    or paste the PEM below. Docket base64-encodes it for storage.',
      ],
      var: 'GITHUB_APP_ID',
    },
    {
      note: ['Paste the short app URL slug from the Public page here, without github.com/apps/.'],
      var: 'GITHUB_APP_SLUG',
    },
    {
      note: [
        'Provide the generated private key .pem path or its pasted contents. Docket encodes it',
        'for storage and never prints the key.',
      ],
      var: 'GITHUB_APP_PRIVATE_KEY',
    },
  ],
  // Self-chosen secret — generate it for the user instead of making them run openssl.
  generate: () => ({ GITHUB_APP_WEBHOOK_SECRET: generateHexSecret() }),
  // Turnkey: the user gives the downloaded .pem path (or pastes the PEM); we base64-encode it.
  transform: { GITHUB_APP_PRIVATE_KEY: encodePrivateKeyInput },
};
