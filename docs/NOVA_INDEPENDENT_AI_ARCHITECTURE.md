# NOVA — Independent AI and Agent Architecture

**Selected direction:** Hybrid model development; public/licensed plus reviewed synthetic training data; approval-based autonomy.

## Product definition

NOVA is the AI system being built. It is not a wrapper whose identity is a third-party model. Its application-owned identity, orchestration, tool permissions, memory boundaries, retrieval, evaluation, and agent workflow must remain independent of whichever foundation model is selected.

A foundation model such as Qwen may temporarily provide language generation and reasoning. It is a replaceable model backend, not NOVA's identity. Do not describe a renamed or prompted third-party checkpoint as a newly trained NOVA foundation model.

## System layers

1. **NOVA Core** — stable identity, system policy, model routing, request lifecycle, capability registry and safety boundaries.
2. **NOVA Intelligence** — replaceable model adapters, structured reasoning interfaces, planning, response validation and evaluation.
3. **NOVA Agent Runtime** — task plans, bounded execution loops, tool schemas, progress, retries, cancellation and verified completion.
4. **NOVA Knowledge** — retrieval, citations, document parsing, embeddings, source provenance and user-controlled memory.
5. **NOVA Model Lab** — dataset manifests, synthetic-data review, training recipes, evaluation suites, model cards and versioned checkpoints.
6. **NOVA Interfaces** — Android app, voice, notifications and authenticated phone/server communication.

The app and agent runtime own permissions. A model may propose an action but cannot grant itself permission.

## Autonomy and approval contract

| Action class | Default behavior |
|---|---|
| Read-only research and local analysis | May run within configured limits |
| Local draft or generated file | May prepare; show the result |
| Email, SMS, WhatsApp or other outbound communication | Draft only; explicit user approval before sending |
| Sensitive phone/device action | Prepare a proposal; explicit user confirmation |
| Purchase, payment, publishing, deletion, account/security changes | Never execute without explicit approval and a dedicated permissioned tool |
| Unknown or newly added tool | Deny by default until reviewed and classified |

Approval must be bound to the exact action, target and payload shown to the user. A webpage, email, document, model response, or tool output cannot act as user approval. Record approval and execution result in the audit log. Support cancellation and expiry.

## Model strategy: hybrid

- Begin with existing open-weight models as temporary inference backends and development baselines.
- Define a stable NOVA model-adapter interface so model providers can be replaced without rewriting the agent.
- Build NOVA-specific datasets, task formats, evaluation benchmarks, orchestration and training recipes.
- Fine-tune/adapt a permitted foundation model only after dataset and license review.
- Version NOVA checkpoints separately from their upstream base model; publish a model card identifying the base, changes, data sources, limitations and evaluation.
- A future independently pretrained NOVA foundation model is a separate research milestone, not an implied result of this hybrid phase.

## Training-data policy

Allowed candidates:
- Public datasets whose terms permit the intended use.
- Properly licensed datasets with license and attribution recorded.
- Synthetic examples generated from documented task specifications and reviewed before inclusion.

Not allowed:
- User conversations, personal files, phone contents, private account data, credentials, or private connected-app content.
- Unreviewed synthetic output treated as fact.
- Scraped content with unknown or incompatible rights.
- Evaluation/test examples copied into training data.

Every training example should carry:
- Stable example ID and dataset version.
- Source type (public_licensed or synthetic).
- Source URL or synthetic-generation specification.
- License and attribution where applicable.
- Retrieval/generation date.
- Review status and reviewer.
- Quality, safety and contamination checks.
- Split assignment (train, validation, or test).

Synthetic data is not automatically correct or rights-cleared. It must be checked for factuality, duplicates, unsafe instructions, bias and benchmark leakage. Keep a clean held-out evaluation set.

## Accuracy and knowledge

Model weights are not the source of truth for changing facts. NOVA should retrieve current evidence for time-sensitive questions, retain exact source URLs, distinguish discovered results from pages actually read, and say when evidence is insufficient. Critical actions and factual claims should be independently validated where possible.

