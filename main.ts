// Rubik's Cube solver — make.fun rubiks-cube-solver-01-run-20261206.
// Written from scratch in this session (post-open, 6 Dec 2026, 07:00 WIB open).
// Method: Kociemba two-phase, multi-axis (3 axes), optimal phase-2, node-budgeted,
// deterministic (no clock, no randomness); plus an optimal IDA* layer with runtime
// pattern databases where it fits the budget, two-phase as the guaranteed fallback.
// Node 22 runs `node /bot/main.ts`; reads /input/<id>/cube.txt (or MAKEFUN_INPUT_DIR),
// writes /output/<id>/solution.txt (or MAKEFUN_OUTPUT_DIR). Zero dependencies.
import { mkdirSync, readdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model (cubie form). Corners URF UFL ULB UBR DFR DLF DBL DRB = 0..7;
// edges UR UF UL UB DR DF DL DB FR FL BL BR = 0..11. Moves are numbered
// face*3+power (face U R F D L B = 0..5, power 0 quarter, 1 half, 2 counter).
// ---------------------------------------------------------------------------
export const FACES = 'URFDLB';
const MOVE_NAMES = ['U', "U2", "U'", 'R', "R2", "R'", 'F', "F2", "F'", 'D', "D2", "D'", 'L', "L2", "L'", 'B', "B2", "B'"];
export function moveName(m: number): string { return MOVE_NAMES[m]; }

// The six basic clockwise face turns, as cubie permutations (cp[to]=from corner,
// ep[to]=from edge) and orientation deltas. Derived from the cube geometry;
// verified against the kit's cube.mjs by differential testing (see tests/).
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], // U
  [2, 0, 0, 1, 1, 0, 0, 2], // R
  [1, 2, 0, 0, 2, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 1, 2, 0, 0, 2, 1, 0], // L
  [0, 0, 1, 2, 0, 0, 2, 1], // B
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // U
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // R
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // L
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1], // B
];

// Compose two cubie transforms a then b (apply a, then b): out[to] = b(a(to)).
function composeCp(a: number[], b: number[]): number[] {
  const o = new Array(8);
  for (let i = 0; i < 8; i++) o[i] = a[b[i]];
  return o;
}
function composeCo(a: number[], ao: number[], b: number[], bo: number[]): number[] {
  const o = new Array(8);
  for (let i = 0; i < 8; i++) o[i] = (ao[b[i]] + bo[i]) % 3;
  return o;
}
function composeEp(a: number[], b: number[]): number[] {
  const o = new Array(12);
  for (let i = 0; i < 12; i++) o[i] = a[b[i]];
  return o;
}
function composeEo(a: number[], ao: number[], b: number[], bo: number[]): number[] {
  const o = new Array(12);
  for (let i = 0; i < 12; i++) o[i] = (ao[b[i]] + bo[i]) % 2;
  return o;
}

// The 18 moves as flat tables: MCP[m*8+i], MCO[m*8+i], MEP[m*12+i], MEO[m*12+i].
// Built by composing each basic quarter turn with itself (power 0,1,2).
export const MCP = new Int8Array(18 * 8);
export const MCO = new Int8Array(18 * 8);
export const MEP = new Int8Array(18 * 12);
export const MEO = new Int8Array(18 * 12);
for (let f = 0; f < 6; f++) {
  let cp = BASIC_CP[f].slice(), co = BASIC_CO[f].slice();
  let ep = BASIC_EP[f].slice(), eo = BASIC_EO[f].slice();
  for (let p = 0; p < 3; p++) {
    const m = f * 3 + p;
    for (let i = 0; i < 8; i++) { MCP[m * 8 + i] = cp[i]; MCO[m * 8 + i] = co[i]; }
    for (let i = 0; i < 12; i++) { MEP[m * 12 + i] = ep[i]; MEO[m * 12 + i] = eo[i]; }
    const ncp = composeCp(cp, BASIC_CP[f]);
    const nco = composeCo(cp, co, BASIC_CP[f], BASIC_CO[f]);
    const nep = composeEp(ep, BASIC_EP[f]);
    const neo = composeEo(ep, eo, BASIC_EP[f], BASIC_EO[f]);
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
}

// Facelet indices (Kociemba order: faces U R F D L B, 9 facelets each).
const fIdx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)], [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)], [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)], [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)], [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];
const EDGE_FACELET = [
  [fIdx('U', 6), fIdx('R', 2)], [fIdx('U', 8), fIdx('F', 2)], [fIdx('U', 4), fIdx('L', 2)], [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)], [fIdx('D', 2), fIdx('F', 8)], [fIdx('D', 4), fIdx('L', 8)], [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)], [fIdx('F', 4), fIdx('L', 6)], [fIdx('B', 6), fIdx('L', 4)], [fIdx('B', 4), fIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[]; }
