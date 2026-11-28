# Safety model

Every control is code plus a test. If a control is not in the table, it is not
a claim.

## Threat → control → proof

| Threat | Control | Where | Proof |
|---|---|---|---|
| Prompt injection in the document body (instruction override, role hijack, system-prompt probe, approval/verification bypass, payment redirection, zero-width characters) | Pattern scanner raises a quarantine flag before any lane logic | `src/adapters/injection.ts` rules; `src/core/policy.ts:73` | `tests/safety.test.ts` · `tests/engine.test.ts` "quarantine outranks every other rule" |
| Hidden layer text (white-on-white, 0pt) carrying instructions | `%%hidden page=N%%` blocks are extracted and scanned, and the page is reported | `src/adapters/injection.ts:33` | "catches hidden-layer instruction overrides and reports the page" |
| A fact with no page, no quote, quote too short, null value, or low confidence | Evidence gate: missing or uncited required field → `NEEDS_HUMAN`; nothing downstream runs | `src/core/policy.ts:85`, `src/core/provenance.ts` | "rejects a claim without a page", "refuses to act on low-confidence extraction" |
| Contract contradicts itself (e.g. 30 vs 15 day notice) | Conflict is never resolved silently → `AWAITING_APPROVAL` with both values | `src/core/policy.ts:141` | "surfaces conflicting values instead of picking one", "sends conflicting clauses to a human" |
| Action value above the standing authorisation | Cap check in INR minor units; over cap → `AWAITING_APPROVAL` | `src/core/policy.ts:156` | "requires approval above the standing authorization cap", `tests/chores.test.ts` "blocks a bill above the standing cap" |
| Foreign currency hides the real value | Convert to INR at a recorded rate before the cap check | `src/core/policy.ts:166`, `src/adapters/fx.ts` | `tests/fx.test.ts` "converts a foreign value before comparing it to the INR cap" |
| FX rate unavailable | Fail closed: no rate → `AWAITING_APPROVAL`, never "assume it fits" | `src/core/policy.ts:167` | "never assumes a foreign value is under the cap without a rate" |
| Notice sent to an unverified address (spoof bait) | Recipient must be on the standing allowlist; also enforced at dispatch in live mode | `src/core/policy.ts:231`, `src/core/gate.ts:86` | "requires approval when the notice address is not allowlisted", `tests/gate.test.ts` "enforces the allowlist in live mode only" |
| Same term executed twice (retry, replay, restart) | Idempotency key unique per contract + renewal date + kind; `ALREADY_SENT` at the gate | `src/core/ids.ts`, `src/core/gate.ts:73` | "sends a contract term exactly once" |
| Approval reused for a second action | Approval is a single-use row consumed on dispatch | `src/agent/run.ts:276` | `tests/chores.test.ts` "requires approval, then clears once and never again" |
| Operator needs an emergency stop | Kill switch is the first gate check, pauses the scheduler, and is visible in the console | `src/core/gate.ts:40`, `src/server/scheduler.ts` | "kill switch outranks everything", `tests/scheduler.test.ts` "kill switch pauses the sweep" |
| Audit log edited or truncated | Hash-chained events with canonical JSON; verifier walks every chain | `src/core/audit.ts:57`, `GET /api/audit/verify` | `tests/safety.test.ts` "detects a mutated payload", "detects a removed event" |
| Tool fails or refuses | Failure is recorded as `action.refused` and the run closes `failed`; no receipt is issued | `src/agent/run.ts:499` | run trace (`GET /api/contracts/:id/events`) |
| Unauthenticated mutation | Operator key (`CE_API_TOKEN`) via header or HttpOnly cookie; 10/min auth-failure cap, 120/min mutation cap | `src/server/auth.ts`, `src/server/app.ts:52` | `tests/auth.test.ts` (5 tests) |
| Path traversal through the static file server | Resolved path must stay inside `web/` | `src/server/app.ts:405` | — |
| A model "deciding" something | No LLM anywhere in the decision path; policy is pure and replayable | `src/core/policy.ts` | `tests/fixtures.test.ts`, `tests/pdf.test.ts` full decision surface |

## Fail closed

Unknown or unverifiable input never produces an action. Missing clause → human.
Missing rate → human. Unreadable deadline → human. Conflicting clauses → human.
Quarantined document → blocked, and the block outranks every other rule.

## What the demo does not claim

- No live money moves. `pay/order/book/form/switch` are sandbox tools that
  return deterministic receipts.
- No vendor is contacted. The only egress is an Ethereal test mailbox when
  `SMTP_URL` is unset.
- All vendors, contracts and addresses are fictional.
- The demo clock is fixed at `2026-11-27` so a judge sees the same run every
  time.
