# Docket Plugin Packaging, Local Install, and Validation

This document holds the repository-maintainer procedures for installing from a local checkout,
building release bundles, validating host manifests, and maintaining marketplace metadata.

## Install from this checkout

Run these commands from the repository root. No repository dependencies are needed to use the plugin.

### Codex

```sh
codex plugin marketplace add .
codex plugin add docket@docket
```

Open a new chat after enabling the plugin so its skills and server can load. If your desktop build
manages installation in its plugin settings, add this repository as a local marketplace there and
select **Docket**. The catalog lives at `.agents/plugins/marketplace.json`.

### Claude Code

```sh
claude plugin marketplace add .
claude plugin install docket@docket
```

For a temporary local preview without installing a marketplace:

```sh
claude --plugin-dir ./plugins/docket
```

Start a new session after installation. Use `/mcp` to connect the bundled Docket server. Skills are
available as `/docket:capture-work`, `/docket:plan-work`, and the other names in `skills/`, and can
also be selected automatically when relevant.

### Antigravity

Build a hook-free public release into Antigravity's plugin directory:

```sh
python3 plugins/docket/scripts/build_release.py --target public --output ~/.gemini/config/plugins/docket
```

Antigravity reads `plugin.json`, `mcp_config.json`, `assets/logo.png`, `README.md`, and `skills/`.
Open **Agent Settings → Customizations** to authenticate the `docket_docket` server via OAuth.

### Update or remove

For a Git-backed Codex marketplace, refresh that catalog and reinstall its current release:

```sh
codex plugin marketplace upgrade docket
codex plugin add docket@docket
```

For a local checkout, update the checkout and run `codex plugin add docket@docket` again. In Claude
Code, run `claude plugin update docket@docket`. Start a new session after updating. Review changed
desktop hooks through the host's normal trust flow; an update does not authorize a trust bypass.

If you no longer want persistent routing, remove its managed block from the chosen guidance file
using the [activation helper](../skills/onboard/references/activation.md) before uninstalling. Then use:

```sh
codex plugin remove docket@docket
claude plugin uninstall docket@docket
```

Run only the command for the host you intend to change. Do not prune unrelated plugins or remove
an existing standalone MCP connection. A local/Git marketplace still requires access to its source;
it is separate from an accepted public directory listing.

## Package and validation

The portable manifests are `plugin.json` and `mcp.json`; the supported host compatibility manifests
are `.codex-plugin/plugin.json`, `.claude-plugin/plugin.json`, `.mcp.json`, and `mcp_config.json`
(Antigravity). They share the same identity, endpoint, and `skills/` tree. The portable MCP
declaration uses Streamable HTTP and OAuth DCR; the compatibility `.mcp.json` and `mcp_config.json`
files use each host's native OAuth discovery. All references stay inside the plugin. The maintained
source/public package runs no install hooks or daemon. Optional helper commands run only when
explicitly invoked; the desktop build adds trusted startup hooks.

Validate Claude's package and repository marketplace from the repository root:

```sh
claude plugin validate --strict ./plugins/docket
claude plugin validate --strict .
```

After registering the local Codex marketplace, inspect its discovered entry:

```sh
codex plugin list --marketplace docket --available --json
```

Build a complete hook-free release or a separate desktop adapter from the plugin root:

```sh
python3 scripts/build_release.py --target public --output /tmp/docket-public
python3 scripts/build_release.py --target desktop --output /tmp/docket-desktop
python3 -B -m unittest discover -s tests
```

Python 3 is needed for these optional helpers and desktop hook commands. No package installation is
needed. The builder refuses existing output and never installs or publishes a release. Desktop hooks
require normal host trust; hook-bearing packages are not eligible for OpenAI public-directory submission.

Use [the behavioral scenarios](../evals/scenarios.md) for opt-in skill evaluation. Package validation
establishes structure and discovery; it does not prove a fresh host's OAuth flow or live mutations.
Only read-only checks are needed during ordinary authoring. Test writes in a dedicated test workspace
with explicit authorization, then read results back. Do not use private task content as fixtures.

## Marketplace metadata

Release maintainers use [submission preparation](marketplace-submissions.md) and the
[reviewer access standard](reviewer-access.md) for the release and account gates.

Both manifests include publisher contact, source and license identity, discovery keywords, product
documentation, support, privacy, and terms links. OpenAI also includes capability labels, starter
prompts, light/dark brand colors, composer/listing artwork, five positive and three negative MCP
review cases, commerce disclosure, and release notes. Anthropic's manifest includes its display name,
directory icon and URL fields; its catalog supplies publisher identity, tags, category, and defaults.
The OpenAI catalog keeps its supported source, policy, category, and display-name fields; listing
details live in the plugin manifest. Anthropic's plugin version is authoritative rather than copied
into the catalog entry.

`assets/logo.png` copies Docket's existing generated 512px icon, whose plate works in either theme.
`assets/task-detail.jpg` is the existing public marketing screenshot with sample account data; it
shows the Docket work surface, not an invented plugin chat or a newly verified host interaction.
Refresh these copies when the established source artwork changes. Dark brand color follows the
existing UI token. See [Attribution](../NOTICE.md) for the recovery skill's upstream license.

The Anthropic directory fields require Claude Code 2.1.281 or later for strict validation. Earlier
hosts can load the skills but warn about those listing fields. Validate with a current CLI without
changing a globally installed version:

```sh
npx --yes @anthropic-ai/claude-code@latest plugin validate --strict ./plugins/docket
npx --yes @anthropic-ai/claude-code@latest plugin validate --strict .
```

No public listing is implied by the local marketplace. Initial MCP submission still needs a real
review walkthrough recording and a dedicated test account supplied through the secure review form;
neither belongs in source as a fabricated URL or credential. Assigned directory IDs, regional
targeting, and translated listings remain unset until those facts or choices exist. Account-specific
consent testing is also separate release evidence.

Host format references: [OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins)
and [Claude Code plugin manifests](https://code.claude.com/docs/en/plugins-reference).

The recovery skill adapts the Studio's [CI Hell guidance](https://github.com/TheHypertextStudio/product-standards/tree/main/skills/ci-hell).
