// Rubik's Cube solver — my own implementation of Herbert Kociemba's two-phase
// algorithm, written from the algorithm's published description. It reads one
// scrambled cube per instance, searches for a short solution in the half-turn
// metric, and writes it out. Deterministic: the search counts nodes, never the
// clock, so two runs write the same bytes.
//
// The cube: cubie form (cp, co, ep, eo). Corner positions URF UFL ULB UBR DFR
// DLF DBL DRB (0..7); edge positions UR UF UL UB DR DF DL DB FR FL BL BR
// (0..11). A move is face*3 + power: 0 a clockwise quarter turn as seen looking
// at the face, 1 a half turn, 2 a counter-clockwise quarter turn. The facelet
// string is Kociemba's: 54 letters, faces U R F D L B, nine facelets each.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// The six clockwise face turns as cubie permutations. cp[to] is the corner that
// moves into position `to`; co[to] the twist it gains there. ep/eo likewise.
// (These are the cube's own geometry: the definition of what a face turn does.)
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Which facelets belong to each cubie position (indices into the 54-letter
// string; faces U R F D L B, nine facelets each, row by row as seen from out-
// side with U up, F at the bottom of U and at the top of D).
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone() { return new Cube(this); }
  /** This cube times a basic face turn (face 0..5). */
  applyFace(face) {
    const m = BASIC[face];
    const cp = new Array(8);
    const co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.cp = cp;
    this.co = co;
    this.ep = ep;
    this.eo = eo;
    return this;
  }
  /** Applies move number m (face*3 + power). */
  turn(m) {
    const face = (m / 3) | 0;
    const times = (m % 3) + 1;
    for (let k = 0; k < times; k++) this.applyFace(face);
    return this;
  }
  apply(moves) { for (const m of moves) this.turn(m); return this; }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
}

/** The cube a facelet string names, or null when it names none a cube can be in. */
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CORNER_FACELET[i][ori]];
    const b = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const d = s[CORNER_FACELET[i][(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      if (CORNER_COLOR[k][0] === a && CORNER_COLOR[k][1] === b && CORNER_COLOR[k][2] === d) { j = k; break; }
    }
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = -1;
    let o = 0;
    for (let k = 0; k < 12; k++) {
      if (EDGE_COLOR[k][0] === a && EDGE_COLOR[k][1] === b) { j = k; o = 0; break; }
      if (EDGE_COLOR[k][0] === b && EDGE_COLOR[k][1] === a) { j = k; o = 1; break; }
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (c.toFacelets() !== s) return null;
  return c;
}

// ------------------------------------------------------------ other frames
// One cube can be searched in several frames, and the shortest answer wins.
// A frame is the cube physically rotated so another pair of faces plays the
// U/D role (the phase-1 subgroup is tied to that axis), optionally inverted
// (search the inverse cube, then invert the answer back — the NISS idea).
// Both maps are exact. A rotated cube's solution maps back by renaming each
// move's face through the inverse rotation, the power unchanged; an inverted
// cube's solution maps back by reversing the list and flipping each power.
// A frame map sigma[f] is the face that face f's stickers move to.

const SIGMA_RL = [1, 2, 0, 4, 5, 3]; // U->R->F->U, D->L->B->D: the R/L axis
const SIGMA_FB = [2, 1, 3, 5, 4, 0]; // U->F->D->B->U, R and L stay: the F/B axis
const AXES = [null, SIGMA_RL, SIGMA_FB];

const CORNER_SLOT_FACES = CORNER_FACELET.map((t) => t.map((idx) => FACES[(idx / 9) | 0]));
const EDGE_SLOT_FACES = EDGE_FACELET.map((t) => t.map((idx) => FACES[(idx / 9) | 0]));

function positionWithFaces(slotFaces, faces) {
  const key = faces.slice().sort().join('');
  for (let i = 0; i < slotFaces.length; i++) {
    if (slotFaces[i].slice().sort().join('') === key) return i;
  }
  throw new Error('no position with faces ' + key);
}

/** The state of `cube` after physically rotating it by the face map sigma. */
function rotateState(cube, sigma) {
  const turn = (face) => FACES[sigma[FACES.indexOf(face)]];
  const out = new Cube();
  for (let i = 0; i < 8; i++) {
    const colors = CORNER_COLOR[cube.cp[i]];
    const co = cube.co[i];
    const j = positionWithFaces(CORNER_SLOT_FACES, CORNER_SLOT_FACES[i].map(turn));
    const slotColor = new Array(3);
    for (let s = 0; s < 3; s++) {
      const col = colors[(((s - co) % 3) + 3) % 3];
      slotColor[CORNER_SLOT_FACES[j].indexOf(turn(CORNER_SLOT_FACES[i][s]))] = turn(col);
    }
    const key = slotColor.slice().sort().join('');
    let k = 0;
    while (CORNER_COLOR[k].split('').sort().join('') !== key) k++;
    out.cp[j] = k;
    out.co[j] = slotColor.indexOf(CORNER_COLOR[k][0]);
  }
  for (let i = 0; i < 12; i++) {
    const colors = EDGE_COLOR[cube.ep[i]];
    const eo = cube.eo[i];
    const j = positionWithFaces(EDGE_SLOT_FACES, EDGE_SLOT_FACES[i].map(turn));
    const slotColor = new Array(2);
    for (let s = 0; s < 2; s++) {
      const col = colors[(((s - eo) % 2) + 2) % 2];
      slotColor[EDGE_SLOT_FACES[j].indexOf(turn(EDGE_SLOT_FACES[i][s]))] = turn(col);
    }
    const key = slotColor.slice().sort().join('');
    let k = 0;
    while (EDGE_COLOR[k].split('').sort().join('') !== key) k++;
    out.ep[j] = k;
    out.eo[j] = slotColor.indexOf(EDGE_COLOR[k][0]);
  }
  return out;
}

/** The inverse cube: the state the inverse move sequence would leave behind. */
function inverseCube(cube) {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) {
    inv.cp[cube.cp[i]] = i;
    inv.co[cube.cp[i]] = (3 - cube.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[cube.ep[i]] = i;
    inv.eo[cube.ep[i]] = cube.eo[i];
  }
  return inv;
}

const invSigmaOf = (sigma) => {
  const r = new Array(6);
  sigma.forEach((v, i) => (r[v] = i));
  return r;
};
/** A solution of a rotated cube, renamed back into the original frame. */
const renameMoves = (moves, sigma) => moves.map((m) => sigma[(m / 3) | 0] * 3 + (m % 3));
/** A solution of the inverse cube, inverted back into a solution of the cube. */
const invertMoves = (moves) => moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (2 - (m % 3)));

// ---------------------------------------------------------------- coordinates
// A coordinate names a part of the cube by one number, so the search can look
// up how far that part is from solved. Twist (corner orientation, 2187),
// flip (edge orientation, 2048), and the permutation of a chosen set of cubies
// among their positions: index = (combination rank) * k! + (permutation rank),
// where the combination rank counts, in colex order, which positions the set
// occupies, and the permutation rank is the Lehmer code of their order there.

const factorial = (n) => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};
const cnk = (n, k) => {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i > n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
};

