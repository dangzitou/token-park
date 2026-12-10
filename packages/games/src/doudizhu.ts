import type { BotDecision, GameEvent, GamePlugin, Side, StepResult } from '@token-park/shared';

export type DdzSuit = 'S' | 'H' | 'D' | 'C' | 'J';
export type DdzRank =
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | '10'
  | 'J'
  | 'Q'
  | 'K'
  | 'A'
  | '2'
  | 'SJ'
  | 'BJ';

export type DdzCardId = string; // e.g. '3S', '10H', 'AD', '2C', 'SJ', 'BJ'

export type DdzComboKind =
  | 'single'
  | 'pair'
  | 'triple'
  | 'triple_single'
  | 'triple_pair'
  | 'straight'
  | 'double_straight'
  | 'airplane'
  | 'airplane_single'
  | 'airplane_pair'
  | 'four_two_single'
  | 'four_two_pair'
  | 'bomb'
  | 'rocket';

export interface DdzCombo {
  kind: DdzComboKind;
  mainRank: number; // 3..17
  length: number; // total cards (or run length for straight/double_straight/airplane)
  cardCount: number;
  label: string;
}

export interface DdzSeatPlay {
  kind: 'bid' | 'play' | 'pass';
  bid?: number;
  cards?: DdzCardId[];
  combo?: DdzCombo;
  label: string;
  turn: number;
}

export interface DdzHistoryEntry {
  turn: number;
  side: Side;
  action: string;
  label: string;
  comboKind?: DdzComboKind;
  cards?: DdzCardId[];
}

export type DdzVfxKind =
  | 'none'
  | 'play'
  | 'pass'
  | 'bid'
  | 'combo'
  | 'bomb'
  | 'rocket'
  | 'landlord'
  | 'spring';

export interface DoudizhuState {
  phase: 'bidding' | 'playing' | 'finished';
  turn: number;
  activeSides: Side[];
  activeSide: Side;
  firstBidder: Side;
  bids: Partial<Record<Side, number | null>>;
  highestBid: number;
  highestBidder: Side | null;
  baseBid: number;
  landlord: Side | null;
  multiplier: number;
  bombCount: number;
  isSpring: boolean;
  isAntiSpring: boolean;
  bottomCards: DdzCardId[];
  bottomRevealed: boolean;
  hands: Partial<Record<Side, DdzCardId[]>>;
  handCounts: Partial<Record<Side, number>>;
  tablePlay: { side: Side; cards: DdzCardId[]; combo: DdzCombo; action: string } | null;
  trickLeader: Side | null;
  consecutivePasses: number;
  seatAction: Partial<Record<Side, DdzSeatPlay | null>>;
  landlordPlayCount: number;
  farmerPlayCount: number;
  playedCards: DdzCardId[];
  recentPlays: DdzHistoryEntry[];
  lastHeadline: string;
  lastVfx: DdzVfxKind;
  winnerSide: Side | null;
  winnerSides: Side[];
}

const DDZ_SIDES: Side[] = ['red', 'blue', 'green'];
const SUITS: ('S' | 'H' | 'C' | 'D')[] = ['S', 'H', 'C', 'D'];
const SUIT_ORDER: Record<DdzSuit, number> = { J: 5, S: 4, H: 3, C: 2, D: 1 };

export const DDZ_RANKS: DdzRank[] = [
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  'J',
  'Q',
  'K',
  'A',
  '2',
  'SJ',
  'BJ',
];

const RANK_TO_VAL: Record<DdzRank, number> = {
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
  A: 14,
  '2': 15,
  SJ: 16,
  BJ: 17,
};

const VAL_TO_RANK: Record<number, DdzRank> = {
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: '10',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
  15: '2',
  16: 'SJ',
  17: 'BJ',
};

const SIDE_CN: Record<Side, string> = {
  red: '红方',
  blue: '蓝方',
  green: '金方',
  yellow: '黄方',
  purple: '紫方',
  orange: '橙方',
  cyan: '青方',
  pink: '粉方',
  teal: '碧方',
  indigo: '靛方',
  lime: '翠方',
  amber: '琥方',
};

const COMBO_CN: Record<DdzComboKind, string> = {
  single: '单张',
  pair: '对子',
  triple: '三张',
  triple_single: '三带一',
  triple_pair: '三带二',
  straight: '顺子',
  double_straight: '连对',
  airplane: '飞机',
  airplane_single: '飞机带单',
  airplane_pair: '飞机带对',
  four_two_single: '四带二',
  four_two_pair: '四带两对',
  bomb: '炸弹',
  rocket: '王炸',
};

export function cardRank(card: DdzCardId): DdzRank {
  if (card === 'SJ' || card === 'BJ') return card;
  return card.slice(0, -1) as DdzRank;
}

export function cardSuit(card: DdzCardId): DdzSuit {
  if (card === 'SJ' || card === 'BJ') return 'J';
  return card.slice(-1) as DdzSuit;
}

export function rankValue(rank: DdzRank): number {
  return RANK_TO_VAL[rank];
}

export function valToRank(v: number): DdzRank {
  return VAL_TO_RANK[v];
}

export function sortHandCards(cards: DdzCardId[]): DdzCardId[] {
  return [...cards].sort((a, b) => {
    const dv = rankValue(cardRank(b)) - rankValue(cardRank(a));
    if (dv !== 0) return dv;
    return SUIT_ORDER[cardSuit(b)] - SUIT_ORDER[cardSuit(a)];
  });
}

function nextSide(side: Side): Side {
  const idx = DDZ_SIDES.indexOf(side);
  return DDZ_SIDES[(idx + 1) % DDZ_SIDES.length];
}

function prevSide(side: Side): Side {
  const idx = DDZ_SIDES.indexOf(side);
  return DDZ_SIDES[(idx + DDZ_SIDES.length - 1) % DDZ_SIDES.length];
}