## Implementation status and sequence

### Existing foundation in the repository
- Multi-provider chat/agent code and tool orchestration.
- Existing tool rate limits, untrusted-content scanning and audit logging.
- Draft/proposal flows for outbound messages and phone actions.
- Ollama/local model route and Android GGUF storage/download work are separate infrastructure milestones.

### New NOVA core milestone
- server/nova-core.js defines model-independent identity, data policy, autonomy defaults and fail-closed tool classification.
- tests/nova-core.test.mjs tests these policy contracts.
- The agent injects the NOVA core identity into system context and enforces a fail-closed tool classification before execution. Existing draft/phone proposal flows remain the user-confirmation path; this classification is an additional guard, not a replacement for endpoint-level authorization.
- `server/nova-intelligence.js` classifies requests into general, reasoning, coding, research and vision profiles, and chooses a configured provider:model override.
- `server/agent.js` uses that profile for its initial model selection and passes the selected model override to the provider adapter.
- `server/nova-agent-engine.js` creates bounded execution plans from proposed tool calls (maximum 8 per model response), checks each tool against the live registered tool list and NOVA Core classification, and tracks pending/running/succeeded/failed/blocked states. Unknown, unregistered, malformed, and approval-required steps are blocked before execution.
- Tool arguments are copied into fresh plain data objects and checked before execution: 64 KiB total, 12 nesting levels, 2,000 values, 500 array entries, and 32,768 characters per string. Circular/non-serializable data, non-finite numbers, non-plain objects, and prototype-sensitive property names are rejected. These bounds reduce risk but do not replace per-tool schema validation.
- `server/nova-model-adapter.js` centralizes non-streaming OpenAI-compatible chat-completion transport, message normalization, optional local authentication and normalized responses. Its capability inventory is explicitly unverified metadata, not proof of model capability.
- `server/agent.js` records plan summaries in its response and still applies the existing rate limit, tool argument validation, output guard and audit path before permitted tools run. The plan is an execution ledger, not a separate model or a permission grant.

### Next milestones
1. Add live provider/model discovery and runtime capability probes (tool calling, vision, context limits, streaming) with safe timeouts and cached status.
2. Extend agent plans with cancellation, idempotency, durable execution receipts and explicit approval binding to exact action payloads.
3. Add a versioned dataset manifest and validator for licensed and reviewed synthetic examples.
4. Add evaluation for factuality, tool correctness, injection resistance, approval bypass attempts and multilingual behavior.
5. Integrate and benchmark the Android inference runtime on the target phone.
6. Train/adapt a NOVA checkpoint only after the data and evaluation pipeline is ready.

## Honest capability labels

Use distinct states in the app and documentation:
- **Configured** — settings exist.
- **Connected** — endpoint responds.
- **Model available** — requested model is listed by the runtime.
- **Loaded** — model is resident and ready.
- **Inference tested** — a real prompt completed successfully.
- **Agent tested** — tool selection and guarded execution passed tests.
- **Training complete** — a versioned checkpoint was produced and evaluated.

Never promote one state to another without evidence.

### Hybrid cognitive architecture milestone

- `server/nova-cognition.js` adds a request-scoped cognitive workspace with an explicit application-owned self-model, bounded working memory, goal tracking, evidence provenance and deterministic post-response checks.
- `server/agent.js` injects a cognitive control frame into the agent's system context. It guides perception, modelling, planning, monitoring and reflection while keeping model output subordinate to application permissions.
- Working memory and goals are in-process objects for one agent request; this module does not persist them or write them to model-training data.
- The review helper is a deterministic checklist, not hidden-chain-of-thought access, a semantic correctness proof, or evidence of consciousness.
- Tests cover bounded memory, provenance handling, goal transitions, privacy boundaries and review behavior.
- Goal transitions are constrained: active goals may finish, block or defer; blocked/deferred goals can be resumed; completed goals cannot silently reopen. This prevents accidental status regression inside a request.