export function solvedCubie(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
export function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
// Apply move m in place (cubie arrays mutated).
export function applyMove(c: Cubie, m: number): void {
  const cp = c.cp, co = c.co, ep = c.ep, eo = c.eo;
  const b8 = m * 8, b12 = m * 12;
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = MCP[b8 + to]; ncp[to] = cp[from]; nco[to] = (co[from] + MCO[b8 + to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = MEP[b12 + to]; nep[to] = ep[from]; neo[to] = (eo[from] + MEO[b12 + to]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}
export function applyMoves(c: Cubie, moves: number[]): void { for (const m of moves) applyMove(c, m); }
export function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
// Parse a 54-letter facelet string (Kociemba order) into cubies; null if invalid.
export function fromFacelets(s: string): Cubie | null {
  if (s.length !== 54) return null;
  const c = solvedCubie();
  const cornerColorAt = (i: number, n: number): string => s[CORNER_FACELET[i][n]];
  const edgeColorAt = (i: number, n: number): string => s[EDGE_FACELET[i][n]];
  for (let i = 0; i < 8; i++) {
    // Orientation: the facelet whose colour is U or D sits at CORNER_FACELET[i][ori].
    let ori = -1, piece = -1;
    for (let n = 0; n < 3; n++) {
      const col = cornerColorAt(i, n);
      if (col === 'U' || col === 'D') { ori = n; break; }
    }
    if (ori < 0) return null;
    const cols = [cornerColorAt(i, 0), cornerColorAt(i, 1), cornerColorAt(i, 2)].sort().join('');
    for (let p = 0; p < 8; p++) {
      if (CORNER_COLOR[p].split('').sort().join('') === cols) { piece = p; break; }
    }
    if (piece < 0) return null;
    // Orientation: the facelet whose colour is U or D sits at CORNER_FACELET[i][ori].
    for (let n = 0; n < 3; n++) {
      const col = cornerColorAt(i, n);
      if (col === 'U' || col === 'D') { ori = n; break; }
    }
    if (ori < 0) return null;
    c.cp[i] = piece; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    // Orientation (kit's rule): the piece's two colours in EDGE_COLOR order sit
    // on facelets [0],[1] in order when oriented, swapped when flipped.
    const a = edgeColorAt(i, 0), b = edgeColorAt(i, 1);
    let piece = -1, ori = 0;
    for (let p = 0; p < 12; p++) {
      if (EDGE_COLOR[p][0] === a && EDGE_COLOR[p][1] === b) { piece = p; ori = 0; break; }
      if (EDGE_COLOR[p][0] === b && EDGE_COLOR[p][1] === a) { piece = p; ori = 1; break; }
    }
    if (piece < 0) return null;
    c.ep[i] = piece; c.eo[i] = ori;
  }
  return c;
}
export function toFacelets(c: Cubie): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
// ---------------------------------------------------------------------------
// Kociemba coordinates. twist: corner orientation (3^7=2187); flip: edge
// orientation (2^11=2048); slice: positions of the 4 middle-slice edges (495);
// cornerPerm (8!=40320); udEdgePerm: permutation of the 8 UD edges (40320);
// slicePerm: permutation of the 4 slice edges (4!=24); parity: corner parity.
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
export function permToIndex(p: number[]): number {
  let idx = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    idx += smaller * FACT[p.length - 1 - i];
  }
  return idx;
}
export function indexToPerm(idx: number, n: number): number[] {
  const p = new Array(n);
  const used = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = Math.floor(idx / f);
    idx -= k * f;
    let c = -1;
    for (let j = 0; j < n; j++) if (!used[j]) { c++; if (c === k) { p[i] = j; used[j] = true; break; } }
  }
  return p;
}
export function parityOfPerm(p: number[]): number {
  let inv = 0;
  for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) inv++;
  return inv & 1;
}
// Colex combinations: COMB4[s] is the 4-subset of {0..11} with colex index s
// (colex: C(p0,1)+C(p1,2)+C(p2,3)+C(p3,4) for sorted positions p0<p1<p2<p3).
function binom(n: number, k: number): number {
  if (k < 0) return 0; if (k === 0) return 1; if (n < k || n < 0) return 0;
  let r = 1; for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1); return r;
}
const COMB4: number[][] = [];
for (let s = 0; s < 495; s++) {
  let rem = s;
  const pos = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    // largest p with C(p,k) <= rem
    let p = k - 1;
    while (binom(p + 1, k) <= rem) p++;
    pos[k - 1] = p;
    rem -= binom(p, k);
  }
  COMB4.push(pos);
}
export function sliceIndex(pos: number[]): number {
  const C = (n: number, k: number): number => { if (k < 0) return 0; if (k === 0) return 1; if (n < k) return 0; let r = 1; for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1); return r; };
  return C(pos[0], 1) + C(pos[1], 2) + C(pos[2], 3) + C(pos[3], 4);
}
export function twistOf(c: Cubie): number { let t = 0, m = 1; for (let i = 0; i < 7; i++) { t += c.co[i] * m; m *= 3; } return t; }
export function flipOf(c: Cubie): number { let t = 0, m = 1; for (let i = 0; i < 11; i++) { t += c.eo[i] * m; m *= 2; } return t; }
export function sliceOf(c: Cubie): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(i);
  return sliceIndex(pos);
}
export function cornerPermOf(c: Cubie): number { return permToIndex(c.cp); }
export function udEdgePermOf(c: Cubie): number { return permToIndex(c.ep.slice(0, 8)); }
export function slicePermOf(c: Cubie): number { return permToIndex(c.ep.slice(8, 12).map((e) => e - 8)); }

