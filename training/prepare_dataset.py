#!/usr/bin/env python3
"""Prepare validated NOVA JSONL into isolated train/validation/test files."""

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path

from validate_dataset import (
    MAX_DATASET_BYTES, MAX_LINE_BYTES, MAX_RECORDS, validate_record
)


def load_validated_records(path):
    if not path.is_file():
        raise ValueError(f"dataset file not found: {path}")
    if path.stat().st_size > MAX_DATASET_BYTES:
        raise ValueError("dataset exceeds the 50 MiB validation limit")

    records = []
    seen_ids = set()
    with path.open("r", encoding="utf-8") as handle:
        for line_number, line in enumerate(handle, 1):
            if len(line.encode("utf-8")) > MAX_LINE_BYTES:
                raise ValueError(f"line {line_number}: record exceeds the 1 MiB line limit")
            if not line.strip():
                continue
            if line_number > MAX_RECORDS:
                raise ValueError(f"dataset exceeds the {MAX_RECORDS} line limit")
            try:
                record = json.loads(line)
            except json.JSONDecodeError as exc:
                raise ValueError(f"line {line_number}: invalid JSON: {exc.msg}") from exc
            errors = validate_record(record, line_number, seen_ids)
            if errors:
                raise ValueError(f"line {line_number}: " + "; ".join(errors))
            records.append(record)
    if not records:
        raise ValueError("dataset contains no records")
    return records


def export_record(record):
    result = {
        "id": record["id"],
        "source_type": record["source_type"],
        "messages": record["messages"],
    }
    for key in ("source_url", "license", "attribution"):
        if key in record:
            result[key] = record[key]
    return result


def prepare_dataset(input_path, output_dir, overwrite=False):
    records = load_validated_records(Path(input_path))
    output = Path(output_dir)
    if output.exists() and (not output.is_dir() or (any(output.iterdir()) and not overwrite)):
        raise ValueError("output directory must be empty; pass --overwrite to replace existing split files")
    output.mkdir(parents=True, exist_ok=True)

    grouped = {"train": [], "validation": [], "test": []}
    for record in records:
        grouped[record["split"]].append(export_record(record))

    temporary = {}
    try:
        for split, items in grouped.items():
            fd, name = tempfile.mkstemp(prefix=f".{split}.", suffix=".tmp", dir=output)
            temporary[split] = Path(name)
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                for item in items:
                    handle.write(json.dumps(item, ensure_ascii=False) + "\\n")
                handle.flush()
                os.fsync(handle.fileno())
        for split, temp_path in temporary.items():
            os.replace(temp_path, output / f"{split}.jsonl")
    finally:
        for temp_path in temporary.values():
            try:
                temp_path.unlink(missing_ok=True)
            except OSError:
                pass

    return {split: len(items) for split, items in grouped.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("jsonl", type=Path)
    parser.add_argument("--output-dir", type=Path, default=Path("training/prepared"))
    parser.add_argument("--overwrite", action="store_true")
    args = parser.parse_args()
    try:
        counts = prepare_dataset(args.jsonl, args.output_dir, args.overwrite)
    except (OSError, ValueError) as exc:
        print(f"NOVA dataset preparation FAILED: {exc}", file=sys.stderr)
        return 1
    print("NOVA dataset preparation passed")
    print(f"Output: {args.output_dir}")
    print(f"Split counts: {counts}")
    print("Validation and test records remain in separate files; only train.jsonl is for training.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