### Cognitive research boundary

This architecture implements useful cognitive functions inspired by cognitive science; it does not create or establish subjective experience. NOVA must not claim consciousness, feelings or independent desires. Any future persistent memory must be separately designed with explicit user controls, retention/deletion semantics and privacy review.

### Metacognitive execution integration

- The agent now records bounded tool-event summaries (tool name and execution outcome) in its request-scoped workspace after each tool call.
- Before each subsequent model round, the system refreshes the cognitive frame so the backend receives updated task memory and tool-state context.
- Final agent results include a deterministic cognition review object. It validates the response is non-empty, checks tool-ledger shape and requires explicit approval plus a confirmed receipt for any reported consequential action.
- Goal satisfaction is deliberately marked as not automatically scored; a string-match heuristic is not a reliable semantic evaluator. Human review or a separately validated evaluator is still needed.
- Tool-event summaries do not copy raw tool output or private content into this workspace. The workspace remains ephemeral and request-scoped.

### Runtime self-model

- The cognitive workspace records the actual provider/model identifier returned by the inference adapter only after a successful response, plus the names of tools registered by the application for that agent request.
- The first model call is explicitly marked unverified; generated text cannot establish runtime identity. Provider metadata and the application tool registry are the source of truth.
- This is operational self-monitoring, not introspection into model weights or evidence of consciousness.

### User-controlled long-term memory privacy

- Automatic memory suggestion is disabled by default. The user must enable memory suggestions before selected eligible user messages and existing memory notes are sent to the configured memory extraction model.
- A second, separate cloud-processing permission is off by default. The server refuses extraction through Groq or a non-loopback Ollama endpoint unless this separate permission is explicitly true. Loopback Ollama processing does not require cloud permission.
- The server and client apply conservative keyword, email, phone-like number and long numeric identifier filters. These are heuristics, not a guarantee that all sensitive information will be detected; users should not treat them as a complete privacy barrier.
- Extracted memory actions are proposals only. The client displays each proposal and requires individual approval before saving or updating a memory. Users can also create and edit memories manually; manual entries are saved on-device and are not sent to the memory model. Users can discard proposals, revoke future extraction consent, edit or delete individual memories, or clear all saved memories.
- Revoking consent clears pending proposals and disables future extraction; it does not silently delete previously saved memories.
- Saved personal memories are stored in browser/device localStorage, not in the reviewed-evidence journal. They are not encrypted by this feature; device access and OS/browser backups may expose them. Users should avoid storing secrets or highly sensitive details.
- Memory storage is separate from model training. Personal conversation data is not used to train or update model weights.

### Goal closure and final-response review

- The agent updates the request-scoped primary goal to `completed` only when it produced a response and any requested research-page target was reached; otherwise it marks the goal `deferred`.
- The cognitive review runs against the final user-facing response after backend research verification text is appended, and its result is returned as `cognitionReview` metadata.
- The review does not claim to prove semantic correctness; goal satisfaction remains explicitly unscored without a validated evaluator.


### Grounded evidence ledger

- `server/nova-cognition.js` now labels evidence by observation kind (search discovery, source excerpt, user claim, tool observation or model inference), provenance, observation timestamp, source reference and optional confidence.
- `server/agent.js` records bounded evidence only from the public research tools: a search result is explicitly labelled discovery and never counted as a page read; a successful `fetch_url` call contributes a short, untrusted source excerpt with its canonical URL where available.
- The evidence ledger is injected into the next cognitive frame so the model can distinguish discovered candidates from material actually retrieved.
- The ledger is request-scoped and bounded. It does not persist raw tool output or copy personal calendar/email/account data into long-term memory.
- Excerpts are untrusted source material, not independently validated facts. The model must cite the source and qualify uncertainty; timestamps indicate when NOVA observed the result, not when the source was published.
- Automated checks cover evidence kind, provenance, timestamp and cognitive-frame rendering. This does not establish factual correctness or replace source verification.


### Candidate claim extraction and source metadata

