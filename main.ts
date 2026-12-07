// main.ts — Rubik's Cube solver for make.fun "Build the best Rubik's Cube solver".
//
// Herbert Kociemba's two-phase algorithm, implemented from scratch in this file:
//   Phase 1: IDA* search into the subgroup G1 = <U, D, R2, F2, L2, B2>
//            (all corners and edges oriented, middle-slice edges in the slice).
//   Phase 2: IDA* search inside G1 until the cube is solved.
// The search is guided by pruning tables (corner/edge orientation vs. slice,
// corner/edge permutation vs. slice, with corner parity) that are computed at
// runtime — nothing is read from disk except the input cubes. The solver keeps
// the SHORTEST solution found within a fixed node budget, so the output is a
// deterministic function of the input: no wall clock, no randomness, no
// environment is ever read as a source of variation. Every solution is
// replayed on the cube model and only written when it provably solves it.
//
// Run: node main.ts  (Node 22.18+; the grader runs Node 22.23.4 as
// `node /bot/main.ts`). Reads MAKEFUN_INPUT_DIR (default /input), writes
// MAKEFUN_OUTPUT_DIR (default /output), one solution.txt per instance.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- the cube
// Faces U R F D L B = 0..5. Corners URF UFL ULB UBR DFR DLF DBL DRB = 0..7.
// Edges UR UF UL UB DR DF DL DB FR FL BL BR = 0..11. A cube is cp/co/ep/eo.
// A face turn is a cubie permutation plus orientation deltas (Kociemba's
// standard definitions, the same ones the kit's checker uses to replay moves).
const FACES = 'URFDLB';
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];
// Scratch arrays reused by turnFace (single-threaded, no reentrancy).
const _cp = new Array(8);
const _co = new Array(8);
const _ep = new Array(12);
const _eo = new Array(12);

