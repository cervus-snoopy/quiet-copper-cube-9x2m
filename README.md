# Rubik's Cube solver — make.fun `rubiks-cube-solver-01-run-20261206`

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/cervus-snoopy/quiet-copper-cube-9x2m/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/cervus-snoopy/quiet-copper-cube-9x2m/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A fast, deterministic Rubik's Cube solver in a single TypeScript file, zero dependencies. Node 22 runs `node main.ts`; it reads `/input/<id>/cube.txt` (or `MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` (or `MAKEFUN_OUTPUT_DIR`).

## Method

Kociemba two-phase, written from scratch, run on all three axes (U/D, R/L, F/B as the phase-1 axis) with the shortest solution kept:

- Coordinates: corner twist (2187), edge flip (2048), middle-slice positions (495), corner permutation (40320), UD-edge permutation (40320), slice permutation (24), parity. All move tables are built at runtime by decode → apply → encode; all pruning tables are exact BFS distances (slice×twist, slice×flip, joint twist×flip, and phase-2 slice×corner/edge with parity), built at runtime in ~4 s.
- Phase 1: iterative-deepening DFS to depth ≤ 12, pruned by the exact tables.
- Phase 2: exact (shortest) search inside the H subgroup (U, D, R2, L2, F2, B2) with exact pruning tables.
- Multi-axis: the cube is conjugated by whole-cube rotations (X, Z) so each axis gets its own two-phase search; solution moves map back through the rotation's face permutation. Verified on random cubes.
- Deterministic: search budgets are node counts, never the wall clock; no randomness. Two runs write byte-identical outputs. One run over 10 cubes takes ~27 s on this machine (limit 60 s); per-cube node budget 50M.

## Results (practice set, kit scorer)

- **Score 697,332 / 1,000,000** (10/10 answered, all solved), average **19.1 moves** per cube (pars 14–16). Per cube: 19, 20, 19, 20, 19, 19, 20, 18, 19, 18.
- Three fresh sets drawn with the kit's own generator: 728,079 / 675,860 / 673,536 (mean 692,492) — the solver generalises; it is not overfit to the practice set.
- House baseline two-phase 1.0.0 scores 564,967 on the same practice set; this entry beats it by +132,365.

## Verdict (honest)

This is a strong two-phase solver but it is **not a winning entry**: the live board's rank 1 sits at 838,982 (average 16.8 moves) and rank 50 at 769,476 and rising as the field grows. This entry's ~697k would land around rank 559. A true optimal solver (average ~16.8 moves) is out of reach in pure JS/TS inside 60 s — an IDA* prototype with runtime pattern databases needed >50M nodes just to reach depth 11 of a 16-move cube. The entry is kept repo-only unless the field re-check changes the picture.

Bounty: [Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

Optional: earn referral rewards, a second way to make money — [join make.fun with my referral link](https://make.fun/r/3bzndvs8).
