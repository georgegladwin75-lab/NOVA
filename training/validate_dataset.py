#!/usr/bin/env python3
"""Validate NOVA JSONL training records. Standard library only."""

import argparse
import json
import re
import sys
from datetime import datetime
from pathlib import Path

ALLOWED_ROLES = {"system", "user", "assistant"}
REQUIRED_CHECKS = {"factuality", "safety", "duplicates", "contamination"}
MAX_DATASET_BYTES = 50 * 1024 * 1024
MAX_LINE_BYTES = 1024 * 1024
MAX_RECORDS = 100_000


def valid_timestamp(value):
    if not isinstance(value, str) or not value.strip():
        return False
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed.tzinfo is not None and parsed.utcoffset() is not None
    except ValueError:
        return False


def validate_record(record, line_number, seen_ids):
    errors = []
    if not isinstance(record, dict):
        return ["record must be a JSON object"]

    example_id = record.get("id")
    if not isinstance(example_id, str) or not re.fullmatch(r"[A-Za-z0-9._:-]{3,120}", example_id):
        errors.append("id must be 3-120 safe characters")
    elif example_id in seen_ids:
        errors.append("duplicate id")
    else:
        seen_ids.add(example_id)

    source_type = record.get("source_type")
    if source_type not in {"synthetic", "public_licensed"}:
        errors.append("source_type must be synthetic or public_licensed")

    if not valid_timestamp(record.get("created_at")):
        errors.append("created_at must be an ISO-8601 timestamp")

    if record.get("review_status") != "approved":
        errors.append("review_status must be approved")
    if not isinstance(record.get("reviewer"), str) or not record["reviewer"].strip():
        errors.append("reviewer is required")

    if source_type == "synthetic":
        if not isinstance(record.get("generation_spec"), str) or len(record["generation_spec"].strip()) < 12:
            errors.append("synthetic records need a meaningful generation_spec")
    elif source_type == "public_licensed":
        for field in ("source_url", "license", "attribution"):
            if not isinstance(record.get(field), str) or not record[field].strip():
                errors.append(f"public_licensed records require {field}")
        source_url = record.get("source_url")
        if isinstance(source_url, str) and source_url.strip():
            try:
                from urllib.parse import urlparse
                parsed_url = urlparse(source_url)
                if parsed_url.scheme != "https" or not parsed_url.hostname or parsed_url.username or parsed_url.password:
                    errors.append("source_url must be a public HTTPS URL without embedded credentials")
            except ValueError:
                errors.append("source_url must be a valid public HTTPS URL")
        if record.get("license_reviewed") is not True:
            errors.append("license_reviewed must be true after human license review")

    checks = record.get("quality_checks")
    if not isinstance(checks, dict):
        errors.append("quality_checks object is required")
    else:
        for check in REQUIRED_CHECKS:
            if checks.get(check) != "pass":
                errors.append(f"quality_checks.{check} must be pass")

    if record.get("split") not in {"train", "validation", "test"}:
        errors.append("split must be train, validation, or test")

    messages = record.get("messages")
    if not isinstance(messages, list) or len(messages) < 2:
        errors.append("messages must contain at least two turns")
    else:
        for index, message in enumerate(messages):
            if not isinstance(message, dict) or message.get("role") not in ALLOWED_ROLES:
                errors.append(f"messages[{index}] has an invalid role")
                continue
            text = message.get("content")
            if not isinstance(text, str) or not text.strip() or len(text) > 20000:
                errors.append(f"messages[{index}].content must be non-empty text up to 20000 characters")

    # This is only a narrow accidental-secret tripwire, not a privacy detector.
    serialized = json.dumps(record, ensure_ascii=False)
    if re.search(r"\b(?:sk-[A-Za-z0-9_-]{20,}|AIza[A-Za-z0-9_-]{25,}|gh[pousr]_[A-Za-z0-9_]{20,})\b", serialized):
        errors.append("possible API/access token detected; remove and investigate")

    return errors


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("jsonl", type=Path)
    args = parser.parse_args()

    if not args.jsonl.is_file():
        print(f"ERROR: file not found: {args.jsonl}", file=sys.stderr)
        return 2
    try:
        if args.jsonl.stat().st_size > MAX_DATASET_BYTES:
            print("ERROR: dataset exceeds the 50 MiB validation limit", file=sys.stderr)
            return 2
    except OSError as exc:
        print(f"ERROR: cannot inspect dataset: {exc}", file=sys.stderr)
        return 2

    seen_ids = set()
    errors = []
    counts = {"synthetic": 0, "public_licensed": 0}
    splits = {"train": 0, "validation": 0, "test": 0}

    with args.jsonl.open("r", encoding="utf-8") as handle:
        for line_number, line in enumerate(handle, 1):
            if len(line.encode("utf-8")) > MAX_LINE_BYTES:
                errors.append(f"line {line_number}: record exceeds the 1 MiB line limit")
                continue
            if not line.strip():
                continue
            if line_number > MAX_RECORDS:
                errors.append(f"line {line_number}: dataset exceeds the {MAX_RECORDS} line limit")
                break
            try:
                record = json.loads(line)
            except json.JSONDecodeError as exc:
                errors.append(f"line {line_number}: invalid JSON: {exc.msg}")
                continue
            for error in validate_record(record, line_number, seen_ids):
                errors.append(f"line {line_number}: {error}")
            if isinstance(record, dict):
                if record.get("source_type") in counts:
                    counts[record["source_type"]] += 1
                if record.get("split") in splits:
                    splits[record["split"]] += 1

    if errors:
        print("NOVA dataset validation FAILED")
        for error in errors:
            print(f"- {error}")
        return 1

    print("NOVA dataset validation passed")
    print(f"Records: {len(seen_ids)}")
    print(f"Sources: {counts}")
    print(f"Splits: {splits}")
    print("Reminder: schema validation is not factual verification, privacy review, or legal approval.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