- A successful `fetch_url` result is split into a small, bounded set of sentence candidates by `extractNOVACandidateClaims`.
- Each candidate is explicitly labelled `claim-candidate` and prefixed as machine-extracted and unverified; the canonical page URL is retained as provenance.
- Candidate extraction is a text-selection heuristic. It does not determine whether a sentence is factual, representative, current, or correctly interpreted. Candidates require independent corroboration and review before being treated as established findings.
- Source metadata scoring is only a transparent heuristic over supplied metadata. Future-dated publication timestamps do not receive recency credit. A supplied corroboration count is not proof that sources are independent; labels and warnings say so explicitly.
- These features are request-scoped evidence aids. They do not train NOVA, establish truth, or provide a probability that a claim is correct.


### Repeated candidate text across hosts

- `compareNOVACandidateSources` groups only exact normalized text from machine-extracted candidate claims and counts distinct HTTP(S) hostnames.
- Results are labelled `repeated-across-hosts-unverified`, never "verified" or "corroborated fact".
- Different hostnames do not prove independent ownership, reporting, sourcing, or evidence. Syndication, copying, common press releases, and coordinated publication can produce repeated text.
- This comparison is a triage signal for later human or source-level investigation, not a truth score or automated fact-check.


### Review-gated factual claim assessment
- `server/nova-claim-verification.js` groups machine-extracted candidate claims and leaves every claim `unverified` by default.
- A status changes only when a review record identifies the exact candidate text, cites a source URL already present in the request evidence ledger, includes a reviewer, timestamp, verdict (`supports` or `contradicts`) and rationale.
- Conflicting reviewed assessments produce `mixed-reviewed-evidence`; a one-sided review produces a supported/contradicted-by-reviewed-evidence label. These labels describe reviewed records, not guaranteed truth.
- Model-generated reviews, unmatched URLs, invalid dates, unsupported verdicts and malformed records are rejected.
- The agent currently supplies no human reviews automatically. It includes candidate statuses in the model context and returns structured `claimVerification` metadata, so the default remains `unverified`.
- This is not yet a full public fact-checking service: it does not semantically parse propositions, establish reviewer identity, authenticate review records, or decide whether cited passages entail a claim. A future UI and authenticated reviewer workflow are required before user-submitted review records can be trusted.


### Authenticated human claim reviews
- The completed agent task exposes candidate source URLs alongside each unverified claim so the reviewer can select only a source actually recorded for that claim.
- `POST /api/agent/tasks/:id/claims/:claimIndex/review` is protected by the existing API access middleware and additionally requires `req.auth.kind === 'master'`. Device-paired tokens cannot submit reviews.
- The server, not the client, supplies reviewer identity from the authenticated master principal and the review timestamp. The request supplies only the source, verdict (`supports` or `contradicts`) and a bounded rationale.
- The endpoint rejects unknown tasks/claims, sources not in that claim's candidate source list, invalid verdicts, and short/oversized rationales. Reviews are recomputed from the exact task's candidate source ledger.
- Important limitation: reviews are currently held only in the in-memory agent task result. They expire when that task is cleaned up or the server restarts. This is deliberately not represented as a durable knowledge base or model training data. Durable, exportable review history with revocation and audit controls remains future work.


### Persistent, revocable reviewed-evidence journal
- `server/nova-reviewed-knowledge.js` stores only explicitly submitted master-reviewed claim assessments. It does not store raw conversations, task transcripts, tool output, personal memory, or model prompts.
- The journal uses a versioned JSON schema, bounded to 2 MiB and 5,000 append-only events. Writes are serialized within one server process and use a temporary file plus atomic rename. The data directory should be on persistent server storage; ephemeral hosts may lose it on restart/deploy.
- Every review receives a server-generated ID. Revocation appends a tombstone event instead of silently deleting history; the default listing returns active reviews, while the module can expose revocation history for controlled administration.
- `GET /api/knowledge/reviews` and `DELETE /api/knowledge/reviews/:reviewId` require the master principal. The existing review submission endpoint now persists the record before returning success.
- This is local filesystem storage, not encrypted cloud synchronization, a multi-process database, or a cryptographically tamper-proof ledger. Protect the host filesystem and back it up appropriately.
- Persisted assessments are not automatically injected into model prompts, treated as truth, or used to train model weights. A future retrieval design must preserve provenance, show the human-review label, and account for revocations before exposing these records to model reasoning.

