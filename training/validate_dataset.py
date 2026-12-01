#!/usr/bin/env python3
"""Validate NOVA chat and OpenAI-style tool-call JSONL before training."""
import json
import re
import sys
from pathlib import Path

SECRET_PATTERN = re.compile(
    r"(api[_ -]?key\s*[:=]|password\s*[:=]|bearer\s+[a-z0-9._-]{12,}|"
    r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)",
    re.IGNORECASE,
)
ALLOWED_ROLES = {"system", "user", "assistant", "tool"}


def fail(errors, line, message):
    errors.append(f"line {line}: {message}")


def validate(path: Path) -> int:
    errors, count = [], 0
    with path.open("r", encoding="utf-8") as handle:
        for line_number, raw in enumerate(handle, start=1):
            if not raw.strip():
                continue
            count += 1
            try:
                item = json.loads(raw)
            except json.JSONDecodeError as exc:
                fail(errors, line_number, f"invalid JSON ({exc})")
                continue
            if not isinstance(item, dict):
                fail(errors, line_number, "each row must be an object")
                continue
            messages, tools = item.get("messages"), item.get("tools", [])
            if not isinstance(messages, list) or len(messages) < 2:
                fail(errors, line_number, "expected a messages array with at least 2 entries")
                continue
            if not isinstance(tools, list):
                fail(errors, line_number, "'tools' must be an array when supplied")
                tools = []
            declared = set()
            for tool in tools:
                fn = tool.get("function", {}) if isinstance(tool, dict) else {}
                name = fn.get("name") if isinstance(fn, dict) else None
                if not isinstance(tool, dict) or tool.get("type") != "function" or not isinstance(name, str) or not name:
                    fail(errors, line_number, "tool schemas must use OpenAI function format")
                    continue
                if name in declared:
                    fail(errors, line_number, f"duplicate tool schema {name!r}")
                declared.add(name)
                if not isinstance(fn.get("parameters"), dict):
                    fail(errors, line_number, f"tool {name!r} needs a JSON-schema parameters object")

            roles, pending_ids = [], set()
            for index, message in enumerate(messages):
                if not isinstance(message, dict):
                    fail(errors, line_number, "each message must be an object")
                    continue
                role, content = message.get("role"), message.get("content")
                if role not in ALLOWED_ROLES:
                    fail(errors, line_number, f"unsupported role {role!r}")
                    continue
                roles.append(role)
                if content is not None and not isinstance(content, str):
                    fail(errors, line_number, "message content must be a string or null")
                if isinstance(content, str) and SECRET_PATTERN.search(content):
                    fail(errors, line_number, "possible credential/secret detected; remove it")

                calls = message.get("tool_calls", [])
                if calls:
                    if role != "assistant" or not isinstance(calls, list):
                        fail(errors, line_number, "tool_calls are only valid as an assistant array")
                        continue
                    for call in calls:
                        fn = call.get("function", {}) if isinstance(call, dict) else {}
                        call_id = call.get("id") if isinstance(call, dict) else None
                        name = fn.get("name") if isinstance(fn, dict) else None
                        arguments = fn.get("arguments") if isinstance(fn, dict) else None
                        if call.get("type") != "function" or not call_id or not name:
                            fail(errors, line_number, "each tool call needs id, type=function, and function.name")
                            continue
                        if declared and name not in declared:
                            fail(errors, line_number, f"tool call {name!r} has no matching schema")
                        if not isinstance(arguments, (str, dict)):
                            fail(errors, line_number, f"tool call {name!r} arguments must be JSON text or an object")
                        else:
                            try:
                                parsed = json.loads(arguments) if isinstance(arguments, str) else arguments
                                if not isinstance(parsed, dict):
                                    raise ValueError("arguments must decode to an object")
                            except (json.JSONDecodeError, ValueError):
                                fail(errors, line_number, f"tool call {name!r} has invalid JSON arguments")
                        if isinstance(arguments, str) and SECRET_PATTERN.search(arguments):
                            fail(errors, line_number, "possible credential/secret in tool arguments")
                        pending_ids.add(call_id)

                if role == "tool":
                    call_id = message.get("tool_call_id")
                    if not call_id or call_id not in pending_ids:
                        fail(errors, line_number, "tool result must reference a preceding assistant tool_call_id")
                    else:
                        pending_ids.remove(call_id)
                    if not isinstance(content, str) or not content.strip():
                        fail(errors, line_number, "tool result content must be a non-empty string")

            if "user" not in roles or "assistant" not in roles:
                fail(errors, line_number, "each example needs user and assistant messages")
            if roles[-1] != "assistant":
                fail(errors, line_number, "each example must end with an assistant target message")
            if pending_ids:
                fail(errors, line_number, "one or more assistant tool calls have no matching tool result")
    if count == 0:
        errors.append("dataset is empty")
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"Validated {count} NOVA training examples in {path}")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: python training/validate_dataset.py PATH.jsonl", file=sys.stderr)
        raise SystemExit(2)
    raise SystemExit(validate(Path(sys.argv[1])))