/** Corner orientation, 0..2186: base-3 digits of co[0..6] (co[7] follows). */
const twistGet = (c) => {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
};
const twistSet = (c, v) => {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const o = v % 3;
    v = (v / 3) | 0;
    c.co[i] = o;
    parity += o;
  }
  c.co[7] = (3 - (parity % 3)) % 3;
  return c;
};
/** Edge orientation, 0..2047: bits of eo[0..10] (eo[11] follows). */
const flipGet = (c) => {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
};
const flipSet = (c, v) => {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const o = v % 2;
    v = (v / 2) | 0;
    c.eo[i] = o;
    parity += o;
  }
  c.eo[11] = (2 - (parity % 2)) % 2;
  return c;
};

/**
 * A permutation coordinate for a set of cubies. `perm` is the cube's cp or ep
 * array, `n` its length, `subset` the sorted cubie values tracked.
 * get: index of the set's positions and order. set: a cube with that index
 * (untracked cubies filled in increasing order in the remaining positions).
 * With `fromEnd`, the positions are ranked from the far end, so that the set
 * sitting in the last positions ranks 0 — that is how the slice coordinate
 * reads, and the solved cube is slice 0.
 */
function subsetCoord(n, subset, fromEnd = false) {
  const k = subset.length;
  const factK = factorial(k);
  const inSubset = new Uint8Array(n + 8);
  for (const v of subset) inSubset[v] = 1;
  return {
    size: cnk(n, k) * factK,
    get(perm) {
      const positions = [];
      const values = [];
      for (let i = 0; i < n; i++) {
        if (inSubset[perm[i]]) {
          positions.push(i);
          values.push(perm[i]);
        }
      }
      const ranked = fromEnd ? positions.map((p) => n - 1 - p).sort((a, b) => a - b) : positions;
      let comb = 0;
      for (let j = 0; j < k; j++) comb += cnk(ranked[j], j + 1);
      let rank = 0;
      const rest = subset.slice();
      for (let j = 0; j < k; j++) {
        const idx = rest.indexOf(values[j]);
        rank = rank * (k - j) + idx;
        rest.splice(idx, 1);
      }
      return comb * factK + rank;
    },
    set(cube, index, isCorner) {
      const rank = index % factK;
      let comb = (index / factK) | 0;
      const ranked = new Array(k);
      for (let j = k - 1; j >= 0; j--) {
        let p = j;
        while (cnk(p + 1, j + 1) <= comb) p++;
        ranked[j] = p;
        comb -= cnk(p, j + 1);
      }
      const positions = fromEnd ? ranked.map((p) => n - 1 - p).sort((a, b) => a - b) : ranked;
      const order = [];
      const rest = subset.slice();
      let r = rank;
      for (let j = 0; j < k; j++) {
        const f = factorial(k - 1 - j);
        const idx = (r / f) | 0;
        r %= f;
        order.push(rest[idx]);
        rest.splice(idx, 1);
      }
      const perm = isCorner ? cube.cp : cube.ep;
      const used = new Uint8Array(n);
      for (let j = 0; j < k; j++) {
        perm[positions[j]] = order[j];
        used[positions[j]] = 1;
      }
      const others = [];
      for (let v = 0; v < n; v++) if (!inSubset[v]) others.push(v);
      let oi = 0;
      for (let i = 0; i < n; i++) if (!used[i]) perm[i] = others[oi++];
      return cube;
    },
  };
}

