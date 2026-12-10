import type { BotDecision, GamePlugin, Side, StepResult } from '@token-park/shared';

export const XIANGQI_ROWS = 10;
export const XIANGQI_COLS = 9;
const BOARD_SIZE = 90;
const FILES = 'abcdefghi';
const NATURAL_LIMIT_PLIES = 120; // 中国象棋自然限着：60回合（120半回合）无吃子判和（将军着法不计入）
const MAX_XIANGQI_TURNS = 300;
const LEGAL_CACHE_MAX = 512;
const MAX_RISK_EVALS = 12;
const MAX_REPLY_EVALS = 12;

export interface XiangqiCycleEntry {
  key: string;
  side: Side;
  move: string;
  check: boolean;
}

export interface XiangqiAttackStreak {
  /** 连续将军回合数（无吃子中断；任一方吃子立即清零重计） */
  checkCount: number;
  /** 本轮连续将军参与棋子的当前格位列表（用于精确区分 1子/2子/3子及以上） */
  checkPieceSquares: number[];
  /** 连续「将或捉」回合数（用于一将一捉交替上限判定） */
  checkChaseCount: number;
  checkChaseHadCheck: boolean;
  checkChaseHadChase: boolean;
  checkChasePieceSquares: number[];
}

export interface XiangqiState {
  board: string[][]; // '' empty; UPPER = red (bottom, rows 5..9); lower = blue (top, rows 0..4)
  activeSide: Side;
  moveCount: number;
  lastMove: { from: [number, number]; to: [number, number]; piece: string; captured: string } | null;
  inCheck: Side | null;
  noCapturePlies: number;
  cycleBaseBoard: string;
  cycleBaseKey: string;
  cycleEntries: XiangqiCycleEntry[];
  consecutiveChecks: Partial<Record<Side, number>>;
  attackStreaks?: Partial<Record<Side, XiangqiAttackStreak>>;
  recentMoves: string[];
  ruleWarning: string | null;
}

// Piece encoding for Int8Array(90):
// 0 = empty; Red > 0, Blue < 0
// 1=K, 2=A, 3=B, 4=N, 5=R, 6=C, 7=P
const P_EMPTY = 0;
const P_KING = 1;
const P_ADVISOR = 2;
const P_ELEPHANT = 3;
const P_KNIGHT = 4;
const P_ROOK = 5;
const P_CANNON = 6;
const P_PAWN = 7;

const CHAR_TO_CODE: Record<string, number> = {
  K: P_KING,
  A: P_ADVISOR,
  B: P_ELEPHANT,
  N: P_KNIGHT,
  R: P_ROOK,
  C: P_CANNON,
  P: P_PAWN,
  k: -P_KING,
  a: -P_ADVISOR,
  b: -P_ELEPHANT,
  n: -P_KNIGHT,
  r: -P_ROOK,
  c: -P_CANNON,
  p: -P_PAWN,
};

const CODE_TO_CHAR: Record<number, string> = {
  0: '.',
  1: 'K',
  2: 'A',
  3: 'B',
  4: 'N',
  5: 'R',
  6: 'C',
  7: 'P',
  [-1]: 'k',
  [-2]: 'a',
  [-3]: 'b',
  [-4]: 'n',
  [-5]: 'r',
  [-6]: 'c',
  [-7]: 'p',
};

const TYPE_VAL = [0, 10000, 200, 200, 420, 900, 450, 120];

const PIECE_CN: Record<string, string> = {
  R: '车',
  N: '马',
  B: '相',
  A: '仕',
  K: '帅',
  C: '炮',
  P: '兵',
  r: '車',
  n: '馬',
  b: '象',
  a: '士',
  k: '將',
  c: '砲',
  p: '卒',
};

// Precomputed move code table (from * 90 + to) avoids string concatenation in hot loops
const SQ_COORD: string[] = Array.from({ length: BOARD_SIZE }, (_, sq) => {
  const r = (sq / 9) | 0;
  const c = sq - r * 9;
  return `${FILES[c]}${9 - r}`;
});

const ORTHO_DR = [-1, 1, 0, 0];
const ORTHO_DC = [0, 0, -1, 1];
const DIAG_DR = [-1, -1, 1, 1];
const DIAG_DC = [-1, 1, -1, 1];
const KNIGHT_DR = [-2, -2, 2, 2, -1, 1, -1, 1];
const KNIGHT_DC = [-1, 1, -1, 1, -2, -2, 2, 2];
const KNIGHT_LR = [-1, -1, 1, 1, 0, 0, 0, 0];
const KNIGHT_LC = [0, 0, 0, 0, -1, -1, 1, 1];