class Cub {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cub {
    const c = new Cub();
    c.cp = this.cp.slice();
    c.co = this.co.slice();
    c.ep = this.ep.slice();
    c.eo = this.eo.slice();
    return c;
  }
  // Apply one quarter turn of face f (0..5), in place. new[i] = old[m[i]].
  turnFace(f: number): void {
    const m = BASIC[f];
    for (let i = 0; i < 8; i++) { _cp[i] = this.cp[m.cp[i]]; _co[i] = (this.co[m.cp[i]] + m.co[i]) % 3; }
    for (let i = 0; i < 8; i++) { this.cp[i] = _cp[i]; this.co[i] = _co[i]; }
    for (let i = 0; i < 12; i++) { _ep[i] = this.ep[m.ep[i]]; _eo[i] = (this.eo[m.ep[i]] + m.eo[i]) % 2; }
    for (let i = 0; i < 12; i++) { this.ep[i] = _ep[i]; this.eo[i] = _eo[i]; }
  }
  // Apply move number m = face*3 + power (0 = 90 deg, 1 = 180, 2 = 90 deg CCW).
  turn(m: number): void {
    const f = (m / 3) | 0;
    for (let k = 0; k <= m % 3; k++) this.turnFace(f);
  }
  apply(moves: number[]): void {
    for (const m of moves) this.turn(m);
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
}

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Facelet positions (0-based in the 54-char string, faces U R F D L B).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function faceletsOf(c: Cub): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

function cubeFromFacelets(s: string): Cub | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cub();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (faceletsOf(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------- combinatorics
function cnk(n: number, k: number): number {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
}
function factorial(n: number): number {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}
function rotLeft(a: number[], l: number, r: number): void {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
}
function rotRight(a: number[], l: number, r: number): void {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
}

// Ranking of a cubie subset (corners start..end or edges start..end) among the
// positions it occupies, plus the ordering of those cubies: index = a*(k+1)! + b
// where a is the combination rank of the occupied positions and b is the Lehmer
// rank of the cubies in order of appearance. fromEnd ranks positions from the
// last slot (used for the middle-slice edges, whose combination rank is 0 when
// they sit in the slice). get/set are exact inverses.
function permCoord(corners: boolean, start: number, end: number, fromEnd: boolean) {
  const maxOur = end - start;
  const maxB = factorial(maxOur + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(maxOur + 1).fill(0);
  return {
    get(cube: Cub): number {
      const perm = (cube as unknown as Record<string, number[]>)[name];
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0;
      let b = 0;
      let x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += cnk(maxAll - j, x + 1);
            our[maxOur - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += cnk(j, x + 1);
            our[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotLeft(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
    set(cube: Cub, index: number): Cub {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = (cube as unknown as Record<string, number[]>)[name];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) { rotRight(our, 0, j); k--; }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const cc = cnk(maxAll - j, x + 1);
          if (a - cc >= 0) { perm[j] = our[maxOur - x]; a -= cc; x--; }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const cc = cnk(j, x + 1);
          if (a - cc >= 0) { perm[j] = our[x]; a -= cc; x--; }
        }
      }
      return cube;
    },
  };
}

const COORD = {
  twist: {
    get(cube: Cub): number {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
      return v;
    },
    set(cube: Cub, twist: number): Cub {
      let parity = 0;
      for (let i = 6; i >= 0; i--) {
        const ori = twist % 3;
        twist = (twist / 3) | 0;
        cube.co[i] = ori;
        parity += ori;
      }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
  },
  flip: {
    get(cube: Cub): number {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
      return v;
    },
    set(cube: Cub, flip: number): Cub {
      let parity = 0;
      for (let i = 10; i >= 0; i--) {
        const ori = flip % 2;
        flip = (flip / 2) | 0;
        cube.eo[i] = ori;
        parity += ori;
      }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
  },
  URFtoDLF: permCoord(true, 0, 5),
  URtoUL: permCoord(false, 0, 2),
  UBtoDF: permCoord(false, 3, 5),
  URtoDF: permCoord(false, 0, 5),
  FRtoBR: permCoord(false, 8, 11, true),
};

function cornerParity(cube: Cub): number {
  let s = 0;
  for (let i = 7; i >= 1; i--)
    for (let j = i - 1; j >= 0; j--)
      if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_SLICE = 495; // combination part of FRtoBR: which 4 of 12 slots hold slice edges
const N_URFTODLF = 20160;
const N_URTODF = 20160;
const N_URTOUL = 1320;
const N_UBTODF = 1320;
const N_MERGE = 336; // in G1, URtoUL and UBtoDF are always < 336

// Phase 2 moves: U U2 U' R2 F2 D D2 D' L2 B2 (quarter turns of U/D only).
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face `last` (6 = start): never the same face
// twice running, and opposite faces only in the order U D, R L, F B.
function nextMoves(phase2: boolean, last: number): Int8Array {
  const out: number[] = [];
  if (phase2) {
    for (const m of MOVES2) {
      const f = (m / 3) | 0;
      if (last === 6 || (f !== last && f !== last - 3)) out.push(m);
    }
  } else {
    for (let f = 0; f < 6; f++) {
      if (last === 6 || (f !== last && f !== last - 3))
        for (let p = 0; p < 3; p++) out.push(f * 3 + p);
    }
  }
  return Int8Array.from(out);
}
const NEXT1: Int8Array[] = [];
const NEXT2: Int8Array[] = [];
for (let last = 0; last < 7; last++) {
  NEXT1.push(nextMoves(false, last));
  NEXT2.push(nextMoves(true, last));
}

// Move table for one coordinate: table[i*18 + m] = coordinate after move m.
// Built by placing a cube at coordinate i and turning it (corners or edges
// only matter, per coordinate; the other half is ignored by get()).
function buildMoveTable(coord: { get(c: Cub): number; set(c: Cub, i: number): Cub }, size: number): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cub();
  for (let i = 0; i < size; i++) {
    coord.set(cube, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        cube.turnFace(f);
        table[i * 18 + f * 3 + p] = coord.get(cube);
      }
      cube.turnFace(f); // fourth quarter turn restores the coordinate
    }
  }
  return table;
}

// Breadth-first pruning table over `size` states, from state 0, using the
// given move list and transition. Queue BFS: every state processed once.
function buildPrune(size: number, moves: Int8Array | number[], next: (i: number, m: number) => number): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  table[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  let depth = 0;
  while (head < tail) {
    const levelEnd = tail;
    depth++;
    while (head < levelEnd) {
      const i = queue[head++];
      for (let k = 0; k < moves.length; k++) {
        const j = next(i, moves[k]);
        if (table[j] === 255) {
          table[j] = depth;
          queue[tail++] = j;
        }
      }
    }
  }
  return table;
}

const T: Record<string, Int32Array | Uint8Array> = {};
let tablesReady = false;

function initTables(): void {
  if (tablesReady) return;
  const twistMove = buildMoveTable(COORD.twist, N_TWIST);
  const flipMove = buildMoveTable(COORD.flip, N_FLIP);
  const frtobrMove = buildMoveTable(COORD.FRtoBR, N_FRTOBR);
  const urftodlfMove = buildMoveTable(COORD.URFtoDLF, N_URFTODLF);
  const urtodfMove = buildMoveTable(COORD.URtoDF, N_URTODF);
  const urtoulMove = buildMoveTable(COORD.URtoUL, N_URTOUL);
  const ubtodfMove = buildMoveTable(COORD.UBtoDF, N_UBTODF);
  // Slice-only transition of the FRtoBR coordinate (permutation part fixed 0):
  // sliceMove[slice*18 + m] = slice part after the move.
  const sliceMove = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++)
    for (let m = 0; m < 18; m++)
      sliceMove[s * 18 + m] = (frtobrMove[s * 24 * 18 + m] / 24) | 0;
  // Merge URtoUL + UBtoDF into URtoDF (valid only inside G1, where both are < 336).
  const merge = new Int32Array(N_MERGE * N_MERGE);
  const a = new Cub();
  const b = new Cub();
  for (let x = 0; x < N_MERGE; x++) {
    for (let y = 0; y < N_MERGE; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      merge[x * N_MERGE + y] = bad ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all18: number[] = [];
  for (let m = 0; m < 18; m++) all18.push(m);
  // Phase-1 pruning: (flip, slice) and (twist, slice). Index = coord*N_SLICE + slice.
  const sliceFlip = buildPrune(N_FLIP * N_SLICE, all18, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return flipMove[flip * 18 + m] * N_SLICE + sliceMove[slice * 18 + m];
  });
  const sliceTwist = buildPrune(N_TWIST * N_SLICE, all18, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return twistMove[twist * 18 + m] * N_SLICE + sliceMove[slice * 18 + m];
  });
  // Phase-2 pruning: (URFtoDLF, slicePerm, parity) and (URtoDF, slicePerm, parity).
  // Index = (coord*24 + slicePerm)*2 + parity; slicePerm is the FRtoBR
  // coordinate inside G1 (combination part 0, so it is just 0..23).
  const sliceURFtoDLFParity = buildPrune(N_URFTODLF * 24 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % 24;
    const c = (i / 2 / 24) | 0;
    const np = (m % 3 === 1) ? parity : parity ^ 1; // half turns keep parity
    return (urftodlfMove[c * 18 + m] * 24 + frtobrMove[slice * 18 + m]) * 2 + np;
  });
  const sliceURtoDFParity = buildPrune(N_URTODF * 24 * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % 24;
    const c = (i / 2 / 24) | 0;
    const np = (m % 3 === 1) ? parity : parity ^ 1;
    return (urtodfMove[c * 18 + m] * 24 + frtobrMove[slice * 18 + m]) * 2 + np;
  });
  T.twistMove = twistMove;
  T.flipMove = flipMove;
  T.frtobrMove = frtobrMove;
  T.urftodlfMove = urftodlfMove;
  T.urtodfMove = urtodfMove;
  T.urtoulMove = urtoulMove;
  T.ubtodfMove = ubtodfMove;
  T.sliceMove = sliceMove;
  T.merge = merge;
  T.sliceFlip = sliceFlip;
  T.sliceTwist = sliceTwist;
  T.sliceURFtoDLFParity = sliceURFtoDLFParity;
  T.sliceURtoDFParity = sliceURtoDFParity;
  tablesReady = true;
}

// ---------------------------------------------------------------- the search
// Shortest solution within a fixed node budget (deterministic: the budget is
// a count of search nodes, never the clock). With firstOnly it stops at the
// first solution of at most maxLength moves.
function solveCube(
  cube: Cub,
  maxLength: number,
  nodeBudget: number,
  firstOnly: boolean,
): { moves: number[] | null; nodes: number } {
  initTables();
  const flipMove = T.flipMove as Int32Array;
  const twistMove = T.twistMove as Int32Array;
  const frtobrMove = T.frtobrMove as Int32Array;
  const urftodlfMove = T.urftodlfMove as Int32Array;
  const urtodfMove = T.urtodfMove as Int32Array;
  const urtoulMove = T.urtoulMove as Int32Array;
  const ubtodfMove = T.ubtodfMove as Int32Array;
  const sliceMove = T.sliceMove as Int32Array;
  const merge = T.merge as Int32Array;
  const sliceFlip = T.sliceFlip as Uint8Array;
  const sliceTwist = T.sliceTwist as Uint8Array;
  const sliceURFtoDLFParity = T.sliceURFtoDLFParity as Uint8Array;
  const sliceURtoDFParity = T.sliceURtoDFParity as Uint8Array;

  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip: number, twist: number, slice: number): number =>
    Math.max(sliceFlip[N_SLICE * flip + slice], sliceTwist[N_SLICE * twist + slice]);
  const dist2 = (urtodf: number, urftodlf: number, frtobr: number, parity: number): number =>
    Math.max(
      sliceURtoDFParity[(24 * urtodf + frtobr) * 2 + parity],
      sliceURFtoDLFParity[(24 * urftodlf + frtobr) * 2 + parity],
    );
  const flipParity = (m: number, parity: number): number => (m % 3 === 1 ? parity : parity ^ 1);

  function phase2(
    depth: number, togo: number,
    urtodf: number, urftodlf: number, frtobr: number, parity: number, last: number,
  ): boolean {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1,
        urtodfMove[urtodf * 18 + m], urftodlfMove[urftodlf * 18 + m],
        frtobrMove[frtobr * 18 + m], flipParity(m, parity), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = urftodlfMove[urftodlf * 18 + m];
      frtobr = frtobrMove[frtobr * 18 + m];
      parity = flipParity(m, parity);
      urtoul = urtoulMove[urtoul * 18 + m];
      ubtodf = ubtodfMove[ubtodf * 18 + m];
    }
    const urtodf = merge[urtoul * N_MERGE + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (firstOnly) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(
    depth: number, togo: number,
    flip: number, twist: number, slice: number, last: number,
  ): void {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      // A phase-1 path ending in a phase-2 move is redundant: the same total
      // sequence is found with a shorter phase 1 and a longer phase 2.
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1,
        flipMove[flip * 18 + m], twistMove[twist * 18 + m],
        sliceMove[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeBudget) };
}

// ---------------------------------------------------------------- driver
// Total node budget for the whole set (calibrated by measurement; see
// TEST_LOG.md). The budget is split across the cubes in order, with the
// unused remainder of earlier cubes rolling forward — a deterministic rule
// that depends only on the cubes and their node counts, never on time.
const TOTAL_NODES = 150000000;
// Flip to true only to measure the first-solution baseline (same search,
// stops at the first solution of at most 22 moves, like the house baseline).
const FIRST_ONLY = false;

function main(): void {
  initTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  let used = 0;
  for (let idx = 0; idx < ids.length; idx++) {
    const id = ids[idx];
    let solution = '';
    try {
      const cube = cubeFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
      if (cube !== null) {
        const remaining = ids.length - idx;
        let budget = Math.max(1, Math.floor((TOTAL_NODES - used) / remaining));
        let res = solveCube(cube, 22, budget, FIRST_ONLY);
        let spentHere = res.nodes;
        // Safety net (should not trigger: first solutions need ~1-3M nodes and
        // each cube starts with a ~15M share). One retry, first-solution only,
        // longer cap — but only if the pool can still reserve 5M nodes for
        // every cube that is still to come, so one hard cube can never starve
        // the rest of the set.
        if (res.moves === null) {
          const reserve = 5000000 * (remaining - 1);
          const retryBudget = 30000000;
          if (TOTAL_NODES - used - spentHere - retryBudget >= reserve) {
            res = solveCube(cube, 24, retryBudget, true);
            spentHere += res.nodes;
          }
        }
        used += spentHere;
        if (res.moves !== null) {
          const check = cube.clone();
          check.apply(res.moves);
          if (check.isSolved()) solution = res.moves.map(moveName).join(' ');
        }
      }
    } catch {
      solution = ''; // one bad cube must never sink the whole set
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), solution + '\n');
  }
}

main();