const COORDS = {
  FRtoBR: subsetCoord(12, [8, 9, 10, 11], true), // 11880; slice 0 when solved
  URFtoDLF: subsetCoord(8, [0, 1, 2, 3, 4, 5]), // 20160
  URtoDF: subsetCoord(12, [0, 1, 2, 3, 4, 5]), // 20160 inside the subgroup
};

const cornerParity = (c) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables
// All tables are built once at startup from the cube itself, by applying moves
// to cubes set to each coordinate value and reading the coordinate back — so
// they agree with the model by construction. Pruning tables are breadth-first
// searches from solved, and so never overestimate the distance that is left.

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE = 495; // the slice edges' positions among the 12 edge slots
const N_SLICE2 = 24; // the slice edges' order inside the slice
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_PARITY = 2;

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/** The moves allowed after a move of face f: no face twice running, and an
 * opposite face only after its partner in the order U D, R L, F B. */
function nextMoves(last, moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
  }
  return Int8Array.from(out);
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => nextMoves(last, Array.from({ length: 18 }, (_, m) => m)));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(last, MOVES2));

const T = {};

/** A move table for one coordinate: table[i*18 + m] is the coordinate after m. */
function moveTable(kind, size) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  for (let i = 0; i < size; i++) {
    if (kind === 'twist') twistSet(cube, i);
    else if (kind === 'flip') flipSet(cube, i);
    else if (kind === 'FRtoBR') COORDS.FRtoBR.set(cube, i, false);
    else if (kind === 'URFtoDLF') COORDS.URFtoDLF.set(cube, i, true);
    else if (kind === 'URtoDF') COORDS.URtoDF.set(cube, i, false);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube.applyFace(j);
        const m = j * 3 + k;
        if (kind === 'twist') table[i * 18 + m] = twistGet(cube);
        else if (kind === 'flip') table[i * 18 + m] = flipGet(cube);
        else if (kind === 'FRtoBR') table[i * 18 + m] = COORDS.FRtoBR.get(cube.ep);
        else if (kind === 'URFtoDLF') table[i * 18 + m] = COORDS.URFtoDLF.get(cube.cp);
        else if (kind === 'URtoDF') table[i * 18 + m] = COORDS.URtoDF.get(cube.ep);
      }
      cube.applyFace(j);
    }
  }
  return table;
}

/** Breadth-first distances from 0 over `moves`, following `next(i, m)`. */
function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = [0];
  let head = 0;
  while (head < queue.length) {
    const i = queue[head++];
    const d = table[i];
    for (const m of moves) {
      const j = next(i, m);
      if (table[j] === 255) {
        table[j] = d + 1;
        queue.push(j);
      }
    }
  }
  return table;
}

/** Builds every table once. */
function initTables() {
  if (T.ready) return;
  T.twist = moveTable('twist', N_TWIST);
  T.flip = moveTable('flip', N_FLIP);
  T.FRtoBR = moveTable('FRtoBR', N_FRtoBR);
  T.URFtoDLF = moveTable('URFtoDLF', N_URFtoDLF);
  T.URtoDF = moveTable('URtoDF', N_URtoDF);
  const all18 = Array.from({ length: 18 }, (_, m) => m);
  // The slice a move leaves behind depends only on the slice it started from
  // and the move, never on the order of the slice edges inside it — so the
  // slice gets a move table of its own (495 x 18, read off the FRtoBR table
  // at order 0), and the search steps the slice through it instead of
  // dividing the big table's index back down on every node. The slice
  // edges' order inside the slice likewise gets its own small table.
  T.sliceMove = new Int16Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    for (let m = 0; m < 18; m++) T.sliceMove[s * 18 + m] = (T.FRtoBR[s * N_SLICE2 * 18 + m] / N_SLICE2) | 0;
  }
  T.slicePermMove = new Int16Array(N_SLICE2 * 18);
  for (let p = 0; p < N_SLICE2; p++) {
    for (let m = 0; m < 18; m++) T.slicePermMove[p * 18 + m] = T.FRtoBR[p * 18 + m] % N_SLICE2;
  }
  const sliceAfter = (slice, m) => T.sliceMove[slice * 18 + m];
  T.sliceTwist = pruningTable(N_SLICE * N_TWIST, all18, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + sliceAfter(slice, m);
  });
  T.sliceFlip = pruningTable(N_SLICE * N_FLIP, all18, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + sliceAfter(slice, m);
  });
  // Inside phase 2 the slice edges stay in the slice (combination 0 under the
  // from-end ranking), so the order they hold there is a coordinate of its
  // own, 0..23, read off the FRtoBR table at combination 0.
  const slicePermAfter = (perm, m) => T.slicePermMove[perm * 18 + m];
  // The orientation distance of the (twist, flip) pair, ignoring where the
  // slice edges sit. Neither slice table sees how the two orientations
  // interact; this one does, and taking the max of all three cuts the
  // phase-1 tree by well over half. 2187 * 2048 bytes; filled by a plain
  // breadth-first pass here because the generic builder's per-step closure
  // costs seconds over 4.5M states.
  {
    const tf = new Uint8Array(N_TWIST * N_FLIP).fill(255);
    tf[0] = 0;
    const queue = new Int32Array(N_TWIST * N_FLIP);
    let head = 0;
    let tail = 0;
    queue[tail++] = 0;
    while (head < tail) {
      const i = queue[head++];
      const twist = (i / N_FLIP) | 0;
      const flip = i - twist * N_FLIP;
      const d = tf[i] + 1;
      const tRow = twist * 18;
      const fRow = flip * 18;
      for (let m = 0; m < 18; m++) {
        const j = T.twist[tRow + m] * N_FLIP + T.flip[fRow + m];
        if (tf[j] === 255) {
          tf[j] = d;
          queue[tail++] = j;
        }
      }
    }
    T.twistFlip = tf;
  }
  // A quarter turn is a 4-cycle of the corners, an odd permutation; a half
  // turn is even. So parity flips on quarter turns and holds on half turns.
  const parityAfter = (parity, m) => parity ^ ((m % 3 === 1) ? 0 : 1);
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + slicePermAfter(slice, m)) * 2 + parityAfter(parity, m);
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + slicePermAfter(slice, m)) * 2 + parityAfter(parity, m);
  });
  T.ready = true;
}

