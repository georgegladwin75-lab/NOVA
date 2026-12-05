# Public data sources and evidence policy

NOVA must not use the owner's private data, chats, files, account information, or personal identifiers as training material. The public corpus must be built from independently obtained, lawfully reusable material. This policy does not authorize unrestricted scraping.

## Candidate sources (check each dataset before use)

| Source | What it is useful for | Reuse rule |
|---|---|---|
| [Wikidata licensing](https://www.wikidata.org/wiki/Wikidata:Licensing) | Structured entity facts, identifiers, relationships | Wikidata's structured data is CC0. This does not automatically apply to text in other namespaces or third-party media. Preserve item references and statement references where available. |
| [World Bank data licenses](https://datacatalog.worldbank.org/public-licenses) | Economic, demographic, development indicators | CC BY 4.0 is the default for datasets produced by the World Bank itself, but the catalog contains datasets under other terms. Inspect the license on each dataset record before use. |
| [Our World in Data reuse FAQ](https://ourworldindata.org/faqs) | Curated indicators and documented datasets | OWID-produced material is generally CC BY, but much of its data comes from third parties. Check the source and license for each individual chart/dataset; do not assume the whole site has one license. |
| [Stack Overflow licensing](https://stackoverflow.com/help/licensing) | Programming Q&A, only if the specific data dump and attribution obligations are handled | Public contributions have different CC BY-SA versions depending on revision date. Use the official data dump/API terms, preserve attribution and license metadata, and review share-alike obligations before including anything. |

These are candidate sources, not blanket approval for every page, file, image, or dataset hosted by the organization. A public URL is not proof of a reuse license. Do not ingest ordinary web pages, books, news articles, social posts, or search snippets unless the exact material's license permits the intended use.

## Record identity and provenance

Every record in the public corpus must have:
- A stable unique `id` (not a user's identity).
- The exact `source_url` and `retrieved_at` date.
- The exact license identifier after checking the source's license page and the dataset-specific terms.
- `evidence_urls` for the claims used in the example.
- `review_status` and a non-personal reviewer handle when marked reviewed.
- A chat `messages` array.

Use `training/validate_public_corpus.py` to check this metadata. It is a metadata gate, not a legal review or fact-checking engine. Then run `training/validate_dataset.py` on the exported chat JSONL before training. Do not put unreviewed or rejected records in the training file.

## Accuracy rules

1. Prefer primary sources for the claim: official statistical releases, original research papers, standards bodies, legislation, and vendor documentation for their own products.
2. For material claims, seek independent corroboration. Two pages repeating the same press release are not independent evidence.
3. Store the claim's date or period. Never present time-sensitive figures as current without checking the latest release.
4. Preserve qualifiers, units, geographic scope, methodology, and uncertainty. Do not convert correlation into causation.
5. If sources disagree, record the disagreement and answer with the scope/date of each source; do not silently choose one.
6. If evidence is missing, incomplete, or contradictory, the assistant target must express uncertainty or ask for clarification.
7. Human review is required before a record receives `review_status: reviewed`. A script cannot certify truth.

## Example record shape

This is a schema illustration only, not a factual training example:

```json
{
  "id": "public.example.record001",
  "source_url": "https://example.org/dataset/item",
  "license": "CC0-1.0",
  "retrieved_at": "2026-12-03",
  "evidence_urls": ["https://example.org/primary-source"],
  "review_status": "needs_review",
  "reviewer": "",
  "messages": [
    {"role": "user", "content": "Example question"},
    {"role": "assistant", "content": "Example answer"}
  ]
}
```

Never copy this placeholder into the training corpus as a real record.

## Separate knowledge retrieval from model training

For rapidly changing facts (prices, weather, laws, current events, software versions), prefer live retrieval at answer time with citations and timestamps. Fine-tuning is not a reliable way to keep a model's knowledge current. The model should learn how to verify, cite, reason about conflicting sources, and say when it cannot verify—not memorize an unmaintainable dump of the internet.
