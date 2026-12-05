# NOVA Model Lab

NOVA's hybrid development direction uses existing models as replaceable development backends while building NOVA-owned orchestration, datasets, evaluation and versioned model artifacts.

## Training data boundary

Permitted candidates:
- Public datasets only when their terms permit the intended use and a human has reviewed the exact dataset/version/license.
- Synthetic examples created from documented generation specifications and reviewed before use.

Never include the user's personal conversations, files, phone contents, private account data, credentials or private connected-app content. Do not enable online/self-training from live chats.

Synthetic data is not automatically true, safe, unbiased, unique or free of rights issues. A human must review factuality, safety, duplication, contamination and the task specification.

## JSONL record format

Each line is one JSON object. Required common fields:
- id, source_type, created_at
- review_status=approved, reviewer
- quality_checks with factuality, safety, duplicates and contamination all set to pass
- split=train, validation or test
- messages: role/content turns

For source_type=synthetic, include generation_spec.
For source_type=public_licensed, include source_url, license, attribution and license_reviewed=true.

Example synthetic record:

    {"id":"nova.synthetic.0001","source_type":"synthetic","created_at":"2026-12-03T10:00:00Z","generation_spec":"Create a simple arithmetic explanation task; answer independently checked.","review_status":"approved","reviewer":"reviewer-1","quality_checks":{"factuality":"pass","safety":"pass","duplicates":"pass","contamination":"pass"},"split":"train","messages":[{"role":"user","content":"Explain why 12 x 8 equals 96."},{"role":"assistant","content":"12 x 8 means eight groups of twelve: 12+12+12+12+12+12+12+12 = 96."}]}

## Validate

Run:

    python training/validate_dataset.py path/to/dataset.jsonl

The validator checks schema, required review metadata, split labels, duplicate IDs and a narrow accidental-secret pattern. It does not detect all personal information, prove factuality, or legally certify a dataset license. Human review remains mandatory.

## Training status

No NOVA checkpoint is produced by this scaffold. Do not claim training is complete until a reproducible training run produces a versioned artifact and evaluation report. Keep validation/test examples out of training.
## Prepare isolated training splits

After validation, prepare separate trainer-ready files:

    python training/prepare_dataset.py path/to/dataset.jsonl --output-dir training/prepared

The command validates every record again before writing anything. It emits only the approved message turns and minimal provenance into separate `train.jsonl`, `validation.jsonl` and `test.jsonl` files. It does not shuffle records, move examples between splits, or include reviewer names and generation specifications in model input. Existing non-empty output directories are protected unless `--overwrite` is explicitly supplied.

This is a data-preparation stage, not model training. No checkpoint is created, and human privacy, factuality, rights and contamination review remain necessary beyond the validator's limited checks.