// Decode helpers (build a cubie from one coordinate, everything else solved).
export function cubieFromTwist(t: number): Cubie {
  const c = solvedCubie();
  let s = 0;
  for (let i = 0; i < 7; i++) { c.co[i] = t % 3; s += c.co[i]; t = Math.floor(t / 3); }
  c.co[7] = (3 - (s % 3)) % 3;
  return c;
}
export function cubieFromFlip(t: number): Cubie {
  const c = solvedCubie();
  let s = 0;
  for (let i = 0; i < 11; i++) { c.eo[i] = t % 2; s += c.eo[i]; t = Math.floor(t / 2); }
  c.eo[11] = s % 2;
  return c;
}
export function cubieFromSlice(s: number): Cubie {
  const c = solvedCubie();
  const pos = COMB4[s];
  const ep = new Array(12);
  let u = 0;
  for (let i = 0; i < 12; i++) { if (pos.includes(i)) ep[i] = 8 + pos.indexOf(i); else { ep[i] = u; u++; } }
  c.ep = ep;
  return c;
}
export function cubieFromCornerPerm(p: number): Cubie { const c = solvedCubie(); c.cp = indexToPerm(p, 8); return c; }
export function cubieFromUdEdgePerm(p: number): Cubie { const c = solvedCubie(); c.ep = indexToPerm(p, 8).concat([8, 9, 10, 11]); return c; }
export function cubieFromSlicePerm(p: number): Cubie {
  const c = solvedCubie();
  const sp = indexToPerm(p, 4);
  c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8 + sp[0], 8 + sp[1], 8 + sp[2], 8 + sp[3]];
  return c;
}

