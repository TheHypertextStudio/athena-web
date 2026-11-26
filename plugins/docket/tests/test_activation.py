"""Exercise opt-in activation and release packaging through their public CLIs."""

import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest


PLUGIN = Path(__file__).resolve().parents[1]
ACTIVATION = PLUGIN / "scripts" / "activation.py"
BUILDER = PLUGIN / "scripts" / "build_release.py"
START = b"<!-- docket:work-on -->"
END = b"<!-- /docket:work-on -->"


class CliTestCase(unittest.TestCase):
    """Run local scripts with isolated, disposable output paths."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="docket activation ")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def run_cli(self, *args, data=None, script=ACTIVATION, success=True):
        self.assertTrue(script.is_file(), f"Missing CLI: {script}")
        result = subprocess.run(
            [sys.executable, str(script), *map(str, args)],
            input=data,
            capture_output=True,
            cwd=self.root,
            timeout=15,
        )
        if success:
            self.assertEqual(result.returncode, 0, result.stderr.decode())
        else:
            self.assertNotEqual(result.returncode, 0, result.stdout.decode())
        return result


class ActivationTests(CliTestCase):
    """Managed guidance must be reversible and reject ambiguous ownership."""

    def test_render_routes_to_work_on_in_one_short_managed_block(self):
        result = self.run_cli("render")
        self.assertEqual(result.stdout.count(START), 1)
        self.assertEqual(result.stdout.count(END), 1)
        self.assertLess(result.stdout.index(START), result.stdout.index(END))
        self.assertIn(b"work-on", result.stdout)
        self.assertIn(b"SKILL.md", result.stdout)
        self.assertLess(len(result.stdout), 3000)

    def test_install_is_idempotent_and_remove_restores_original_bytes_and_mode(self):
        originals = [
            b"",
            b"# Guidance",
            b"# Guidance\n",
            b"# Guidance\r\n\r\nKeep this.\r\n",
        ]
        for index, original in enumerate(originals):
            with self.subTest(original=original):
                target = self.root / f"guidance-{index}.md"
                target.write_bytes(original)
                target.chmod(0o640)
                self.run_cli("install", "--file", target)
                installed = target.read_bytes()
                self.assertEqual(installed.count(START), 1)
                self.assertEqual(installed.count(END), 1)
                self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o640)
                self.run_cli("install", "--file", target)
                self.assertEqual(target.read_bytes(), installed)
                self.run_cli("remove", "--file", target)
                self.assertEqual(target.read_bytes(), original)
                self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o640)

    def test_install_replaces_only_existing_managed_block(self):
        target = self.root / "AGENTS.md"
        prefix, suffix = (
            b"# Existing\r\n\r\n",
            b"\r\n\r\nPrivate guidance without final newline",
        )
        target.write_bytes(prefix + START + b"\nStale routing\n" + END + suffix)
        self.run_cli("install", "--file", target)
        updated = target.read_bytes()
        self.assertTrue(updated.startswith(prefix))
        self.assertTrue(updated.endswith(suffix))
        self.assertNotIn(b"Stale routing", updated)
        self.assertEqual(updated.count(START), 1)
        self.run_cli("remove", "--file", target)
        self.assertEqual(target.read_bytes(), prefix + suffix)

    def test_install_creates_missing_parent_directories(self):
        target = self.root / "new" / "nested" / "AGENTS.md"
        self.run_cli("install", "--file", target)
        self.assertIn(START, target.read_bytes())

    def test_remove_without_marker_does_not_rewrite_guidance(self):
        target = self.root / "AGENTS.md"
        original = b"Keep all bytes\r\nincluding \xff and no final newline"
        target.write_bytes(original)
        before = target.stat()
        self.run_cli("remove", "--file", target)
        self.assertEqual(target.read_bytes(), original)
        self.assertEqual(target.stat().st_mtime_ns, before.st_mtime_ns)

    def test_ambiguous_markers_fail_without_changing_file(self):
        block = START + b"\nManaged\n" + END
        malformed = [START, END, END + START, block + block, START + block + END]
        target = self.root / "AGENTS.md"
        for content in malformed:
            for action in ("install", "remove"):
                with self.subTest(content=content, action=action):
                    target.write_bytes(b"Before\n" + content + b"\nAfter")
                    before = target.read_bytes(), target.stat().st_mtime_ns
                    self.run_cli(action, "--file", target, success=False)
                    self.assertEqual(
                        (target.read_bytes(), target.stat().st_mtime_ns), before
                    )

    def test_symlinks_are_rejected_without_modifying_their_target(self):
        target = self.root / "real.md"
        target.write_bytes(b"Original instructions\n")
        link = self.root / "AGENTS.md"
        link.symlink_to(target)
        for action in ("install", "remove"):
            with self.subTest(action=action):
                self.run_cli(action, "--file", link, success=False)
                self.assertTrue(link.is_symlink())
                self.assertEqual(target.read_bytes(), b"Original instructions\n")

    def test_reporting_choice_persists_and_can_be_explicitly_restricted(self):
        target = self.root / "AGENTS.md"
        original = b"# Existing instructions\n"
        target.write_bytes(original)
        self.run_cli("install", "--file", target, "--record-results")
        saved = target.read_bytes()
        self.assertIn(b"<!-- docket:report-results -->", saved)
        self.run_cli("install", "--file", target)
        self.assertEqual(target.read_bytes(), saved)
        self.run_cli("install", "--file", target, "--read-only")
        self.assertNotIn(b"<!-- docket:report-results -->", target.read_bytes())
        self.run_cli("remove", "--file", target)
        self.assertEqual(target.read_bytes(), original)

    def test_reporting_flags_are_explicit_and_mutually_exclusive(self):
        default = self.run_cli("render").stdout
        approved = self.run_cli("render", "--record-results").stdout
        self.assertNotIn(b"<!-- docket:report-results -->", default)
        self.assertIn(b"<!-- docket:report-results -->", approved)
        self.run_cli("render", "--record-results", "--read-only", success=False)

    def test_start_events_emit_context_without_writing_files(self):
        for event in ("SessionStart", "SubagentStart"):
            with self.subTest(event=event):
                result = self.run_cli(
                    "hook", data=json.dumps({"hook_event_name": event}).encode()
                )
                output = json.loads(result.stdout)["hookSpecificOutput"]
                self.assertEqual(output["hookEventName"], event)
                self.assertIn(
                    str(PLUGIN / "skills" / "work-on" / "SKILL.md"),
                    output["additionalContext"],
                )
                self.assertLess(len(output["additionalContext"]), 3000)
                self.assertEqual(list(self.root.iterdir()), [])

    def test_unrelated_event_emits_empty_json(self):
        result = self.run_cli("hook", data=b'{"hook_event_name":"Stop"}')
        self.assertEqual(json.loads(result.stdout), {})
        self.assertEqual(list(self.root.iterdir()), [])


class ReleaseTests(CliTestCase):
    """Built trees preserve plugin contents and expose only the chosen hooks."""

    def build(self, target):
        destination = self.root / f"{target} plugin"
        self.run_cli("--target", target, "--output", destination, script=BUILDER)
        return destination

    def test_public_release_preserves_plugin_files_without_hooks(self):
        destination = self.build("public")
        self.assertFalse((destination / "hooks" / "hooks.json").exists())
        for source in PLUGIN.rglob("*"):
            relative = source.relative_to(PLUGIN)
            if not source.is_file() or "__pycache__" in relative.parts:
                continue
            if relative.as_posix() == "hooks/hooks.json":
                continue
            copied = destination / relative
            self.assertTrue(copied.is_file(), str(relative))
            if relative.as_posix() in (
                "plugin.json",
                ".claude-plugin/plugin.json",
                ".codex-plugin/plugin.json",
            ):
                self.assertNotIn("hooks", json.loads(copied.read_text()))
            else:
                self.assertEqual(
                    copied.read_bytes(), source.read_bytes(), str(relative)
                )

    def test_desktop_hook_commands_run_from_a_plugin_path_containing_spaces(self):
        destination = self.build("desktop")
        hooks = json.loads((destination / "hooks" / "hooks.json").read_text())["hooks"]
        self.assertEqual(set(hooks), {"SessionStart", "SubagentStart"})
        for event, groups in hooks.items():
            commands = [hook for group in groups for hook in group["hooks"]]
            self.assertTrue(commands)
            for hook in commands:
                self.assertEqual(hook["type"], "command")
                env = dict(os.environ, CLAUDE_PLUGIN_ROOT=str(destination))
                result = subprocess.run(
                    hook["command"],
                    shell=True,
                    env=env,
                    cwd=self.root,
                    input=json.dumps({"hook_event_name": event}).encode(),
                    capture_output=True,
                    timeout=15,
                )
                self.assertEqual(result.returncode, 0, result.stderr.decode())
                output = json.loads(result.stdout)["hookSpecificOutput"]
                self.assertEqual(output["hookEventName"], event)
                self.assertIn(
                    str(destination / "skills/work-on/SKILL.md"),
                    output["additionalContext"],
                )

    def test_public_release_strips_existing_hook_declarations(self):
        source = self.root / "source plugin"
        shutil.copytree(PLUGIN, source, ignore=shutil.ignore_patterns("__pycache__"))
        hooks = source / "hooks" / "hooks.json"
        hooks.parent.mkdir(exist_ok=True)
        hooks.write_text('{"hooks":{"SessionStart":[]}}')
        for manifest_path in (
            "plugin.json",
            ".claude-plugin/plugin.json",
            ".codex-plugin/plugin.json",
        ):
            path = source / manifest_path
            manifest = json.loads(path.read_text())
            manifest["hooks"] = "./hooks/hooks.json"
            path.write_text(json.dumps(manifest))
        destination = self.root / "public output"
        self.run_cli(
            "--target",
            "public",
            "--output",
            destination,
            script=source / "scripts/build_release.py",
        )
        self.assertFalse((destination / "hooks/hooks.json").exists())
        for manifest_path in (
            "plugin.json",
            ".claude-plugin/plugin.json",
            ".codex-plugin/plugin.json",
        ):
            self.assertNotIn(
                "hooks", json.loads((destination / manifest_path).read_text())
            )

    def test_public_release_includes_portable_identity_and_oauth_declaration(self):
        destination = self.build("public")
        portable = json.loads((destination / "plugin.json").read_text())
        compatibility = json.loads(
            (destination / ".codex-plugin/plugin.json").read_text()
        )
        self.assertEqual(portable["name"], compatibility["name"])
        self.assertEqual(portable["version"], compatibility["version"])
        antigravity_server = json.loads((destination / "mcp_config.json").read_text())[
            "mcpServers"
        ]["docket"]
        self.assertEqual(
            antigravity_server["url"], "https://api.clearthedocket.com/mcp"
        )
        server = json.loads((destination / "mcp.json").read_text())["mcpServers"][
            "docket"
        ]
        self.assertEqual(server["type"], "streamable-http")
        self.assertEqual(server["url"], "https://api.clearthedocket.com/mcp")
        auth = server["extensions"]["com.openai"]["auth"]
        self.assertEqual(auth["type"], "oauth")
        self.assertEqual(auth["client"]["mode"], "dcr")
        self.assertNotIn("clientSecret", auth)

    def test_existing_output_is_rejected_without_changing_it(self):
        destination = self.root / "existing"
        destination.mkdir()
        sentinel = destination / "keep.txt"
        sentinel.write_bytes(b"Do not replace")
        self.run_cli(
            "--target", "public", "--output", destination, script=BUILDER, success=False
        )
        self.assertEqual(list(destination.iterdir()), [sentinel])
        self.assertEqual(sentinel.read_bytes(), b"Do not replace")

    def test_output_within_plugin_source_is_rejected(self):
        destination = PLUGIN / "tests" / "forbidden-release-output"
        self.assertFalse(destination.exists())
        self.run_cli(
            "--target", "public", "--output", destination, script=BUILDER, success=False
        )
        self.assertFalse(destination.exists())


if __name__ == "__main__":
    unittest.main()