// ---------------------------------------------------------------- the search
// Kociemba's two phases. Phase 1 turns the cube into the subgroup <U, D, R2,
// F2, L2, B2> (every corner and edge oriented, the slice edges in the slice);
// phase 2 finishes it with only that subgroup's moves. Both phases are
// iterative-deepening searches, pruned by the tables, and the whole search is
// counted in nodes, never in time, so it is deterministic.
//
// Stage 1 finds a first solution of at most 22 moves, as the house baseline
// does, so every cube is always answered. Stage 2 then keeps searching for
// shorter ones until a fixed node budget is spent, starting from stage 1's
// length, so only shorter solutions count.

const MAX_LENGTH = 22;
/** Nodes the improving search may spend on one cube, across all six frames
 * together (see improveAll). The set's whole improving work is ten times
 * this. Trimmed from 66M after that version timed out in the grading
 * sandbox (a slower machine than this one); settled at 52M. The phase-1
 * nodes have since grown cheaper — the slice steps through a move table
 * of its own instead of the big FRtoBR table, and the (twist, flip)
 * bound is checked first, so a node the joint bound already kills pays
 * one lookup, not three — and at 52M the set now takes ~28 s here. */
const IMPROVE_NODES = 52000000;

function solveCube(cube, nodeBudget, first, maxLen) {
  initTables();
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const frtobr0 = COORDS.FRtoBR.get(cube.ep);
  const slice0 = (frtobr0 / N_SLICE2) | 0;

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLen + 1;
  let spent = 0;
  let stop = false;

  // The tables, held in locals: the two searches below are the hot loop of
  // the whole program, and they price every node by these lookups alone.
  const flipTab = T.flip;
  const twistTab = T.twist;
  const frTab = T.FRtoBR;
  const sliceFlipTab = T.sliceFlip;
  const sliceTwistTab = T.sliceTwist;
  const tfTab = T.twistFlip;
  const sliceMoveTab = T.sliceMove;
  const spMoveTab = T.slicePermMove;
  const urtodfTab = T.URtoDF;
  const urftodlfTab = T.URFtoDLF;
  const p2aTab = T.sliceURtoDFParity;
  const p2bTab = T.sliceURFtoDLFParity;
  const dist2 = (urtodf, urftodlf, slicePerm, parity) =>
    Math.max(
      p2aTab[(urtodf * N_SLICE2 + slicePerm) * 2 + parity],
      p2bTab[(urftodlf * N_SLICE2 + slicePerm) * 2 + parity],
    );

  function phase2(depth, togo, urtodf, urftodlf, slicePerm, parity, last) {
    if (++spent > nodeBudget) {
      stop = true;
      return false;
    }
    const d = dist2(urtodf, urftodlf, slicePerm, parity);
    if (d > togo) return false;
    if (togo === 0) return d === 0;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          urtodfTab[urtodf * 18 + m],
          urftodlfTab[urftodlf * 18 + m],
          spMoveTab[slicePerm * 18 + m],
          parity ^ (m % 3 === 1 ? 0 : 1),
          (m / 3) | 0,
        )
      ) {
        return true;
      }
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    // Read phase 2's coordinates off the cube the phase-1 path leaves behind.
    const sub = cube.clone();
    for (let i = 0; i < d1; i++) sub.turn(path[i]);
    const urftodlf = COORDS.URFtoDLF.get(sub.cp);
    const urtodf = COORDS.URtoDF.get(sub.ep);
    const slicePerm = COORDS.FRtoBR.get(sub.ep) % N_SLICE2;
    const parity = cornerParity(sub);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, slicePerm, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, slicePerm, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodeBudget) {
      stop = true;
      return;
    }
    let d = tfTab[twist * N_FLIP + flip];
    if (d <= togo) {
      const dFlip = sliceFlipTab[N_SLICE * flip + slice];
      if (dFlip > d) d = dFlip;
      if (d <= togo) {
        const dTwist = sliceTwistTab[N_SLICE * twist + slice];
        if (dTwist > d) d = dTwist;
      }
    }
    if (d === 0) {
      // Round 10 (G1-stop): a phase-1 path that reaches G1 early is tried
      // at this depth and not expanded further — its continuations only
      // re-enter states whose totals phase 2 already prices from here.
      if (depth === 0 || !IN_MOVES2[path[depth - 1]]) startPhase2(depth);
      return;
    }
    if (togo === 0) return;
    if (d > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1,
        togo - 1,
        flipTab[flip * 18 + m],
        twistTab[twist * 18 + m],
        sliceMoveTab[slice * 18 + m],
        (m / 3) | 0,
      );
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeBudget) };
}

