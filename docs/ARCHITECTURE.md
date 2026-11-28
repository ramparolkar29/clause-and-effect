# Architecture

Clause & Effect turns a document into a grounded decision and, only if the
policy allows it, a sandboxed action with a receipt. There is no model in the
decision path: every verdict is a pure function of extracted facts, the
injected clock and the standing authorisation.

## The rule everything follows

> Untrusted content can produce candidate **facts**. A fact that cannot cite a
> page and a verbatim quote is discarded. **Actions** come only from the
> deterministic policy engine. Irreversible actions need a standing
> authorisation or a human.

## Pipeline

```
document (PDF / drop in inbox/)
        │
        ▼
  ingest ─── sha256, dedupe, one text string per page
        │
        ▼
  extract ── fixture rules or PDF page layer
        │        └── injection scanner ──► quarantine flag
        ▼
  facts: (field, value, page, quote, confidence)
        │
        ▼
  policy  ← clock + standing authorisation + FX rate        [pure]
        │
        ▼
  gate    ← kill switch · approval · allowlist · schedule · once-per-term
        │
        ▼
  tool    email.send | pay.sandbox | order.sandbox | book.sandbox
        │  form.submit | switch.sandbox
        ▼
  receipt + PDF artefact + hash-chained audit events
```

Each stage writes a `steps` row; each transition writes an `events` row linked
to the previous hash. A run can be replayed from those rows alone.

## Determinism

| Mechanism | Where |
|---|---|
| `decide()` is a pure function of facts, `now`, cap and rate | `src/core/policy.ts` |
| Clock is injected (`DEMO_NOW`, default `2026-11-27`) | `src/config.ts` |
| Idempotency key = hash(contract, renewal date, kind) | `src/core/ids.ts` |
| Sandbox receipts are hashed from tool, contract, args and date | `src/tools/sandbox.ts` |
| Audit hashes use canonical JSON (sorted keys) | `src/core/audit.ts` |
| Trace bundle exposes a deterministic `decisionDigest` | `GET /api/contracts/:id/bundle` |

Two runs on the same facts and clock produce the same decision, the same
idempotency key and the same digest. That is the property a judge can check
without trusting the README.

## Lanes

`chore_kind` selects the rule set. Renewals keep the contract engine; the other
five are chores and never touch renewal logic.

| lane | decision focus | tool |
|---|---|---|
| renewal | notice window, cap, allowlisted recipient | `email.send` |
| renewal_switch | cheapest grounded offer vs last year's price | `switch.sandbox` |
| bill | amount, due date, duplicate payment | `pay.sandbox` |
| form | required fields complete before deadline | `form.submit` |
| travel | held fare, traveller fields, deadline | `book.sandbox` |
| grocery | basket completeness and weekly cap | `order.sandbox` |

## Data model (`src/db/schema.sql`)

`contracts` → `contract_facts` (provenance lives here), `deadlines`, `runs` →
`steps`, `actions` → `approvals`, `events` (hash chain), `flags`, `vendors`.

## HTTP surface (`src/server/app.ts`)

| Route | Purpose |
|---|---|
| `GET /api/state` | clock, kill switch, cap, queue, stats |
| `POST /api/sweep` | run every contract (dry-run or live lane) |
| `POST /api/contracts/:id/run` | run one contract |
| `GET /api/contracts/:id` | decision + facts + latest action |
| `GET /api/contracts/:id/events` | latest run trace |
| `GET /api/contracts/:id/bundle` | full execution trace + audit + digest |
| `GET /api/stream` | SSE: live run events |
| `GET /api/approvals` · `POST /api/approvals/:id` | queue and decide |
| `GET /api/audit/verify` | walk every hash chain |
| `POST /api/kill` · `POST /api/clock` | kill switch, clock override |
| `GET /api/letter/:file` | rendered notice or chore artefact |

Mutations require the operator key when `CE_API_TOKEN` is set, and are rate
limited.

## File map

```
src/core/      pure logic: dates, deadlines, provenance, policy, chores,
               gate, audit, ids
src/adapters/  boundaries: PDF reader, fixture extractor, FX, injection scan
src/agent/     run.ts: the pipeline that writes runs, steps, actions, events
src/server/    HTTP API, auth, scheduler, inbox watcher
src/tools/     outbound tools: notice PDF, email, chore artefacts, sandbox
web/           landing page, deadline simulator, agent console
demo/          markdown corpus, generated PDFs, reel
tests/         node:test suites (13 files)
scripts/       db init/seed, analysis, smoke, PDF build, reel
```

## Deliberately absent

No LLM in the decision path, no network call inside policy, no live payments,
no vendor contact in the demo. Side effects are sandbox receipts; the only real
network egress is an Ethereal test mailbox when `SMTP_URL` is unset.
