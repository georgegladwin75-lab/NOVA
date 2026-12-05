#!/usr/bin/env python3
"""Validate provenance and evidence metadata for NOVA's public training corpus.

This script deliberately does not download or invent content. Each record must be
collected lawfully, reviewed, and supplied with source/license/evidence metadata.
"""
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

ID_RE = re.compile(r"^[a-z0-9][a-z0-9._:-]{5,127}$")
ALLOWED_LICENSES = {
    "CC0-1.0", "CC-BY-4.0", "CC-BY-SA-2.5", "CC-BY-SA-3.0", "CC-BY-SA-4.0",
    "ODC-BY-1.0", "PDDL-1.0",
}
STATUSES = {"reviewed", "needs_review", "rejected"}


def validate(path: Path) -> int:
    errors, count, ids = [], 0, set()
    with path.open("r", encoding="utf-8") as f:
        for line_no, raw in enumerate(f, 1):
            if not raw.strip():
                continue
            count += 1
            try:
                row = json.loads(raw)
            except json.JSONDecodeError as exc:
                errors.append(f"line {line_no}: invalid JSON: {exc}")
                continue
            if not isinstance(row, dict):
                errors.append(f"line {line_no}: row must be an object")
                continue

            rid = row.get("id")
            if not isinstance(rid, str) or not ID_RE.fullmatch(rid):
                errors.append(f"line {line_no}: id must be a stable 6-128 character lowercase identifier")
            elif rid in ids:
                errors.append(f"line {line_no}: duplicate id {rid!r}")
            else:
                ids.add(rid)

            license_id = row.get("license")
            if license_id not in ALLOWED_LICENSES:
                errors.append(f"line {line_no}: license must be explicitly reviewed and one of {sorted(ALLOWED_LICENSES)}")

            source = row.get("source_url")
            parsed = urlparse(source) if isinstance(source, str) else None
            if not parsed or parsed.scheme != "https" or not parsed.netloc:
                errors.append(f"line {line_no}: source_url must be an absolute HTTPS URL")

            retrieved = row.get("retrieved_at")
            if not isinstance(retrieved, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", retrieved):
                errors.append(f"line {line_no}: retrieved_at must use YYYY-MM-DD")

            status = row.get("review_status")
            if status not in STATUSES:
                errors.append(f"line {line_no}: review_status must be one of {sorted(STATUSES)}")

            evidence = row.get("evidence_urls")
            if not isinstance(evidence, list) or not evidence:
                errors.append(f"line {line_no}: evidence_urls must contain at least one HTTPS evidence URL")
            else:
                for url in evidence:
                    p = urlparse(url) if isinstance(url, str) else None
                    if not p or p.scheme != "https" or not p.netloc:
                        errors.append(f"line {line_no}: invalid evidence URL {url!r}")

            messages = row.get("messages")
            if not isinstance(messages, list) or len(messages) < 2:
                errors.append(f"line {line_no}: messages must contain at least user and assistant messages")
            if status == "reviewed" and not row.get("reviewer"):
                errors.append(f"line {line_no}: reviewed records require a reviewer identifier (not a real name)")

    if count == 0:
        errors.append("corpus is empty")
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print(f"Validated provenance metadata for {count} public corpus records in {path}")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: python training/validate_public_corpus.py PATH.jsonl", file=sys.stderr)
        raise SystemExit(2)
    raise SystemExit(validate(Path(sys.argv[1])))