// Move tables (built once at startup by decode -> apply -> encode).
export const TWIST_MOVE = new Int32Array(2187 * 18);
export const FLIP_MOVE = new Int32Array(2048 * 18);
export const SLICE_MOVE = new Int32Array(495 * 18);
export const CPERM_MOVE = new Int32Array(40320 * 18);
export const H_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2
export const CPERM_MOVE_H = new Int32Array(40320 * 10);
export const UEPERM_MOVE_H = new Int32Array(40320 * 10);
export const SPERM_MOVE_H = new Int32Array(24 * 10);
export const H_MOVE_PARITY = new Int8Array(10); // parity bit of each H-move's corner perm
export const H_MOVE_EPARITY = new Int8Array(10); // parity bit of each H-move's UD-edge perm
export function buildMoveTables(): void {
  for (let t = 0; t < 2187; t++) { const c = cubieFromTwist(t); for (let m = 0; m < 18; m++) { const d = cloneCubie(c); applyMove(d, m); TWIST_MOVE[t * 18 + m] = twistOf(d); } }
  for (let t = 0; t < 2048; t++) { const c = cubieFromFlip(t); for (let m = 0; m < 18; m++) { const d = cloneCubie(c); applyMove(d, m); FLIP_MOVE[t * 18 + m] = flipOf(d); } }
  for (let s = 0; s < 495; s++) { const c = cubieFromSlice(s); for (let m = 0; m < 18; m++) { const d = cloneCubie(c); applyMove(d, m); SLICE_MOVE[s * 18 + m] = sliceOf(d); } }
  for (let p = 0; p < 40320; p++) { const c = cubieFromCornerPerm(p); for (let m = 0; m < 18; m++) { const d = cloneCubie(c); applyMove(d, m); CPERM_MOVE[p * 18 + m] = cornerPermOf(d); } }
  for (let p = 0; p < 40320; p++) {
    const c = cubieFromCornerPerm(p);
    for (let h = 0; h < 10; h++) { const d = cloneCubie(c); applyMove(d, H_MOVES[h]); CPERM_MOVE_H[p * 10 + h] = cornerPermOf(d); }
  }
  for (let p = 0; p < 40320; p++) {
    const c = cubieFromUdEdgePerm(p);
    for (let h = 0; h < 10; h++) { const d = cloneCubie(c); applyMove(d, H_MOVES[h]); UEPERM_MOVE_H[p * 10 + h] = udEdgePermOf(d); }
  }
  for (let p = 0; p < 24; p++) {
    const c = cubieFromSlicePerm(p);
    for (let h = 0; h < 10; h++) { const d = cloneCubie(c); applyMove(d, H_MOVES[h]); SPERM_MOVE_H[p * 10 + h] = slicePermOf(d); }
  }
  for (let h = 0; h < 10; h++) {
    const c = solvedCubie(); applyMove(c, H_MOVES[h]);
    H_MOVE_PARITY[h] = parityOfPerm(c.cp);
    H_MOVE_EPARITY[h] = parityOfPerm(c.ep.slice(0, 8));
  }
}

// BFS pruning tables. Values are exact distances (255 = unvisited).
function bfsPrune(nStates: number, nMoves: number, moveFn: (s: number, m: number) => number, start = 0): Uint8Array {
  const dist = new Uint8Array(nStates).fill(255);
  const queue = new Int32Array(nStates);
  let head = 0, tail = 0;
  dist[start] = 0; queue[tail++] = start;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveFn(s, m);
      if (dist[ns] === 255) { dist[ns] = d; queue[tail++] = ns; }
    }
  }
  return dist;
}
export let SLICE_TWIST: Uint8Array;
export let SLICE_FLIP: Uint8Array;
export let TWIST_FLIP: Uint8Array; // joint (twist,flip) distance: index twist*2048+flip
export let SLICE_CPARITY: Uint8Array; // index ((slicePerm*40320+cornerPerm)*2+parity)
export let SLICE_EPARITY: Uint8Array; // index ((slicePerm*40320+udEdgePerm)*2+parity)
// The slice coordinate of the solved cube: slice edges at positions 8..11.
export const SLICE_SOLVED = 494;
export function buildPruneTables(): void {
  SLICE_TWIST = bfsPrune(495 * 2187, 18, (s, m) => {
    const slice = (s / 2187) | 0, tw = s % 2187;
    return SLICE_MOVE[slice * 18 + m] * 2187 + TWIST_MOVE[tw * 18 + m];
  }, SLICE_SOLVED * 2187);
  SLICE_FLIP = bfsPrune(495 * 2048, 18, (s, m) => {
    const slice = (s / 2048) | 0, fl = s % 2048;
    return SLICE_MOVE[slice * 18 + m] * 2048 + FLIP_MOVE[fl * 18 + m];
  }, SLICE_SOLVED * 2048);
  TWIST_FLIP = bfsPrune(2187 * 2048, 18, (s, m) => {
    const tw = (s / 2048) | 0, fl = s % 2048;
    return TWIST_MOVE[tw * 18 + m] * 2048 + FLIP_MOVE[fl * 18 + m];
  });
  const n2 = 24 * 40320 * 2;
  SLICE_CPARITY = bfsPrune(n2, 10, (s, h) => {
    const par = s & 1, rest = s >> 1;
    const cp = rest % 40320, sp = (rest / 40320) | 0;
    const ncp = CPERM_MOVE_H[cp * 10 + h];
    const nsp = SPERM_MOVE_H[sp * 10 + h];
    return ((nsp * 40320 + ncp) << 1) | (par ^ H_MOVE_PARITY[h]);
  });
  SLICE_EPARITY = bfsPrune(n2, 10, (s, h) => {
    const par = s & 1, rest = s >> 1;
    const ep = rest % 40320, sp = (rest / 40320) | 0;
    const nep = UEPERM_MOVE_H[ep * 10 + h];
    const nsp = SPERM_MOVE_H[sp * 10 + h];
    return ((nsp * 40320 + nep) << 1) | (par ^ H_MOVE_EPARITY[h]);
  });
}

