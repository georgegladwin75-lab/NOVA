import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from validate_dataset import MAX_LINE_BYTES, validate_record, main


def valid_record():
    return {
        "id": "nova.synthetic.test01",
        "source_type": "synthetic",
        "created_at": "2026-12-05T08:00:00Z",
        "generation_spec": "Create a harmless arithmetic explanation and verify it independently.",
        "review_status": "approved",
        "reviewer": "human-reviewer",
        "quality_checks": {
            "factuality": "pass", "safety": "pass",
            "duplicates": "pass", "contamination": "pass"
        },
        "split": "train",
        "messages": [
            {"role": "user", "content": "What is 2 + 2?"},
            {"role": "assistant", "content": "2 + 2 = 4."}
        ]
    }


class DatasetValidatorTests(unittest.TestCase):
    def test_valid_synthetic_record(self):
        self.assertEqual(validate_record(valid_record(), 1, set()), [])

    def test_timestamp_must_include_timezone(self):
        record = valid_record()
        record["created_at"] = "2026-12-05T08:00:00"
        self.assertIn("created_at must be an ISO-8601 timestamp",
                      validate_record(record, 1, set()))

    def test_public_source_requires_https_without_credentials(self):
        record = valid_record()
        record.update({
            "source_type": "public_licensed",
            "source_url": "http://example.org/dataset",
            "license": "CC-BY-4.0",
            "attribution": "Example",
            "license_reviewed": True
        })
        record.pop("generation_spec")
        self.assertIn(
            "source_url must be a public HTTPS URL without embedded credentials",
            validate_record(record, 1, set())
        )

    def test_duplicate_ids_rejected(self):
        seen = set()
        self.assertEqual(validate_record(valid_record(), 1, seen), [])
        self.assertIn("duplicate id", validate_record(valid_record(), 2, seen))

    def test_dataset_file_size_limit(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "too-large.jsonl"
            path.write_text("{}\\n", encoding="utf-8")
            with patch("validate_dataset.MAX_DATASET_BYTES", 1), \\
                 patch("sys.argv", ["validate_dataset.py", str(path)]):
                self.assertEqual(main(), 2)

    def test_oversized_line_is_reported(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "large-line.jsonl"
            path.write_text(json.dumps(valid_record()) + "\\n", encoding="utf-8")
            with patch("validate_dataset.MAX_LINE_BYTES", 8), \\
                 patch("sys.argv", ["validate_dataset.py", str(path)]):
                self.assertEqual(main(), 1)


if __name__ == "__main__":
    unittest.main()
