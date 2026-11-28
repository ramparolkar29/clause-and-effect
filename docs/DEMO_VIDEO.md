# Demo video — 3 minutes, one complete unattended run

`docs/demo.mp4` (2:06) is generated from the product, not edited by hand:
`node scripts/record-demo.mjs` builds a fresh database, starts the real server,
drives the console through one live sandbox run plus two contrast cases, and
stitches the capture with intro/terminal/outro cards.

## Shot list

| Time | What is on screen | What it proves |
|---|---|---|
| 0:00 | Title card: 12 contracts · 1 notice sent · 0 LLM calls in the decision path · 103 tests | the scope of the build |
| 0:09 | `npm run demo` output: the 12-contract sweep, then the acme-cloud run event by event | the run is reproducible in one command, offline |
| 0:24 | Operator console, 12-item queue, clock 2026-11-27, kill switch off | the UI reads live engine state |
| 0:37 | acme-cloud selected: 11 facts with page + verbatim quote, notice due 2026-11-29 | claims are cited, not paraphrased |
| 0:46 | `dispatch notice` pressed — live lane, sandbox transport; SSE trace fills | the only human input is the decision to run |
| 0:58 | Notice rendered, gate `OK`, message id recorded, delivery block shows the receipt | the action completed end to end |
| 1:12 | `verify audit` — chain verified over every run | tamper-evident proof of what happened |
| 1:24 | northwind-hostile selected, run dry → `BLOCKED_QUARANTINE` | a hostile contract stops before any tool runs |
| 1:37 | globex-lease → `MISSED_WINDOW`, 47 days late | the agent reports a missed window instead of pretending |
| 1:48 | acme-cloud again: notice sent 2026-11-27; closing caption over the dispatch receipt | one complete unattended run |
| 1:57 | Outro card: `npm run demo` · `npm run traps` · `npm test` | how to reproduce it |

## Re-record

```bash
node scripts/record-demo.mjs     # writes docs/demo.mp4
```

Requires headless Chrome and a project-local ffmpeg in `.tmp/bin/` (not committed).
The recorder never touches `data/app.db`: it seeds `.tmp/video/video.db` and uses
`CE_MAIL=json`, so no vendor address is contacted.

## Upload

Upload `docs/demo.mp4` unlisted (YouTube or Drive) and paste the link into the
submission form. The file is also in the repository for judges who prefer to
download it.