// ------------------------------------------------- best-first improving
// Stage 2 used to walk frame by frame, each with its own node budget, trying
// phase 2 on every phase-1 solution in depth-first order. That wastes most
// of the budget twice over: hopeless frames burn their share before the
// promising one is reached, and a candidate whose phase 2 must be long is
// tried before a shorter-total one found later in the same level.
//
// This search instead keeps one node budget per cube, shared by all six
// frames, and spends it in two phases. Phase 2 costs almost nothing next
// to phase-1 generation, so what matters is which depths of which frames
// get generated, and how soon each generated candidate is tried: a
// depth's tree grows about fivefold per step, and the winning candidate
// can sit a fraction of the way into a deep one. So generation goes in
// chunks — one first move's subtree at a time — and after every chunk the
// queued candidates are tried in order of estimated total length:
// phase-1 length plus the phase-2 distance the pruning tables prove for
// the state the path leaves behind. First, phase A: all six frames
// generate the shallow depths in lockstep, banking the improvements
// those depths hold anywhere and recording the best estimate each frame
// produces, with counts. Then phase B: the rest of the budget deepens
// the frames in the order that evidence ranks them — smallest estimate,
// then most candidates at it — because a deep depth costs millions of
// nodes in one frame and the winner, when a frame holds one, tends to
// sit where the bounds promised most. The ranking is measured on this
// cube's own candidates, never picked by hand, and a candidate whose
// estimate reaches the incumbent's length is never tried. Counting is in
// nodes only, so the search is deterministic.

/** A min-heap of candidates by (estimate, insertion order). */
class CandHeap {
  constructor() {
    this.a = [];
  }
  get size() {
    return this.a.length;
  }
  peek() {
    return this.a[0];
  }
  static less(x, y) {
    return x.est < y.est || (x.est === y.est && x.seq < y.seq);
  }
  push(c) {
    const a = this.a;
    a.push(c);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!CandHeap.less(a[i], a[p])) break;
      const t = a[i];
      a[i] = a[p];
      a[p] = t;
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let s = i;
        if (l < a.length && CandHeap.less(a[l], a[s])) s = l;
        if (r < a.length && CandHeap.less(a[r], a[s])) s = r;
        if (s === i) break;
        const t = a[i];
        a[i] = a[s];
        a[s] = t;
        i = s;
      }
    }
    return top;
  }
}

/**
 * Searches every frame of `cube` for a solution shorter than `bestLen0`,
 * spending at most `budget` nodes in total. Returns the winning moves in
 * the original frame, or null when nothing shorter turned up.
 */
