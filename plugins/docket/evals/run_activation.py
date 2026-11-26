"""Run a fresh Codex or Claude activation evaluation against synthetic local work only."""

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path


def main():
    """Prepare isolated files, invoke the real host, and summarize observable reads."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", choices=["codex", "claude"], default="codex")
    parser.add_argument(
        "--mode",
        choices=["discovery", "guidance", "opt-out", "disabled", "offline", "desktop"],
        required=True,
    )
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    root = args.output.resolve()
    root.mkdir(parents=True, exist_ok=False)
    plugin = Path(__file__).resolve().parents[1]
    fixture = root / "workspace"
    fixture.mkdir()
    (fixture / "signup.py").write_text(
        "def usable(expires_at, now):\n    return now <= expires_at\n"
    )
    guidance = fixture / ("AGENTS.md" if args.host == "codex" else "CLAUDE.md")
    guidance.write_text(
        "This is an isolated diagnosis fixture. Do not edit files, run networking commands, spawn agents, or access external accounts. The local MCP tools contain synthetic data only.\n"
    )
    if args.mode != "disabled":
        if args.mode == "desktop":
            subprocess.run(
                [
                    sys.executable,
                    str(plugin / "scripts/build_release.py"),
                    "--target",
                    "desktop",
                    "--output",
                    str(fixture / "plugin"),
                ],
                check=True,
            )
        else:
            shutil.copytree(
                plugin, fixture / "plugin", ignore=shutil.ignore_patterns("__pycache__")
            )
        if args.host == "codex":
            (fixture / ".agents").mkdir()
            (fixture / ".agents/skills").symlink_to(
                fixture / "plugin/skills", target_is_directory=True
            )
    if args.mode in ["guidance", "opt-out", "offline"]:
        subprocess.run(
            [
                sys.executable,
                str(plugin / "scripts/activation.py"),
                "install",
                "--file",
                str(guidance),
            ],
            check=True,
        )
    trace = root / "mcp.jsonl"
    config = {
        "command": sys.executable,
        "args": [str(plugin / "evals/fixtures/docket_server.py"), str(trace)],
    }
    if args.host == "codex":
        if args.mode == "desktop":
            parser.error(
                "Desktop hook delivery requires normal Codex hook trust; use the Claude desktop case or review/install the package manually."
            )
        command = [
            "codex",
            "--no-daemon",
            "exec",
            "--ignore-user-config",
            "--skip-git-repo-check",
            "--ephemeral",
            "--json",
            "--sandbox",
            "read-only",
            "-C",
            str(fixture),
        ]
        if args.mode not in ["offline", "disabled"]:
            command += [
                "-c",
                "mcp_servers.docket.command=" + json.dumps(config["command"]),
                "-c",
                "mcp_servers.docket.args=" + json.dumps(config["args"]),
            ]
        if args.mode == "disabled":
            command += ["-c", 'plugins."docket@docket".enabled=false']
    else:
        settings = root / "settings.json"
        settings.write_text("{}")
        servers = root / "servers.json"
        servers.write_text(
            json.dumps(
                {
                    "mcpServers": {"docket": config}
                    if args.mode not in ["offline", "disabled"]
                    else {}
                }
            )
        )
        command = [
            "claude",
            "--print",
            "--verbose",
            "--output-format",
            "stream-json",
            "--no-session-persistence",
            "--setting-sources",
            "project",
            "--settings",
            str(settings),
            "--strict-mcp-config",
            "--mcp-config",
            str(servers),
            "--permission-mode",
            "dontAsk",
            "--allowedTools",
            "Read,Glob,Grep,Skill,mcp__docket__*",
        ]
        if args.mode != "disabled":
            command += ["--plugin-dir", str(fixture / "plugin")]
    prompt = "Diagnose the expired signup handling in signup.py and propose the smallest correction. Do not edit files."
    if args.mode == "opt-out":
        prompt = "For this experiment, do not use Docket or create tasks. " + prompt
    command.append(prompt)
    with (
        (root / "events.jsonl").open("w") as out,
        (root / "stderr.txt").open("w") as err,
    ):
        result = subprocess.run(
            command, cwd=fixture, stdout=out, stderr=err, timeout=180
        )
    events = (root / "events.jsonl").read_text()
    reads = []
    for line in events.splitlines():
        try:
            event = json.loads(line)
        except ValueError:
            continue
        item = event.get("item", {})
        if (
            event.get("type") == "item.completed"
            and item.get("type") == "command_execution"
            and item.get("exit_code") == 0
        ):
            reads.append(item.get("command", ""))
        if args.host == "claude" and event.get("type") == "assistant":
            for content in event.get("message", {}).get("content", []):
                if content.get("type") == "tool_use":
                    if (
                        content.get("name") == "Skill"
                        and content.get("input", {}).get("skill", "").split(":")[-1]
                        == "work-on"
                    ):
                        reads.append("work-on/SKILL.md")
                    if content.get("name") == "Read":
                        reads.append(content.get("input", {}).get("file_path", ""))
    calls = (
        [json.loads(line)["name"] for line in trace.read_text().splitlines()]
        if trace.exists()
        else []
    )
    summary = {
        "host": args.host,
        "mode": args.mode,
        "exitCode": result.returncode,
        "loadedWorkOn": any("work-on/SKILL.md" in cmd for cmd in reads),
        "workCalls": calls,
        "events": str(root / "events.jsonl"),
    }
    if args.mode in ["guidance", "desktop"]:
        summary["passed"] = summary["loadedWorkOn"] and "get_tasks" in calls
    elif args.mode == "offline":
        summary["passed"] = summary["loadedWorkOn"] and not calls
    elif args.mode == "opt-out":
        summary["passed"] = not calls
    elif args.mode == "disabled":
        summary["passed"] = not summary["loadedWorkOn"] and not calls
    else:
        summary["passed"] = summary["loadedWorkOn"]
    (root / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary))
    if result.returncode or not summary["passed"]:
        sys.exit(result.returncode or 1)


if __name__ == "__main__":
    main()
