[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/abet-muse/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/abet-muse/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
# Rubik's Cube Solver — Build the best Rubik's Cube solver

Entry for the make.fun bounty
[Build the best Rubik's Cube solver](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129).

A single-file TypeScript solver (`main.ts`) for the 3×3×3 cube. Reads each
`/input/<id>/cube.txt` (54 facelets, Kociemba order U R F D L B) and writes a
solution move string to `/output/<id>/solution.txt`.

## Approach

Kociemba's two-phase algorithm, implemented from scratch (cubie model,
coordinates, move tables, pruning tables, IDA\* search):

- **Phase 1** — IDA\* over twist (2187), flip (2048) and slice (495),
  pruned by two tables (slice×twist, slice×flip), reaching the subgroup
  where every move is a U/D quarter turn or a half turn.
- **Phase 2** — IDA\* over URF-to-DLF (20160), UR-to-DF (20160) and the
  slice-edge order (24), pruned by two parity-split tables, inside the
  subgroup.
- **Two stages per cube** — stage 1 takes the first phase-1 solution
  (≤ 22 moves), guaranteeing an answer; stage 2 then re-runs the search
  with a fixed node budget (12,000,000 nodes per cube) and keeps the
  shortest solution found. The budget is counted in nodes, never wall
  clock, so two runs are byte-identical.

## Results on the practice set

| | score | avg moves | max moves | time |
|---|---|---|---|---|
| This solver | **653,831** | 19.7 | 21 | ~9 s |
| House baseline | 564,967 | 21.8 | 22 | ~1.9 s |

Verified with the kit's scorer (`program/scorer/score.ts`): `passed: 1`,
10/10 answered. Two runs on the practice set are byte-identical. Also
solved 30/30 cubes across three extra random 16–18-move test sets
(avg 19.4, max 21, ~9 s each).

## Run

```sh
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=<output-dir> node main.ts
```

Requires Node 22+. No dependencies, no network, no clock reads — the
search is deterministic by node count.