// Deterministic 53-bit Zobrist hash tables (split hi/lo 32-bit XOR) for O(1) incremental repetition pre-filtering
const Z_PIECE_OFFSET = 7; // piece codes -7..+7 mapped to 0..14
const Z_STRIDE = 15;
const Z_HI = new Uint32Array(BOARD_SIZE * Z_STRIDE);
const Z_LO = new Uint32Array(BOARD_SIZE * Z_STRIDE);
let zSeed = 0x9e3779b9;
function nextZ32(): number {
  zSeed = (zSeed + 0x6d2b79f5) | 0;
  let t = Math.imul(zSeed ^ (zSeed >>> 15), 1 | zSeed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return (t ^ (t >>> 14)) >>> 0;
}
for (let i = 0; i < BOARD_SIZE * Z_STRIDE; i++) {
  Z_HI[i] = nextZ32() & 0x1fffff; // 21 bits hi + 32 bits lo = exact 53-bit JS safe integer!
  Z_LO[i] = nextZ32();
}
const Z_SIDE_HI = nextZ32() & 0x1fffff;
const Z_SIDE_LO = nextZ32();

function computeBoardHash(b: Int8Array, sideNum: 1 | -1): [number, number] {
  let hi = sideNum === 1 ? 0 : Z_SIDE_HI;
  let lo = sideNum === 1 ? 0 : Z_SIDE_LO;
  for (let sq = 0; sq < BOARD_SIZE; sq++) {
    const p = b[sq];
    if (p !== P_EMPTY) {
      const idx = sq * Z_STRIDE + (p + Z_PIECE_OFFSET);
      hi ^= Z_HI[idx];
      lo ^= Z_LO[idx];
    }
  }
  return [hi >>> 0, lo >>> 0];
}

function packHash(hi: number, lo: number): number {
  return (hi >>> 0) * 4294967296 + (lo >>> 0);
}

// Bounded LRU cache for legal move generation keyed by boardPositionKey
const legalMoveCache = new Map<string, string[]>();

function sideToNum(side: Side): 1 | -1 {
  return side === 'red' ? 1 : -1;
}

function oppositeSide(side: Side): Side {
  return side === 'red' ? 'blue' : 'red';
}

function sideCn(side: Side): string {
  return side === 'red' ? '红方' : '蓝方';
}

function parseMoveToSquares(code: string): [number, number] | null {
  if (code.length !== 4) return null;
  const c1 = code.charCodeAt(0) - 97;
  const rank1 = code.charCodeAt(1) - 48;
  const c2 = code.charCodeAt(2) - 97;
  const rank2 = code.charCodeAt(3) - 48;
  if (c1 < 0 || c1 > 8 || c2 < 0 || c2 > 8 || rank1 < 0 || rank1 > 9 || rank2 < 0 || rank2 > 9) {
    return null;
  }
  const r1 = 9 - rank1;
  const r2 = 9 - rank2;
  return [r1 * 9 + c1, r2 * 9 + c2];
}

function boardToInt8(board: string[][]): Int8Array {
  const arr = new Int8Array(BOARD_SIZE);
  for (let r = 0; r < XIANGQI_ROWS; r++) {
    const row = board[r];
    const base = r * 9;
    for (let c = 0; c < XIANGQI_COLS; c++) {
      const p = row[c];
      if (p) arr[base + c] = CHAR_TO_CODE[p] ?? 0;
    }
  }
  return arr;
}

function flatStringToInt8(str: string): Int8Array {
  const arr = new Int8Array(BOARD_SIZE);
  for (let i = 0; i < BOARD_SIZE && i < str.length; i++) {
    const ch = str[i];
    if (ch !== '.') arr[i] = CHAR_TO_CODE[ch] ?? 0;
  }
  return arr;
}

function int8ToFlatString(b: Int8Array): string {
  let out = '';
  for (let i = 0; i < BOARD_SIZE; i++) {
    out += CODE_TO_CHAR[b[i]];
  }
  return out;
}

function int8ToPositionKey(b: Int8Array, sideNum: 1 | -1): string {
  return `${int8ToFlatString(b)}|${sideNum === 1 ? 'r' : 'b'}`;
}

function int8ToBoard2D(b: Int8Array): string[][] {
  const board: string[][] = new Array(XIANGQI_ROWS);
  for (let r = 0; r < XIANGQI_ROWS; r++) {
    const row: string[] = new Array(XIANGQI_COLS);
    const base = r * 9;
    for (let c = 0; c < XIANGQI_COLS; c++) {
      const code = b[base + c];
      row[c] = code === 0 ? '' : CODE_TO_CHAR[code];
    }
    board[r] = row;
  }
  return board;
}

function initialBoard(): string[][] {
  return [
    ['r', 'n', 'b', 'a', 'k', 'a', 'b', 'n', 'r'],
    ['', '', '', '', '', '', '', '', ''],
    ['', 'c', '', '', '', '', '', 'c', ''],
    ['p', '', 'p', '', 'p', '', 'p', '', 'p'],
    ['', '', '', '', '', '', '', '', ''],
    ['', '', '', '', '', '', '', '', ''],
    ['P', '', 'P', '', 'P', '', 'P', '', 'P'],
    ['', 'C', '', '', '', '', '', 'C', ''],
    ['', '', '', '', '', '', '', '', ''],
    ['R', 'N', 'B', 'A', 'K', 'A', 'B', 'N', 'R'],
  ];
}

function findKingSq(b: Int8Array, sideNum: 1 | -1): number {
  const target = sideNum * P_KING;
  const rStart = sideNum === 1 ? 7 : 0;
  const rEnd = sideNum === 1 ? 9 : 2;
  for (let r = rStart; r <= rEnd; r++) {
    const base = r * 9;
    if (b[base + 3] === target) return base + 3;
    if (b[base + 4] === target) return base + 4;
    if (b[base + 5] === target) return base + 5;
  }
  return -1;
}

/**
 * O(1) reverse-ray check detection from the King's square (zero allocations).
 * Checks: opponent Rook, Cannon, Flying General (facing kings), Knight, Pawn.
 */
function isInCheckFast(b: Int8Array, sideNum: 1 | -1): boolean {
  const kSq = findKingSq(b, sideNum);
  if (kSq === -1) return true;
  const kr = (kSq / 9) | 0;
  const kc = kSq - kr * 9;
  const opp = -sideNum;
  const oppKing = opp * P_KING;
  const oppRook = opp * P_ROOK;
  const oppCannon = opp * P_CANNON;
  const oppKnight = opp * P_KNIGHT;
  const oppPawn = opp * P_PAWN;

  // 4 orthogonal rays: Rook, Flying General, Cannon
  for (let d = 0; d < 4; d++) {
    const dr = ORTHO_DR[d];
    const dc = ORTHO_DC[d];
    let r = kr + dr;
    let c = kc + dc;
    let jumped = false;
    while (r >= 0 && r < 10 && c >= 0 && c < 9) {
      const p = b[r * 9 + c];
      if (p !== P_EMPTY) {
        if (!jumped) {
          if (p === oppRook) return true;
          if (dc === 0 && p === oppKing) return true;
          jumped = true;
        } else {
          if (p === oppCannon) return true;
          break;
        }
      }
      r += dr;
      c += dc;
    }
  }

  // 8 Knight attacks checked via the 4 diagonal leg squares adjacent to King
  for (let d = 0; d < 4; d++) {
    const dr = DIAG_DR[d];
    const dc = DIAG_DC[d];
    const lr = kr + dr;
    const lc = kc + dc;
    if (lr < 0 || lr >= 10 || lc < 0 || lc >= 9) continue;
    if (b[lr * 9 + lc] !== P_EMPTY) continue;
    const nr1 = kr + dr * 2;
    const nc1 = kc + dc;
    if (nr1 >= 0 && nr1 < 10 && nc1 >= 0 && nc1 < 9 && b[nr1 * 9 + nc1] === oppKnight) return true;
    const nr2 = kr + dr;
    const nc2 = kc + dc * 2;
    if (nr2 >= 0 && nr2 < 10 && nc2 >= 0 && nc2 < 9 && b[nr2 * 9 + nc2] === oppKnight) return true;
  }

  // 3 Pawn attacks (Red king in rows 7..9 attacked by Blue pawn from row-1 or col±1; Blue king in rows 0..2 attacked by Red pawn from row+1 or col±1)
  const pr = kr - sideNum;
  if (pr >= 0 && pr < 10 && b[pr * 9 + kc] === oppPawn) return true;
  if (kc > 0 && b[kr * 9 + (kc - 1)] === oppPawn) return true;
  if (kc < 8 && b[kr * 9 + (kc + 1)] === oppPawn) return true;

  return false;
}

/**
 * Checks whether `attackerSide` has at least one LEGAL capture of square `(tr, tc)` on `b`.
 * Uses O(1) reverse-ray candidate lookup + in-place make/unmake (zero allocations).
 */
function canLegallyCaptureSquareFast(b: Int8Array, attackerSide: 1 | -1, tr: number, tc: number): boolean {
  const tSq = tr * 9 + tc;
  const savedTarget = b[tSq];
  const aKing = attackerSide * P_KING;
  const aAdvisor = attackerSide * P_ADVISOR;
  const aElephant = attackerSide * P_ELEPHANT;
  const aKnight = attackerSide * P_KNIGHT;
  const aRook = attackerSide * P_ROOK;
  const aCannon = attackerSide * P_CANNON;
  const aPawn = attackerSide * P_PAWN;

  const tryFrom = (fromSq: number): boolean => {
    const piece = b[fromSq];
    b[tSq] = piece;
    b[fromSq] = P_EMPTY;
    const ok = !isInCheckFast(b, attackerSide);
    b[fromSq] = piece;
    b[tSq] = savedTarget;
    return ok;
  };

  // 1. Orthogonal rays: Rook, Cannon, adjacent Palace King
  for (let d = 0; d < 4; d++) {
    const dr = ORTHO_DR[d];
    const dc = ORTHO_DC[d];
    let r = tr + dr;
    let c = tc + dc;
    let dist = 1;
    let jumped = false;
    while (r >= 0 && r < 10 && c >= 0 && c < 9) {
      const sq = r * 9 + c;
      const p = b[sq];
      if (p !== P_EMPTY) {
        if (!jumped) {
          if (p === aRook && tryFrom(sq)) return true;
          if (
            dist === 1 &&
            p === aKing &&
            tc >= 3 &&
            tc <= 5 &&
            (attackerSide === 1 ? tr >= 7 : tr <= 2) &&
            tryFrom(sq)
          ) {
            return true;
          }
          jumped = true;
        } else {
          if (p === aCannon && tryFrom(sq)) return true;
          break;
        }
      }
      r += dr;
      c += dc;
      dist++;
    }
  }

  // 2. Knight via 4 diagonal legs
  for (let d = 0; d < 4; d++) {
    const dr = DIAG_DR[d];
    const dc = DIAG_DC[d];
    const lr = tr + dr;
    const lc = tc + dc;
    if (lr < 0 || lr >= 10 || lc < 0 || lc >= 9) continue;
    if (b[lr * 9 + lc] !== P_EMPTY) continue;
    const nr1 = tr + dr * 2;
    const nc1 = tc + dc;
    if (nr1 >= 0 && nr1 < 10 && nc1 >= 0 && nc1 < 9) {
      const sq = nr1 * 9 + nc1;
      if (b[sq] === aKnight && tryFrom(sq)) return true;
    }
    const nr2 = tr + dr;
    const nc2 = tc + dc * 2;
    if (nr2 >= 0 && nr2 < 10 && nc2 >= 0 && nc2 < 9) {
      const sq = nr2 * 9 + nc2;
      if (b[sq] === aKnight && tryFrom(sq)) return true;
    }
  }

  // 3. Pawn (Red pawn attacks from tr+1, or tr±0,tc±1 if tr <= 4; Blue pawn attacks from tr-1, or tc±1 if tr >= 5)
  const pawnFromR = tr + attackerSide;
  if (pawnFromR >= 0 && pawnFromR < 10) {
    const sq = pawnFromR * 9 + tc;
    if (b[sq] === aPawn && tryFrom(sq)) return true;
  }
  const crossedForAttacker = attackerSide === 1 ? tr <= 4 : tr >= 5;
  if (crossedForAttacker) {
    if (tc > 0 && b[tr * 9 + (tc - 1)] === aPawn && tryFrom(tr * 9 + (tc - 1))) return true;
    if (tc < 8 && b[tr * 9 + (tc + 1)] === aPawn && tryFrom(tr * 9 + (tc + 1))) return true;
  }

  // 4. Advisor (only if target is inside attacker's palace)
  const rMin = attackerSide === 1 ? 7 : 0;
  const rMax = attackerSide === 1 ? 9 : 2;
  if (tc >= 3 && tc <= 5 && tr >= rMin && tr <= rMax) {
    for (let d = 0; d < 4; d++) {
      const ar = tr + DIAG_DR[d];
      const ac = tc + DIAG_DC[d];
      if (ac >= 3 && ac <= 5 && ar >= rMin && ar <= rMax) {
        const sq = ar * 9 + ac;
        if (b[sq] === aAdvisor && tryFrom(sq)) return true;
      }
    }
  }

  // 5. Elephant (only if target is on attacker's side of the river)
  const ownHalf = attackerSide === 1 ? tr >= 5 : tr <= 4;
  if (ownHalf) {
    for (let d = 0; d < 4; d++) {
      const er = tr + DIAG_DR[d];
      const ec = tc + DIAG_DC[d];
      const br = tr + DIAG_DR[d] * 2;
      const bc = tc + DIAG_DC[d] * 2;
      if (br < 0 || br >= 10 || bc < 0 || bc >= 9) continue;
      if (attackerSide === 1 ? br < 5 : br > 4) continue;
      if (b[er * 9 + ec] !== P_EMPTY) continue;
      const sq = br * 9 + bc;
      if (b[sq] === aElephant && tryFrom(sq)) return true;
    }
  }

  return false;
}

/**
 * Generates pseudo-legal target squares for a single piece at `sq`, invoking `cb(toSq)`.
 * If `cb` returns `true`, stops early (enables O(1) short-circuiting!).
 */
function forEachPiecePseudoMove(b: Int8Array, sq: number, sideNum: 1 | -1, cb: (toSq: number) => boolean | void): boolean {
  const p = b[sq];
  const type = p > 0 ? p : -p;
  const r = (sq / 9) | 0;
  const c = sq - r * 9;

  if (type === P_ROOK) {
    for (let d = 0; d < 4; d++) {
      const dr = ORTHO_DR[d];
      const dc = ORTHO_DC[d];
      let nr = r + dr;
      let nc = c + dc;
      while (nr >= 0 && nr < 10 && nc >= 0 && nc < 9) {
        const tSq = nr * 9 + nc;
        const tp = b[tSq];
        if (tp === P_EMPTY) {
          if (cb(tSq)) return true;
        } else {
          if (tp * sideNum < 0 && cb(tSq)) return true;
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
  } else if (type === P_CANNON) {
    for (let d = 0; d < 4; d++) {
      const dr = ORTHO_DR[d];
      const dc = ORTHO_DC[d];
      let nr = r + dr;
      let nc = c + dc;
      let jumped = false;
      while (nr >= 0 && nr < 10 && nc >= 0 && nc < 9) {
        const tSq = nr * 9 + nc;
        const tp = b[tSq];
        if (!jumped) {
          if (tp === P_EMPTY) {
            if (cb(tSq)) return true;
          } else {
            jumped = true;
          }
        } else if (tp !== P_EMPTY) {
          if (tp * sideNum < 0 && cb(tSq)) return true;
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
  } else if (type === P_KNIGHT) {
    for (let i = 0; i < 8; i++) {
      const nr = r + KNIGHT_DR[i];
      const nc = c + KNIGHT_DC[i];
      if (nr < 0 || nr >= 10 || nc < 0 || nc >= 9) continue;
      if (b[(r + KNIGHT_LR[i]) * 9 + (c + KNIGHT_LC[i])] !== P_EMPTY) continue;
      const tSq = nr * 9 + nc;
      if (b[tSq] * sideNum <= 0 && cb(tSq)) return true;
    }
  } else if (type === P_PAWN) {
    const nr = r - sideNum;
    if (nr >= 0 && nr < 10) {
      const tSq = nr * 9 + c;
      if (b[tSq] * sideNum <= 0 && cb(tSq)) return true;
    }
    const crossed = sideNum === 1 ? r <= 4 : r >= 5;
    if (crossed) {
      if (c > 0 && b[sq - 1] * sideNum <= 0 && cb(sq - 1)) return true;
      if (c < 8 && b[sq + 1] * sideNum <= 0 && cb(sq + 1)) return true;
    }
  } else if (type === P_ELEPHANT) {
    for (let d = 0; d < 4; d++) {
      const dr = DIAG_DR[d];
      const dc = DIAG_DC[d];
      const nr = r + dr * 2;
      const nc = c + dc * 2;
      if (nr < 0 || nr >= 10 || nc < 0 || nc >= 9) continue;
      if (sideNum === 1 ? nr < 5 : nr > 4) continue;
      if (b[(r + dr) * 9 + (c + dc)] !== P_EMPTY) continue;
      const tSq = nr * 9 + nc;
      if (b[tSq] * sideNum <= 0 && cb(tSq)) return true;
    }
  } else if (type === P_ADVISOR) {
    const rMin = sideNum === 1 ? 7 : 0;
    const rMax = sideNum === 1 ? 9 : 2;
    for (let d = 0; d < 4; d++) {
      const nr = r + DIAG_DR[d];
      const nc = c + DIAG_DC[d];
      if (nr >= rMin && nr <= rMax && nc >= 3 && nc <= 5) {
        const tSq = nr * 9 + nc;
        if (b[tSq] * sideNum <= 0 && cb(tSq)) return true;
      }
    }
  } else if (type === P_KING) {
    const rMin = sideNum === 1 ? 7 : 0;
    const rMax = sideNum === 1 ? 9 : 2;
    for (let d = 0; d < 4; d++) {
      const nr = r + ORTHO_DR[d];
      const nc = c + ORTHO_DC[d];
      if (nr >= rMin && nr <= rMax && nc >= 3 && nc <= 5) {
        const tSq = nr * 9 + nc;
        if (b[tSq] * sideNum <= 0 && cb(tSq)) return true;
      }
    }
  }
  return false;
}

/**
 * Generates all legal moves into `outMoves` (packed `(from << 7) | to`), using in-place make/unmake.
 */
function generateLegalMovesFast(b: Int8Array, sideNum: 1 | -1, outMoves: Int16Array): number {
  let count = 0;
  for (let sq = 0; sq < BOARD_SIZE; sq++) {
    const p = b[sq];
    if (p * sideNum <= 0) continue;
    forEachPiecePseudoMove(b, sq, sideNum, (tSq) => {
      const saved = b[tSq];
      b[tSq] = p;
      b[sq] = P_EMPTY;
      if (!isInCheckFast(b, sideNum)) {
        outMoves[count++] = (sq << 7) | tSq;
      }
      b[sq] = p;
      b[tSq] = saved;
    });
  }
  return count;
}

/**
 * Short-circuiting check whether `sideNum` has at least ONE legal move (used for mate & stalemate).
 */
function hasAnyLegalMoveFast(b: Int8Array, sideNum: 1 | -1): boolean {
  for (let sq = 0; sq < BOARD_SIZE; sq++) {
    const p = b[sq];
    if (p * sideNum <= 0) continue;
    const found = forEachPiecePseudoMove(b, sq, sideNum, (tSq) => {
      const saved = b[tSq];
      b[tSq] = p;
      b[sq] = P_EMPTY;
      const ok = !isInCheckFast(b, sideNum);
      b[sq] = p;
      b[tSq] = saved;
      return ok;
    });
    if (found) return true;
  }
  return false;
}

const SHARED_MOVE_BUF = new Int16Array(128);

function getLegalMoveCodesCached(b: Int8Array, sideNum: 1 | -1): string[] {
  const key = int8ToPositionKey(b, sideNum);
  const cached = legalMoveCache.get(key);
  if (cached) return cached;

  const count = generateLegalMovesFast(b, sideNum, SHARED_MOVE_BUF);
  const moves: string[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const packed = SHARED_MOVE_BUF[i];
    moves[i] = SQ_COORD[packed >> 7] + SQ_COORD[packed & 0x7f];
  }

  if (legalMoveCache.size >= LEGAL_CACHE_MAX) {
    const firstKey = legalMoveCache.keys().next().value;
    if (firstKey !== undefined) legalMoveCache.delete(firstKey);
  }
  legalMoveCache.set(key, moves);
  return moves;
}

function isProtectedAfterCaptureFast(b: Int8Array, attackerSq: number, targetSq: number, defenderSide: 1 | -1): boolean {
  const attacker = b[attackerSq];
  const target = b[targetSq];
  b[targetSq] = attacker;
  b[attackerSq] = P_EMPTY;
  const tr = (targetSq / 9) | 0;
  const tc = targetSq - tr * 9;
  const defended = canLegallyCaptureSquareFast(b, defenderSide, tr, tc);
  b[attackerSq] = attacker;
  b[targetSq] = target;
  return defended;
}

/**
 * 增量真捉检测（仅扫描“刚移动的子”以及因移出 fromSq / 落入 toSq 新暴露或新架炮的攻击线），
 * 并返回被捉对方棋子的稳定 pieceId（支持严格对齐“长捉同一子”规则）。
 * 调用时 `b` 为走完 (fromSq -> toSq) 后的局面，`ids` 为走完后的稳定棋子 ID 映射。
 */
function detectChasedPieceIdsFast(
  b: Int8Array,
  ids: Int8Array,
  sideNum: 1 | -1,
  fromSq: number,
  toSq: number,
): number[] {
  const opp = (-sideNum) as 1 | -1;
  const candidateAttackers: number[] = [];
  const seenAttacker = new Uint8Array(BOARD_SIZE);

  const addAttacker = (sq: number) => {
    if (seenAttacker[sq]) return;
    const p = b[sq];
    if (p * sideNum <= 0) return;
    const t = p > 0 ? p : -p;
    // 规则：帅/将与兵/卒允许长捉，不计为违例捉子
    if (t === P_KING || t === P_PAWN) return;
    seenAttacker[sq] = 1;
    candidateAttackers.push(sq);
  };

  // 1. 刚移动的棋子本身
  addAttacker(toSq);

  // 2. 因离格 fromSq 暴露的闪捉（车/炮射线 + 蹩马腿解除 + 塞象眼解除）
  const fr = (fromSq / 9) | 0;
  const fc = fromSq - fr * 9;
  const myRook = sideNum * P_ROOK;
  const myCannon = sideNum * P_CANNON;
  const myKnight = sideNum * P_KNIGHT;
  const myElephant = sideNum * P_ELEPHANT;

  for (let d = 0; d < 4; d++) {
    const dr = ORTHO_DR[d];
    const dc = ORTHO_DC[d];
    let r = fr + dr;
    let c = fc + dc;
    let passed = 0;
    while (r >= 0 && r < 10 && c >= 0 && c < 9) {
      const sq = r * 9 + c;
      const p = b[sq];
      if (p !== P_EMPTY) {
        if (passed === 0 && (p === myRook || p === myCannon)) addAttacker(sq);
        else if (passed === 1 && p === myCannon) addAttacker(sq);
        passed++;
        if (passed >= 2) break;
      }
      r += dr;
      c += dc;
    }
    // 解除蹩马腿：紧邻 fromSq 正交方向的己方马
    const nr = fr + dr;
    const nc = fc + dc;
    if (nr >= 0 && nr < 10 && nc >= 0 && nc < 9 && b[nr * 9 + nc] === myKnight) {
      addAttacker(nr * 9 + nc);
    }
  }
  // 解除塞象眼：紧邻 fromSq 斜向的己方相/象
  for (let d = 0; d < 4; d++) {
    const er = fr + DIAG_DR[d];
    const ec = fc + DIAG_DC[d];
    if (er >= 0 && er < 10 && ec >= 0 && ec < 9 && b[er * 9 + ec] === myElephant) {
      addAttacker(er * 9 + ec);
    }
  }

  // 3. 因落格 toSq 架起新炮架（己方炮沿 toSq 四向第一子即为新架炮）
  const tr0 = (toSq / 9) | 0;
  const tc0 = toSq - tr0 * 9;
  for (let d = 0; d < 4; d++) {
    const dr = ORTHO_DR[d];
    const dc = ORTHO_DC[d];
    let r = tr0 + dr;
    let c = tc0 + dc;
    while (r >= 0 && r < 10 && c >= 0 && c < 9) {
      const sq = r * 9 + c;
      const p = b[sq];
      if (p !== P_EMPTY) {
        if (p === myCannon) addAttacker(sq);
        break;
      }
      r += dr;
      c += dc;
    }
  }

  const chased: number[] = [];
  for (let i = 0; i < candidateAttackers.length; i++) {
    const aSq = candidateAttackers[i];
    const aPiece = b[aSq];
    const aType = aPiece > 0 ? aPiece : -aPiece;

    forEachPiecePseudoMove(b, aSq, sideNum, (tSq) => {
      const tPiece = b[tSq];
      if (tPiece * opp <= 0) return;
      const tType = tPiece > 0 ? tPiece : -tPiece;
      if (tType === P_KING) return; // 捉帅属于将军
      if (tType === P_PAWN) {
        const tr = (tSq / 9) | 0;
        const targetCrossed = opp === 1 ? tr <= 4 : tr >= 5;
        if (!targetCrossed) return; // 未过河兵/卒不算有效被捉目标
      }

      // 攻击方必须能合法吃掉目标
      b[tSq] = aPiece;
      b[aSq] = P_EMPTY;
      const legalCap = !isInCheckFast(b, sideNum);
      b[aSq] = aPiece;
      b[tSq] = tPiece;
      if (!legalCap) return;

      const isProtected = isProtectedAfterCaptureFast(b, aSq, tSq, opp);
      const isLowerAttackingHigher = TYPE_VAL[aType] < TYPE_VAL[tType];
      if (!isProtected || isLowerAttackingHigher) {
        const pid = ids[tSq];
        if (pid > 0 && !chased.includes(pid)) {
          chased.push(pid);
        }
      }
    });
  }

  return chased;
}

/**
 * 快速“叫杀”判定：仅检查本方能给对方将军的着法，且用 hasAnyLegalMoveFast 短路判断对方是否无解。
 */
function isThreateningMateFast(b: Int8Array, sideNum: 1 | -1): boolean {
  const opp = (-sideNum) as 1 | -1;
  const oppKSq = findKingSq(b, opp);
  if (oppKSq === -1) return true;
  const okr = (oppKSq / 9) | 0;
  const okc = oppKSq - okr * 9;

  for (let sq = 0; sq < BOARD_SIZE; sq++) {
    const p = b[sq];
    if (p * sideNum <= 0) continue;
    const t = p > 0 ? p : -p;
    const r = (sq / 9) | 0;
    const c = sq - r * 9;
    // Skip pieces that cannot directly attack oppKing and are not aligned with oppKing (no discovered check possible)
    const onKingLine = r === okr || c === okc;
    if (!onKingLine) {
      if (t === P_ADVISOR || t === P_ELEPHANT || t === P_KING) continue;
      if (t === P_PAWN && Math.abs(r - okr) + Math.abs(c - okc) > 2) continue;
      if (t === P_KNIGHT && Math.abs(r - okr) + Math.abs(c - okc) > 5) continue;
    }

    const foundMate = forEachPiecePseudoMove(b, sq, sideNum, (tSq) => {
      const tr = (tSq / 9) | 0;
      const tc = tSq - tr * 9;
      // Fast filter: if neither source nor destination can give/discover check on oppKing, skip make/unmake
      if (!onKingLine) {
        if (t === P_ROOK && tr !== okr && tc !== okc) return false;
        if (t === P_CANNON && tr !== okr && tc !== okc) return false;
        if (t === P_KNIGHT && Math.abs(tr - okr) + Math.abs(tc - okc) !== 3) return false;
        if (t === P_PAWN && Math.abs(tr - okr) + Math.abs(tc - okc) !== 1) return false;
      }

      const saved = b[tSq];
      b[tSq] = p;
      b[sq] = P_EMPTY;
      let isMate = false;
      if (!isInCheckFast(b, sideNum) && isInCheckFast(b, opp)) {
        if (!hasAnyLegalMoveFast(b, opp)) {
          isMate = true;
        }
      }
      b[sq] = p;
      b[tSq] = saved;
      return isMate;
    });
    if (foundMate) return true;
  }
  return false;
}

function hasInsufficientMatingMaterialFast(b: Int8Array): boolean {
  for (let i = 0; i < BOARD_SIZE; i++) {
    const p = b[i];
    if (p === P_EMPTY) continue;
    const t = p > 0 ? p : -p;
    if (t === P_ROOK || t === P_KNIGHT || t === P_CANNON || t === P_PAWN) {
      return false;
    }
  }
  return true;
}

interface AnalyzedCycleMove {
  side: Side;
  check: boolean;
  threatMate: boolean;
  chasedIds: number[];
  movedPieceId: number;
}

type SideCycleNature =
  | 'perpetual_check'
  | 'perpetual_mate'
  | 'perpetual_check_and_chase'
  | 'perpetual_chase'
  | 'allowed';

/**
 * 严格对齐中国象棋规则的循环着法分类：
 * - 长将：循环内己方每步皆将军
 * - 长杀 / 一将一杀：循环内己方每步皆将军或叫杀
 * - 长捉（严格校验同一子，或所捉目标均在循环中被对手被迫逃离）：循环内己方每步皆真捉
 * - 一将一捉：循环内己方每步皆将军或真捉（且至少有一将一捉，捉子为同一目标或被迫逃离目标）
 */
function classifySideCycleMoves(moves: AnalyzedCycleMove[], oppMovedPieceIds: Set<number>): SideCycleNature {
  if (moves.length === 0) return 'allowed';
  if (moves.every((m) => m.check)) return 'perpetual_check';

  if (moves.every((m) => m.check || m.threatMate) && moves.some((m) => m.threatMate)) {
    return 'perpetual_mate';
  }

  const isTrueConsistentChase = (chaseMoves: AnalyzedCycleMove[]): boolean => {
    if (chaseMoves.length === 0) return false;
    // 1. 严格检查：所有捉子着法共同瞄准同一枚棋子（稳定 pieceId 交集非空 -> 严格长捉同一子）
    const first = chaseMoves[0].chasedIds;
    for (let i = 0; i < first.length; i++) {
      const targetId = first[i];
      if (chaseMoves.every((m) => m.chasedIds.includes(targetId))) {
        return true;
      }
    }
    // 2. 联合/交替长捉：每步所捉目标均在循环中被对手被迫走动逃离
    return chaseMoves.every((m) => m.chasedIds.some((id) => oppMovedPieceIds.has(id)));
  };

  if (moves.every((m) => m.chasedIds.length > 0) && isTrueConsistentChase(moves)) {
    return 'perpetual_chase';
  }

  if (
    moves.every((m) => m.check || m.threatMate || m.chasedIds.length > 0) &&
    moves.some((m) => m.check)
  ) {
    const chaseOnly = moves.filter((m) => !m.check && !m.threatMate && m.chasedIds.length > 0);
    if (chaseOnly.length > 0 && isTrueConsistentChase(chaseOnly)) {
      return 'perpetual_check_and_chase';
    }
  }

  return 'allowed';
}

const NATURE_CN: Record<SideCycleNature, string> = {
  perpetual_check: '长将',
  perpetual_mate: '长杀/一将一杀',
  perpetual_check_and_chase: '一将一捉',
  perpetual_chase: '长捉',
  allowed: '允许着法',
};

const NATURE_SEVERITY: Record<SideCycleNature, number> = {
  perpetual_check: 4,
  perpetual_mate: 3,
  perpetual_check_and_chase: 2,
  perpetual_chase: 1,
  allowed: 0,
};

interface RepetitionVerdict {
  occurrences: number;
  winner: Side | 'draw' | null;
  reason: string | null;
  redNature: SideCycleNature;
  blueNature: SideCycleNature;
  warning: string | null;
}

/**
 * 惰性循环裁决：仅在实际出现局面重复（count >= 2）时才回放循环窗口内的 4~8 步做真捉/叫杀分析，
 * 非重复局面 0 开销！回放全程原地修改单个 Int8Array(90) + 稳定 pieceId 映射。
 */
function evaluateRepetitionLazy(
  cycleBaseBoard: string,
  cycleBaseKey: string,
  entries: XiangqiCycleEntry[],
): RepetitionVerdict {
  if (entries.length === 0) {
    return { occurrences: 1, winner: null, reason: null, redNature: 'allowed', blueNature: 'allowed', warning: null };
  }
  const latestKey = entries[entries.length - 1].key;
  const occPositions: number[] = [];
  if (cycleBaseKey === latestKey) occPositions.push(0);
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].key === latestKey) occPositions.push(i + 1);
  }

  const count = occPositions.length;
  if (count < 2) {
    return { occurrences: count, winner: null, reason: null, redNature: 'allowed', blueNature: 'allowed', warning: null };
  }

  const cycleStart = count >= 3 ? occPositions[count - 3] : occPositions[count - 2];
  const cycleEnd = occPositions[count - 1];

  // Replay from cycleBaseBoard in-place with stable piece IDs
  const b = flatStringToInt8(cycleBaseBoard);
  const ids = new Int8Array(BOARD_SIZE);
  let nextPid = 1;
  for (let i = 0; i < BOARD_SIZE; i++) {
    if (b[i] !== P_EMPTY) ids[i] = nextPid++;
  }

  const redMoves: AnalyzedCycleMove[] = [];
  const blueMoves: AnalyzedCycleMove[] = [];
  const redMovedIds = new Set<number>();
  const blueMovedIds = new Set<number>();

  for (let i = 0; i < cycleEnd; i++) {
    const entry = entries[i];
    const sqs = parseMoveToSquares(entry.move);
    if (!sqs) continue;
    const [fromSq, toSq] = sqs;
    const movedPid = ids[fromSq];
    b[toSq] = b[fromSq];
    b[fromSq] = P_EMPTY;
    ids[toSq] = movedPid;
    ids[fromSq] = 0;

    if (i >= cycleStart) {
      const sideNum = sideToNum(entry.side);
      const chasedIds = entry.check ? [] : detectChasedPieceIdsFast(b, ids, sideNum, fromSq, toSq);
      const threatMate = entry.check ? false : isThreateningMateFast(b, sideNum);
      const analyzed: AnalyzedCycleMove = {
        side: entry.side,
        check: entry.check,
        threatMate,
        chasedIds,
        movedPieceId: movedPid,
      };
      if (entry.side === 'red') {
        redMoves.push(analyzed);
        if (movedPid > 0) redMovedIds.add(movedPid);
      } else {
        blueMoves.push(analyzed);
        if (movedPid > 0) blueMovedIds.add(movedPid);
      }
    }
  }

  const redNature = classifySideCycleMoves(redMoves, blueMovedIds);
  const blueNature = classifySideCycleMoves(blueMoves, redMovedIds);
  const redSev = NATURE_SEVERITY[redNature];
  const blueSev = NATURE_SEVERITY[blueNature];

  if (count >= 3) {
    if (redSev > 0 && blueSev === 0) {
      return { occurrences: count, winner: 'blue', reason: `红方${NATURE_CN[redNature]}违例判负`, redNature, blueNature, warning: null };
    }
    if (blueSev > 0 && redSev === 0) {
      return { occurrences: count, winner: 'red', reason: `蓝方${NATURE_CN[blueNature]}违例判负`, redNature, blueNature, warning: null };
    }
    if (redSev > 0 && blueSev > 0) {
      if (redNature === 'perpetual_check' && blueNature !== 'perpetual_check') {
        return {
          occurrences: count,
          winner: 'blue',
          reason: `红方长将违例判负（长将重于${NATURE_CN[blueNature]}）`,
          redNature,
          blueNature,
          warning: null,
        };
      }
      if (blueNature === 'perpetual_check' && redNature !== 'perpetual_check') {
        return {
          occurrences: count,
          winner: 'red',
          reason: `蓝方长将违例判负（长将重于${NATURE_CN[redNature]}）`,
          redNature,
          blueNature,
          warning: null,
        };
      }
      return {
        occurrences: count,
        winner: 'draw',
        reason: `双方${NATURE_CN[redNature]}，三次重复不变作和`,
        redNature,
        blueNature,
        warning: null,
      };
    }
    return { occurrences: count, winner: 'draw', reason: '三次重复局面，不变作和', redNature, blueNature, warning: null };
  }

  let warning: string;
  if (redSev > 0 && blueSev === 0) {
    warning = `裁判警告：当前局面已重复 2 次，红方构成「${NATURE_CN[redNature]}」趋势，第 3 次重复将直接判红方负，红方必须变着！`;
  } else if (blueSev > 0 && redSev === 0) {
    warning = `裁判警告：当前局面已重复 2 次，蓝方构成「${NATURE_CN[blueNature]}」趋势，第 3 次重复将直接判蓝方负，蓝方必须变着！`;
  } else if (redSev > 0 && blueSev > 0) {
    warning = `裁判提醒：当前局面已重复 2 次（红方${NATURE_CN[redNature]} / 蓝方${NATURE_CN[blueNature]}），继续重复到第 3 次将按象棋规则裁决！`;
  } else {
    warning = '裁判提醒：当前局面已重复 2 次，继续死循环重复到第 3 次将判「不变作和」。';
  }

  return { occurrences: count, winner: null, reason: null, redNature, blueNature, warning };
}

function emptyAttackStreak(): XiangqiAttackStreak {
  return {
    checkCount: 0,
    checkPieceSquares: [],
    checkChaseCount: 0,
    checkChaseHadCheck: false,
    checkChaseHadChase: false,
    checkChasePieceSquares: [],
  };
}

function getConsecutiveCheckLimit(pieceCount: number): number {
  if (pieceCount >= 3) return 18;
  if (pieceCount === 2) return 12;
  return 6;
}

function getCheckChaseAlternatingLimit(pieceCount: number): number {
  return pieceCount >= 2 ? 18 : 12;
}

/**
 * 找出正在直接将军（攻击 victimSide 将/帅）的敌方棋子所在格位列表，用于精确识别闪将/双子/多子连将。
 */
function findCheckingAttackerSquares(b: Int8Array, victimSide: 1 | -1): number[] {
  const kingCode = victimSide * P_KING;
  let kr = -1;
  let kc = -1;
  const rStart = victimSide === 1 ? 7 : 0;
  for (let r = rStart; r <= rStart + 2; r++) {
    for (let c = 3; c <= 5; c++) {
      if (b[r * 9 + c] === kingCode) {
        kr = r;
        kc = c;
        break;
      }
    }
    if (kr !== -1) break;
  }
  if (kr === -1) return [];

  const attackers: number[] = [];
  const enemy = (-victimSide) as 1 | -1;
  const enemyRook = enemy * P_ROOK;
  const enemyCannon = enemy * P_CANNON;
  const enemyKnight = enemy * P_KNIGHT;
  const enemyPawn = enemy * P_PAWN;

  // Orthogonal rays: Rook & Cannon
  for (let d = 0; d < 4; d++) {
    const dr = ORTHO_DR[d];
    const dc = ORTHO_DC[d];
    let r = kr + dr;
    let c = kc + dc;
    let jumped = false;
    while (r >= 0 && r < 10 && c >= 0 && c < 9) {
      const sq = r * 9 + c;
      const p = b[sq];
      if (p !== P_EMPTY) {
        if (!jumped) {
          if (p === enemyRook) attackers.push(sq);
          jumped = true;
        } else {
          if (p === enemyCannon) attackers.push(sq);
          break;
        }
      }
      r += dr;
      c += dc;
    }
  }

  // Knights attacking king
  for (let d = 0; d < 4; d++) {
    const dr = DIAG_DR[d];
    const dc = DIAG_DC[d];
    const lr = kr + dr;
    const lc = kc + dc;
    if (lr < 0 || lr >= 10 || lc < 0 || lc >= 9) continue;
    if (b[lr * 9 + lc] !== P_EMPTY) continue;
    const nr1 = kr + dr * 2;
    const nc1 = kc + dc;
    if (nr1 >= 0 && nr1 < 10 && nc1 >= 0 && nc1 < 9 && b[nr1 * 9 + nc1] === enemyKnight) {
      attackers.push(nr1 * 9 + nc1);
    }
    const nr2 = kr + dr;
    const nc2 = kc + dc * 2;
    if (nr2 >= 0 && nr2 < 10 && nc2 >= 0 && nc2 < 9 && b[nr2 * 9 + nc2] === enemyKnight) {
      attackers.push(nr2 * 9 + nc2);
    }
  }

  // Pawns attacking king
  const pawnFromR = kr - victimSide;
  if (pawnFromR >= 0 && pawnFromR < 10 && b[pawnFromR * 9 + kc] === enemyPawn) {
    attackers.push(pawnFromR * 9 + kc);
  }
  if (kc > 0 && b[kr * 9 + (kc - 1)] === enemyPawn) attackers.push(kr * 9 + (kc - 1));
  if (kc < 8 && b[kr * 9 + (kc + 1)] === enemyPawn) attackers.push(kr * 9 + (kc + 1));

  return attackers;
}

function updateTrackedPieceSquares(prev: number[], fromSq: number, toSq: number, extraSquares: number[] = []): number[] {
  const next = [...prev];
  const idx = next.indexOf(fromSq);
  if (idx >= 0) {
    next[idx] = toSq;
  } else if (!next.includes(toSq)) {
    next.push(toSq);
  }
  for (const sq of extraSquares) {
    if (!next.includes(sq)) next.push(sq);
  }
  return next;
}

function detectChaseOnBoardFast(b: Int8Array, sideNum: 1 | -1, fromSq: number, toSq: number): boolean {
  const ids = new Int8Array(BOARD_SIZE);
  let nextPid = 1;
  for (let i = 0; i < BOARD_SIZE; i++) {
    if (b[i] !== P_EMPTY) ids[i] = nextPid++;
  }
  return detectChasedPieceIdsFast(b, ids, sideNum, fromSq, toSq).length > 0;
}

function evaluateStreakAfterMove(
  prevStreak: XiangqiAttackStreak | undefined,
  bAfter: Int8Array,
  sideNum: 1 | -1,
  fromSq: number,
  toSq: number,
  oppCheck: boolean,
  captured: boolean,
): {
  nextStreak: XiangqiAttackStreak;
  violationReason: string | null;
  warning: string | null;
} {
  if (captured) {
    return { nextStreak: emptyAttackStreak(), violationReason: null, warning: null };
  }

  const oppNum = (-sideNum) as 1 | -1;
  const sideLabel = sideNum === 1 ? '红方' : '蓝方';
  const prev = prevStreak ?? emptyAttackStreak();

  // 1. Update pure consecutive-check streak
  let checkCount = 0;
  let checkPieceSquares: number[] = [];
  if (oppCheck) {
    const checkingAttackers = findCheckingAttackerSquares(bAfter, oppNum);
    checkCount = prev.checkCount + 1;
    checkPieceSquares = updateTrackedPieceSquares(prev.checkPieceSquares, fromSq, toSq, checkingAttackers);
  }

  // 2. Update consecutive check-or-chase alternating streak (zero overhead unless already in a streak or giving check)
  let checkChaseCount = 0;
  let checkChaseHadCheck = false;
  let checkChaseHadChase = false;
  let checkChasePieceSquares: number[] = [];

  if (oppCheck) {
    const checkingAttackers = findCheckingAttackerSquares(bAfter, oppNum);
    checkChaseCount = prev.checkChaseCount + 1;
    checkChaseHadCheck = true;
    checkChaseHadChase = prev.checkChaseHadChase;
    checkChasePieceSquares = updateTrackedPieceSquares(prev.checkChasePieceSquares, fromSq, toSq, checkingAttackers);
  } else if (prev.checkChaseCount > 0) {
    const isChase = detectChaseOnBoardFast(bAfter, sideNum, fromSq, toSq);
    if (isChase) {
      checkChaseCount = prev.checkChaseCount + 1;
      checkChaseHadCheck = prev.checkChaseHadCheck;
      checkChaseHadChase = true;
      checkChasePieceSquares = updateTrackedPieceSquares(prev.checkChasePieceSquares, fromSq, toSq);
    }
  }

  const nextStreak: XiangqiAttackStreak = {
    checkCount,
    checkPieceSquares,
    checkChaseCount,
    checkChaseHadCheck,
    checkChaseHadChase,
    checkChasePieceSquares,
  };

  // Check consecutive-check limit (1 piece -> 6, 2 pieces -> 12, 3+ pieces -> 18)
  if (checkCount > 0) {
    const nPieces = Math.max(1, checkPieceSquares.length);
    const limit = getConsecutiveCheckLimit(nPieces);
    const tierLabel = nPieces >= 3 ? `${nPieces}子` : nPieces === 2 ? '两子' : '一子';
    if (checkCount > limit) {
      return {
        nextStreak,
        violationReason: `${sideLabel}${tierLabel}长将超过 ${limit} 回合违例判负（一子限6 / 两子限12 / 三子及以上限18，吃子重计）`,
        warning: null,
      };
    }
    if (checkCount >= Math.max(3, limit - 2)) {
      return {
        nextStreak,
        violationReason: null,
        warning: `裁判警告：${sideLabel}已用${tierLabel}连续将军 ${checkCount}/${limit} 回合（超出 ${limit} 回合或形成三次重复将直接判负，吃子后重新计算）！`,
      };
    }
  }

  // Check alternating check-or-chase limit (1 piece -> 12, 2+ pieces -> 18)
  if (checkChaseHadCheck && checkChaseHadChase && checkChaseCount > 0) {
    const nPieces = Math.max(1, checkChasePieceSquares.length);
    const limit = getCheckChaseAlternatingLimit(nPieces);
    const tierLabel = nPieces >= 2 ? `${nPieces}子` : '一子';
    if (checkChaseCount > limit) {
      return {
        nextStreak,
        violationReason: `${sideLabel}${tierLabel}连续将捉交替超过 ${limit} 回合违例判负（一子限12 / 多子限18，吃子重计）`,
        warning: null,
      };
    }
    if (checkChaseCount >= limit - 2) {
      return {
        nextStreak,
        violationReason: null,
        warning: `裁判警告：${sideLabel}已用${tierLabel}连续将捉交替 ${checkChaseCount}/${limit} 回合（超出 ${limit} 回合将直接判负，吃子后重新计算）！`,
      };
    }
  }

  return { nextStreak, violationReason: null, warning: null };
}

interface MoveRuleRisk {
  losingMoves: { code: string; reason: string }[];
  drawMoves: { code: string; reason: string }[];
  repeat2WarnMoves: { code: string; detail: string }[];
}

const RISK_OPP_BUF = new Int16Array(128);

function analyzeUpcomingMoveRisks(state: XiangqiState, side: Side, legalActions: string[]): MoveRuleRisk {
  const losingMoves: { code: string; reason: string }[] = [];
  const drawMoves: { code: string; reason: string }[] = [];
  const repeat2WarnMoves: { code: string; detail: string }[] = [];

  const entries = state.cycleEntries ?? [];
  const myStreak = state.attackStreaks?.[side];
  const nearCheckCap = Boolean(
    myStreak &&
      myStreak.checkCount > 0 &&
      myStreak.checkCount >= getConsecutiveCheckLimit(Math.max(1, myStreak.checkPieceSquares.length)),
  );
  const nearChaseCap = Boolean(
    myStreak &&
      myStreak.checkChaseHadCheck &&
      myStreak.checkChaseHadChase &&
      myStreak.checkChaseCount >= getCheckChaseAlternatingLimit(Math.max(1, myStreak.checkChasePieceSquares.length)),
  );
  if (entries.length === 0 && !nearCheckCap && !nearChaseCap) {
    return { losingMoves, drawMoves, repeat2WarnMoves };
  }

  const sideNum = sideToNum(side);
  const oppNum = (-sideNum) as 1 | -1;
  const opp = oppositeSide(side);
  const b = boardToInt8(state.board);
  const baseBoard = state.cycleBaseBoard || int8ToFlatString(b);
  const baseKey = state.cycleBaseKey || int8ToPositionKey(b, sideNum);

  const seenKeys = new Set<string>([baseKey]);
  const seenHashes = new Set<number>();
  {
    // Build Zobrist hash set along the cycle in O(cycleLen) using incremental XOR (no 90-char strings!)
    const rb = flatStringToInt8(baseBoard);
    let rSide: 1 | -1 = baseKey.endsWith('|r') ? 1 : -1;
    let [rHi, rLo] = computeBoardHash(rb, rSide);
    seenHashes.add(packHash(rHi, rLo));
    for (let i = 0; i < entries.length; i++) {
      seenKeys.add(entries[i].key);
      const sqs = parseMoveToSquares(entries[i].move);
      if (sqs) {
        const [fSq, tSq] = sqs;
        const p = rb[fSq];
        const cap = rb[tSq];
        const fIdx = fSq * Z_STRIDE + (p + Z_PIECE_OFFSET);
        const tIdx = tSq * Z_STRIDE + (p + Z_PIECE_OFFSET);
        rHi ^= Z_HI[fIdx] ^ Z_HI[tIdx] ^ Z_SIDE_HI;
        rLo ^= Z_LO[fIdx] ^ Z_LO[tIdx] ^ Z_SIDE_LO;
        if (cap !== P_EMPTY) {
          const cIdx = tSq * Z_STRIDE + (cap + Z_PIECE_OFFSET);
          rHi ^= Z_HI[cIdx];
          rLo ^= Z_LO[cIdx];
        }
        rb[tSq] = p;
        rb[fSq] = P_EMPTY;
        rSide = (-rSide) as 1 | -1;
        seenHashes.add(packHash(rHi, rLo));
      }
    }
  }

  const [curHi, curLo] = computeBoardHash(b, sideNum);
  let evaluatedCandidates = 0;
  for (let i = 0; i < legalActions.length; i++) {
    const code = legalActions[i];
    const sqs = parseMoveToSquares(code);
    if (!sqs) continue;
    const [fromSq, toSq] = sqs;
    if (b[toSq] !== P_EMPTY) continue; // Capture breaks any repetition cycle

    const movedPiece = b[fromSq];
    const fIdx = fromSq * Z_STRIDE + (movedPiece + Z_PIECE_OFFSET);
    const tIdx = toSq * Z_STRIDE + (movedPiece + Z_PIECE_OFFSET);
    const nextHi = curHi ^ Z_HI[fIdx] ^ Z_HI[tIdx] ^ Z_SIDE_HI;
    const nextLo = curLo ^ Z_LO[fIdx] ^ Z_LO[tIdx] ^ Z_SIDE_LO;
    const hitsRepetition = seenHashes.has(packHash(nextHi, nextLo));
    if (!hitsRepetition && !nearCheckCap && !nearChaseCap) continue;

    // In-place make move
    b[toSq] = movedPiece;
    b[fromSq] = P_EMPTY;

    let alreadyFlaggedLosing = false;
    if (nearCheckCap || nearChaseCap) {
      const oppCheck = isInCheckFast(b, oppNum);
      if (oppCheck || nearChaseCap) {
        const oppHasMove = hasAnyLegalMoveFast(b, oppNum);
        if (oppHasMove) {
          const streakRes = evaluateStreakAfterMove(myStreak, b, sideNum, fromSq, toSq, oppCheck, false);
          if (streakRes.violationReason) {
            losingMoves.push({ code, reason: streakRes.violationReason });
            alreadyFlaggedLosing = true;
          }
        }
      }
    }

    const nextKey = hitsRepetition ? int8ToPositionKey(b, oppNum) : '';
    if (!alreadyFlaggedLosing && hitsRepetition && seenKeys.has(nextKey)) {
      evaluatedCandidates++;
      if (evaluatedCandidates <= MAX_RISK_EVALS) {
        const oppCheck = isInCheckFast(b, oppNum);
        const candEntry: XiangqiCycleEntry = { key: nextKey, side, move: code, check: oppCheck };
        const withMove = [...entries, candEntry];
        const verdict = evaluateRepetitionLazy(baseBoard, baseKey, withMove);

        if (verdict.occurrences >= 3) {
          if (verdict.winner === opp) {
            losingMoves.push({ code, reason: verdict.reason ?? '长打违例判负' });
          } else if (verdict.winner === 'draw') {
            drawMoves.push({ code, reason: verdict.reason ?? '三次重复不变作和' });
          }
        } else if (verdict.occurrences === 2) {
          // 1-ply lookahead: O(1) Zobrist pre-filter + bounded by MAX_REPLY_EVALS
          const oppCount = generateLegalMovesFast(b, oppNum, RISK_OPP_BUF);
          let forcedLossReason: string | null = null;
          let replyEvaluated = 0;
          for (let j = 0; j < oppCount; j++) {
            const packed = RISK_OPP_BUF[j];
            const rFrom = packed >> 7;
            const rTo = packed & 0x7f;
            if (b[rTo] !== P_EMPTY) continue;

            const rPiece = b[rFrom];
            const rfIdx = rFrom * Z_STRIDE + (rPiece + Z_PIECE_OFFSET);
            const rtIdx = rTo * Z_STRIDE + (rPiece + Z_PIECE_OFFSET);
            const afterHi = nextHi ^ Z_HI[rfIdx] ^ Z_HI[rtIdx] ^ Z_SIDE_HI;
            const afterLo = nextLo ^ Z_LO[rfIdx] ^ Z_LO[rtIdx] ^ Z_SIDE_LO;
            if (!seenHashes.has(packHash(afterHi, afterLo))) continue;

            b[rTo] = rPiece;
            b[rFrom] = P_EMPTY;
            const afterOppKey = int8ToPositionKey(b, sideNum);
            if (seenKeys.has(afterOppKey)) {
              replyEvaluated++;
              if (replyEvaluated <= MAX_REPLY_EVALS) {
                const oppGivesCheck = isInCheckFast(b, sideNum);
                const oppCode = SQ_COORD[rFrom] + SQ_COORD[rTo];
                const v2 = evaluateRepetitionLazy(baseBoard, baseKey, [
                  ...withMove,
                  { key: afterOppKey, side: opp, move: oppCode, check: oppGivesCheck },
                ]);
                if (v2.occurrences >= 3 && v2.winner === opp) {
                  forcedLossReason = v2.reason ?? '长打违例判负';
                }
              }
            }
            b[rFrom] = rPiece;
            b[rTo] = P_EMPTY;
            if (forcedLossReason || replyEvaluated >= MAX_REPLY_EVALS) break;
          }

          if (forcedLossReason) {
            losingMoves.push({ code, reason: forcedLossReason });
          } else {
            const myNature = side === 'red' ? verdict.redNature : verdict.blueNature;
            repeat2WarnMoves.push({
              code,
              detail: myNature !== 'allowed' ? `重复第2次(${NATURE_CN[myNature]}警告)` : '重复第2次(循环预警)',
            });
          }
        }
      }
    }

    // In-place unmake move
    b[fromSq] = movedPiece;
    b[toSq] = P_EMPTY;
  }

  return { losingMoves, drawMoves, repeat2WarnMoves };
}

function evaluateBoardFast(b: Int8Array, sideNum: 1 | -1): number {
  let score = 0;
  for (let sq = 0; sq < BOARD_SIZE; sq++) {
    const p = b[sq];
    if (p === P_EMPTY) continue;
    const pSide = p > 0 ? 1 : -1;
    const t = p > 0 ? p : -p;
    let v = TYPE_VAL[t];
    const r = (sq / 9) | 0;
    const c = sq - r * 9;
    if (t === P_PAWN) {
      const crossed = pSide === 1 ? r <= 4 : r >= 5;
      if (crossed) v += 90;
    } else if (t === P_KNIGHT || t === P_CANNON || t === P_ROOK) {
      v += (4 - Math.abs(4 - c)) * 8;
    }
    score += pSide === sideNum ? v : -v;
  }
  return score;
}

const XIANGQI_TAUNTS = [
  '当头炮，马来跳，看你如何招架。',
  '楚河汉界，寸土不让！',
  '小心你的老将，别被抽车了。',
  '一着不慎，满盘皆输。',
  '这步棋暗藏杀机，请细品。',
  '弃子争先，气势如虹！',
];

export const xiangqiPlugin: GamePlugin<XiangqiState, string> = {
  id: 'xiangqi',
  name: '像素中国象棋',
  shortName: '中国象棋',
  turnMode: 'alternating',
  maxTurns: MAX_XIANGQI_TURNS,
  turnTimeoutMs: 60000,
  demoStepDelayMs: 1300,

  initState(): XiangqiState {
    const board = initialBoard();
    const b = boardToInt8(board);
    const flat = int8ToFlatString(b);
    return {
      board,
      activeSide: 'red',
      moveCount: 0,
      lastMove: null,
      inCheck: null,
      noCapturePlies: 0,
      cycleBaseBoard: flat,
      cycleBaseKey: `${flat}|r`,
      cycleEntries: [],
      consecutiveChecks: { red: 0, blue: 0 },
      attackStreaks: { red: emptyAttackStreak(), blue: emptyAttackStreak() },
      recentMoves: [],
      ruleWarning: null,
    };
  },

  getActiveSide(state: XiangqiState): Side {
    return state.activeSide;
  },

  getLegalActions(state: XiangqiState, side: Side): string[] {
    const b = boardToInt8(state.board);
    return getLegalMoveCodesCached(b, sideToNum(side));
  },

  serializeForLLM(state: XiangqiState, side: Side, legalActions: string[]): string {
    const header = '  a b c d e f g h i';
    const lines = state.board.map((row, r) => {
      const rank = 9 - r;
      const cells = row.map((p) => (p === '' ? '.' : p)).join(' ');
      return `${rank} ${cells}`;
    });

    const risks = analyzeUpcomingMoveRisks(state, side, legalActions);
    const losingMap = new Map(risks.losingMoves.map((m) => [m.code, m.reason]));
    const drawMap = new Map(risks.drawMoves.map((m) => [m.code, m.reason]));
    const warn2Map = new Map(risks.repeat2WarnMoves.map((m) => [m.code, m.detail]));

    const indexed = legalActions
      .map((code, idx) => {
        const sqs = parseMoveToSquares(code)!;
        const r1 = (sqs[0] / 9) | 0;
        const c1 = sqs[0] - r1 * 9;
        const r2 = (sqs[1] / 9) | 0;
        const c2 = sqs[1] - r2 * 9;
        const piece = state.board[r1][c1];
        const cap = state.board[r2][c2];
        const tag = losingMap.has(code)
          ? `![违例判负:${losingMap.get(code)}]`
          : drawMap.has(code)
            ? `![重复判和]`
            : warn2Map.has(code)
              ? `![${warn2Map.get(code)}]`
              : '';
        return `${idx}:${code}(${PIECE_CN[piece] ?? piece}${cap ? 'x' + (PIECE_CN[cap] ?? cap) : ''})${tag}`;
      })
      .join(', ');

    const ruleAlerts: string[] = [];
    if (state.ruleWarning) {
      ruleAlerts.push(`【当前局面裁判提示】${state.ruleWarning}`);
    }
    if (risks.losingMoves.length > 0) {
      const list = risks.losingMoves.map((m) => `${m.code}(${m.reason})`).join('、');
      ruleAlerts.push(
        `【严重警告 - 必须变着】按中国象棋规则，禁止长将、长杀、长捉、一将一捉！若走以下招法将直接违例判负：${list}。请务必避开这些走法并变着！`,
      );
    }
    if (risks.repeat2WarnMoves.length > 0) {
      const list = risks.repeat2WarnMoves.map((m) => `${m.code}(${m.detail})`).join('、');
      ruleAlerts.push(
        `【重将/循环提醒】以下走法会导致局面第 2 次重复：${list}。若继续循环到第 3 次，长将/长捉方将直接判负，双方闲着则判不变作和，请避免无意义死循环！`,
      );
    }
    if (risks.drawMoves.length > 0) {
      const list = risks.drawMoves.map((m) => m.code).join('、');
      ruleAlerts.push(
        `【和棋提醒】走 ${list} 将触发三次重复「不变作和」（若你占优请变着争胜，若处于劣势可用来求和）。`,
      );
    }
    const myStreak = state.attackStreaks?.[side];
    const myConsecChecks = myStreak?.checkCount ?? state.consecutiveChecks?.[side] ?? 0;
    if (myConsecChecks >= 2) {
      const nPieces = Math.max(1, myStreak?.checkPieceSquares?.length ?? 1);
      const limit = getConsecutiveCheckLimit(nPieces);
      const tierLabel = nPieces >= 3 ? `${nPieces}子` : nPieces === 2 ? '两子' : '一子';
      ruleAlerts.push(
        `【连将提醒】你已用${tierLabel}连续将军 ${myConsecChecks}/${limit} 回合（中国象棋规则：一子长将限6回合、两子限12回合、三子及以上限18回合，吃子后重新计算；超限或三次重复将直接判负），非连杀请及时变着！`,
      );
    }
    if (myStreak && myStreak.checkChaseHadCheck && myStreak.checkChaseHadChase && myStreak.checkChaseCount >= 6) {
      const nPieces = Math.max(1, myStreak.checkChasePieceSquares.length);
      const limit = getCheckChaseAlternatingLimit(nPieces);
      ruleAlerts.push(
        `【将捉交替提醒】你已用 ${nPieces} 子连续将捉交替 ${myStreak.checkChaseCount}/${limit} 回合（一子限12 / 多子限18，吃子重置），超限将判负！`,
      );
    }
    const noCap = state.noCapturePlies ?? 0;
    if (noCap >= 80) {
      ruleAlerts.push(
        `【自然限着提醒】已连续 ${Math.floor(noCap / 2)} 回合未吃子（自然限着 60 回合 = 120 步无吃子将直接判和，将军步不计入，剩余 ${Math.max(0, NATURAL_LIMIT_PLIES - noCap)} 步）。`,
      );
    }

    const recentText =
      state.recentMoves && state.recentMoves.length > 0
        ? `Recent moves: ${state.recentMoves.slice(-10).join(' -> ')}`
        : '';

    return [
      `Game: Chinese Chess (Xiangqi — Official Chinese Rules: 禁止长将/长杀/长捉/一将一捉；连将上限一子6/两子12/三子及以上18回合，将捉交替一子12/多子18回合，任一方吃子重新计算；三次重复闲着不变作和，60回合无吃子自然限着判和).`,
      `UPPER=RED (bottom), lower=BLUE (top). You are: ${side.toUpperCase()} (${sideCn(side)}). Move #${state.moveCount + 1}. In check: ${state.inCheck ?? 'none'}. No-capture plies: ${noCap}/${NATURAL_LIMIT_PLIES}.`,
      recentText,
      ...ruleAlerts,
      header,
      ...lines.slice(0, 5),
      `  --- Chu River / Han Border ---`,
      ...lines.slice(5),
      `Legal moves (pick a code like h2e2 or index number): ${indexed}`,
      `Reply strictly in JSON: {"action":"h2e2","thought":"brief reasoning","taunt":"short trash talk"}`,
    ]
      .filter(Boolean)
      .join('\n');
  },

  parseAction(raw: string, legalActions: string[]): string | null {
    const clean = raw.trim().toLowerCase();
    const legalSet = new Set(legalActions);
    if (legalSet.has(clean)) return clean;
    if (/^\d+$/.test(clean)) {
      const idx = Number(clean);
      if (idx >= 0 && idx < legalActions.length) return legalActions[idx];
    }
    const m = clean.match(/\b([a-i][0-9][a-i][0-9])\b/);
    if (m && legalSet.has(m[1])) return m[1];
    // Tolerate common LLM separators like "h2-e2", "h2->e2", "h2→e2", "h2 e2", "h2 to e2"
    const sep = clean.match(/\b([a-i][0-9])\s*(?:->|→|-|—|to|\s)\s*([a-i][0-9])\b/);
    if (sep) {
      const joined = `${sep[1]}${sep[2]}`;
      if (legalSet.has(joined)) return joined;
    }
    return null;
  },

  step(state: XiangqiState, actions: Partial<Record<Side, string>>): StepResult<XiangqiState> {
    const side = state.activeSide;
    const action = actions[side];
    if (!action) throw new Error(`Missing Xiangqi action for ${side}`);
    const normCode = action.trim().toLowerCase();
    const sqs = parseMoveToSquares(normCode);
    if (!sqs) throw new Error(`Invalid Xiangqi move: ${action}`);
    const [fromSq, toSq] = sqs;

    const sideNum = sideToNum(side);
    const oppNum = (-sideNum) as 1 | -1;
    const nextSide = oppositeSide(side);
    const b = boardToInt8(state.board);

    const legal = getLegalMoveCodesCached(b, sideNum);
    if (!legal.includes(normCode)) {
      throw new Error(`Illegal Xiangqi move ${action} for ${side}`);
    }

    const r1 = (fromSq / 9) | 0;
    const c1 = fromSq - r1 * 9;
    const r2 = (toSq / 9) | 0;
    const c2 = toSq - r2 * 9;
    const piece = state.board[r1][c1];
    const captured = state.board[r2][c2];

    const preFlat = state.cycleBaseBoard || int8ToFlatString(b);
    const preKey = state.cycleBaseKey || `${preFlat}|${sideNum === 1 ? 'r' : 'b'}`;

    // Apply move in-place on Int8Array
    b[toSq] = b[fromSq];
    b[fromSq] = P_EMPTY;

    const oppCheck = isInCheckFast(b, oppNum);
    const oppHasMove = hasAnyLegalMoveFast(b, oppNum);
    const moveCount = state.moveCount + 1;

    const prevConsec = state.consecutiveChecks ?? { red: 0, blue: 0 };
    const prevStreaks = state.attackStreaks ?? {};
    const didCapture = captured !== '';
    const streakEval = evaluateStreakAfterMove(prevStreaks[side], b, sideNum, fromSq, toSq, oppCheck, didCapture);
    const attackStreaks: Partial<Record<Side, XiangqiAttackStreak>> = didCapture
      ? { red: emptyAttackStreak(), blue: emptyAttackStreak() }
      : {
          ...prevStreaks,
          [side]: streakEval.nextStreak,
        };
    const consecutiveChecks: Partial<Record<Side, number>> = didCapture
      ? { red: 0, blue: 0 }
      : {
          ...prevConsec,
          [side]: streakEval.nextStreak.checkCount,
        };

    let noCapturePlies = state.noCapturePlies ?? 0;
    let cycleBaseBoard = preFlat;
    let cycleBaseKey = preKey;
    let cycleEntries = state.cycleEntries ? [...state.cycleEntries] : [];
    const nextFlat = int8ToFlatString(b);
    const nextKey = `${nextFlat}|${oppNum === 1 ? 'r' : 'b'}`;

    if (captured !== '') {
      // 吃子后不可能再出现此前局面，重置重复循环历史与自然限着计数
      noCapturePlies = 0;
      cycleBaseBoard = nextFlat;
      cycleBaseKey = nextKey;
      cycleEntries = [];
    } else {
      // 官方规则：将军着法不计入自然限着 60 回合无吃子
      if (!oppCheck) {
        noCapturePlies += 1;
      }
      cycleEntries.push({
        key: nextKey,
        side,
        move: normCode,
        check: oppCheck,
      });
    }

    let winner: Side | 'draw' | null = null;
    let winReason: string | undefined;
    let ruleWarning: string | null = null;

    if (captured.toLowerCase() === 'k') {
      winner = side;
      winReason = '斩将夺帅';
    } else if (!oppHasMove) {
      winner = side;
      winReason = oppCheck ? '绝杀将死' : '困毙获胜';
    } else {
      // 1. 惰性重复裁决：非重复着法 0 额外计算；仅重复 2/3 次时才分析循环窗口
      const rep = evaluateRepetitionLazy(cycleBaseBoard, cycleBaseKey, cycleEntries);
      if (rep.winner) {
        winner = rep.winner;
        winReason = rep.reason ?? '三次重复裁决';
      } else if (streakEval.violationReason) {
        // 1.5 多子连将/将捉交替回合上限裁决（一子6 / 两子12 / 三子及以上18；将捉交替一子12 / 多子18；任一方吃子重置）
        winner = nextSide;
        winReason = streakEval.violationReason;
      } else {
        if (rep.warning) {
          ruleWarning = rep.warning;
        } else if (streakEval.warning) {
          ruleWarning = streakEval.warning;
        }
        // 2. 双方均无进攻子力直接判和
        if (hasInsufficientMatingMaterialFast(b)) {
          winner = 'draw';
          winReason = '双方均无进攻子力判和';
        } else if (noCapturePlies >= NATURAL_LIMIT_PLIES) {
          // 3. 自然限着：连续 60 回合（120 半回合）无吃子判和（将军不计入）
          winner = 'draw';
          winReason = '自然限着（60回合无吃子）判和';
        } else if (moveCount >= MAX_XIANGQI_TURNS) {
          // 4. 极端长局上限判和（真实中国象棋不以单纯子力分判胜）
          winner = 'draw';
          winReason = '长局达到上限判和';
        } else if (!ruleWarning && noCapturePlies >= 100 && noCapturePlies % 10 === 0) {
          ruleWarning = `裁判提醒：已连续 ${Math.floor(noCapturePlies / 2)} 回合未吃子（自然限着 60 回合判和，剩余 ${NATURAL_LIMIT_PLIES - noCapturePlies} 步）。`;
        } else if (!ruleWarning && (consecutiveChecks[side] ?? 0) >= 3) {
          const nPieces = Math.max(1, streakEval.nextStreak.checkPieceSquares.length);
          const limit = getConsecutiveCheckLimit(nPieces);
          ruleWarning = `裁判提醒：${sideCn(side)}已用 ${nPieces} 子连续将军 ${consecutiveChecks[side] ?? 0}/${limit} 回合，超限或形成三次重复将直接判负（吃子后重新计算）！`;
        }
      }
    }

    const moveNote = `${side === 'red' ? '红' : '蓝'}${PIECE_CN[piece] ?? piece}${normCode}${captured ? `x${PIECE_CN[captured] ?? captured}` : ''}${oppCheck ? '+' : ''}`;
    const recentMoves = [...(state.recentMoves ?? []), moveNote].slice(-12);

    const nextState: XiangqiState = {
      board: int8ToBoard2D(b),
      activeSide: nextSide,
      moveCount,
      lastMove: { from: [r1, c1], to: [r2, c2], piece, captured },
      inCheck: oppCheck ? nextSide : null,
      noCapturePlies,
      cycleBaseBoard,
      cycleBaseKey,
      cycleEntries,
      consecutiveChecks,
      attackStreaks,
      recentMoves,
      ruleWarning: winner ? null : ruleWarning,
    };

    const events = [
      {
        type: captured ? 'capture' : oppCheck ? 'check' : 'move',
        side,
        payload: {
          code: normCode,
          piece: PIECE_CN[piece] ?? piece,
          captured: captured ? PIECE_CN[captured] ?? captured : null,
          check: oppCheck,
        },
      },
      ...(ruleWarning && !winner
        ? [
            {
              type: 'rule_warning',
              side,
              payload: { warning: ruleWarning },
            },
          ]
        : []),
    ];

    return {
      nextState,
      winner,
      winReason,
      events,
    };
  },

  chooseDemoAction(state: XiangqiState, side: Side): BotDecision<string> {
    const sideNum = sideToNum(side);
    const oppNum = (-sideNum) as 1 | -1;
    const b = boardToInt8(state.board);
    const legal = getLegalMoveCodesCached(b, sideNum);
    if (legal.length === 0) {
      return { action: '', thought: '无子可动。', taunt: '认输了。' };
    }
    const risks = analyzeUpcomingMoveRisks(state, side, legal);
    const losingSet = new Set(risks.losingMoves.map((m) => m.code));
    const warn2Set = new Set(risks.repeat2WarnMoves.map((m) => m.code));
    const drawSet = new Set(risks.drawMoves.map((m) => m.code));

    const myEvalNow = evaluateBoardFast(b, sideNum);
    let bestCode = legal[0];
    let bestScore = -Infinity;
    let bestMeta = { captured: '', check: false, piece: '' };

    for (let i = 0; i < legal.length; i++) {
      const code = legal[i];
      const [fromSq, toSq] = parseMoveToSquares(code)!;
      const moved = b[fromSq];
      const cap = b[toSq];
      const movedType = moved > 0 ? moved : -moved;
      const capType = cap > 0 ? cap : -cap;

      b[toSq] = moved;
      b[fromSq] = P_EMPTY;

      let sc = evaluateBoardFast(b, sideNum);
      if (losingSet.has(code)) sc -= 50000;
      else if (warn2Set.has(code)) sc -= 350;
      else if (drawSet.has(code) && myEvalNow > 50) sc -= 300;

      if (cap !== P_EMPTY) sc += TYPE_VAL[capType] * 0.45;
      const check = isInCheckFast(b, oppNum);
      if (check) sc += 120;

      // Fast O(1) recapture penalty check instead of generating all 40 opponent replies
      const r2 = (toSq / 9) | 0;
      const c2 = toSq - r2 * 9;
      if (canLegallyCaptureSquareFast(b, oppNum, r2, c2)) {
        sc -= TYPE_VAL[movedType] * 0.7;
      }

      b[fromSq] = moved;
      b[toSq] = cap;

      sc += Math.random() * 25;
      if (sc > bestScore) {
        bestScore = sc;
        bestCode = code;
        bestMeta = {
          captured: cap === P_EMPTY ? '' : CODE_TO_CHAR[cap],
          check,
          piece: CODE_TO_CHAR[moved],
        };
      }
    }

    const pName = PIECE_CN[bestMeta.piece] ?? bestMeta.piece;
    const cName = bestMeta.captured ? PIECE_CN[bestMeta.captured] ?? bestMeta.captured : '';
    const thought = bestMeta.check
      ? `动${pName}走 ${bestCode} 直接将军施压！`
      : cName
        ? `以${pName}吃掉对方${cName}，扩大子力优势。`
        : `稳健调动${pName}至 ${bestCode}，抢占要道。`;
    const taunt = bestMeta.check
      ? '将军！你的老将无路可退！'
      : cName
        ? `你的${cName}我就不客气收下了！`
        : XIANGQI_TAUNTS[state.moveCount % XIANGQI_TAUNTS.length];

    return { action: bestCode, thought, taunt };
  },
};