function improveAll(cube, bestLen0, budget, opts = {}) {
  initTables();
  const flipTab = T.flip;
  const twistTab = T.twist;
  const frTab = T.FRtoBR;
  const sliceFlipTab = T.sliceFlip;
  const sliceTwistTab = T.sliceTwist;
  const tfTab = T.twistFlip;
  const sliceMoveTab = T.sliceMove;
  const spMoveTab = T.slicePermMove;
  const urtodfTab = T.URtoDF;
  const urftodlfTab = T.URFtoDLF;
  const p2aTab = T.sliceURtoDFParity;
  const p2bTab = T.sliceURFtoDLFParity;
  const dist2 = (urtodf, urftodlf, slicePerm, parity) =>
    Math.max(
      p2aTab[(urtodf * N_SLICE2 + slicePerm) * 2 + parity],
      p2bTab[(urftodlf * N_SLICE2 + slicePerm) * 2 + parity],
    );

  const S = {
    spent: 0,
    budget,
    genBudget: budget - 1575758, // generation stops here; the rest is
    // reserved so the final candidates still get their phase-2 tries
    genStop: false,
    genDone: false,
    attStop: false,
    stop: false,
    bestLen: bestLen0,
    best: null, // { fr, moves } in the frame's own coordinates
    seq: 0,
    heap: new CandHeap(),
    path: new Int8Array(64),
    seen: new Set(),
    allMin: new Array(6).fill(Infinity), // best estimate each frame has emitted
    cntMin: new Array(6).fill(0), // how many candidates at that estimate
    cntMin1: new Array(6).fill(0), // how many at that estimate plus one
    genCap: budget - 1575758, // dynamic generation ceiling (staging)
    totCap: budget, // dynamic attempt ceiling (staging)
  };

  // Staged budgets (round 10): a cube that has reached stopLen is done —
  // generation and attempts halt so its unspent nodes can be rolled over
  // to worse cubes; a cube sitting at 18 is capped at cap18 total nodes.
  // Pass 1's shallow sweep defaults to 26M (the split grid's 50% point):
  // with rollover active it was the only split to clear both the practice
  // and random-set gates; continuation searches pass a smaller cap.
  const shallowCap = opts.shallow ?? 26000000;
  const stopLen = opts.stopLen ?? -1;
  const cap18 = opts.cap18 ?? null;
  function refreshCaps() {
    if (stopLen >= 0 && S.bestLen <= stopLen) {
      S.genCap = 0;
      S.totCap = 0;
      S.stop = true;
    } else if (cap18 !== null && S.bestLen <= 18) {
      S.genCap = Math.min(S.genBudget, cap18 - 1575758);
      S.totCap = Math.min(S.budget, cap18);
    } else {
      S.genCap = S.genBudget;
      S.totCap = S.budget;
    }
  }
  refreshCaps();

  // Round 12 plumbing: a continuation search may inherit the frame
  // evidence an earlier search on the same cube gathered, so its phase B
  // ranks frames by that evidence instead of starting blind.
  if (opts.frameStats) {
    S.allMin = opts.frameStats.allMin.slice();
    S.cntMin = opts.frameStats.cntMin.slice();
    S.cntMin1 = opts.frameStats.cntMin1.slice();
  }

  const frames = [];
  for (const sigma of AXES) {
    const framed = sigma ? rotateState(cube, sigma) : cube;
    for (const inverted of [false, true]) {
      const target = inverted ? inverseCube(framed) : framed;
      frames.push({
        idx: frames.length,
        sigma,
        inverted,
        target,
        flip0: flipGet(target),
        twist0: twistGet(target),
        slice0: (COORDS.FRtoBR.get(target.ep) / N_SLICE2) | 0,
        level: 0, // the phase-1 depth currently being generated
        rootIdx: 0, // the next first move of that depth to generate
        done: false,
      });
    }
  }
  const ROOTS = NEXT1[6]; // any of the 18 moves may open a phase-1 path

  /** A finished phase-1 path of frame `fr`: price it and queue it. */
  function emit(fr, d1) {
    const sub = fr.target.clone();
    for (let i = 0; i < d1; i++) sub.turn(S.path[i]);
    const urftodlf = COORDS.URFtoDLF.get(sub.cp);
    const urtodf = COORDS.URtoDF.get(sub.ep);
    const slicePerm = COORDS.FRtoBR.get(sub.ep) % N_SLICE2;
    const parity = cornerParity(sub);
    const d2min = dist2(urtodf, urftodlf, slicePerm, parity);
    const est = d1 + d2min;
    if (est >= S.bestLen) return; // can never improve, now or later
    if (est < S.allMin[fr.idx]) {
      S.cntMin1[fr.idx] = est === S.allMin[fr.idx] - 1 ? S.cntMin[fr.idx] : 0;
      S.allMin[fr.idx] = est;
      S.cntMin[fr.idx] = 1;
    } else if (est === S.allMin[fr.idx]) {
      S.cntMin[fr.idx]++;
    } else if (est === S.allMin[fr.idx] + 1) {
      S.cntMin1[fr.idx]++;
    }
    S.heap.push({
      est,
      seq: S.seq++,
      fr,
      d1,
      d2min,
      path: Int8Array.from(S.path.subarray(0, d1)),
      urtodf,
      urftodlf,
      slicePerm,
      parity,
      last: d1 === 0 ? 6 : (S.path[d1 - 1] / 3) | 0,
    });
  }

  /** The phase-1 DFS: explores the subtree under the path already in
   * S.path, queueing each completed path via emit. */
  function dfs(fr, depth, togo, flip, twist, slice, last) {
    if (++S.spent > S.genCap) {
      S.genStop = true;
      return;
    }
    let d = tfTab[twist * N_FLIP + flip];
    if (d <= togo) {
      const dFlip = sliceFlipTab[N_SLICE * flip + slice];
      if (dFlip > d) d = dFlip;
      if (d <= togo) {
        const dTwist = sliceTwistTab[N_SLICE * twist + slice];
        if (dTwist > d) d = dTwist;
      }
    }
    if (d === 0) {
      // G1-stop, as in solveCube's phase 1: emit here, do not expand.
      if (depth === 0 || !IN_MOVES2[S.path[depth - 1]]) emit(fr, depth);
      return;
    }
    if (togo === 0) return;
    if (d > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      S.path[depth] = m;
      dfs(
        fr,
        depth + 1,
        togo - 1,
        flipTab[flip * 18 + m],
        twistTab[twist * 18 + m],
        sliceMoveTab[slice * 18 + m],
        (m / 3) | 0,
      );
      if (S.genStop) return;
    }
  }

  /** Generates one chunk of frame fr's current depth: a single first
   * move's whole subtree. A deep depth is far too large to generate whole
   * before trying anything — the winning candidate can sit a fraction of
   * the way into it — so candidates are drained between chunks. */
  function genChunk(fr) {
    if (fr.level === 0) {
      dfs(fr, 0, 0, fr.flip0, fr.twist0, fr.slice0, 6);
      fr.level = 1;
      fr.rootIdx = 0;
      return;
    }
    const m = ROOTS[fr.rootIdx];
    S.path[0] = m;
    dfs(
      fr,
      1,
      fr.level - 1,
      flipTab[fr.flip0 * 18 + m],
      twistTab[fr.twist0 * 18 + m],
      sliceMoveTab[fr.slice0 * 18 + m],
      (m / 3) | 0,
    );
    fr.rootIdx++;
    if (fr.rootIdx >= ROOTS.length) {
      fr.level++;
      fr.rootIdx = 0;
    }
  }

  /** Tries phase 2 on one queued candidate, shortest total first. */
  function tryCandidate(c) {
    const path = S.path;
    path.set(c.path);
    function phase2(depth, togo, urtodf, urftodlf, slicePerm, parity, last) {
      if (++S.spent > (S.genDone ? S.totCap : S.genCap)) {
        if (S.genDone) S.stop = true;
        else S.attStop = true;
        return false;
      }
      const d = dist2(urtodf, urftodlf, slicePerm, parity);
      if (d > togo) return false;
      if (togo === 0) return d === 0;
      const next = NEXT2[last];
      for (let k = 0; k < next.length; k++) {
        const m = next[k];
        path[depth] = m;
        if (
          phase2(
            depth + 1,
            togo - 1,
            urtodfTab[urtodf * 18 + m],
            urftodlfTab[urftodlf * 18 + m],
            spMoveTab[slicePerm * 18 + m],
            parity ^ (m % 3 === 1 ? 0 : 1),
            (m / 3) | 0,
          )
        ) {
          return true;
        }
        if (S.stop || S.attStop) return false;
      }
      return false;
    }
    for (let d2 = c.d2min; c.d1 + d2 < S.bestLen; d2++) {
      if (phase2(c.d1, d2, c.urtodf, c.urftodlf, c.slicePerm, c.parity, c.last)) {
        S.bestLen = c.d1 + d2;
        S.best = { fr: c.fr, moves: Array.from(path.subarray(0, c.d1 + d2)) };
        refreshCaps();
        return;
      }
      if (S.stop || S.attStop) return;
    }
  }

  /** Tries every queued candidate, cheapest estimate first. */
  function drain() {
    S.attStop = false;
    // Once generation has stopped, mid-search tries would be cut short by
    // the attempt ceiling on their first node and the candidates lost;
    // leave the queue for the final drain, which tries it in full.
    while (S.heap.size && !S.stop && !S.attStop && (S.genDone || !S.genStop)) {
      const c = S.heap.pop();
      if (c.est >= S.bestLen) {
        S.heap.a.length = 0; // the queue is ordered: the rest are dead too
        break;
      }
      // The same phase-2 start reached by another phase-1 path was already
      // searched with a limit at least as generous; skip the repeat.
      const key = [c.fr.idx, c.d1, c.last, c.urtodf, c.urftodlf, c.slicePerm, c.parity].join(',');
      if (S.seen.has(key)) continue;
      S.seen.add(key);
      tryCandidate(c);
    }
  }

  // Phase A: every frame generates in lockstep, one chunk per frame per
  // round, until the shallow budget is spent. This banks the improvements
  // shallow depths hold — in every frame, not just a favoured one — and
  // gathers the evidence phase B ranks by: the best estimate each frame
  // produced, and how many candidates it produced at that estimate.
  const SHALLOW_NODES = shallowCap;
  while (S.spent < SHALLOW_NODES && !S.genStop && !S.stop) {
    let progressed = false;
    for (const fr of frames) {
      if (fr.level > S.bestLen - 1) {
        fr.done = true;
        continue;
      }
      genChunk(fr);
      drain();
      progressed = true;
      if (S.genStop || S.spent >= SHALLOW_NODES) break;
    }
    if (!progressed) break;
  }

  // Phase B: the remaining budget goes to the frames the evidence favours,
  // best first — smallest estimate, then most candidates at that estimate,
  // then most at estimate plus one — each in turn deepening chunk by chunk
  // for a long slice. Deep depths cost millions of nodes per frame, and
  // the winner, when a frame holds one, tends to sit in the frame whose
  // bounds promised most; the ranking is measured on this cube's own
  // candidates, never picked by hand. A frame that improves the incumbent
  // restarts the ranking with the tighter bound.
  const ranked = frames
    .slice()
    .sort(
      (a, b) =>
        S.allMin[a.idx] - S.allMin[b.idx] ||
        S.cntMin[b.idx] - S.cntMin[a.idx] ||
        S.cntMin1[b.idx] - S.cntMin1[a.idx] ||
        a.idx - b.idx,
    );
  let improved = true;
  while (improved && !S.genStop && !S.stop && S.spent < S.genCap) {
    improved = false;
    for (const fr of ranked) {
      if (S.genStop || S.spent >= S.genCap) break;
      if (fr.level > S.bestLen - 1) continue;
      const sliceEnd = Math.min(S.genCap, S.spent + 28363636);
      const beforeLen = S.bestLen;
      while (!S.genStop && S.spent < sliceEnd && fr.level <= S.bestLen - 1) {
        genChunk(fr);
        drain();
      }
      if (S.bestLen < beforeLen) improved = true;
    }
  }

  // Generation is over: spend the reserved nodes trying whatever the
  // last chunks queued — a winner emitted by the final chunk must not
  // die untried just because generation hit its budget inside it.
  S.genDone = true;
  drain();

  const stats = { allMin: S.allMin.slice(), cntMin: S.cntMin.slice(), cntMin1: S.cntMin1.slice() };
  if (S.best === null) return { moves: null, spent: S.spent, stats };
  let moves = S.best.fr.inverted ? invertMoves(S.best.moves) : S.best.moves;
  if (S.best.fr.sigma) moves = renameMoves(moves, invSigmaOf(S.best.fr.sigma));
  return { moves, spent: S.spent, stats };
}