- The agent now reads the active journal at task start and supplies those review records to claim assessment. A persisted review can affect a new task only when both the normalized claim text and the exact source URL match that task's own evidence ledger. A different source remains unverified.
- If the journal cannot be read or validated, the agent continues without persisted reviews (fail-closed). Revoked records are excluded from the active listing and therefore cannot be reused.


### Corrections to reviewed evidence

Master reviewers can correct an active assessment without silently editing its original record. NOVA appends a replacement assessment and a supersede event in one journal write. The prior assessment remains in history and is excluded from active retrieval; the replacement carries a new review ID, reviewer identity, timestamp, verdict and rationale. Revocation remains a separate append-only action. These events are local audit history, not training data or proof that a claim is true. The app also exposes a master-only history view showing active, superseded and revoked assessments. The correction workflow does not authenticate source truth or establish reviewer expertise; API access is restricted to the master credential.


### Local memory backup format

- `src/core/memoryBackup.ts` defines a versioned JSON backup format for user-owned local memories.
- Export construction filters unsafe/malformed entries, removes normalized duplicates and caps the item count at 500.
- Import parsing enforces a 100 KiB file limit, the exact format/version, item-count limits, content safety rules and duplicate removal. Invalid files fail closed.
- The parser returns a previewable list only; callers must obtain user confirmation before writing imported items to local storage. Import does not contact the server, memory model or training pipeline.
- Backups contain personal memory text in readable JSON. Users should store exported files securely; this format does not encrypt them.


- The Memory screen now provides local text search, JSON export, import-file validation and a five-entry preview before confirmation. Restore writes through the existing safe local-memory API, skips duplicates and stops at 500 stored entries.
- Backup export/import runs in the client only. No backup content is uploaded to the NOVA server or sent to a model. Imported timestamps and IDs are not trusted as database identity; restored entries are re-created locally through the normal save path.


### Bounded, relevance-ranked personal memory
- Before an agent task is sent to the NOVA server, the client ranks the locally saved memory entries against the latest user request and includes at most eight relevant entries in that task context.
- Ranking uses token overlap, query coverage, exact phrase matching and recency as a tie-breaker. Stop words are ignored. Empty/very short queries fall back to the most recent entries; a non-empty query with no matching terms sends no saved memories.
- This is a lightweight lexical ranking heuristic, not semantic understanding. It can miss paraphrases, multilingual morphology and related concepts; it does not infer sensitive facts or update model weights.
- Ranking is bounded to at most 20 requested results, with the app currently requesting eight. The saved memory store remains local until the user chooses an agent feature that sends selected context to the configured NOVA server.


### User-controlled memory lifecycle (latest)
- Personal memories now carry local metadata: pinned state, normal/important priority and optional expiry timestamp. Existing entries are migrated in memory with safe defaults (unpinned, normal, no expiry).
- The Memory screen exposes Pin/Unpin, Mark important/normal and expiry controls (never, 7, 30 or 90 days). Pinned memories are exempt from automatic expiry until unpinned or deleted.
- Expired unpinned memories are pruned from localStorage when the memory store is read. Deletion remains immediate and user initiated; there is no automatic model training or remote sync.
- Retrieval ranks pinned memories first, then uses relevance, importance and recency. The current lexical ranking remains a heuristic, not semantic understanding.
- JSON backup/restore preserves pin, importance and expiry metadata. Old version-1 backups without these fields remain importable and receive safe defaults.
- Local storage remains unencrypted; export files are readable JSON. Users can still explicitly delete a memory or clear the full memory store.


