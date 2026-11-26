# Make the workflow persist across sessions

Read this when onboarding establishes automatic routing or the user asks why `work-on` was not
selected. Docket's normal default is to relate substantive work to an existing task/project without
requiring a repeated Docket mention. An explicit user exception still wins.

## Establish the default once

Explain the behavior in the user's work: the agent reads the existing assignment, checks its result,
and returns authorized outcomes to that record. Recommend a short persistent routing rule in the
project's existing `AGENTS.md` for Codex or `CLAUDE.md` for Claude Code. If both hosts already share
one loaded guidance file, use that file rather than introduce competing instructions. User-wide
routing belongs in user guidance only when that scope is requested.

Use the plugin's `scripts/activation.py` helper through Python 3. Resolve its absolute path from the
installed plugin; do not hardcode a cache version into durable instructions. Preview with:

```sh
python3 scripts/activation.py render
```

Show the chosen file and rendered block. A request to save the convention or set up persistent
Docket routing there authorizes the edit; do not ask twice. If persistence was not requested, offer
this specific adoption change without silently editing project or global guidance. An explicit
read-only introduction, declined edit, or missing destination remains read-only.

Run the following from the installed plugin root, using the actual chosen guidance file:

```sh
python3 scripts/activation.py install --file /path/to/project/AGENTS.md
```

Persist the reporting choice the user actually adopted. If they authorized routine state, verified
acceptance, and concise result/blocker updates on assigned records, preview and install with
`--record-results`. If they want read-only tracking, use `--read-only`. Do not infer reporting writes
from enabling the plugin. Reinstalling without either flag preserves the existing choice; the
read-only flag can explicitly restrict it later. This saves the agreed convention for new sessions
without granting provider permissions, new-project creation, delegation, or publication authority.

The helper owns only its marked block, preserves surrounding bytes and permissions, and is
idempotent. It refuses ambiguous markers or a symlink target so the agent can resolve the real file
explicitly. Read the saved file back. State the scope that now has persistent routing and the
remaining host requirement: start a new session so its instruction chain is rebuilt.

The block is conditional on the skill being available. Disabling/removing the plugin must not turn
it into an instruction to reinstall Docket, reconnect repeatedly, or block unrelated work. Routing
alone adds no rights; an optional reporting paragraph records only the convention the user already
adopted. Neither permits unrelated writes, delegation, or publication. Keep detailed workflow and tool
instructions in their existing skills/references rather than copy them into project guidance.

## Verify activation, not just availability

Start a fresh session in the chosen project with an ordinary assignment such as “Fix the expired
signup link.” Do not name Docket or `work-on` in that test prompt. Inspect the trace for the skill
read and the relevant Docket record read; a claim that the plugin is enabled is insufficient.
Test an explicit opt-out and unavailable access as separate cases. The agent should honor the
exception and continue independently scoped work, respectively. An ordinary question needs no record.

Use `evals/run_activation.py` for isolated checks against synthetic read-only work. Choose
`--host codex` or `--host claude`; the host uses its normal sign-in. Its
`discovery`, `guidance`, `opt-out`, `disabled`, and `offline` modes write artifacts to a caller-chosen
temporary output. These runs exercise real host skill selection and fake work tools; they do not
establish live Docket OAuth, provider write permissions, or public listing availability. Claude also
supports `--mode desktop` to exercise the generated plugin's actual startup hook. Codex desktop
hook delivery still requires normal trust review and separate lifecycle acceptance.
Do not turn a failed activation check into repeated prompts until one happens to pass: diagnose
whether guidance was loaded, the skill was discovered, or record access was unavailable.

## Optional desktop hooks

The maintained source and public release are hook-free. A release maintainer can generate a
separate desktop package:

```sh
python3 scripts/build_release.py --target desktop --output /tmp/docket-desktop
```

The generated package has `SessionStart` and `SubagentStart` hooks. Their Python command emits a
short pointer to the installed `work-on` skill, uses the host-supplied plugin root, and performs no
Docket reads, writes, or configuration changes. Session startup also covers resume and compaction
where the host supports those sources. Workers still need the coordinator's bounded assignment.

Use normal host installation and hook trust review. Do not bypass trust or auto-approve hook changes.
Python 3 must be available in that execution environment. Hook commands completing in a script test
do not prove that a host trusted, dispatched, or delivered their context. Verify that separately.

Codex currently permits lifecycle hooks for manually installed desktop plugins and excludes
hook-bearing packages from its public directory. Keep this package separate from the public output:

```sh
python3 scripts/build_release.py --target public --output /tmp/docket-public
```

The builder refuses existing output and paths inside its source; it copies the complete plugin,
removes hook configuration from public output, and does not install or publish anything.
See the current [OpenAI packaging requirements](https://developers.openai.com/plugins/build/plugins),
[Codex hooks](https://learn.chatgpt.com/docs/hooks), and
[Claude Code hooks](https://code.claude.com/docs/en/hooks) before changing host adapters.

## Remove the convention deliberately

Before uninstalling the plugin, remove only its managed block from the same guidance file:

```sh
python3 scripts/activation.py remove --file /path/to/project/AGENTS.md
```

Read back the preserved guidance, then use normal host plugin removal if requested. Do not delete
other instructions, remove an existing standalone MCP connection, or modify hook trust globally.
