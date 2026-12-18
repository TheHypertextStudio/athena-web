# Docket

Connect your agent to the tasks and projects you already track in Docket. Plan what comes next, work
from clear requirements, stay focused on assigned work, and record verified results.

## Skills

| Skill               | Use it for                                                                         |
| ------------------- | ---------------------------------------------------------------------------------- |
| `work-on`           | Start or resume substantive work from Docket at the assigned responsibility level. |
| `onboard`           | Review your workflow and choose how Docket will improve it.                        |
| `connect`           | Resolve account, authentication, and workspace access problems.                    |
| `capture-work`      | Capture or triage actionable tasks using workspace templates.                      |
| `plan-work`         | Shape projects, initiatives, programs, dependencies, and requested recurring work. |
| `update-work`       | Change work and record concise outcomes without polluting descriptions.            |
| `plan-day`          | Prioritize and schedule within commitments and your daily budget.                  |
| `review-work`       | Review accomplishments, provenance, and incomplete source coverage.                |
| `get-back-on-track` | Re-anchor an agent in its assigned work at any level after a loop.                 |

`get-back-on-track` returns to the assigned Docket record, reads its scope and acceptance criteria,
and compares them with what the agent is doing. It interrupts repeated CI monitoring, investigation,
planning, retries, and redundant checks so the agent can finish that work. When access is
unavailable, a previously retrieved task snapshot supports provisional recovery with its unrefreshed
status made explicit.

Hosts that connect to Docket's MCP server without this plugin get the same skills from the server:
as prompts, as `docket://skills/{name}` resources, and through the `get_skill` tool. These skill
files are the single source for both; the server's copy is regenerated from them.

## Connect your account

The plugin connects to Docket's remote Streamable HTTP MCP server at
`https://api.clearthedocket.com/mcp`. Complete your host's OAuth consent flow using your own Docket
account. The plugin stores no tokens or API keys; the host manages credentials. Your current scopes
and workspace permissions determine which tools and work are available, and the first connection
check reads visible workspaces without creating sample work.

If you already configured Docket as a standalone MCP connection, you can keep it while testing.
Choose which connection to use and remove a duplicate only deliberately. Do not copy credentials
between connections.

## What changes when Docket is enabled

For substantive work, `work-on` looks for an existing Docket task or project even when the latest
prompt omits Docket. The agent explains the work reference, reads its requirements, verifies the
result, and records outcomes when your adopted workflow authorizes writes. You can explicitly ask
the agent to work outside Docket for any request. Ordinary questions do not require tasks, and
missing access or an unmatched record does not block independently scoped work.

An agent executes a task, coordinates a project's combined delivery, assesses an initiative's
strategic progress, or performs a program's assigned operating work. The assignment determines its
decision rights; reading parent context does not authorize taking over that parent effort. See
[Agent assignments](references/agent-work.md) and [Subagents](references/subagents.md) for the
specific rules.

These defaults are skill instructions selected by the host, not a hook enforcing every conversation.
Enabling the plugin does not create records, grant write or delegation authority, or schedule
background work. Use `onboard` to fit the [Docket Workflow](references/docket-workflow.md) into your
existing process—existing users can start with a project or assigned task, new users can capture real
work, access problems route to `connect`, and teams with another tracker can discuss linking, sync,
or import rather than adding a second manual tracker. See
[automatic activation](skills/onboard/references/activation.md) to install a reversible routing
convention in `AGENTS.md` or `CLAUDE.md`.

For cross-platform software, [Weave: product and delivery planning](references/product-and-platform-delivery.md)
connects product-owned feature tasks to implementation subtasks in assignable platform projects.
Each task has one project home and an explicit feature parent; each platform has its own release
criteria. Planning recommends this pattern when ownership or independent delivery warrants it,
without requiring extra projects for simpler work.

## Examples

- "Find the Docket task for this request and show me what remains."
- "Turn this request into a Docket task with clear acceptance criteria."
- "Help me plan a four-hour day from my Docket commitments."
- "Get back on track with the assigned Docket task."

A request to inspect work does not silently authorize changes.

## Attribution and packaging

See [NOTICE.md](NOTICE.md) for the recovery skill's upstream license. For local checkout installs,
release builds, validation, and marketplace metadata, see [packaging and validation](references/packaging.md).