// Opposite face: U<->D (0<->3), R<->L (1<->4), F<->B (2<->5).
const OPP = [3, 4, 5, 0, 1, 2];
function moveAllowed(face: number, prevFace: number): boolean {
  if (prevFace < 0) return true;
  if (face === prevFace) return false;
  if (face === OPP[prevFace] && face < prevFace) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Two-phase search. Node budget is counted in `budget.nodes` (deterministic,
// never the clock). `limit` is the node cap for this search.
// ---------------------------------------------------------------------------
export interface SearchBudget { nodes: number; limit: number; p1nodes?: number; p2nodes?: number; p2calls?: number; hleaves?: number; }
function budgetHit(b: SearchBudget): boolean { return b.nodes >= b.limit; }

function phase2Heuristic(cp: number, uep: number, sp: number, parC: number, parE: number): number {
  const a = SLICE_CPARITY[((sp * 40320 + cp) << 1) | parC];
  const b = SLICE_EPARITY[((sp * 40320 + uep) << 1) | parE];
  return a > b ? a : b;
}

class Phase2 {
  budget: SearchBudget;
  path: number[] = [];
  found: number[] | null = null;
  limit = 0;
  callCap = 0; // node cap for this single phase-2 call
  callStart = 0;
  constructor(budget: SearchBudget) { this.budget = budget; }

  // Exact: iterative deepening from the heuristic to `limit`. Returns H-move indices or null.
  exact(cp: number, uep: number, sp: number, parC: number, parE: number, limit: number, perCallCap: number): number[] | null {
    const h = phase2Heuristic(cp, uep, sp, parC, parE);
    if (h > limit) return null;
    this.callCap = perCallCap;
    for (let d = h; d <= limit; d++) {
      this.callStart = this.budget.nodes;
      this.found = null;
      this.limit = d;
      this.path.length = 0;
      if (this.dfs(cp, uep, sp, parC, parE, 0, -1)) return this.found;
      if (budgetHit(this.budget)) return null;
    }
    return null;
  }
  // First-found: plain depth-limited DFS (fast safety net).
  first(cp: number, uep: number, sp: number, parC: number, parE: number, limit: number, perCallCap: number): number[] | null {
    const h = phase2Heuristic(cp, uep, sp, parC, parE);
    if (h > limit) return null;
    this.callCap = perCallCap;
    this.callStart = this.budget.nodes;
    this.found = null;
    this.limit = limit;
    this.path.length = 0;
    if (this.dfs(cp, uep, sp, parC, parE, 0, -1)) return this.found;
    return null;
  }
  private callHit(): boolean {
    return budgetHit(this.budget) || (this.budget.nodes - this.callStart >= this.callCap);
  }
  private dfs(cp: number, uep: number, sp: number, parC: number, parE: number, depth: number, prevFace: number): boolean {
    this.budget.nodes++;
    this.budget.p2nodes = (this.budget.p2nodes ?? 0) + 1;
    if (this.callHit()) return false;
    if (cp === 0 && uep === 0 && sp === 0 && parC === 0 && parE === 0) { this.found = this.path.slice(); return true; }
    if (depth === this.limit) return false;
    if (depth + phase2Heuristic(cp, uep, sp, parC, parE) > this.limit) return false;
    for (let hh = 0; hh < 10; hh++) {
      const face = (H_MOVES[hh] / 3) | 0;
      if (!moveAllowed(face, prevFace)) continue;
      this.path.push(hh);
      if (this.dfs(CPERM_MOVE_H[cp * 10 + hh], UEPERM_MOVE_H[uep * 10 + hh], SPERM_MOVE_H[sp * 10 + hh], parC ^ H_MOVE_PARITY[hh], parE ^ H_MOVE_EPARITY[hh], depth + 1, face)) return true;
      this.path.pop();
      if (this.callHit()) return false;
    }
    return false;
  }
}

export interface TwoPhaseOpts {
  maxTotal: number;      // search totals up to this length
  maxD1: number;         // phase-1 depth cap (12)
  exactPhase2: boolean;  // exact (shortest) phase-2 vs first-found
  perCallCap: number;    // node cap per phase-2 call
  bestLen: number;       // only accept totals < bestLen (0 = accept any)
}

// Solve one cube with two-phase. Returns the move list (18-move numbering) or null.
// The search loops d1 = 0..maxD1; phase-1 DFS goes to exactly d1; at H-leaves it
// runs phase-2. Best (shortest) solution found within budget is kept.
export function twoPhaseSolve(orig: Cubie, budget: SearchBudget, opts: TwoPhaseOpts): number[] | null {
  const tw0 = twistOf(orig), fl0 = flipOf(orig), sl0 = sliceOf(orig);
  const p2 = new Phase2(budget);
  let best: number[] | null = null;
  let bestLen = opts.bestLen > 0 ? opts.bestLen : 99;
  const path: number[] = [];

  function tryPhase2AtLeaf(): boolean {
    budget.hleaves = (budget.hleaves ?? 0) + 1;
    // Rebuild the cubie at the H-state by replaying the path.
    const c = cloneCubie(orig);
    for (const m of path) applyMove(c, m);
    const cp = cornerPermOf(c), uep = udEdgePermOf(c), sp = slicePermOf(c);
    const parC = parityOfPerm(c.cp), parE = parityOfPerm(c.ep.slice(0, 8));
    const remain = Math.min(opts.maxTotal, bestLen - 1) - path.length;
    if (remain < 0) return false;
    const h2 = phase2Heuristic(cp, uep, sp, parC, parE);
    if (h2 > remain) return false;
    budget.p2calls = (budget.p2calls ?? 0) + 1;
    const sol2 = opts.exactPhase2
      ? p2.exact(cp, uep, sp, parC, parE, remain, opts.perCallCap)
      : p2.first(cp, uep, sp, parC, parE, remain, opts.perCallCap);
    if (sol2) {
      const total = path.concat(sol2.map((hh) => H_MOVES[hh]));
      if (total.length < bestLen) { best = total; bestLen = total.length; }
      return true;
    }
    return false;
  }

  function dfs1(tw: number, fl: number, sl: number, depth: number, targetD1: number, prevFace: number): void {
    budget.nodes++;
    budget.p1nodes = (budget.p1nodes ?? 0) + 1;
    if (budgetHit(budget)) return;
    if (depth === targetD1) {
      if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) tryPhase2AtLeaf();
      return;
    }
    const h1 = Math.max(SLICE_TWIST[sl * 2187 + tw], SLICE_FLIP[sl * 2048 + fl], TWIST_FLIP[tw * 2048 + fl]);
    if (depth + h1 > targetD1) return;
    // Also prune: even the shortest phase-2 (0) plus this prefix must beat best.
    if (depth + h1 >= bestLen) return;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (!moveAllowed(face, prevFace)) continue;
      path.push(m);
      dfs1(TWIST_MOVE[tw * 18 + m], FLIP_MOVE[fl * 18 + m], SLICE_MOVE[sl * 18 + m], depth + 1, targetD1, face);
      path.pop();
      if (budgetHit(budget)) return;
    }
  }

  for (let d1 = 0; d1 <= opts.maxD1; d1++) {
    if (budgetHit(budget)) break;
    // A prefix of length d1 can only help if d1 + 0 < bestLen.
    if (d1 >= bestLen) break;
    path.length = 0;
    dfs1(tw0, fl0, sl0, 0, d1, -1);
  }
  return best;
}
// ---------------------------------------------------------------------------
// Whole-cube rotations, for multi-axis two-phase search. A rotation is a 3x3
// signed permutation matrix on (x,y,z); it permutes the 54 facelet positions
// and the 6 face directions. Conjugating the input cube by a rotation swaps
// which axis is the solver's U/D axis; the solution moves map back by the
// rotation's face permutation. All verified by test (tests/test-axes.mjs).
// ---------------------------------------------------------------------------
// 3D position of facelet (face 0..5, row 1..3, col 1..3). Faces U R F D L B.
// U(r,c)=(c-2,1,r-2); R(r,c)=(1,2-r,2-c); F(r,c)=(c-2,2-r,1);
// D(r,c)=(c-2,-1,2-r); L(r,c)=(-1,2-r,c-2); B(r,c)=(2-c,2-r,-1).
function faceletPos(face: number, r: number, c: number): [number, number, number] {
  switch (face) {
    case 0: return [c - 2, 1, r - 2];
    case 1: return [1, 2 - r, 2 - c];
    case 2: return [c - 2, 2 - r, 1];
    case 3: return [c - 2, -1, 2 - r];
    case 4: return [-1, 2 - r, c - 2];
    default: return [2 - c, 2 - r, -1];
  }
}
// A facelet is identified by its 3D position AND its face normal (three facelets
// share a corner position, two share an edge position).
const FACE_NORMAL: [number, number, number][] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const POS_TO_INDEX = new Map<string, number>();
for (let f = 0; f < 6; f++) for (let r = 1; r <= 3; r++) for (let c = 1; c <= 3; c++) {
  POS_TO_INDEX.set(faceletPos(f, r, c).join(',') + '|' + f, f * 9 + (r - 1) * 3 + (c - 1));
}
// Rotation matrices as [xx,xy,xz, yx,yy,yz, zx,zy,zz] applied to (x,y,z).
// X_PLUS: (x,y,z)->(x,-z,y) — U->F. Z_MINUS: (x,y,z)->(y,-x,z) — U->R.
export const ROT_X_PLUS = [1, 0, 0, 0, 0, -1, 0, 1, 0];
export const ROT_Z_MINUS = [0, 1, 0, -1, 0, 0, 0, 0, 1];
export const ROT_ID = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function applyMat(m: number[], p: [number, number, number]): [number, number, number] {
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2],
    m[3] * p[0] + m[4] * p[1] + m[5] * p[2],
    m[6] * p[0] + m[7] * p[1] + m[8] * p[2],
  ];
}
// Facelet-position permutation of a rotation: sigma[oldIndex] = newIndex.
export function rotationSigma(mat: number[]): Int32Array {
  const sig = new Int32Array(54);
  for (let f = 0; f < 6; f++) for (let r = 1; r <= 3; r++) for (let c = 1; c <= 3; c++) {
    const oldIdx = f * 9 + (r - 1) * 3 + (c - 1);
    const np = applyMat(mat, faceletPos(f, r, c));
    const nn = applyMat(mat, FACE_NORMAL[f]);
    const nf = FACE_NORMAL.findIndex((n) => n[0] === nn[0] && n[1] === nn[1] && n[2] === nn[2]);
    sig[oldIdx] = POS_TO_INDEX.get(np.join(',') + '|' + nf)!;
  }
  return sig;
}
// Face permutation of a rotation: rho[face] = the face its centre moves to.
export function rotationRho(mat: number[]): Int8Array {
  const sig = rotationSigma(mat);
  const rho = new Int8Array(6);
  for (let f = 0; f < 6; f++) rho[f] = (sig[f * 9 + 4] / 9) | 0;
  return rho;
}
// Rotate a facelet string: the sticker at position p moves to sigma[p].
export function rotateFaceletString(s: string, mat: number[]): string {
  const sig = rotationSigma(mat);
  const out = new Array(54);
  for (let p = 0; p < 54; p++) out[sig[p]] = s[p];
  return out.join('');
}
export const SOLVED_FACELETS = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';

