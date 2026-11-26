"""Build a hook-free public package or an optional desktop package, never install it."""

import argparse
import json
from pathlib import Path
import shutil


MANIFESTS = ["plugin.json", ".codex-plugin/plugin.json", ".claude-plugin/plugin.json"]


def build(target, output):
    """Copy complete resources to a new external directory and select hook eligibility."""
    source = Path(__file__).resolve().parents[1]
    output = output.resolve()
    if output == source or source in output.parents:
        raise ValueError("Output must be outside the source plugin.")
    if output.exists():
        raise ValueError("Output already exists; choose a new directory.")
    shutil.copytree(
        source, output, ignore=shutil.ignore_patterns("__pycache__", "*.pyc")
    )
    hooks_dir = output / "hooks"
    if hooks_dir.exists():
        shutil.rmtree(hooks_dir)
    for relative in MANIFESTS:
        path = output / relative
        manifest = json.loads(path.read_text())
        manifest.pop("hooks", None)
        extension = manifest.get("extensions", {}).get("com.openai", {})
        extension.pop("hooks", None)
        path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    if target == "desktop":
        command = 'python3 "${CLAUDE_PLUGIN_ROOT}/scripts/activation.py" hook'
        hooks = {
            "hooks": {
                event: [
                    {"hooks": [{"type": "command", "command": command, "timeout": 10}]}
                ]
                for event in ["SessionStart", "SubagentStart"]
            }
        }
        hooks_dir.mkdir()
        (hooks_dir / "hooks.json").write_text(json.dumps(hooks, indent=2) + "\n")
    return output


def main():
    """Build only after the caller chooses a target and a new output directory."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", choices=["public", "desktop"], required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        print(build(args.target, args.output))
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
