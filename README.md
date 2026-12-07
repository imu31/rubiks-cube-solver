# Rubik's Cube Solver — make.fun bounty #4

A from-scratch implementation of Herbert Kociemba's two-phase algorithm that
solves each 3x3x3 cube in as few half-turn moves as it can find within a fixed
node budget.

## How it works

- **Phase 1** — IDA* search into the subgroup G1 = <U, D, R2, F2, L2, B2>
  (corners and edges oriented, middle-slice edges in the slice), guided by
  pruning tables for (flip, slice) and (twist, slice).
- **Phase 2** — IDA* search inside G1 until solved, guided by pruning tables
  for (URFtoDLF, slice, parity) and (URtoDF, slice, parity).
- All move tables and pruning tables are **computed at runtime** from the
  cubie model — nothing is read from disk except the input cubes, and no
  lookup data is shipped in the repository.
- The search keeps the **shortest** solution found within its node budget
  (the house baseline stops at the first solution of at most 22 moves).
- The budget is a **node count, never the clock**, so the output is
  deterministic: two runs on the same set produce byte-identical files.
  The total budget (150,000,000 nodes) is split across the 10 cubes in order,
  with unused remainder rolling forward. Every solution is replayed on the
  cube model and only written when it provably solves the cube.

## Run

```sh
node main.ts
# reads MAKEFUN_INPUT_DIR (default /input), writes MAKEFUN_OUTPUT_DIR (default /output)
```

Local run on the practice set:

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Requires Node 22.18+ (the grader runs Node 22.23.4 as `node main.ts`).
No dependencies, no network, standard library only (`node:fs`, `node:path`).

## Measured results (practice set, grade-local --driver process)

- **Score: 649,939 / 1,000,000** — 10/10 cubes solved, average 20.1 moves
  (21, 20, 20, 21, 19, 20, 21, 18, 20, 21).
- House baseline (two-phase 1.0.0, first solution ≤ 22 moves): **585,405**
  on the same set — this entry beats it by 64,534 points.
- First-solution-only version of this solver scores exactly the baseline
  (585,405); the shortest-search is what earns the extra points.
- Wall time on this machine: ~8.2 s for the whole set (budget 60 s);
  deterministic: two grade-local runs produce identical output bytes.

See TEST_LOG.md for the full measurement log.