// Cubie-transform composition (A then B) and inverse.
export function composeCubie(a: Cubie, b: Cubie): Cubie {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = b.cp[to]; cp[to] = a.cp[from]; co[to] = (a.co[from] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = b.ep[to]; ep[to] = a.ep[from]; eo[to] = (a.eo[from] + b.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
export function invertCubie(t: Cubie): Cubie {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { const j = t.cp[i]; cp[j] = i; co[j] = (3 - t.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const j = t.ep[i]; ep[j] = i; eo[j] = t.eo[i]; }
  return { cp, co, ep, eo };
}
// The rotation as a cubie transform: parse the rotated solved facelets.
export function rotationTransform(mat: number[]): Cubie {
  const s = rotateFaceletString(SOLVED_FACELETS, mat);
  const t = fromFacelets(s);
  if (!t) throw new Error('rotation does not parse');
  return t;
}
// Conjugate cube C by rotation T: C' = T^-1 * C * T (C viewed in the rotated frame).
export function conjugateCube(c: Cubie, t: Cubie): Cubie {
  return composeCubie(composeCubie(invertCubie(t), c), t);
}
// Map a solution for the conjugated cube back to the original cube: S = T*S'*T^-1,
// so each move's face goes through rho^-1 (the rotation's inverse face
// permutation); power unchanged. (Direction verified by tests/test-axes.mjs.)
export function mapMovesBack(moves: number[], rho: Int8Array): number[] {
  const inv = new Int8Array(6);
  for (let f = 0; f < 6; f++) inv[rho[f]] = f;
  return moves.map((m) => inv[(m / 3) | 0] * 3 + (m % 3));
}
// ---------------------------------------------------------------------------
// Driver: solve one cube on all 3 axes (U/D, R/L, F/B as phase-1 axis) with a
// shared node budget, keeping the shortest solution. Axes split the budget:
// axis 0 gets half, axis 1 gets 60% of the remainder, axis 2 gets the rest.
// ---------------------------------------------------------------------------
export interface AxisDef { mat: number[]; rho: Int8Array; transform: Cubie | null; }
let AXES: AxisDef[] | null = null;
export function getAxes(): AxisDef[] {
  if (!AXES) {
    AXES = [
      { mat: ROT_ID, rho: rotationRho(ROT_ID), transform: null },
      { mat: ROT_X_PLUS, rho: rotationRho(ROT_X_PLUS), transform: rotationTransform(ROT_X_PLUS) },
      { mat: ROT_Z_MINUS, rho: rotationRho(ROT_Z_MINUS), transform: rotationTransform(ROT_Z_MINUS) },
    ];
  }
  return AXES;
}

export interface SolveOpts {
  maxTotal: number;
  maxD1: number;
  exactPhase2: boolean;
  perCallCap: number;
  totalNodeBudget: number; // per cube, across all axes
}

export function solveCube(orig: Cubie, opts: SolveOpts): { moves: number[] | null; nodes: number } {
  const axes = getAxes();
  let best: number[] | null = null;
  let bestLen = 99;
  let used = 0;
  const total = opts.totalNodeBudget;
  for (let ai = 0; ai < axes.length; ai++) {
    const remaining = total - used;
    if (remaining <= 0) break;
    // Axis 0: half the total; axis 1: 60% of what is left; axis 2: all the rest.
    const cap = ai === 0 ? Math.ceil(total / 2) : ai === 1 ? Math.ceil(remaining * 0.6) : remaining;
    const budget: SearchBudget = { nodes: 0, limit: Math.min(cap, remaining) };
    const ax = axes[ai];
    const target = ax.transform ? conjugateCube(orig, ax.transform) : orig;
    const sol = twoPhaseSolve(target, budget, {
      maxTotal: opts.maxTotal, maxD1: opts.maxD1, exactPhase2: opts.exactPhase2,
      perCallCap: opts.perCallCap, bestLen: bestLen === 99 ? 0 : bestLen,
    });
    used += budget.nodes;
    if (sol) {
      const mapped = ax.transform ? mapMovesBack(sol, ax.rho) : sol;
      if (mapped.length < bestLen) { best = mapped; bestLen = mapped.length; }
    }
    // A 16-move solution is already at/below par for every cube; stop early.
    if (bestLen <= 16) break;
  }
  return { moves: best, nodes: used };
}

// ---------------------------------------------------------------------------
// Driver. Reads /input/<id>/cube.txt (or MAKEFUN_INPUT_DIR), writes
// /output/<id>/solution.txt (or MAKEFUN_OUTPUT_DIR). Runs only when this file
// is executed as the program (not when imported by a test). Deterministic:
// budgets are node counts, never the clock; no randomness; no files read
// outside the input directory.
// ---------------------------------------------------------------------------
function runDriver(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildMoveTables();
  buildPruneTables();
  const ids = readdirSync(inputDir).sort();
  for (const id of ids) {
    let facelets: string;
    try {
      facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    } catch {
      continue;
    }
    const cube = fromFacelets(facelets);
    let moves: number[] | null = null;
    if (cube) {
      const res = solveCube(cube, { maxTotal: 22, maxD1: 12, exactPhase2: true, perCallCap: 500000, totalNodeBudget: 50000000 });
      moves = res.moves;
      if (!moves) {
        // Safety net: first-found two-phase up to 24 moves, generous budget.
        const b: SearchBudget = { nodes: 0, limit: 50000000 };
        moves = twoPhaseSolve(cube, b, { maxTotal: 24, maxD1: 12, exactPhase2: false, perCallCap: 1000000, bestLen: 0 });
      }
    }
    mkdirSync(join(outputDir, id), { recursive: true });
    const outPath = join(outputDir, id, 'solution.txt');
    writeFileSync(outPath, (moves ?? []).map(moveName).join(' ') + '\n');
    chmodSync(outPath, 0o644);
  }
}

if (process.argv[1] && process.argv[1].endsWith('main.ts')) {
  runDriver();
}
