#!/usr/bin/env python3
"""Validate NOVA chat-format JSONL before training."""
import json
import re
import sys
from pathlib import Path

SECRET_PATTERN = re.compile(
    r"(api[_ -]?key\s*[:=]|password\s*[:=]|bearer\s+[a-z0-9._-]{12,}|"
    r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)",
    re.IGNORECASE,
)
ALLOWED_ROLES = {"system", "user", "assistant"}


def validate(path: Path) -> int:
    errors = []
    count = 0
    with path.open("r", encoding="utf-8") as handle:
        for line_number, raw in enumerate(handle, start=1):
            if not raw.strip():
                continue
            count += 1
            try:
                item = json.loads(raw)
            except json.JSONDecodeError as exc:
                errors.append(f"line {line_number}: invalid JSON ({exc})")
                continue
            messages = item.get("messages") if isinstance(item, dict) else None
            if not isinstance(messages, list) or len(messages) < 2:
                errors.append(f"line {line_number}: expected a messages array with at least 2 entries")
                continue
            roles = []
            for message in messages:
                if not isinstance(message, dict):
                    errors.append(f"line {line_number}: each message must be an object")
                    continue
                role, content = message.get("role"), message.get("content")
                if role not in ALLOWED_ROLES:
                    errors.append(f"line {line_number}: unsupported role {role!r}")
                if not isinstance(content, str) or not content.strip():
                    errors.append(f"line {line_number}: message content must be a non-empty string")
                    continue
                roles.append(role)
                if SECRET_PATTERN.search(content):
                    errors.append(f"line {line_number}: possible credential/secret detected; remove it")
            if "user" not in roles or "assistant" not in roles:
                errors.append(f"line {line_number}: each example needs user and assistant messages")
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
