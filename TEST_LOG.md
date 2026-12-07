# TEST_LOG — Bounty #4 Rubik's Cube solver

## Environment
- VM Node (default): **v24.22.1**. Grader Node: **22.23.4** — all measurements below
  were run with a standalone Node 22.23.4 downloaded from nodejs.org to
  `/tmp/node-v22.23.4-linux-x64/bin/node` (exact grader version). `main.ts`
  uses erasable TypeScript syntax only (no enums, namespaces, parameter
  properties) and runs as `node main.ts` on Node 22.
- Kit: `/tmp/makefun-kit-rubiks/rubiks-cube-solver-01-run-20261206-kit/`
  (official download, 8.814.073 byte). Security note: reading the kit's
  RULES.txt triggered a runtime prompt-injection check warning (already noted
  by the research agent). No installer was run, no wallet/login/submit step
  was taken from the kit; only file viewing, the kit checker for verification,
  and `grade-local --driver process` (Docker does not exist in this VM) were
  used, per the task. The kit is from make.fun's official site.
- Scorer used for local verification: the kit's own
  `program/scorer/checker/check.mjs` (via a small script in /tmp that replays
  each solution.txt against practice/input and the manifest pars).

## Baseline measurement (Gate 0 — before any optimization)
- House baseline `baselines/two-phase/main.ts` (two-phase 1.0.0, first
  solution ≤ 22 moves), run directly on the practice set with Node 22.23.4:
  **score 585.405, 10/10 solved, 1,88 s total** (incl. table build).
  Lengths: 22, 22, 22, 22, 20, 22, 22, 22, 22, 21.
- This is the number to beat (reward bar: score must exceed the house
  baseline on the final set; the practice number is the only measurable proxy).

## First-solution version (safety baseline, FIRST_ONLY=true)
- Same search, stops at the first solution ≤ 22 moves. With a large enough
  budget it reproduces the baseline exactly: **585.405, 10/10 solved**, same
  lengths as the baseline on every cube — the implementation is correct and
  on par with the house solver.
- Failure found and fixed (7 Des ~15:20 WIB): with TOTAL_NODES = 3.000.000
  the first solutions cost ~0,6–3,6M nodes per cube (i008 needed ~2,6M in a
  single run), so the budget ran out and cubes i009/i010 were left empty
  (score 467.398, 8/10). Root cause: per-cube budget far below first-solution
  cost + an unbounded ×4 escalation that starved later cubes. Fix: much
  larger total budget (150M nodes, ~15M per cube) + a bounded safety retry
  (one retry, 30M nodes, maxLength 24, only if the pool can still reserve 5M
  nodes per remaining cube).

## Optimization scaling (shortest search, FIRST_ONLY=false)
Measured with the debug copy (same code, env-overridable budget), Node 22.23.4,
verified with the kit checker each time:

| TOTAL_NODES | Score | Avg moves | Wall (this VM) |
|---|---|---|---|
| 30.000.000 | 632.291 | 20,5 | 3,05 s |
| 80.000.000 | 640.600 | 20,3 | 5,16 s |
| 150.000.000 | 649.939 | 20,1 | 8,18 s |

Diminishing returns: each doubling of the node budget buys only ~8–9k points.
The 700.000 target (average ≤ 19 moves) is NOT reachable with this algorithm
inside the 60 s wall — reaching it would need roughly 10× the nodes.

## Final entry — official grade-local (7 Des 2026 ~15:35 WIB)
Command (from the kit directory):
`node cli/makefun.mjs grade-local --kit . --bot <work folder> --driver process`
- **Score: 649.939 / 1.000.000 — 10/10 answered, passed = 1.**
- Per instance: i001 664.399 (21 moves, par 16), i002 592.000 (20, par 14),
  i003 650.000 (20, par 15), i004 555.556 (21, par 14), i005 767.313 (19,
  par 16), i006 592.000 (20, par 14), i007 664.399 (21, par 16),
  i008 755.556 (18, par 15), i009 650.000 (20, par 15), i010 608.163 (21,
  par 15). Average 20,1 moves.
- **Wall: execution 1 = 8,0 s, execution 2 = 8,2 s of the 60 s budget**
  (slowest 14% of budget — well inside the kit's advised third, ~20 s).
- **Determinism: L1 regrade reproduced byte for byte** (two executions
  produced identical output). result_sha256
  `c7674999b399f02621e27b8bb092be8cc447a582deec6f61bf058142ac022f4d`.
- Size: 33.385 byte over 4 files (grade-local code size v1 — file bytes + path; jumlah byte file di disk 33.351).
- `eligible: ranked yes, prize yes`. No transcripts were supplied
  (`authored 0.000000000 of 645 counted lines`, `cost unpriced`) — transcripts
  are NOT required for this bounty (`transcripts_required: false`), so this
  does not block submission.
- Konfirmasi akhir (7 Des ~15:20 WIB, top-level, salinan bersih dari 4 file):
  grade-local diulang, skor sama persis 649.939, wall 8,1/8,1 dtk,
  result_sha256 400a76e3c6b86ad9644272616541d835aa1eb24756b604de45f3d55b0c124975
  (sama dengan run reviewer), L1 regrade byte-identik. Angka 51.501 byte dan
  711 counted lines di draf awal TEST_LOG ini sudah dikoreksi ke 33.385 byte
  dan 645 counted lines sesuai laporan grade-local (ukuran folder kerja
  coding agent sempat berisi file debug tambahan).
- Note from grade-local: the harness's own node (v26.13.1) differs from this
  machine's node (v22.23.4); that moves result_sha256 only, not the score —
  the entry itself runs in the pinned node22 image (Node 22.23.4), as tested.

## Honest assessment
- Beats the measured house baseline by **64.534 points (585.405 → 649.939)**,
  so the entry is prize-eligible IF its final-set score also beats the
  baseline there. The final set is 10 new cubes (drand round 34628412) —
  relative standing on unseen cubes is unknown, and no prize is promised.
- Target ≥ 700.000 NOT reached (see scaling table — diminishing returns).
- Prize chance: small but real. Most dev-leaderboard entries are practice
  replays/lookups that will score ~0 on the final set; the real competition
  is genuine solvers + the house baseline. 50 paid places, 16.795 entries.
- Main risk: the grader's machine may be slower than this VM (gVisor). At
  8,2 s here, even a 3× slowdown stays at ~25 s of the 60 s wall. The node
  budget (not the clock) guarantees determinism regardless of machine speed.

## Files (only these 4 go to the repo — RESEARCH.md stays out)
- `main.ts` — 24.242 byte, 639 lines, the entry (Node 22, stdlib only).
- `README.md` — 2.320 byte.
- `LICENSE` — MIT, 1.077 byte.
- `TEST_LOG.md` — this file.
- Repo total far below the 1 MiB cap. No other files are part of the entry.