function createShuffledDeck(): DdzCardId[] {
  const deck: DdzCardId[] = ['SJ', 'BJ'];
  for (const r of DDZ_RANKS) {
    if (r === 'SJ' || r === 'BJ') continue;
    for (const s of SUITS) {
      deck.push(`${r}${s}`);
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function countVals(vals: number[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const v of vals) {
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return counts;
}

function findConsecutiveRuns(sortedVals: number[], minLen: number): number[][] {
  const runs: number[][] = [];
  let start = 0;
  while (start < sortedVals.length) {
    let end = start;
    while (end + 1 < sortedVals.length && sortedVals[end + 1] === sortedVals[end] + 1) {
      end += 1;
    }
    const runLen = end - start + 1;
    if (runLen >= minLen) {
      runs.push(sortedVals.slice(start, end + 1));
    }
    start = end + 1;
  }
  return runs;
}

function describeCombo(kind: DdzComboKind, mainRank: number, length: number): string {
  const r = valToRank(mainRank);
  const rLabel = r === 'SJ' ? '小王' : r === 'BJ' ? '大王' : r;
  switch (kind) {
    case 'rocket':
      return '王炸';
    case 'bomb':
      return `${rLabel}炸弹`;
    case 'single':
      return `单${rLabel}`;
    case 'pair':
      return `对${rLabel}`;
    case 'triple':
      return `三张${rLabel}`;
    case 'triple_single':
      return `三${rLabel}带一`;
    case 'triple_pair':
      return `三${rLabel}带二`;
    case 'straight':
      return `${length}连顺(至${rLabel})`;
    case 'double_straight':
      return `${length}连对(至${rLabel})`;
    case 'airplane':
      return `${length}连飞机`;
    case 'airplane_single':
      return `${length}连飞机带单`;
    case 'airplane_pair':
      return `${length}连飞机带对`;
    case 'four_two_single':
      return `四${rLabel}带二`;
    case 'four_two_pair':
      return `四${rLabel}带两对`;
  }
}

export function evaluateDdzCombos(ranks: DdzRank[]): DdzCombo[] {
  const n = ranks.length;
  if (n === 0) return [];
  const vals = ranks.map(rankValue);
  const counts = countVals(vals);

  for (const [v, c] of counts.entries()) {
    if (v >= 16 && c > 1) return [];
    if (v < 16 && c > 4) return [];
  }

  const results: DdzCombo[] = [];
  const uniqueVals = Array.from(counts.keys()).sort((a, b) => a - b);
  const byCount = (target: number) => uniqueVals.filter((v) => counts.get(v) === target);

  if (n === 1) {
    const v = uniqueVals[0];
    results.push({ kind: 'single', mainRank: v, length: 1, cardCount: 1, label: describeCombo('single', v, 1) });
    return results;
  }

  if (n === 2) {
    if (counts.has(16) && counts.has(17)) {
      results.push({ kind: 'rocket', mainRank: 17, length: 2, cardCount: 2, label: '王炸' });
      return results;
    }
    if (uniqueVals.length === 1) {
      const v = uniqueVals[0];
      results.push({ kind: 'pair', mainRank: v, length: 2, cardCount: 2, label: describeCombo('pair', v, 2) });
    }
    return results;
  }

  if (n === 3) {
    if (uniqueVals.length === 1) {
      const v = uniqueVals[0];
      results.push({ kind: 'triple', mainRank: v, length: 3, cardCount: 3, label: describeCombo('triple', v, 3) });
    }
    return results;
  }

  if (n === 4) {
    if (uniqueVals.length === 1) {
      const v = uniqueVals[0];
      results.push({ kind: 'bomb', mainRank: v, length: 4, cardCount: 4, label: describeCombo('bomb', v, 4) });
      return results;
    }
    const triples = byCount(3);
    if (triples.length === 1) {
      const v = triples[0];
      results.push({
        kind: 'triple_single',
        mainRank: v,
        length: 4,
        cardCount: 4,
        label: describeCombo('triple_single', v, 4),
      });
    }
    return results;
  }

  if (n === 5) {
    const triples = byCount(3);
    const pairs = byCount(2);
    if (triples.length === 1 && pairs.length === 1) {
      const v = triples[0];
      results.push({
        kind: 'triple_pair',
        mainRank: v,
        length: 5,
        cardCount: 5,
        label: describeCombo('triple_pair', v, 5),
      });
    }
  }

  // Straight: 5+ consecutive single cards within 3..A
  if (n >= 5 && uniqueVals.length === n && uniqueVals[0] >= 3 && uniqueVals[n - 1] <= 14) {
    if (uniqueVals[n - 1] - uniqueVals[0] === n - 1) {
      const top = uniqueVals[n - 1];
      results.push({
        kind: 'straight',
        mainRank: top,
        length: n,
        cardCount: n,
        label: describeCombo('straight', top, n),
      });
    }
  }

  // Double straight: 3+ consecutive pairs within 3..A
  if (n >= 6 && n % 2 === 0 && uniqueVals.length === n / 2) {
    const k = n / 2;
    if (
      uniqueVals[0] >= 3 &&
      uniqueVals[k - 1] <= 14 &&
      uniqueVals[k - 1] - uniqueVals[0] === k - 1 &&
      uniqueVals.every((v) => counts.get(v) === 2)
    ) {
      const top = uniqueVals[k - 1];
      results.push({
        kind: 'double_straight',
        mainRank: top,
        length: k,
        cardCount: n,
        label: describeCombo('double_straight', top, k),
      });
    }
  }

  // Plain airplane: 2+ consecutive triples within 3..A
  if (n >= 6 && n % 3 === 0 && uniqueVals.length === n / 3) {
    const k = n / 3;
    if (
      uniqueVals[0] >= 3 &&
      uniqueVals[k - 1] <= 14 &&
      uniqueVals[k - 1] - uniqueVals[0] === k - 1 &&
      uniqueVals.every((v) => counts.get(v) === 3)
    ) {
      const top = uniqueVals[k - 1];
      results.push({
        kind: 'airplane',
        mainRank: top,
        length: k,
        cardCount: n,
        label: describeCombo('airplane', top, k),
      });
    }
  }

  // Four + 2 singles (6 cards)
  if (n === 6) {
    const quads = byCount(4);
    if (quads.length === 1) {
      const q = quads[0];
      const hasRocketWing = counts.has(16) && counts.has(17);
      if (!hasRocketWing) {
        results.push({
          kind: 'four_two_single',
          mainRank: q,
          length: 6,
          cardCount: 6,
          label: describeCombo('four_two_single', q, 6),
        });
      }
    }
  }

  // Four + 2 pairs (8 cards)
  if (n === 8) {
    const quads = byCount(4);
    if (quads.length === 1 && byCount(2).length === 2) {
      const q = quads[0];
      results.push({
        kind: 'four_two_pair',
        mainRank: q,
        length: 8,
        cardCount: 8,
        label: describeCombo('four_two_pair', q, 8),
      });
    } else if (quads.length === 2) {
      const q = Math.max(quads[0], quads[1]);
      results.push({
        kind: 'four_two_pair',
        mainRank: q,
        length: 8,
        cardCount: 8,
        label: describeCombo('four_two_pair', q, 8),
      });
    }
  }

  // Airplane + k singles (4*k cards, k >= 2)
  if (n >= 8 && n % 4 === 0) {
    const k = n / 4;
    const tripleEligible = uniqueVals.filter((v) => v >= 3 && v <= 14 && (counts.get(v) ?? 0) >= 3);
    let bestTop = -1;
    for (let i = 0; i + k <= tripleEligible.length; i++) {
      const slice = tripleEligible.slice(i, i + k);
      if (slice[k - 1] - slice[0] !== k - 1) continue;
      const coreSet = new Set(slice);
      let overlapCore = false;
      let wingSJ = false;
      let wingBJ = false;
      for (const [v, c] of counts.entries()) {
        const rem = coreSet.has(v) ? c - 3 : c;
        if (rem <= 0) continue;
        if (coreSet.has(v)) {
          overlapCore = true;
          break;
        }
        if (v === 16) wingSJ = true;
        if (v === 17) wingBJ = true;
      }
      if (!overlapCore && !(wingSJ && wingBJ)) {
        bestTop = Math.max(bestTop, slice[k - 1]);
      }
    }
    if (bestTop > 0) {
      results.push({
        kind: 'airplane_single',
        mainRank: bestTop,
        length: k,
        cardCount: n,
        label: describeCombo('airplane_single', bestTop, k),
      });
    }
  }

  // Airplane + k pairs (5*k cards, k >= 2)
  if (n >= 10 && n % 5 === 0) {
    const k = n / 5;
    const tripleEligible = uniqueVals.filter((v) => v >= 3 && v <= 14 && (counts.get(v) ?? 0) >= 3);
    let bestTop = -1;
    for (let i = 0; i + k <= tripleEligible.length; i++) {
      const slice = tripleEligible.slice(i, i + k);
      if (slice[k - 1] - slice[0] !== k - 1) continue;
      const coreSet = new Set(slice);
      let validWings = true;
      let pairCount = 0;
      for (const [v, c] of counts.entries()) {
        if (coreSet.has(v)) {
          if (c !== 3) {
            validWings = false;
            break;
          }
          continue;
        }
        if (c % 2 !== 0 || v >= 16) {
          validWings = false;
          break;
        }
        pairCount += c / 2;
      }
      if (validWings && pairCount === k) {
        bestTop = Math.max(bestTop, slice[k - 1]);
      }
    }
    if (bestTop > 0) {
      results.push({
        kind: 'airplane_pair',
        mainRank: bestTop,
        length: k,
        cardCount: n,
        label: describeCombo('airplane_pair', bestTop, k),
      });
    }
  }

  return results;
}

export function evaluateDdzCombo(ranks: DdzRank[]): DdzCombo | null {
  return evaluateDdzCombos(ranks)[0] ?? null;
}

export function comboBeats(play: DdzCombo, prev: DdzCombo | null): boolean {
  if (!prev) return true;
  if (play.kind === 'rocket') return true;
  if (prev.kind === 'rocket') return false;
  if (play.kind === 'bomb') {
    return prev.kind !== 'bomb' || play.mainRank > prev.mainRank;
  }
  return play.kind === prev.kind && play.length === prev.length && play.mainRank > prev.mainRank;
}

function resolvePlayCombo(ranks: DdzRank[], prev: DdzCombo | null): DdzCombo | null {
  const candidates = evaluateDdzCombos(ranks);
  if (candidates.length === 0) return null;
  if (!prev) return candidates[0];
  for (const c of candidates) {
    if (comboBeats(c, prev)) return c;
  }
  return null;
}

function formatRankTokens(vals: number[]): string {
  return vals.map(valToRank).join(' ');
}

function rankSignature(ranks: DdzRank[]): string {
  return ranks
    .map(rankValue)
    .sort((a, b) => a - b)
    .join(',');
}

function chooseCombinations<T>(items: T[], k: number, limit: number): T[][] {
  const out: T[][] = [];
  const cur: T[] = [];
  const dfs = (idx: number) => {
    if (out.length >= limit) return;
    if (cur.length === k) {
      out.push([...cur]);
      return;
    }
    for (let i = idx; i <= items.length - (k - cur.length); i++) {
      cur.push(items[i]);
      dfs(i + 1);
      cur.pop();
      if (out.length >= limit) return;
    }
  };
  dfs(0);
  return out;
}

function generateLegalPlaysFromHand(hand: DdzCardId[], prev: DdzCombo | null): string[] {
  const vals = hand.map((c) => rankValue(cardRank(c)));
  const counts = countVals(vals);
  const uniqueVals = Array.from(counts.keys()).sort((a, b) => a - b);

  const actions: string[] = [];
  const seen = new Set<string>();
  const addAction = (coreVals: number[], wingVals: number[] = []) => {
    const seq = [...coreVals, ...wingVals];
    const str = formatRankTokens(seq);
    const sig = seq
      .slice()
      .sort((a, b) => a - b)
      .join(',');
    if (seen.has(sig)) return;
    const ranks = seq.map(valToRank);
    if (!resolvePlayCombo(ranks, prev)) return;
    seen.add(sig);
    actions.push(str);
  };

  if (prev?.kind === 'rocket') {
    return ['PASS'];
  }

  const wantAll = prev === null;
  const need = (kind: DdzComboKind) => wantAll || prev?.kind === kind;

  // 1. Singles
  if (need('single')) {
    for (const v of uniqueVals) {
      if (!prev || v > prev.mainRank) addAction([v]);
    }
  }

  // 2. Pairs
  if (need('pair')) {
    for (const v of uniqueVals) {
      if ((counts.get(v) ?? 0) >= 2 && (!prev || v > prev.mainRank)) {
        addAction([v, v]);
      }
    }
  }

  // 3. Triples
  if (need('triple')) {
    for (const v of uniqueVals) {
      if ((counts.get(v) ?? 0) >= 3 && (!prev || v > prev.mainRank)) {
        addAction([v, v, v]);
      }
    }
  }

  // 4. Triple + Single
  if (need('triple_single')) {
    for (const v of uniqueVals) {
      if ((counts.get(v) ?? 0) >= 3 && (!prev || v > prev.mainRank)) {
        for (const w of uniqueVals) {
          if (w !== v) addAction([v, v, v], [w]);
        }
      }
    }
  }

  // 5. Triple + Pair
  if (need('triple_pair')) {
    for (const v of uniqueVals) {
      if ((counts.get(v) ?? 0) >= 3 && (!prev || v > prev.mainRank)) {
        for (const w of uniqueVals) {
          if (w !== v && (counts.get(w) ?? 0) >= 2) {
            addAction([v, v, v], [w, w]);
          }
        }
      }
    }
  }

  // 6. Straights (5..12 consecutive within 3..A)
  if (need('straight')) {
    const eligible = uniqueVals.filter((v) => v >= 3 && v <= 14);
    for (const run of findConsecutiveRuns(eligible, 5)) {
      const minLen = prev ? prev.length : 5;
      const maxLen = prev ? prev.length : run.length;
      for (let len = minLen; len <= Math.min(maxLen, run.length); len++) {
        for (let i = 0; i + len <= run.length; i++) {
          const slice = run.slice(i, i + len);
          if (!prev || slice[len - 1] > prev.mainRank) {
            addAction(slice);
          }
        }
      }
    }
  }

  // 7. Double Straights (3+ consecutive pairs within 3..A)
  if (need('double_straight')) {
    const eligible = uniqueVals.filter((v) => v >= 3 && v <= 14 && (counts.get(v) ?? 0) >= 2);
    for (const run of findConsecutiveRuns(eligible, 3)) {
      const minLen = prev ? prev.length : 3;
      const maxLen = prev ? prev.length : run.length;
      for (let len = minLen; len <= Math.min(maxLen, run.length); len++) {
        for (let i = 0; i + len <= run.length; i++) {
          const slice = run.slice(i, i + len);
          if (!prev || slice[len - 1] > prev.mainRank) {
            const expanded: number[] = [];
            for (const v of slice) expanded.push(v, v);
            addAction(expanded);
          }
        }
      }
    }
  }

  // 8. Airplanes (plain / +singles / +pairs)
  if (need('airplane') || need('airplane_single') || need('airplane_pair')) {
    const eligible = uniqueVals.filter((v) => v >= 3 && v <= 14 && (counts.get(v) ?? 0) >= 3);
    for (const run of findConsecutiveRuns(eligible, 2)) {
      const minK = prev ? prev.length : 2;
      const maxK = prev ? prev.length : run.length;
      for (let k = minK; k <= Math.min(maxK, run.length); k++) {
        for (let i = 0; i + k <= run.length; i++) {
          const slice = run.slice(i, i + k);
          if (prev && slice[k - 1] <= prev.mainRank) continue;
          const core: number[] = [];
          for (const v of slice) core.push(v, v, v);
          const coreSet = new Set(slice);

          if (need('airplane')) {
            addAction(core);
          }

          if (need('airplane_single')) {
            // Prioritize lower singleton ranks first so wing cap always keeps optimal low wings
            const wingPool: number[] = [];
            const sortedNonCore = uniqueVals
              .filter((v) => !coreSet.has(v))
              .sort((a, b) => {
                const ca = counts.get(a) ?? 0;
                const cb = counts.get(b) ?? 0;
                // Prefer pure singles first, then pairs, then higher counts; within same, lower rank first
                if (ca !== cb) return ca - cb;
                return a - b;
              });
            for (const v of sortedNonCore) {
              const c = counts.get(v) ?? 0;
              for (let t = 0; t < Math.min(c, k); t++) wingPool.push(v);
            }
            if (wingPool.length >= k) {
              const combos = chooseCombinations(wingPool, k, wantAll ? 12 : 16);
              for (const w of combos) {
                const hasSJ = w.includes(16);
                const hasBJ = w.includes(17);
                if (hasSJ && hasBJ) continue;
                addAction(core, [...w].sort((a, b) => a - b));
              }
            }
          }

          if (need('airplane_pair')) {
            const pairPool: number[] = [];
            for (const v of uniqueVals) {
              if (coreSet.has(v) || v >= 16) continue;
              const c = counts.get(v) ?? 0;
              if (c >= 2) pairPool.push(v);
              if (c >= 4) pairPool.push(v);
            }
            if (pairPool.length >= k) {
              const combos = chooseCombinations(pairPool, k, wantAll ? 10 : 12);
              for (const pList of combos) {
                const wings: number[] = [];
                for (const p of [...pList].sort((a, b) => a - b)) wings.push(p, p);
                addAction(core, wings);
              }
            }
          }
        }
      }
    }
  }

  // 9. Four + 2 singles / Four + 2 pairs
  if (need('four_two_single') || need('four_two_pair')) {
    const quads = uniqueVals.filter((v) => (counts.get(v) ?? 0) === 4);
    for (const q of quads) {
      if (prev && q <= prev.mainRank) continue;
      const core = [q, q, q, q];

      if (need('four_two_single')) {
        const wingPool: number[] = [];
        const sortedNonQuad = uniqueVals
          .filter((v) => v !== q)
          .sort((a, b) => {
            const ca = counts.get(a) ?? 0;
            const cb = counts.get(b) ?? 0;
            if (ca !== cb) return ca - cb;
            return a - b;
          });
        for (const v of sortedNonQuad) {
          const c = counts.get(v) ?? 0;
          for (let t = 0; t < Math.min(c, 2); t++) wingPool.push(v);
        }
        const combos = chooseCombinations(wingPool, 2, wantAll ? 10 : 14);
        for (const w of combos) {
          if (w.includes(16) && w.includes(17)) continue;
          addAction(core, [...w].sort((a, b) => a - b));
        }
      }

      if (need('four_two_pair')) {
        const pairPool: number[] = [];
        for (const v of uniqueVals) {
          if (v === q || v >= 16) continue;
          const c = counts.get(v) ?? 0;
          if (c >= 2) pairPool.push(v);
          if (c >= 4) pairPool.push(v);
        }
        const combos = chooseCombinations(pairPool, 2, wantAll ? 8 : 12);
        for (const pList of combos) {
          const wings: number[] = [];
          for (const p of [...pList].sort((a, b) => a - b)) wings.push(p, p);
          addAction(core, wings);
        }
      }
    }
  }

  // 10. Bombs (always beat non-bombs and smaller bombs)
  for (const v of uniqueVals) {
    if ((counts.get(v) ?? 0) === 4) {
      if (!prev || prev.kind !== 'bomb' || v > prev.mainRank) {
        addAction([v, v, v, v]);
      }
    }
  }

  // 11. Rocket
  if (counts.has(16) && counts.has(17)) {
    addAction([16, 17]);
  }

  if (prev !== null) {
    actions.push('PASS');
  }

  return actions;
}

function tokenizeRankString(raw: string): DdzRank[] | null {
  let text = raw.trim().toUpperCase();
  if (!text) return null;

  // Normalize Chinese card aliases
  text = text
    .replace(/大王|红王|BIG\s*JOKER/gi, ' BJ ')
    .replace(/小王|黑王|SMALL\s*JOKER/gi, ' SJ ')
    .replace(/王炸|火箭|双王|大小王/g, ' SJ BJ ')
    .replace(/[,，、;；|+\-_/[\]()"'「」【】]/g, ' ');

  const rawParts = text.split(/\s+/).filter(Boolean);
  const out: DdzRank[] = [];

  for (const part of rawParts) {
    if (part === 'SJ' || part === 'BJ' || part === '10') {
      out.push(part);
      continue;
    }
    if (part === 'T') {
      out.push('10');
      continue;
    }
    // Single rank with optional suit suffix like '10S', 'AH', '3D'
    const suitedMatch = /^(10|[3-9JQKA2])[SHDC♠♥♦♣]$/.exec(part);
    if (suitedMatch) {
      out.push(suitedMatch[1] as DdzRank);
      continue;
    }
    if (RANK_TO_VAL[part as DdzRank] !== undefined) {
      out.push(part as DdzRank);
      continue;
    }
    // Compact form without spaces, e.g. "3334", "34567", "SJBJ", "1010"
    let idx = 0;
    let ok = true;
    const compactRanks: DdzRank[] = [];
    while (idx < part.length) {
      const two = part.slice(idx, idx + 2);
      if (two === '10' || two === 'SJ' || two === 'BJ') {
        compactRanks.push(two);
        idx += 2;
        continue;
      }
      const one = part[idx];
      if (one === 'T') {
        compactRanks.push('10');
        idx += 1;
        continue;
      }
      if (RANK_TO_VAL[one as DdzRank] !== undefined) {
        compactRanks.push(one as DdzRank);
        idx += 1;
        continue;
      }
      ok = false;
      break;
    }
    if (ok && compactRanks.length > 0) {
      out.push(...compactRanks);
    } else {
      return null;
    }
  }

  return out.length > 0 ? out : null;
}

function consumeCardsFromHand(hand: DdzCardId[], ranks: DdzRank[]): { played: DdzCardId[]; remaining: DdzCardId[] } | null {
  const remaining = [...hand];
  const played: DdzCardId[] = [];
  for (const r of ranks) {
    // Prefer lower-suit card first to keep visual ordering deterministic
    let foundIdx = -1;
    for (let i = remaining.length - 1; i >= 0; i--) {
      if (cardRank(remaining[i]) === r) {
        foundIdx = i;
        break;
      }
    }
    if (foundIdx === -1) return null;
    played.push(remaining[foundIdx]);
    remaining.splice(foundIdx, 1);
  }
  return { played, remaining: sortHandCards(remaining) };
}

function formatHandSummary(hand: DdzCardId[]): string {
  return sortHandCards(hand)
    .map((c) => cardRank(c))
    .join(' ');
}

function evaluateHandStrength(hand: DdzCardId[]): number {
  const vals = hand.map((c) => rankValue(cardRank(c)));
  const counts = countVals(vals);
  let score = 0;
  if (counts.has(17)) score += 4.2;
  if (counts.has(16)) score += 3.0;
  if (counts.has(16) && counts.has(17)) score += 2.2; // Rocket bonus
  score += (counts.get(15) ?? 0) * 2.1; // 2s
  score += (counts.get(14) ?? 0) * 0.9; // Aces
  score += (counts.get(13) ?? 0) * 0.35; // Kings
  for (const [v, c] of counts.entries()) {
    if (c === 4) score += 4.2; // Bomb bonus
    else if (c === 3 && v >= 10) score += 0.9;
  }
  return score;
}

function actionRankValues(action: string): number[] {
  return action.split(' ').map((tok) => rankValue(tok as DdzRank));
}

function countBombsAndRocket(hand: DdzCardId[]): { bombRanks: Set<number>; hasRocket: boolean } {
  const counts = countVals(hand.map((c) => rankValue(cardRank(c))));
  const bombRanks = new Set<number>();
  for (const [v, c] of counts.entries()) {
    if (c === 4) bombRanks.add(v);
  }
  return { bombRanks, hasRocket: counts.has(16) && counts.has(17) };
}

function roleLabel(state: DoudizhuState, side: Side): string {
  if (!state.landlord) return SIDE_CN[side];
  return state.landlord === side ? `${SIDE_CN[side]}(地主)` : `${SIDE_CN[side]}(农民)`;
}

export const doudizhuPlugin: GamePlugin<DoudizhuState, string> = {
  id: 'doudizhu',
  name: '像素斗地主',
  shortName: '斗地主',
  turnMode: 'alternating',
  minPlayers: 3,
  maxPlayers: 3,
  maxTurns: 180,
  turnTimeoutMs: 45_000,
  demoStepDelayMs: 650,

  initState(activeSides?: Side[]): DoudizhuState {
    const sides: Side[] =
      activeSides && activeSides.length === 3 ? [...activeSides] : [...DDZ_SIDES];
    const deck = createShuffledDeck();
    const hands: Partial<Record<Side, DdzCardId[]>> = {
      red: sortHandCards(deck.slice(0, 17)),
      blue: sortHandCards(deck.slice(17, 34)),
      green: sortHandCards(deck.slice(34, 51)),
    };
    const bottomCards = sortHandCards(deck.slice(51, 54));
    const firstBidder = sides[Math.floor(Math.random() * sides.length)];

    return {
      phase: 'bidding',
      turn: 0,
      activeSides: sides,
      activeSide: firstBidder,
      firstBidder,
      bids: { red: null, blue: null, green: null },
      highestBid: 0,
      highestBidder: null,
      baseBid: 1,
      landlord: null,
      multiplier: 1,
      bombCount: 0,
      isSpring: false,
      isAntiSpring: false,
      bottomCards,
      bottomRevealed: false,
      hands,
      handCounts: { red: 17, blue: 17, green: 17 },
      tablePlay: null,
      trickLeader: null,
      consecutivePasses: 0,
      seatAction: { red: null, blue: null, green: null },
      landlordPlayCount: 0,
      farmerPlayCount: 0,
      playedCards: [],
      recentPlays: [],
      lastHeadline: `发牌完毕，${SIDE_CN[firstBidder]}率先叫地主`,
      lastVfx: 'none',
      winnerSide: null,
      winnerSides: [],
    };
  },

  getActiveSide(state: DoudizhuState): Side {
    return state.activeSide;
  },

  sanitizeStateForPlayer(state: DoudizhuState, side: Side): DoudizhuState {
    const myHand = state.hands[side] ? [...state.hands[side]!] : [];
    return {
      ...state,
      bottomCards: state.bottomRevealed ? [...state.bottomCards] : [],
      hands: {
        [side]: myHand,
      },
      handCounts: { ...state.handCounts },
    };
  },

  resolveForfeit(state: DoudizhuState, forfeitedSide: Side) {
    const sides = state.activeSides.length === 3 ? state.activeSides : DDZ_SIDES;
    if (state.landlord) {
      if (forfeitedSide === state.landlord) {
        const farmers = sides.filter((s) => s !== state.landlord);
        return {
          winner: farmers[0],
          winnerSides: farmers,
          winReason: `地主${SIDE_CN[forfeitedSide]}连续超时判负，农民阵营获胜`,
        };
      }
      return {
        winner: state.landlord,
        winnerSides: [state.landlord],
        winReason: `农民${SIDE_CN[forfeitedSide]}连续超时判负，地主获胜`,
      };
    }
    const others = sides.filter((s) => s !== forfeitedSide);
    return {
      winner: others[0],
      winnerSides: others,
      winReason: `${SIDE_CN[forfeitedSide]}叫分阶段连续超时判负`,
    };
  },

  getLegalActions(state: DoudizhuState, side: Side): string[] {
    if (state.phase === 'finished' || state.activeSide !== side) return [];
    if (state.phase === 'bidding') {
      const opts = ['BID 0'];
      for (const score of [1, 2, 3]) {
        if (score > state.highestBid) opts.push(`BID ${score}`);
      }
      return opts;
    }
    const hand = state.hands[side] ?? [];
    if (hand.length === 0) return [];
    const prev = state.tablePlay ? state.tablePlay.combo : null;
    return generateLegalPlaysFromHand(hand, prev);
  },

  serializeForLLM(state: DoudizhuState, side: Side, legalActions: string[]): string {
    const myHand = state.hands[side] ?? [];
    const prevSeat = prevSide(side);
    const nextSeat = nextSide(side);

    if (state.phase === 'bidding') {
      const bidLog = state.activeSides
        .map((s) => {
          const b = state.bids[s];
          const bStr = b === null || b === undefined ? '未叫' : b === 0 ? '不叫' : `${b}分`;
          return `${SIDE_CN[s]}${s === side ? '(你)' : ''}: ${bStr}`;
        })
        .join(' | ');

      return [
        `你正在参加「像素斗地主」叫分阶段。你的席位：${SIDE_CN[side]}（上家：${SIDE_CN[prevSeat]}，下家：${SIDE_CN[nextSeat]}）。`,
        `叫分情况：${bidLog} | 当前最高叫分：${state.highestBid}分`,
        `你的17张手牌（从大到小）：${formatHandSummary(myHand)}`,
        `规则：3分直接成为地主并独享3张底牌（1v2对阵两位农民）；叫分越高基础倍数越大。请评估大王/小王/2/炸弹/牌型整齐度决定叫分。`,
        `合法动作：${legalActions.join(' | ')}`,
        `严格只返回一个 JSON 对象：{"action":"从合法动作中精确选择其一","thought":"25字以内中文牌力评估","taunt":"18字以内中文牌桌喊话"}`,
      ].join('\n');
    }

    const isLandlord = state.landlord === side;
    const teammate = isLandlord ? null : state.activeSides.find((s) => s !== side && s !== state.landlord) ?? null;
    const roleDesc = isLandlord
      ? `你是【地主】(1v2)，对抗农民 ${SIDE_CN[prevSeat]} 与 ${SIDE_CN[nextSeat]}`
      : `你是【农民】，你的队友是 ${teammate ? SIDE_CN[teammate] : '未知'}（${teammate === prevSeat ? '上家' : '下家'}），地主是 ${state.landlord ? SIDE_CN[state.landlord] : '未知'}`;

    const countsLine = state.activeSides
      .map((s) => {
        const cnt = state.handCounts[s] ?? 0;
        const warn = cnt <= 2 ? ' [报警!]' : '';
        return `${roleLabel(state, s)}${s === side ? '[你]' : ''}: ${cnt}张${warn}`;
      })
      .join(' | ');

    const trickDesc = state.tablePlay
      ? `${roleLabel(state, state.tablePlay.side)}${state.tablePlay.side === teammate ? '[你的队友!]' : ''} 打出了 [${state.tablePlay.action}] (${state.tablePlay.combo.label}) —— 必须出更大牌型、炸弹/王炸，或选择 PASS`
      : '你是本轮先手（自由出牌），不可 PASS！';

    const historyLines = state.recentPlays
      .slice(-14)
      .map((h) => `R${h.turn} ${roleLabel(state, h.side)}: ${h.action === 'PASS' ? '不出' : `${h.action}(${h.label})`}`)
      .join(' | ');

    // Truncate extremely long legal list only in prompt display while keeping all strategic options visible
    const shownActions = legalActions.length <= 75 ? legalActions : [...legalActions.slice(0, 70), ...legalActions.slice(-5)];

    return [
      `你正在参加「像素斗地主」第 ${state.turn + 1} 回合。${roleDesc}。当前倍数：×${state.multiplier}（底分${state.baseBid}，已出炸弹${state.bombCount}个）。`,
      `公开底牌(地主已收入)：${state.bottomCards.map(cardRank).join(' ')}`,
      `各家剩余张数：${countsLine}`,
      `你的手牌(${myHand.length}张，从大到小)：${formatHandSummary(myHand)}`,
      `当前牌面：${trickDesc}`,
      historyLines ? `近期出牌记录：${historyLines}` : '',
      isLandlord
        ? '地主策略：控节奏、算残牌防炸弹、压制快跑完的农民。'
        : '农民配合：切忌盲目顶死队友！若队友控场且剩牌极少应果断 PASS 放走队友；地主报单/报双时坚决顶大牌或果断炸弹拦截。',
      `合法动作(${legalActions.length}个，用空格分隔点数，不出写 PASS)：\n${shownActions.join(' | ')}`,
      `严格只返回一个 JSON 对象：{"action":"精确复制上面合法动作之一","thought":"30字以内中文算牌与配合思路","taunt":"18字以内中文牌桌喊话"}`,
    ]
      .filter(Boolean)
      .join('\n');
  },

  parseAction(raw: string, legalActions: string[]): string | null {
    if (!raw || legalActions.length === 0) return null;
    const cleaned = raw.trim().replace(/^["'`]+|["'`]+$/g, '').trim();
    const upper = cleaned.toUpperCase().replace(/\s+/g, ' ');

    // 1. Direct exact match
    if (legalActions.includes(upper)) return upper;

    // 2. Bidding phase parsing
    const isBidding = legalActions.every((a) => a.startsWith('BID '));
    if (isBidding) {
      if (/^(PASS|不叫|不要|放弃|过|0|0分|BID\s*0)$/i.test(upper) || /不叫/.test(cleaned)) {
        return legalActions.includes('BID 0') ? 'BID 0' : null;
      }
      const m = /(?:BID\s*|叫\s*)?([0-3])\s*分?/i.exec(upper);
      if (m) {
        const candidate = `BID ${m[1]}`;
        if (legalActions.includes(candidate)) return candidate;
      }
      return null;
    }

    // 3. Pass aliases
    if (/^(PASS|不出|过|要不起|不要|SKIP)$/i.test(upper)) {
      return legalActions.includes('PASS') ? 'PASS' : null;
    }

    // 4. Multiset match against legalActions (order-independent, handles "4 8 8 8", "3334", "王炸", "3S 3H", etc.)
    const parsedRanks = tokenizeRankString(cleaned);
    if (parsedRanks) {
      const targetSig = rankSignature(parsedRanks);
      for (const act of legalActions) {
        if (act === 'PASS') continue;
        const actRanks = act.split(' ') as DdzRank[];
        if (rankSignature(actRanks) === targetSig) return act;
      }
      // Parsed cleanly as card ranks, but that exact card combination is NOT legal — reject instead of downgrading
      return null;
    }

    // 5. Fallback boundary-checked match only for prose responses wrapping a legal action
    const sorted = [...legalActions].sort((a, b) => b.length - a.length);
    for (const act of sorted) {
      if (act === 'PASS') continue;
      if (act.length >= 3) {
        const pattern = new RegExp(`(?<![0-9A-Z])${act.replace(/\s+/g, '\\s+')}(?![0-9A-Z])`);
        if (pattern.test(upper)) return act;
      }
    }
    if (legalActions.includes('PASS') && /(PASS|不出|要不起)/.test(upper)) {
      return 'PASS';
    }

    return null;
  },

  step(state: DoudizhuState, actions: Partial<Record<Side, string>>): StepResult<DoudizhuState> {
    const side = state.activeSide;
    const rawAction = actions[side] ?? '';
    const legal = this.getLegalActions(state, side);
    const chosen = this.parseAction(rawAction, legal) ?? legal[0];
    const events: GameEvent[] = [];

    const next: DoudizhuState = {
      ...state,
      turn: state.turn + 1,
      activeSides: [...state.activeSides],
      bids: { ...state.bids },
      bottomCards: [...state.bottomCards],
      hands: {
        red: [...(state.hands.red ?? [])],
        blue: [...(state.hands.blue ?? [])],
        green: [...(state.hands.green ?? [])],
      },
      handCounts: { ...state.handCounts },
      seatAction: { ...state.seatAction },
      playedCards: [...state.playedCards],
      recentPlays: [...state.recentPlays],
      winnerSides: [...state.winnerSides],
    };

    // === Phase 1: Bidding ===
    if (state.phase === 'bidding') {
      const bidScore = Number(chosen.replace('BID ', '')) || 0;
      next.bids[side] = bidScore;
      const bidLabel = bidScore === 0 ? '不叫' : `叫 ${bidScore} 分`;
      next.seatAction[side] = { kind: 'bid', bid: bidScore, label: bidLabel, turn: next.turn };
      next.recentPlays = [
        ...next.recentPlays.slice(-29),
        { turn: next.turn, side, action: chosen, label: bidLabel },
      ];
      events.push({ type: 'bid', side, payload: { score: bidScore } });

      if (bidScore > next.highestBid) {
        next.highestBid = bidScore;
        next.highestBidder = side;
      }

      const allBid = next.activeSides.every((s) => next.bids[s] !== null && next.bids[s] !== undefined);
      const settledImmediately = bidScore === 3;

      if (settledImmediately || allBid) {
        const landlord = next.highestBidder ?? next.firstBidder;
        const baseBid = next.highestBid > 0 ? next.highestBid : 1;
        next.landlord = landlord;
        next.baseBid = baseBid;
        next.multiplier = baseBid;
        next.bottomRevealed = true;
        next.hands[landlord] = sortHandCards([...(next.hands[landlord] ?? []), ...next.bottomCards]);
        next.handCounts[landlord] = next.hands[landlord]!.length;
        next.phase = 'playing';
        next.activeSide = landlord;
        next.seatAction = { red: null, blue: null, green: null };
        next.lastVfx = 'landlord';
        next.lastHeadline =
          next.highestBid > 0
            ? `${SIDE_CN[landlord]}以 ${baseBid} 分抢得地主！收入底牌 ${next.bottomCards.map(cardRank).join(' ')}`
            : `无人叫分，${SIDE_CN[landlord]}坐庄地主(1分)！底牌 ${next.bottomCards.map(cardRank).join(' ')}`;
        events.push({ type: 'landlord_crowned', side: landlord, payload: { baseBid, bottomCards: next.bottomCards } });
      } else {
        next.activeSide = nextSide(side);
        next.lastVfx = 'bid';
        next.lastHeadline = `${SIDE_CN[side]}${bidLabel}，轮到${SIDE_CN[next.activeSide]}叫分`;
      }

      return { nextState: next, winner: null, events };
    }

    // === Phase 2: Playing ===
    if (chosen === 'PASS') {
      next.seatAction[side] = { kind: 'pass', label: '不出', turn: next.turn };
      next.consecutivePasses += 1;
      next.recentPlays = [
        ...next.recentPlays.slice(-29),
        { turn: next.turn, side, action: 'PASS', label: '不出' },
      ];
      events.push({ type: 'pass', side });

      const upcoming = nextSide(side);
      if (next.consecutivePasses >= 2 || upcoming === next.trickLeader) {
        const leader = next.trickLeader ?? upcoming;
        next.activeSide = leader;
        next.tablePlay = null;
        next.trickLeader = null;
        next.consecutivePasses = 0;
        next.lastVfx = 'pass';
        next.lastHeadline = `${roleLabel(next, side)}不出，${roleLabel(next, leader)}重掌牌权！`;
      } else {
        next.activeSide = upcoming;
        next.lastVfx = 'pass';
        next.lastHeadline = `${roleLabel(next, side)}选择不出`;
      }

      return { nextState: next, winner: null, events };
    }

    const playRanks = chosen.split(' ') as DdzRank[];
    const prevCombo = state.tablePlay ? state.tablePlay.combo : null;
    const combo = resolvePlayCombo(playRanks, prevCombo) ?? evaluateDdzCombo(playRanks)!;
    const consumed = consumeCardsFromHand(next.hands[side] ?? [], playRanks);

    if (!consumed) {
      // Defensive guard: should never happen for validated legalActions
      return { nextState: next, winner: null, events };
    }

    // Clear stale pass bubbles when starting a fresh trick
    if (!state.tablePlay) {
      next.seatAction = { red: null, blue: null, green: null };
    }

    next.hands[side] = consumed.remaining;
    next.handCounts[side] = consumed.remaining.length;
    next.tablePlay = { side, cards: consumed.played, combo, action: chosen };
    next.trickLeader = side;
    next.consecutivePasses = 0;
    next.seatAction[side] = {
      kind: 'play',
      cards: consumed.played,
      combo,
      label: combo.label,
      turn: next.turn,
    };
    next.playedCards.push(...consumed.played);
    next.recentPlays = [
      ...next.recentPlays.slice(-29),
      {
        turn: next.turn,
        side,
        action: chosen,
        label: combo.label,
        comboKind: combo.kind,
        cards: consumed.played,
      },
    ];

    if (side === next.landlord) {
      next.landlordPlayCount += 1;
    } else {
      next.farmerPlayCount += 1;
    }

    if (combo.kind === 'rocket') {
      next.bombCount += 1;
      next.multiplier *= 2;
      next.lastVfx = 'rocket';
      next.lastHeadline = `${roleLabel(next, side)}祭出王炸！！倍数翻倍至 ×${next.multiplier}`;
      events.push({ type: 'rocket', side, payload: { multiplier: next.multiplier } });
    } else if (combo.kind === 'bomb') {
      next.bombCount += 1;
      next.multiplier *= 2;
      next.lastVfx = 'bomb';
      next.lastHeadline = `${roleLabel(next, side)}甩出${combo.label}！倍数翻倍至 ×${next.multiplier}`;
      events.push({ type: 'bomb', side, payload: { multiplier: next.multiplier, combo: combo.label } });
    } else if (
      combo.kind === 'straight' ||
      combo.kind === 'double_straight' ||
      combo.kind === 'airplane' ||
      combo.kind === 'airplane_single' ||
      combo.kind === 'airplane_pair'
    ) {
      next.lastVfx = 'combo';
      next.lastHeadline = `${roleLabel(next, side)}打出${combo.label} [${chosen}]`;
      events.push({ type: 'combo', side, payload: { kind: combo.kind, label: combo.label } });
    } else {
      next.lastVfx = 'play';
      next.lastHeadline = `${roleLabel(next, side)}打出${combo.label} [${chosen}]`;
      events.push({ type: 'play', side, payload: { kind: combo.kind, label: combo.label } });
    }

    // Check victory!
    if (consumed.remaining.length === 0) {
      next.phase = 'finished';
      if (side === next.landlord) {
        if (next.farmerPlayCount === 0) {
          next.isSpring = true;
          next.multiplier *= 2;
          next.lastVfx = 'spring';
        }
        next.winnerSide = side;
        next.winnerSides = [side];
        const reason = next.isSpring
          ? `地主春天完胜！(×${next.multiplier})`
          : `地主率先出完手牌获胜 (×${next.multiplier})`;
        next.lastHeadline = `${roleLabel(next, side)}${next.isSpring ? '达成春天！' : '一举清牌获胜！'}`;
        events.push({ type: 'win', side, payload: { camp: 'landlord', multiplier: next.multiplier, spring: next.isSpring } });
        return {
          nextState: next,
          winner: side,
          winnerSides: [side],
          winReason: reason,
          events,
        };
      } else {
        if (next.landlordPlayCount <= 1) {
          next.isAntiSpring = true;
          next.multiplier *= 2;
          next.lastVfx = 'spring';
        }
        const farmers = next.activeSides.filter((s) => s !== next.landlord);
        next.winnerSide = side;
        next.winnerSides = farmers;
        const reason = next.isAntiSpring
          ? `农民反春大捷！(×${next.multiplier})`
          : `农民阵营联手获胜 (×${next.multiplier})`;
        next.lastHeadline = `${roleLabel(next, side)}清牌！农民联手${next.isAntiSpring ? '反春大捷' : '赢得胜利'}！`;
        events.push({ type: 'win', side, payload: { camp: 'farmers', multiplier: next.multiplier, antiSpring: next.isAntiSpring } });
        return {
          nextState: next,
          winner: side,
          winnerSides: farmers,
          winReason: reason,
          events,
        };
      }
    }

    // Rocket immediately wins the trick — no one can beat it, but standard turn passes once (opponents have only PASS)
    next.activeSide = nextSide(side);
    return { nextState: next, winner: null, events };
  },

  chooseDemoAction(state: DoudizhuState, side: Side): BotDecision<string> {
    const legal = this.getLegalActions(state, side);
    const hand = state.hands[side] ?? [];

    if (state.phase === 'bidding') {
      const strength = evaluateHandStrength(hand);
      let desired = 0;
      if (strength >= 9.5) desired = 3;
      else if (strength >= 7.0) desired = 2;
      else if (strength >= 4.5) desired = 1;

      const target = `BID ${desired}`;
      const action = legal.includes(target) ? target : 'BID 0';
      if (action === 'BID 3') {
        return { action, thought: `牌力评估 ${strength.toFixed(1)}，大牌充足直接叫三分`, taunt: '三分！这把地主我拿定了！' };
      }
      if (action === 'BID 2') {
        return { action, thought: `牌力 ${strength.toFixed(1)} 中上，尝试抢地主`, taunt: '两分试探一下，底牌归我吧！' };
      }
      if (action === 'BID 1') {
        return { action, thought: `牌力 ${strength.toFixed(1)} 尚可，先叫一分看局势`, taunt: '一分，先占个便宜！' };
      }
      return { action, thought: `牌力 ${strength.toFixed(1)} 偏弱，稳健当农民配合`, taunt: '这牌太散了，不叫！' };
    }

    const playable = legal.filter((a) => a !== 'PASS');
    const isLandlord = state.landlord === side;
    const teammate = isLandlord ? null : state.activeSides.find((s) => s !== side && s !== state.landlord) ?? null;
    const enemies = state.activeSides.filter((s) => s !== side && s !== teammate);
    const minEnemyCards = Math.min(...enemies.map((e) => state.handCounts[e] ?? 0));
    const { bombRanks, hasRocket } = countBombsAndRocket(hand);

    // Instant winning move always takes priority
    for (const act of playable) {
      if (act.split(' ').length === hand.length) {
        const c = resolvePlayCombo(act.split(' ') as DdzRank[], state.tablePlay?.combo ?? null);
        return {
          action: act,
          thought: '最后一手直接清牌收割',
          taunt: c?.kind === 'rocket' ? '王炸收官，拜拜了您呐！' : '最后一张都不留，收工！',
        };
      }
    }

    // Leading (free play)
    if (!state.tablePlay) {
      const enemySingleAlert = enemies.some((e) => state.handCounts[e] === 1);
      const scored = playable.map((act) => {
        const vals = actionRankValues(act);
        const combo = evaluateDdzCombo(act.split(' ') as DdzRank[])!;
        let score = 0;

        // Strongly prefer shedding multi-card combos (straights, double straights, airplanes, triples+wing)
        score += combo.cardCount * 14;
        if (combo.kind === 'straight' || combo.kind === 'double_straight' || combo.kind.startsWith('airplane')) {
          score += 26;
        }
        if (combo.kind === 'triple_single' || combo.kind === 'triple_pair') {
          score += 18;
        }
        // Prefer lower main rank to keep high cards as control
        score -= combo.mainRank * 3.2;

        // Avoid leading bombs/rocket unless hand is almost empty
        if (combo.kind === 'bomb') score -= hand.length > 6 ? 120 : 20;
        if (combo.kind === 'rocket') score -= hand.length > 5 ? 160 : 15;

        // Avoid breaking bombs or rocket
        if (combo.kind !== 'bomb' && vals.some((v) => bombRanks.has(v))) score -= 70;
        if (combo.kind !== 'rocket' && hasRocket && (vals.includes(16) || vals.includes(17))) score -= 80;

        // If enemy has 1 card left, avoid leading low singles!
        if (enemySingleAlert && combo.kind === 'single') {
          score += combo.mainRank >= 13 ? 25 : -65;
        }

        return { act, combo, score };
      });
      scored.sort((a, b) => b.score - a.score);
      const best = scored[0];
      const tauntMap: Partial<Record<DdzComboKind, string>> = {
        straight: '顺子走起，拦得住吗？',
        double_straight: '连对开路，节奏拉满！',
        airplane: '飞机起飞，全体起立！',
        airplane_single: '飞机带翅膀，直接起飞！',
        airplane_pair: '双翼飞机压境！',
        triple_single: '三带一顺手清个小牌！',
        triple_pair: '三带一对，舒舒服服！',
      };
      return {
        action: best.act,
        thought: enemySingleAlert
          ? `敌方报单，优先出${best.combo.label}防放走`
          : `先手出${best.combo.label}高效减张并保大牌`,
        taunt: tauntMap[best.combo.kind] ?? `先手来一手${best.combo.label}！`,
      };
    }

    // Following an existing tablePlay
    if (playable.length === 0) {
      return { action: 'PASS', thought: '管不起当前牌型，只能过', taunt: '要不起，过！' };
    }

    const leader = state.tablePlay.side;
    const prevCombo = state.tablePlay.combo;

    // Farmer teamwork: don't blindly crush your own teammate!
    if (teammate && leader === teammate) {
      const mateCards = state.handCounts[teammate] ?? 0;
      if (mateCards <= 4 || prevCombo.mainRank >= 12 || prevCombo.cardCount >= 4) {
        return {
          action: 'PASS',
          thought: `队友${SIDE_CN[teammate]}控场(余${mateCards}张)，果断放行配合`,
          taunt: '队友打得好，我让你过！',
        };
      }
    }

    // Rank candidate beating plays
    const scored = playable.map((act) => {
      const vals = actionRankValues(act);
      const combo = resolvePlayCombo(act.split(' ') as DdzRank[], prevCombo)!;
      let score = 0;

      if (combo.kind === 'rocket') {
        score = minEnemyCards <= 3 || hand.length <= 5 ? 60 : -110;
      } else if (combo.kind === 'bomb') {
        score = minEnemyCards <= 3 || hand.length <= 6 ? 70 - combo.mainRank : -90 - combo.mainRank;
      } else {
        // Prefer smallest winning move that doesn't break bombs/rocket
        score = 100 - combo.mainRank * 4;
        if (vals.some((v) => bombRanks.has(v))) score -= 75;
        if (hasRocket && (vals.includes(16) || vals.includes(17))) score -= 85;
      }
      return { act, combo, score };
    });
    scored.sort((a, b) => b.score - a.score);
    const best = scored[0];

    // If best move requires wasting a bomb/rocket when enemy still has plenty of cards, pass instead
    if (best.score < 0 && legal.includes('PASS')) {
      return {
        action: 'PASS',
        thought: `对手仍有 ${minEnemyCards} 张，保留炸弹/王炸不硬拼`,
        taunt: '先让你一手，好戏在后头！',
      };
    }

    const taunt =
      best.combo.kind === 'rocket'
        ? '王炸！倍数给我翻起来！'
        : best.combo.kind === 'bomb'
          ? `${COMBO_CN.bomb}轰炸，倍数翻倍！`
          : minEnemyCards <= 2
            ? `敌方报警！用${best.combo.label}死死顶住！`
            : `管上！${best.combo.label}接招！`;

    return {
      action: best.act,
      thought: `以最小代价打出${best.combo.label}夺取牌权`,
      taunt,
    };
  },
};
