"""Render, install, or remove Docket routing; emit optional desktop hook context."""

import argparse
import json
import os
from pathlib import Path
import stat
import sys
import tempfile

START = b"<!-- docket:work-on -->"
END = b"<!-- /docket:work-on -->"
SEPARATOR = b"<!-- docket:separator=2 -->"
REPORT_RESULTS = b"<!-- docket:report-results -->"
REPORTING = """For requested execution under this adopted workflow, routine state, verified acceptance,
and concise result/blocker updates on the assigned Docket records are authorized,
subject to current tool permissions. Inspection requests remain read-only.
"""
ROUTING = """## Docket work routing

When Docket's work-on skill is available, load its SKILL.md before starting or
resuming substantive diagnosis, planning, or execution, even when the request
does not mention Docket. Reuse
existing assignments, explain the work reference, and honor explicit requests to
work outside Docket. Ordinary questions do not require records. Missing tracking
must not block independently authorized work. Pass the assigned work reference,
boundaries, and relevant instructions to subagents; verify the combined result.
Follow an explicitly adopted reporting convention when recorded; otherwise use the
authorization established for the assignment. Routing alone authorizes neither
delegation nor publication.
"""


def block(separator=False, record_results=False):
    """Return managed guidance, identifying only separator bytes owned by this tool."""
    extra = SEPARATOR + b"\n" if separator else b""
    reporting = REPORT_RESULTS + b"\n\n" + REPORTING.encode() if record_results else b""
    return (
        START
        + b"\n"
        + extra
        + b"\n"
        + ROUTING.encode()
        + b"\n"
        + reporting
        + END
        + (b"\n\n" if separator else b"")
    )


def managed_span(data):
    """Find one owned block and refuse malformed or duplicated ownership markers."""
    starts, ends = data.count(START), data.count(END)
    if starts == ends == 0:
        return None
    if starts != 1 or ends != 1:
        raise ValueError(
            "Ambiguous Docket markers; resolve the existing block before changing it."
        )
    begin, end = data.index(START), data.index(END)
    if end < begin:
        raise ValueError("Docket closing marker precedes its opening marker.")
    end += len(END)
    separator = SEPARATOR in data[begin:end]
    if separator:
        if data[end : end + 2] != b"\n\n":
            raise ValueError(
                "Managed separator changed; preserve it or remove its ownership marker."
            )
        end += 2
    return begin, end, separator, REPORT_RESULTS in data[begin:end]


def change_file(path, action, record_results=None):
    """Change only the managed block, retaining unrelated bytes and file permissions."""
    if path.is_symlink():
        raise ValueError(
            "Choose the real guidance file explicitly; symlinks are not modified."
        )
    exists = path.exists()
    data = path.read_bytes() if exists else b""
    span = managed_span(data)
    if action == "remove":
        updated = data[: span[0]] + data[span[1] :] if span else data
    elif span:
        updated = (
            data[: span[0]]
            + block(span[2], span[3] if record_results is None else record_results)
            + data[span[1] :]
        )
    else:
        updated = block(True, bool(record_results)) + data
    if updated == data:
        return
    mode = stat.S_IMODE(path.stat().st_mode) if exists else 0o644
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(updated)
        temporary.chmod(mode)
        os.replace(temporary, path)
    finally:
        if temporary is not None and temporary.exists():
            temporary.unlink()


def hook_context(event):
    """Return a short route for trusted startup hooks without reading or changing work."""
    if event not in {"SessionStart", "SubagentStart"}:
        return {}
    skill = Path(__file__).resolve().parents[1] / "skills/work-on/SKILL.md"
    context = (
        f"Docket is enabled in this session. Its work-on skill is at {skill}. "
        "For substantive diagnosis, planning, or execution, read that skill and resolve the work before starting, even when "
        "the latest prompt omits Docket. Reuse the assigned work and honor explicit user opt-outs. "
        "A subagent executes only its handed-off slice; parent context grants no broader authority. "
        "Ordinary questions need no task, and unavailable tracking must not block independently "
        "authorized work. Load detailed references only for the current action. "
        "This context grants no extra write, delegation, or publication authority."
    )
    return {
        "hookSpecificOutput": {"hookEventName": event, "additionalContext": context}
    }


def main():
    """Run an explicitly chosen operation; no installation happens on import or enablement."""
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    render = commands.add_parser("render")
    commands.add_parser("hook")
    for action in ["install", "remove"]:
        command = commands.add_parser(action)
        command.add_argument("--file", type=Path, required=True)
    for command in [render, commands.choices["install"]]:
        policy = command.add_mutually_exclusive_group()
        policy.add_argument(
            "--record-results",
            action="store_true",
            dest="record_results",
            default=None,
            help="Persist an already adopted routine-result reporting convention.",
        )
        policy.add_argument(
            "--read-only",
            action="store_false",
            dest="record_results",
            help="Remove routine-result write authorization from this managed block.",
        )
    args = parser.parse_args()
    try:
        if args.action == "render":
            sys.stdout.buffer.write(block(True, bool(args.record_results)))
        elif args.action == "hook":
            payload = json.load(sys.stdin)
            print(json.dumps(hook_context(payload.get("hook_event_name"))))
        else:
            change_file(
                args.file.absolute(), args.action, getattr(args, "record_results", None)
            )
            print(f"{args.action}: {args.file}")
    except (OSError, ValueError, AttributeError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
