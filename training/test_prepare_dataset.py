import json
import tempfile
import unittest
from pathlib import Path

from prepare_dataset import prepare_dataset


def record(example_id, split):
    return {
        "id": example_id,
        "source_type": "synthetic",
        "created_at": "2026-12-05T08:00:00Z",
        "generation_spec": "Create a harmless arithmetic example and independently verify it.",
        "review_status": "approved",
        "reviewer": "human-reviewer",
        "quality_checks": {
            "factuality": "pass", "safety": "pass",
            "duplicates": "pass", "contamination": "pass"
        },
        "split": split,
        "messages": [
            {"role": "user", "content": "What is 2 + 2?"},
            {"role": "assistant", "content": "2 + 2 = 4."}
        ]
    }


class DatasetPreparationTests(unittest.TestCase):
    def write_records(self, path, records):
        path.write_text(
            "".join(json.dumps(item) + "\n" for item in records),
            encoding="utf-8"
        )

    def test_splits_are_exported_separately(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source.jsonl"
            output = root / "prepared"
            self.write_records(source, [
                record("nova.train.001", "train"),
                record("nova.validation.001", "validation"),
                record("nova.test.001", "test")
            ])
            counts = prepare_dataset(source, output)
            self.assertEqual(counts, {"train": 1, "validation": 1, "test": 1})
            train = [json.loads(line) for line in (output / "train.jsonl").read_text().splitlines()]
            validation = [json.loads(line) for line in (output / "validation.jsonl").read_text().splitlines()]
            test = [json.loads(line) for line in (output / "test.jsonl").read_text().splitlines()]
            self.assertEqual([x["id"] for x in train], ["nova.train.001"])
            self.assertEqual([x["id"] for x in validation], ["nova.validation.001"])
            self.assertEqual([x["id"] for x in test], ["nova.test.001"])
            self.assertNotIn("reviewer", train[0])
            self.assertEqual(train[0]["messages"][1]["content"], "2 + 2 = 4.")

    def test_unapproved_data_is_rejected_before_output(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source.jsonl"
            output = root / "prepared"
            invalid = record("nova.train.002", "train")
            invalid["review_status"] = "pending"
            self.write_records(source, [invalid])
            with self.assertRaisesRegex(ValueError, "review_status must be approved"):
                prepare_dataset(source, output)
            self.assertFalse(output.exists())

    def test_existing_output_requires_explicit_overwrite(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source.jsonl"
            output = root / "prepared"
            output.mkdir()
            (output / "keep.txt").write_text("keep", encoding="utf-8")
            self.write_records(source, [record("nova.train.003", "train")])
            with self.assertRaisesRegex(ValueError, "output directory must be empty"):
                prepare_dataset(source, output)
            self.assertTrue((output / "keep.txt").exists())


if __name__ == "__main__":
    unittest.main()