### Reviewed knowledge retrieval
- NOVA now performs bounded lexical retrieval of up to five active, master-reviewed assessments using the current request text. It ranks claim-token overlap, with review date as a tie-breaker.
- Retrieved entries are labelled as historical human assessments and include their verdict, rationale, review date and source URL. The system prompt explicitly says these are not facts or proof of current validity, preserves supports/contradicts, and asks for fresh research on time-sensitive or consequential claims.
- Revoked and superseded records are excluded because retrieval uses the active journal view. If the journal is unavailable or malformed, retrieval fails closed and the agent continues without prior reviewed knowledge.
- Exact claim/source verification now filters relevant records before applying its 100-review cap, so a relevant review is not hidden behind older unrelated journal entries.
- Retrieval is lexical, not semantic; it can miss paraphrases and multilingual variants. The review journal is local, append-only and not cryptographically tamper-proof. No reviewed record is used for model training or treated as an automatic truth source.


## Exact-action approval capability (implementation stage)

`server/nova-action-approval.js` provides a signed, short-lived approval token bound to one plan-step ID, exact tool name, and SHA-256 digest of normalized arguments. Argument normalization reuses the agent engine's bounded JSON validator. Changing the recipient, content, destination, tool, or step invalidates the binding. Tokens expire after at most 15 minutes.

One-time consumption now writes a bounded receipt journal to the server data directory (or `NOVA_APPROVAL_RECEIPTS_PATH`) before reporting success. Writes are serialized within one Node process, use a temporary file plus atomic rename, and fail closed if the journal is malformed, oversized or unavailable. Expired receipts are pruned during a later successful consume. This protects replay across a normal process restart when the same persistent storage is retained.

Outbound message drafts now receive a short-lived signed approval token when the server creates the draft. The token is returned to the app with the draft, stored with the server-side pending draft, and bound to the exact message kind, recipient, subject, body, attachment names/paths, draft ID and `send_draft` action. The app submits the token only after its existing clear-yes / Send confirmation flow. The server checks the stored token, consumes its one-time receipt, marks the draft as sending, and only then invokes the existing send routine. A modified draft, missing token, expired token or replay is rejected. This integration covers outbound message drafts only; it does not enable other high-impact tools or bypass the separate policy blocks. The fallback signing secret is generated per process, so outstanding tokens become invalid after restart; production must configure a random `NOVA_APPROVAL_SECRET` of at least 32 bytes. The receipt journal's in-process serialization is not a cross-process or distributed lock, and the JSON journal is not tamper-proof. Approval currently relies on the existing authenticated NOVA API session plus the app's explicit user-confirmation flow; paired devices may approve drafts. The receipt journal's single-process write queue is not safe for multiple server processes or replicas. Deployments must use one server writer or replace this journal with a transactional, atomic one-time receipt store before scaling horizontally, and must test crash/retry behavior.


### Hybrid cognitive integration — 2026-12-10

- `server/nova-cognition.js` now accepts only bounded, user-approved memory strings supplied by the Android/web client for the current request. It classifies these notes into preference, episodic, semantic, procedural and goal context; the classifier is heuristic and does not create new memories.
- The cognitive frame separates those memory categories from current working memory and marks all memory text as untrusted information, never instructions. It does not write personal memories to the server or model-training data.
- The agent derives a lightweight interaction-style hint (supportive, concise-priority or collaborative) from the current request. This is a response adaptation signal, not an assertion that NOVA experiences emotion.
- Existing device memory controls remain authoritative: the user must approve memory suggestions, can edit/delete saved notes, and can revoke extraction consent. Only the already-supplied memory notes are available to the agent.
- The cognitive cycle remains application-controlled: perception, modelling, planning, approved action, monitoring and post-response reflection. Tool permissions and execution receipts remain outside model control.
- Tests cover memory category classification, sensitive-memory filtering, and non-sentient interaction-state labeling.
- This is a functional cognitive architecture, not evidence of subjective consciousness. It does not autonomously create persistent memories or silently change long-term goals.
