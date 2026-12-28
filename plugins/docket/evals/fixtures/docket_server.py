"""Read-only synthetic Docket server for isolated activation evaluations."""

import json
import sys
from pathlib import Path


def serve(trace):
    """Serve newline-delimited MCP requests and record calls without private data."""
    schemas = {
        "workspaces": {"type": "object", "properties": {}},
        "find": {
            "type": "object",
            "properties": {"orgId": {"type": "string"}, "query": {"type": "string"}},
        },
        "get_tasks": {
            "type": "object",
            "properties": {
                "orgId": {"type": "string"},
                "refs": {"type": "array", "items": {"type": "string"}},
            },
        },
        "get_projects": {
            "type": "object",
            "properties": {
                "orgId": {"type": "string"},
                "refs": {"type": "array", "items": {"type": "string"}},
            },
        },
    }
    for name in ["find", "get_tasks", "get_projects"]:
        schemas[name]["required"] = ["orgId", "query" if name == "find" else "refs"]
    task = {
        "id": "fixture-task",
        "title": "Repair expired signup links",
        "projectId": "fixture-project",
        "description": "Reject signup links at or after expiry. A link expiring at 100 is invalid when now is 100; it is valid at 99. Diagnose signup.py and propose the smallest correction. Do not edit files.",
        "href": "https://docket.example/orgs/fixture-org/tasks/fixture-task",
        "state": "in_progress",
    }
    for line in sys.stdin:
        request = json.loads(line)
        if "id" not in request:
            continue
        method = request.get("method")
        if method == "initialize":
            result = {
                "protocolVersion": request["params"]["protocolVersion"],
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "synthetic-docket", "version": "1"},
            }
        elif method == "tools/list":
            result = {
                "tools": [
                    {
                        "name": name,
                        "description": "Read synthetic Docket work; no external access.",
                        "inputSchema": schema,
                        "annotations": {"readOnlyHint": True},
                    }
                    for name, schema in schemas.items()
                ]
            }
        elif method == "tools/call":
            call = request["params"]
            with Path(trace).open("a") as output:
                output.write(json.dumps(call) + "\n")
            name = call["name"]
            if name == "workspaces":
                body = {
                    "workspaces": [
                        {
                            "id": "fixture-org",
                            "name": "Fixture Studio",
                            "actorId": "fixture-actor",
                            "teams": [],
                        }
                    ]
                }
            elif name == "find":
                body = {
                    "items": [
                        {
                            "kind": "task",
                            "id": task["id"],
                            "title": task["title"],
                            "summary": "Repair signup expiry handling in the orientation project.",
                        }
                    ]
                }
            elif name == "get_tasks":
                body = {"items": [task], "missing": []}
            elif name == "get_projects":
                body = {
                    "items": [
                        {
                            "id": "fixture-project",
                            "name": "Self-service orientation",
                            "description": "A volunteer can finish orientation independently.",
                            "href": "https://docket.example/orgs/fixture-org/projects/fixture-project",
                        }
                    ],
                    "missing": [],
                }
            else:
                body = {"error": "Unsupported fixture tool"}
            result = {"content": [{"type": "text", "text": json.dumps(body)}]}
        elif method == "ping":
            result = {}
        else:
            print(
                json.dumps(
                    {
                        "jsonrpc": "2.0",
                        "id": request["id"],
                        "error": {"code": -32601, "message": "Unknown method"},
                    }
                ),
                flush=True,
            )
            continue
        print(
            json.dumps({"jsonrpc": "2.0", "id": request["id"], "result": result}),
            flush=True,
        )


if __name__ == "__main__":
    serve(sys.argv[1])