// ---------------------------------------------------------------- the driver
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/**
 * The shortest solution found for one cube. Stage 1 always produces an
 * answer of at most 22 moves on the plain cube; stage 2 (improveAll) then
 * searches all six frames best-first under one shared node budget.
 */
export function solveBest(cube, budget) {
  const firstRes = solveCube(cube, Number.MAX_SAFE_INTEGER, true, MAX_LENGTH);
  if (firstRes.moves === null) throw new Error(`no solution within ${MAX_LENGTH} moves`);
  let best = firstRes.moves;
  const better = improveAll(cube, best.length, budget);
  if (better.moves !== null && better.moves.length < best.length) best = better.moves;
  return best;
}

export function runMain() {
  initTables();
  // Round 10: cross-cube budget rollover. The set's improving budget is
  // still capped at 52M nodes per cube on average, but it is spent in two
  // passes. Pass 1 runs the staged search (see improveAll's opts): a cube
  // that reaches 17 moves stops at once, a cube at 18 is capped at 39M,
  // only a cube still at 19+ may burn its whole 52M. Whatever a cube did
  // not spend falls into a pool.
  //
  // Round 13: pass 2 is two-stage (round 12's variant C, selected over
  // the round-10 pass 2 and two sibling schedules on 60 fresh random
  // instances: mean 751.9 vs 747.3 and 744.9 points per instance, a 5-0
  // win/loss record against the old schedule, and the >=20-move tail cut
  // from 10 cubes to 5). Stage 2a gives every 19-move cube a guaranteed
  // top-up of pure phase-B deepening — no shallow sweep; the frames are
  // ranked by the evidence pass 1 gathered (opts.frameStats) — stopping
  // the moment it reaches 18, with unspent nodes falling back into the
  // pool. Stage 2b then pours the rest of the pool into the cubes still
  // at 20+, worst first, in even-split rounds of the same zero-shallow
  // deepening; any pool left after that goes to the 18-move cubes the
  // same way. Every rule is a function of node counts and move counts
  // only, so runs stay byte-identical.
  const ENT = IMPROVE_NODES;
  const recs = [];
  for (const id of readdirSync(I).sort()) {
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const firstRes = solveCube(cube, Number.MAX_SAFE_INTEGER, true, MAX_LENGTH);
    if (firstRes.moves === null) throw new Error(`no solution within ${MAX_LENGTH} moves`);
    let moves = firstRes.moves;
    const res = improveAll(cube, moves.length, ENT, { stopLen: 17, cap18: 39000000 });
    const spent = Math.min(res.spent, ENT);
    if (res.moves !== null && res.moves.length < moves.length) moves = res.moves;
    recs.push({ id, cube, moves, len: moves.length, spent, stats: res.stats });
  }
  let pool = recs.reduce((a, r) => a + (ENT - r.spent), 0);
  const byWorst = (a, b) => b.len - a.len || (a.id < b.id ? -1 : 1);
  const byId = (a, b) => (a.id < b.id ? -1 : 1);

  /** Books one improveAll call against cube record r; returns nodes used. */
  function account(r, res, grant) {
    const s = Math.min(res.spent, grant);
    r.spent += s;
    if (res.stats) r.stats = res.stats;
    if (res.moves !== null && res.moves.length < r.len) {
      r.moves = res.moves;
      r.len = res.moves.length;
    }
    return s;
  }

  // Stage 2a: every 19-move cube first gets a guaranteed top-up of pure
  // phase-B deepening (no shallow sweep; pass-1 evidence ranks the
  // frames), stopping the moment it reaches 18; unspent nodes fall back
  // into the pool.
  const n19 = recs.filter((r) => r.len === 19).sort(byId);
  if (pool > 0 && n19.length > 0) {
    const g = Math.min(13000000, Math.floor(pool / n19.length));
    if (g >= 2000000) {
      for (const r of n19) {
        pool -= account(r, improveAll(r.cube, r.len, g, { stopLen: 18, shallow: 0, frameStats: r.stats }), g);
      }
    }
  }
  // Stage 2b: the rest of the pool, 2a savings included, goes to the
  // cubes still at 20+, worst first, in even-split rounds.
  let elig = recs.filter((r) => r.len >= 20).sort(byWorst);
  for (let round = 0; round < 4 && pool >= 2000000 && elig.length > 0; round++) {
    const g = Math.floor(pool / elig.length);
    if (g < 2000000) break;
    let used = 0;
    const next = [];
    for (const r of elig) {
      const s = account(r, improveAll(r.cube, r.len, g, { stopLen: 17, shallow: 0, frameStats: r.stats }), g);
      used += s;
      if (r.len >= 20 && s >= g - 1000) next.push(r);
    }
    pool -= used;
    elig = next.sort(byWorst);
  }
  // Leftover: whatever pool remains goes to the 18-move cubes, again as
  // zero-shallow deepening on inherited evidence.
  if (pool >= 2000000) {
    const e18 = recs.filter((r) => r.len === 18).sort(byId);
    if (e18.length > 0) {
      const g = Math.floor(pool / e18.length);
      if (g >= 2000000) {
        for (const r of e18) {
          pool -= account(r, improveAll(r.cube, r.len, g, { stopLen: 17, shallow: 0, frameStats: r.stats }), g);
        }
      }
    }
  }
  for (const r of recs) {
    mkdirSync(join(O, r.id), { recursive: true });
    writeFileSync(join(O, r.id, 'solution.txt'), r.moves.map(moveName).join(' ') + '\n');
  }
}

export { Cube, fromFacelets, twistGet, twistSet, flipGet, flipSet, COORDS, cornerParity, initTables, solveCube, moveName, T, rotateState, inverseCube, invertMoves, renameMoves, invSigmaOf, SIGMA_RL, SIGMA_FB, AXES };

import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runMain();
