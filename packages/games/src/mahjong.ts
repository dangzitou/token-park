import type { BotDecision, GameEvent, GamePlugin, Side, StepResult } from '@token-park/shared';

export type MahjongSuit = 'W' | 'T' | 'S' | 'F' | 'J';
export type MahjongNumberSuit = 'W' | 'T' | 'S';
/**
 * Tile encoding:
 * - Characters (万): '1W'..'9W'
 * - Dots (筒): '1T'..'9T'
 * - Bamboos (条): '1S'..'9S'
 * - Winds (风): 'E' (东), 'S' (南), 'W' (西), 'N' (北)
 * - Dragons (箭): 'Z' (中), 'F' (发), 'B' (白)
 */
export type MahjongTile = string;

export type MahjongRegion = 'guobiao' | 'sichuan' | 'guangdong' | 'hangzhou';

export interface MahjongRulesConfig {
  region: MahjongRegion;
  allowChi: boolean;
  withHonors: boolean;
  bloodBattle: boolean;
  dingQue: boolean;
  baibanWildcard: boolean;
}

export interface MahjongRegionPreset {
  id: MahjongRegion;
  name: string;
  shortName: string;
  badge: string;
  description: string;
  rules: MahjongRulesConfig;
}

export const MAHJONG_REGION_PRESETS: Record<MahjongRegion, MahjongRegionPreset> = {
  guobiao: {
    id: 'guobiao',
    name: '国标麻将',
    shortName: '国标',
    badge: '136张 · 经典全牌',
    description: '标准 136 张牌，含东南西北中发白，可吃、碰、杠，支持七对与十三幺。',
    rules: {
      region: 'guobiao',
      allowChi: true,
      withHonors: true,
      bloodBattle: false,
      dingQue: false,
      baibanWildcard: false,
    },
  },
  sichuan: {
    id: 'sichuan',
    name: '四川麻将 · 血战到底',
    shortName: '川麻血战',
    badge: '108张 · 缺一门 · 血战',
    description: '108 张无字牌，开局定缺一门，不可吃牌；一家胡牌后余家继续血战至三家胡或流局。',
    rules: {
      region: 'sichuan',
      allowChi: false,
      withHonors: false,
      bloodBattle: true,
      dingQue: true,
      baibanWildcard: false,
    },
  },
  guangdong: {
    id: 'guangdong',
    name: '广东麻将 · 推倒胡',
    shortName: '广东推倒胡',
    badge: '136张 · 不可吃 · 快胡',
    description: '136 张全牌，不可吃牌只可碰杠，推倒即可胡牌，节奏明快，支持大牌加倍。',
    rules: {
      region: 'guangdong',
      allowChi: false,
      withHonors: true,
      bloodBattle: false,
      dingQue: false,
      baibanWildcard: false,
    },
  },
  hangzhou: {
    id: 'hangzhou',
    name: '杭州麻将 · 白板财神',
    shortName: '杭州财神',
    badge: '136张 · 白板百搭',
    description: '136 张全牌，白板作为财神（百搭牌）可替代任意牌凑胡，可吃、碰、杠。',
    rules: {
      region: 'hangzhou',
      allowChi: true,
      withHonors: true,
      bloodBattle: false,
      dingQue: false,
      baibanWildcard: true,
    },
  },
};

export function normalizeMahjongRules(raw?: unknown): MahjongRulesConfig {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const regionRaw = typeof obj.region === 'string' ? obj.region : 'guobiao';
  const region: MahjongRegion =
    regionRaw === 'sichuan' || regionRaw === 'guangdong' || regionRaw === 'hangzhou' ? regionRaw : 'guobiao';
  const base = MAHJONG_REGION_PRESETS[region].rules;

  const withHonors = typeof obj.withHonors === 'boolean' ? obj.withHonors : base.withHonors;
  const allowChi = typeof obj.allowChi === 'boolean' ? obj.allowChi : base.allowChi;
  const bloodBattle = typeof obj.bloodBattle === 'boolean' ? obj.bloodBattle : base.bloodBattle;
  const dingQue = typeof obj.dingQue === 'boolean' ? obj.dingQue : base.dingQue;
  const baibanWildcard = withHonors
    ? typeof obj.baibanWildcard === 'boolean'
      ? obj.baibanWildcard
      : base.baibanWildcard
    : false;

  return {
    region,
    allowChi,
    withHonors,
    bloodBattle,
    dingQue,
    baibanWildcard,
  };
}

export interface MahjongMeld {
  kind: 'chi' | 'pong' | 'kong' | 'ankong' | 'bugang';
  tiles: MahjongTile[];
  fromSide?: Side;
}

export interface MahjongHuRecord {
  side: Side;
  winType: 'zimo' | 'dianpao';
  fromSide?: Side;
  winningTile: MahjongTile;
  fan: number;
  fanLabels: string[];
  scoreDelta: number;
  turn: number;
}

export interface MahjongPendingClaim {
  side: Side;
  priority: number; // 3 = HU, 2 = PONG/KONG, 1 = CHI
  actions: string[];
}

export interface MahjongHistoryEntry {
  turn: number;
  side: Side;
  action: string;
  label: string;
}

export type MahjongVfxKind = 'none' | 'discard' | 'chi' | 'pong' | 'kong' | 'hu' | 'zimo' | 'draw' | 'que';

export interface MahjongState {
  phase: 'dingque' | 'playing' | 'finished';
  subPhase: 'que' | 'discard' | 'claim' | 'done';
  turn: number;
  rules: MahjongRulesConfig;
  activeSides: Side[];
  dealerSide: Side;
  activeSide: Side;
  seatWinds: Partial<Record<Side, string>>;
  seatNames: Partial<Record<Side, string>>;
  wall: MahjongTile[];
  wallCount: number;
  hands: Partial<Record<Side, MahjongTile[]>>;
  handCounts: Partial<Record<Side, number>>;
  melds: Partial<Record<Side, MahjongMeld[]>>;
  discards: Partial<Record<Side, MahjongTile[]>>;
  missingSuit: Partial<Record<Side, MahjongNumberSuit | null>>;
  wonSides: Side[];
  huRecords: MahjongHuRecord[];
  scores: Partial<Record<Side, number>>;
  lastDrawnTile: MahjongTile | null;
  lastDiscard: { side: Side; tile: MahjongTile; turn: number } | null;
  pendingClaims: MahjongPendingClaim[];
  recentPlays: MahjongHistoryEntry[];
  lastHeadline: string;
  lastVfx: MahjongVfxKind;
  winnerSide: Side | null;
  winnerSides: Side[];
}

const DEFAULT_SIDES: Side[] = ['red', 'blue', 'green', 'yellow'];
const WIND_LABELS = ['东', '南', '西', '北'] as const;

const NUMBER_SUITS: MahjongNumberSuit[] = ['W', 'T', 'S'];
const HONOR_TILES: MahjongTile[] = ['E', 'S', 'W', 'N', 'Z', 'F', 'B'];
const ALL_TILES_136_TYPES: MahjongTile[] = [
  ...['1W', '2W', '3W', '4W', '5W', '6W', '7W', '8W', '9W'],
  ...['1T', '2T', '3T', '4T', '5T', '6T', '7T', '8T', '9T'],
  ...['1S', '2S', '3S', '4S', '5S', '6S', '7S', '8S', '9S'],
  ...HONOR_TILES,
];

const TILE_INDEX = new Map<MahjongTile, number>(ALL_TILES_136_TYPES.map((t, idx) => [t, idx]));

const NUM_CN: Record<string, string> = {
  '1': '一',
  '2': '二',
  '3': '三',
  '4': '四',
  '5': '五',
  '6': '六',
  '7': '七',
  '8': '八',
  '9': '九',
};

const HONOR_CN: Record<string, string> = {
  E: '东风',
  S: '南风',
  W: '西风',
  N: '北风',
  Z: '红中',
  F: '发财',
  B: '白板',
};

export function mahjongTileSuit(tile: MahjongTile): MahjongSuit {
  if (tile.length === 2) {
    const s = tile[1];
    if (s === 'W' || s === 'T' || s === 'S') return s;
  }
  if (tile === 'E' || tile === 'S' || tile === 'W' || tile === 'N') return 'F';
  return 'J';
}

export function mahjongTileRank(tile: MahjongTile): number {
  if (tile.length === 2) return Number(tile[0]);
  return 0;
}

export function mahjongTileLabel(tile: MahjongTile): string {
  if (tile.length === 2) {
    const num = NUM_CN[tile[0]] ?? tile[0];
    const suit = tile[1] === 'W' ? '万' : tile[1] === 'T' ? '筒' : '条';
    return `${num}${suit}`;
  }
  return HONOR_CN[tile] ?? tile;
}

export function sortMahjongTiles(tiles: MahjongTile[]): MahjongTile[] {
  return [...tiles].sort((a, b) => (TILE_INDEX.get(a) ?? 99) - (TILE_INDEX.get(b) ?? 99));
}

function shuffle<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function buildWall(withHonors: boolean): MahjongTile[] {
  const types = withHonors ? ALL_TILES_136_TYPES : ALL_TILES_136_TYPES.slice(0, 27);
  const deck: MahjongTile[] = [];
  for (const t of types) {
    deck.push(t, t, t, t);
  }
  return shuffle(deck);
}

function nextActiveSeat(state: MahjongState, fromSide: Side): Side | null {
  const idx = state.activeSides.indexOf(fromSide);
  if (idx < 0) return null;
  for (let offset = 1; offset <= state.activeSides.length; offset++) {
    const candidate = state.activeSides[(idx + offset) % state.activeSides.length]!;
    if (!state.wonSides.includes(candidate)) return candidate;
  }
  return null;
}

function activeRemainingSides(state: MahjongState): Side[] {
  return state.activeSides.filter((s) => !state.wonSides.includes(s));
}

// ---------- Win / Hand Evaluation ----------

function canFormMelds(counts: number[], wildcards: number): boolean {
  let first = -1;
  for (let i = 0; i < 34; i++) {
    if (counts[i] > 0) {
      first = i;
      break;
    }
  }
  if (first === -1) {
    return wildcards % 3 === 0;
  }

  // 1. Try Triplet using first
  const c = counts[first];
  const needForTriplet = c >= 3 ? 0 : 3 - c;
  if (wildcards >= needForTriplet) {
    const usedFromTile = Math.min(3, c);
    counts[first] -= usedFromTile;
    if (canFormMelds(counts, wildcards - needForTriplet)) {
      counts[first] += usedFromTile;
      return true;
    }
    counts[first] += usedFromTile;
  }

  // 2. Try Sequence if numbered tile (0..26)
  if (first < 27) {
    const suitStart = Math.floor(first / 9) * 9;
    const posInSuit = first - suitStart;
    // Possible sequence start offsets containing `first`:
    // (a) [first, first+1, first+2]
    // (b) [first-1, first, first+1] (requires wildcard for first-1 since first is smallest)
    // (c) [first-2, first-1, first] (requires 2 wildcards since first is smallest)
    const starts: number[] = [];
    if (posInSuit <= 6) starts.push(first);
    if (posInSuit >= 1 && posInSuit <= 7 && wildcards >= 1) starts.push(first - 1);
    if (posInSuit >= 2 && wildcards >= 2) starts.push(first - 2);

    for (const st of starts) {
      let needWild = 0;
      const dec: number[] = [];
      for (let k = 0; k < 3; k++) {
        const idx = st + k;
        if (counts[idx] > 0) {
          counts[idx] -= 1;
          dec.push(idx);
        } else {
          needWild += 1;
        }
      }
      if (needWild <= wildcards) {
        if (canFormMelds(counts, wildcards - needWild)) {
          for (const idx of dec) counts[idx] += 1;
          return true;
        }
      }
      for (const idx of dec) counts[idx] += 1;
    }
  }

  return false;
}

function isStandardHu(hand: MahjongTile[], rules: MahjongRulesConfig): boolean {
  if (hand.length % 3 !== 2) return false;
  const counts = new Array<number>(34).fill(0);
  let wildcards = 0;
  for (const t of hand) {
    if (rules.baibanWildcard && t === 'B') {
      wildcards += 1;
    } else {
      const idx = TILE_INDEX.get(t);
      if (idx === undefined) return false;
      counts[idx] += 1;
    }
  }

  // Try each possible pair index
  for (let i = 0; i < 34; i++) {
    if (counts[i] >= 2) {
      counts[i] -= 2;
      if (canFormMelds(counts, wildcards)) return true;
      counts[i] += 2;
    } else if (counts[i] === 1 && wildcards >= 1) {
      counts[i] -= 1;
      if (canFormMelds(counts, wildcards - 1)) return true;
      counts[i] += 1;
    }
  }
  // Pair formed entirely by 2 wildcards
  if (wildcards >= 2 && canFormMelds(counts, wildcards - 2)) {
    return true;
  }
  return false;
}

function isSevenPairs(hand: MahjongTile[], melds: MahjongMeld[], rules: MahjongRulesConfig): boolean {
  if (melds.length > 0 || hand.length !== 14) return false;
  const counts = new Map<MahjongTile, number>();
  let wildcards = 0;
  for (const t of hand) {
    if (rules.baibanWildcard && t === 'B') {
      wildcards += 1;
    } else {
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
  }
  let odd = 0;
  for (const c of counts.values()) {
    if (c % 2 === 1) odd += 1;
  }
  return odd <= wildcards && (wildcards - odd) % 2 === 0;
}

const THIRTEEN_ORPHANS_SET = ['1W', '9W', '1T', '9T', '1S', '9S', 'E', 'S', 'W', 'N', 'Z', 'F', 'B'];

function isThirteenOrphans(hand: MahjongTile[], melds: MahjongMeld[], rules: MahjongRulesConfig): boolean {
  if (melds.length > 0 || hand.length !== 14 || !rules.withHonors) return false;
  const counts = new Map<MahjongTile, number>();
  let wildcards = 0;
  for (const t of hand) {
    if (rules.baibanWildcard && t === 'B') {
      wildcards += 1;
    } else {
      if (!THIRTEEN_ORPHANS_SET.includes(t)) return false;
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
  }
  let missingTypes = 0;
  let hasPair = false;
  for (const req of THIRTEEN_ORPHANS_SET) {
    const c = counts.get(req) ?? 0;
    if (c === 0) missingTypes += 1;
    if (c >= 2) hasPair = true;
  }
  const needed = missingTypes + (hasPair ? 0 : 1);
  return wildcards >= needed;
}

export function canMahjongHu(
  hand: MahjongTile[],
  melds: MahjongMeld[],
  rules: MahjongRulesConfig,
  missingSuit?: MahjongNumberSuit | null,
): boolean {
  if (rules.dingQue && missingSuit) {
    for (const t of hand) {
      if (mahjongTileSuit(t) === missingSuit) return false;
    }
    for (const m of melds) {
      if (m.tiles.some((t) => mahjongTileSuit(t) === missingSuit)) return false;
    }
  }
  return isThirteenOrphans(hand, melds, rules) || isSevenPairs(hand, melds, rules) || isStandardHu(hand, rules);
}

export function evaluateMahjongWin(
  hand: MahjongTile[],
  melds: MahjongMeld[],
  rules: MahjongRulesConfig,
  winType: 'zimo' | 'dianpao',
): { fan: number; fanLabels: string[] } {
  const fanLabels: string[] = [];
  let fan = 1;

  const allTiles = [...hand, ...melds.flatMap((m) => m.tiles)];
  const nonWildTiles = rules.baibanWildcard ? allTiles.filter((t) => t !== 'B') : allTiles;

  const suits = new Set(nonWildTiles.map((t) => mahjongTileSuit(t)));
  const numSuits = [...suits].filter((s) => s === 'W' || s === 'T' || s === 'S');
  const hasHonors = suits.has('F') || suits.has('J');

  if (isThirteenOrphans(hand, melds, rules)) {
    fan = 16;
    fanLabels.push('十三幺');
  } else if (isSevenPairs(hand, melds, rules)) {
    fan = Math.max(fan, 4);
    fanLabels.push('七对');
  }

  if (numSuits.length === 1 && !hasHonors) {
    fan = Math.max(fan, 4) + (fanLabels.length > 0 ? 4 : 0);
    fanLabels.push('清一色');
  } else if (numSuits.length === 1 && hasHonors) {
    fan = Math.max(fan, 2) + (fanLabels.length > 0 ? 2 : 0);
    fanLabels.push('混一色');
  }

  const allMeldsAreTriplets =
    melds.every((m) => m.kind !== 'chi') &&
    !isSevenPairs(hand, melds, rules) &&
    !isThirteenOrphans(hand, melds, rules) &&
    isAllTripletsHand(hand, rules);
  if (allMeldsAreTriplets) {
    fan += 2;
    fanLabels.push('碰碰胡');
  }

  const kongCount = melds.filter((m) => m.kind === 'kong' || m.kind === 'ankong' || m.kind === 'bugang').length;
  if (kongCount > 0) {
    fan += kongCount;
    fanLabels.push(`带杠×${kongCount}`);
  }

  if (rules.baibanWildcard && hand.includes('B')) {
    fanLabels.push('财神');
  }

  if (melds.length === 0 && winType === 'zimo') {
    fan += 1;
    fanLabels.push('门清自摸');
  } else if (winType === 'zimo') {
    fan += 1;
    fanLabels.push('自摸');
  }

  if (fanLabels.length === 0) {
    fanLabels.push('平胡');
  }

  return { fan: Math.max(1, fan), fanLabels };
}

function isAllTripletsHand(hand: MahjongTile[], rules: MahjongRulesConfig): boolean {
  const counts = new Map<MahjongTile, number>();
  let wildcards = 0;
  for (const t of hand) {
    if (rules.baibanWildcard && t === 'B') wildcards += 1;
    else counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const entries = [...counts.entries()];
  // Try choosing one entry (or wildcards) as the pair
  for (let p = -1; p < entries.length; p++) {
    let need = 0;
    if (p === -1) {
      need += 2;
    } else {
      const cnt = entries[p]![1];
      if (cnt === 1) need += 1;
      else if (cnt === 4) need += 1; // 2 for pair + 2 remaining -> need 1 wild for triplet
    }
    for (let i = 0; i < entries.length; i++) {
      if (i === p) continue;
      const cnt = entries[i]![1];
      const rem = cnt % 3;
      if (rem !== 0) need += 3 - rem;
    }
    if (need <= wildcards && (wildcards - need) % 3 === 0) return true;
  }
  return false;
}

// ---------- Chi / Pong / Kong Helpers ----------

function getChiOptions(hand: MahjongTile[], discardTile: MahjongTile): Array<[MahjongTile, MahjongTile]> {
  const suit = mahjongTileSuit(discardTile);
  if (suit !== 'W' && suit !== 'T' && suit !== 'S') return [];
  const r = mahjongTileRank(discardTile);
  const handSet = new Set(hand);
  const options: Array<[MahjongTile, MahjongTile]> = [];
  const patterns: Array<[number, number]> = [
    [r - 2, r - 1],
    [r - 1, r + 1],
    [r + 1, r + 2],
  ];
  for (const [a, b] of patterns) {
    if (a >= 1 && b <= 9) {
      const t1 = `${a}${suit}`;
      const t2 = `${b}${suit}`;
      if (handSet.has(t1) && handSet.has(t2)) {
        options.push([t1, t2]);
      }
    }
  }
  return options;
}

function countInHand(hand: MahjongTile[], tile: MahjongTile): number {
  let c = 0;
  for (const t of hand) if (t === tile) c++;
  return c;
}

function removeTiles(hand: MahjongTile[], toRemove: MahjongTile[]): MahjongTile[] {
  const next = [...hand];
  for (const t of toRemove) {
    const idx = next.indexOf(t);
    if (idx >= 0) next.splice(idx, 1);
  }
  return sortMahjongTiles(next);
}

function drawTileForSide(state: MahjongState, side: Side): { drawn: MahjongTile | null; exhausted: boolean } {
  if (state.wall.length === 0) {
    return { drawn: null, exhausted: true };
  }
  const drawn = state.wall.shift()!;
  state.wallCount = state.wall.length;
  const hand = state.hands[side] ?? [];
  hand.push(drawn);
  state.hands[side] = sortMahjongTiles(hand);
  state.handCounts[side] = state.hands[side]!.length;
  state.lastDrawnTile = drawn;
  return { drawn, exhausted: false };
}

function buildPendingClaims(state: MahjongState, discarder: Side, tile: MahjongTile): MahjongPendingClaim[] {
  const claims: MahjongPendingClaim[] = [];
  const idx = state.activeSides.indexOf(discarder);
  const nextPlayer = nextActiveSeat(state, discarder);

  for (let offset = 1; offset < state.activeSides.length; offset++) {
    const side = state.activeSides[(idx + offset) % state.activeSides.length]!;
    if (state.wonSides.includes(side)) continue;
    const hand = state.hands[side] ?? [];
    const melds = state.melds[side] ?? [];
    const missing = state.missingSuit[side] ?? null;
    const actions: string[] = [];

    // Can HU on discard?
    const testHand = sortMahjongTiles([...hand, tile]);
    if (canMahjongHu(testHand, melds, state.rules, missing)) {
      actions.push('HU');
    }

    // Can KONG or PONG? (Avoid claiming missing suit in Sichuan dingQue)
    const isMissingTile = state.rules.dingQue && missing && mahjongTileSuit(tile) === missing;
    const cnt = countInHand(hand, tile);
    if (!isMissingTile) {
      if (cnt >= 3 && state.wall.length > 0) {
        actions.push(`KONG ${tile}`);
      }
      if (cnt >= 2) {
        actions.push(`PONG ${tile}`);
      }
    }

    // Can CHI? (Only immediate next active player if allowChi)
    if (state.rules.allowChi && side === nextPlayer && !isMissingTile) {
      const chiOpts = getChiOptions(hand, tile);
      for (const [t1, t2] of chiOpts) {
        if (state.rules.dingQue && missing && (mahjongTileSuit(t1) === missing || mahjongTileSuit(t2) === missing)) {
          continue;
        }
        actions.push(`CHI ${t1} ${t2}`);
      }
    }

    if (actions.length > 0) {
      const priority = actions.includes('HU')
        ? 3
        : actions.some((a) => a.startsWith('PONG') || a.startsWith('KONG'))
          ? 2
          : 1;
      claims.push({ side, priority, actions: [...actions, 'PASS'] });
    }
  }

  // Sort highest priority first (HU -> PONG/KONG -> CHI), preserving seat order on ties
  claims.sort((a, b) => b.priority - a.priority);
  return claims;
}

function finishMatchOnDraw(state: MahjongState, events: GameEvent[]): StepResult<MahjongState> {
  state.phase = 'finished';
  state.subPhase = 'done';
  state.lastVfx = 'draw';
  if (state.rules.bloodBattle && state.wonSides.length > 0) {
    const bestSide = pickBestWinnerByScore(state);
    state.winnerSide = bestSide;
    state.winnerSides = [...state.wonSides];
    state.lastHeadline = `牌墙摸尽，血战结束（${state.wonSides.length} 家胡牌）`;
    events.push({ type: 'mahjong_finish', payload: { reason: 'blood_battle_wall_end', winners: state.wonSides } });
    return {
      nextState: state,
      winner: bestSide,
      winnerSides: [...state.wonSides],
      winReason: state.lastHeadline,
      events,
    };
  }
  state.winnerSide = null;
  state.winnerSides = [];
  state.lastHeadline = '牌墙摸尽，本局流局';
  events.push({ type: 'mahjong_draw', payload: { reason: 'wall_exhausted' } });
  return {
    nextState: state,
    winner: 'draw',
    winReason: state.lastHeadline,
    events,
  };
}

function pickBestWinnerByScore(state: MahjongState): Side {
  let best = state.wonSides[0] ?? state.activeSides[0]!;
  let bestScore = state.scores[best] ?? -Infinity;
  for (const s of state.wonSides) {
    const sc = state.scores[s] ?? 0;
    if (sc > bestScore) {
      bestScore = sc;
      best = s;
    }
  }
  return best;
}

function advanceAfterNoClaims(state: MahjongState, fromSide: Side, events: GameEvent[]): StepResult<MahjongState> {
  const next = nextActiveSeat(state, fromSide);
  if (!next) {
    return finishMatchOnDraw(state, events);
  }
  const { exhausted } = drawTileForSide(state, next);
  if (exhausted) {
    return finishMatchOnDraw(state, events);
  }
  state.activeSide = next;
  state.subPhase = 'discard';
  return {
    nextState: state,
    winner: null,
    events,
  };
}

// ---------- Bot / Heuristic Evaluation ----------

function estimateHandScore(hand: MahjongTile[], rules: MahjongRulesConfig, missingSuit?: MahjongNumberSuit | null): number {
  let score = 0;
  const counts = new Map<MahjongTile, number>();
  for (const t of hand) {
    if (rules.dingQue && missingSuit && mahjongTileSuit(t) === missingSuit) {
      score -= 40;
      continue;
    }
    if (rules.baibanWildcard && t === 'B') {
      score += 35;
      continue;
    }
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }

  for (const [t, c] of counts.entries()) {
    if (c >= 3) score += 26;
    else if (c === 2) score += 12;

    if (t.length === 2) {
      const suit = t[1];
      const r = mahjongTileRank(t);
      if (r >= 3 && r <= 7) score += 3;
      if ((counts.get(`${r + 1}${suit}`) ?? 0) > 0) score += 8;
      if ((counts.get(`${r + 2}${suit}`) ?? 0) > 0) score += 4;
    } else {
      // Single honor is weak
      if (c === 1) score -= 5;
    }
  }
  return score;
}

function pickBestDiscard(state: MahjongState, side: Side, legalActions: string[]): string {
  const discards = legalActions.filter((a) => a.startsWith('DISCARD '));
  if (discards.length === 0) return legalActions[0]!;
  const hand = state.hands[side] ?? [];
  const missing = state.missingSuit[side] ?? null;

  let bestAction = discards[0]!;
  let bestVal = -Infinity;
  for (const act of discards) {
    const tile = act.slice('DISCARD '.length);
    if (state.rules.baibanWildcard && tile === 'B' && discards.length > 1) {
      continue;
    }
    const rem = removeTiles(hand, [tile]);
    const val = estimateHandScore(rem, state.rules, missing);
    if (val > bestVal) {
      bestVal = val;
      bestAction = act;
    }
  }
  return bestAction;
}

// ---------- GamePlugin Implementation ----------

export const mahjongPlugin: GamePlugin<MahjongState, string> = {
  id: 'mahjong',
  name: '像素麻将',
  shortName: '麻将',
  turnMode: 'alternating',
  minPlayers: 4,
  maxPlayers: 4,
  maxTurns: 400,
  turnTimeoutMs: 25000,
  demoStepDelayMs: 650,

  initState(activeSides?: Side[], config?: unknown): MahjongState {
    const sides = (activeSides && activeSides.length >= 4 ? activeSides.slice(0, 4) : DEFAULT_SIDES) as Side[];
    const rules = normalizeMahjongRules(config);
    const wall = buildWall(rules.withHonors);

    const hands: Partial<Record<Side, MahjongTile[]>> = {};
    const handCounts: Partial<Record<Side, number>> = {};
    const melds: Partial<Record<Side, MahjongMeld[]>> = {};
    const discards: Partial<Record<Side, MahjongTile[]>> = {};
    const missingSuit: Partial<Record<Side, MahjongNumberSuit | null>> = {};
    const scores: Partial<Record<Side, number>> = {};
    const seatWinds: Partial<Record<Side, string>> = {};
    const seatNames: Partial<Record<Side, string>> = {};

    sides.forEach((s, i) => {
      const dealt = sortMahjongTiles(wall.splice(0, 13));
      hands[s] = dealt;
      handCounts[s] = dealt.length;
      melds[s] = [];
      discards[s] = [];
      missingSuit[s] = null;
      scores[s] = 0;
      seatWinds[s] = WIND_LABELS[i] ?? '东';
      seatNames[s] = `${WIND_LABELS[i] ?? '东'}家`;
    });

    const dealer = sides[0]!;
    let lastDrawnTile: MahjongTile | null = null;
    if (!rules.dingQue) {
      const firstTile = wall.shift()!;
      hands[dealer] = sortMahjongTiles([...(hands[dealer] ?? []), firstTile]);
      handCounts[dealer] = hands[dealer]!.length;
      lastDrawnTile = firstTile;
    }

    const preset = MAHJONG_REGION_PRESETS[rules.region];
    return {
      phase: rules.dingQue ? 'dingque' : 'playing',
      subPhase: rules.dingQue ? 'que' : 'discard',
      turn: 0,
      rules,
      activeSides: sides,
      dealerSide: dealer,
      activeSide: dealer,
      seatWinds,
      seatNames,
      wall,
      wallCount: wall.length,
      hands,
      handCounts,
      melds,
      discards,
      missingSuit,
      wonSides: [],
      huRecords: [],
      scores,
      lastDrawnTile,
      lastDiscard: null,
      pendingClaims: [],
      recentPlays: [],
      lastHeadline: `${preset.name}开局 · ${preset.badge}`,
      lastVfx: 'none',
      winnerSide: null,
      winnerSides: [],
    };
  },

  getActiveSide(state: MahjongState): Side {
    return state.activeSide;
  },

  getLegalActions(state: MahjongState, side: Side): string[] {
    if (state.phase === 'finished') return [];
    if (state.activeSide !== side) return [];

    if (state.phase === 'dingque') {
      return ['QUE W', 'QUE T', 'QUE S'];
    }

    if (state.subPhase === 'claim') {
      const claim = state.pendingClaims[0];
      if (!claim || claim.side !== side) return [];
      return [...claim.actions];
    }

    // subPhase === 'discard'
    const hand = state.hands[side] ?? [];
    const melds = state.melds[side] ?? [];
    const missing = state.missingSuit[side] ?? null;
    const actions: string[] = [];

    if (canMahjongHu(hand, melds, state.rules, missing)) {
      actions.push('HU');
    }

    // Concealed Kong (暗杠): 4 identical tiles in hand
    const counts = new Map<MahjongTile, number>();
    for (const t of hand) counts.set(t, (counts.get(t) ?? 0) + 1);
    if (state.wall.length > 0) {
      for (const [t, c] of counts.entries()) {
        if (c === 4 && !(state.rules.dingQue && missing && mahjongTileSuit(t) === missing)) {
          actions.push(`KONG ${t}`);
        }
      }
      // Add Kong (补杠): existing Pong meld + 1 matching tile in hand
      for (const m of melds) {
        if (m.kind === 'pong' && (counts.get(m.tiles[0]!) ?? 0) >= 1) {
          actions.push(`KONG ${m.tiles[0]!}`);
        }
      }
    }

    // Discards: if dingQue and player holds missingSuit tiles, must discard missingSuit first
    const uniqueTiles = [...counts.keys()];
    const missingTiles =
      state.rules.dingQue && missing
        ? uniqueTiles.filter((t) => mahjongTileSuit(t) === missing)
        : [];
    const discardCandidates = missingTiles.length > 0 ? missingTiles : uniqueTiles;
    for (const t of sortMahjongTiles(discardCandidates)) {
      actions.push(`DISCARD ${t}`);
    }

    return actions;
  },

  serializeForLLM(state: MahjongState, side: Side, legalActions: string[]): string {
    const preset = MAHJONG_REGION_PRESETS[state.rules.region];
    const hand = state.hands[side] ?? [];
    const handStr = hand.map((t) => `${t}(${mahjongTileLabel(t)})`).join(' ');
    const myMelds = (state.melds[side] ?? []).map((m) => `${m.kind.toUpperCase()}[${m.tiles.join(' ')}]`).join(', ') || '无';
    const myQue = state.missingSuit[side] ? `缺${state.missingSuit[side] === 'W' ? '万' : state.missingSuit[side] === 'T' ? '筒' : '条'}` : '无';

    const oppSummary = state.activeSides
      .filter((s) => s !== side)
      .map((s) => {
        const name = state.seatNames[s] ?? s;
        const cnt = state.handCounts[s] ?? 0;
        const mStr = (state.melds[s] ?? []).map((m) => `${m.kind}[${m.tiles.join(',')}]`).join(' ') || '无副露';
        const dStr = (state.discards[s] ?? []).slice(-6).join(' ') || '无';
        const wonTag = state.wonSides.includes(s) ? ' [已胡]' : '';
        return `  - ${name}(${s})${wonTag}: 手牌${cnt}张 | 副露:${mStr} | 近期弃牌:${dStr}`;
      })
      .join('\n');

    const lastDisc = state.lastDiscard
      ? `${state.seatNames[state.lastDiscard.side] ?? state.lastDiscard.side} 打出 ${state.lastDiscard.tile}(${mahjongTileLabel(state.lastDiscard.tile)})`
      : '无';

    return [
      `【${preset.name}】(${preset.badge}) | 第 ${state.turn} 步 | 牌墙余 ${state.wallCount} 张`,
      `你的座位: ${state.seatNames[side] ?? side} (${state.seatWinds[side] ?? '东'}风) | 定缺: ${myQue} | 当前分: ${state.scores[side] ?? 0}`,
      `你的手牌(${hand.length}张): ${handStr}`,
      `你的副露: ${myMelds}`,
      `最近弃牌: ${lastDisc}`,
      `其他玩家:\n${oppSummary}`,
      `可选合法动作: ${legalActions.join(' | ')}`,
      `请只输出一个合法动作字符串（如 "DISCARD 5W"、"HU"、"PONG 3T"、"CHI 2W 3W"、"PASS" 或 "QUE S"）。`,
    ].join('\n');
  },

  sanitizeStateForPlayer(state: MahjongState, side: Side): MahjongState {
    const sanitizedHands: Partial<Record<Side, MahjongTile[]>> = {};
    for (const s of state.activeSides) {
      sanitizedHands[s] = s === side ? [...(state.hands[s] ?? [])] : [];
    }
    return {
      ...state,
      wall: [],
      hands: sanitizedHands,
      lastDrawnTile: state.activeSide === side ? state.lastDrawnTile : null,
    };
  },

  parseAction(raw: string, legalActions: string[]): string | null {
    const trimmed = raw.trim().toUpperCase().replace(/\s+/g, ' ');
    if (legalActions.includes(trimmed)) return trimmed;

    // Allow bare tile name for DISCARD (e.g. "5W" -> "DISCARD 5W")
    if (legalActions.includes(`DISCARD ${trimmed}`)) {
      return `DISCARD ${trimmed}`;
    }
    // Allow Chinese aliases
    if (trimmed === '胡' || trimmed === '和' || trimmed === '自摸') {
      if (legalActions.includes('HU')) return 'HU';
    }
    if (trimmed === '过' || trimmed === '放弃' || trimmed === '不碰' || trimmed === '不吃') {
      if (legalActions.includes('PASS')) return 'PASS';
    }
    // Allow "碰 5W" or "杠 5W"
    const pongMatch = /^(?:碰|PONG)\s+([1-9][WTS]|[ESWNZFB])$/i.exec(trimmed);
    if (pongMatch) {
      const cand = `PONG ${pongMatch[1]!.toUpperCase()}`;
      if (legalActions.includes(cand)) return cand;
    }
    const kongMatch = /^(?:杠|KONG)\s+([1-9][WTS]|[ESWNZFB])$/i.exec(trimmed);
    if (kongMatch) {
      const cand = `KONG ${kongMatch[1]!.toUpperCase()}`;
      if (legalActions.includes(cand)) return cand;
    }
    // Allow "定缺 万/筒/条"
    if (trimmed === '缺万' || trimmed === '万') {
      if (legalActions.includes('QUE W')) return 'QUE W';
    }
    if (trimmed === '缺筒' || trimmed === '筒') {
      if (legalActions.includes('QUE T')) return 'QUE T';
    }
    if (trimmed === '缺条' || trimmed === '条') {
      if (legalActions.includes('QUE S')) return 'QUE S';
    }
    return null;
  },

  step(
    state: MahjongState,
    actions: Partial<Record<Side, string>>,
  ): StepResult<MahjongState> {
    const next = structuredClone(state);
    const side = next.activeSide;
    const rawAction = actions[side];
    const legal = this.getLegalActions(next, side);
    const action = rawAction ? this.parseAction(rawAction, legal) : null;
    const events: GameEvent[] = [];

    if (!action) {
      return { nextState: next, winner: null, events };
    }

    next.turn += 1;
    const seatName = next.seatNames[side] ?? side;

    // 1. Dingque phase (Sichuan)
    if (next.phase === 'dingque' && action.startsWith('QUE ')) {
      const suit = action.slice(4) as MahjongNumberSuit;
      next.missingSuit[side] = suit;
      const suitCn = suit === 'W' ? '万' : suit === 'T' ? '筒' : '条';
      next.lastVfx = 'que';
      next.lastHeadline = `${seatName} 定缺「${suitCn}」`;
      next.recentPlays = [...next.recentPlays.slice(-13), { turn: next.turn, side, action, label: `定缺 ${suitCn}` }];
      events.push({ type: 'mahjong_que', side, payload: { suit } });

      const allChosen = next.activeSides.every((s) => Boolean(next.missingSuit[s]));
      if (allChosen) {
        next.phase = 'playing';
        next.subPhase = 'discard';
        next.activeSide = next.dealerSide;
        drawTileForSide(next, next.dealerSide);
        next.lastHeadline = `全员定缺完成，${next.seatNames[next.dealerSide] ?? next.dealerSide} 摸牌开打`;
      } else {
        const idx = next.activeSides.indexOf(side);
        next.activeSide = next.activeSides[(idx + 1) % next.activeSides.length]!;
      }
      return { nextState: next, winner: null, events };
    }

    // 2. Claim phase
    if (next.subPhase === 'claim') {
      const claim = next.pendingClaims[0];
      const discard = next.lastDiscard;
      if (!claim || claim.side !== side || !discard) {
        return { nextState: next, winner: null, events };
      }

      if (action === 'PASS') {
        next.pendingClaims.shift();
        next.recentPlays = [...next.recentPlays.slice(-13), { turn: next.turn, side, action, label: '过' }];
        if (next.pendingClaims.length > 0) {
          next.activeSide = next.pendingClaims[0]!.side;
          return { nextState: next, winner: null, events };
        }
        return advanceAfterNoClaims(next, discard.side, events);
      }

      if (action === 'HU') {
        const hand = sortMahjongTiles([...(next.hands[side] ?? []), discard.tile]);
        next.hands[side] = hand;
        next.handCounts[side] = hand.length;
        const melds = next.melds[side] ?? [];
        const { fan, fanLabels } = evaluateMahjongWin(hand, melds, next.rules, 'dianpao');
        const scoreDelta = fan * 2;
        next.scores[side] = (next.scores[side] ?? 0) + scoreDelta;
        next.scores[discard.side] = (next.scores[discard.side] ?? 0) - scoreDelta;

        // Remove claimed tile from discarder's discard pile
        const discPile = next.discards[discard.side] ?? [];
        if (discPile.length > 0 && discPile[discPile.length - 1] === discard.tile) {
          discPile.pop();
        }

        next.wonSides.push(side);
        next.huRecords.push({
          side,
          winType: 'dianpao',
          fromSide: discard.side,
          winningTile: discard.tile,
          fan,
          fanLabels,
          scoreDelta,
          turn: next.turn,
        });
        next.lastVfx = 'hu';
        next.lastHeadline = `${seatName} 胡牌！（${fanLabels.join(' · ')} ${fan}番，点炮：${next.seatNames[discard.side] ?? discard.side}）`;
        next.recentPlays = [
          ...next.recentPlays.slice(-13),
          { turn: next.turn, side, action, label: `胡 ${mahjongTileLabel(discard.tile)} (${fan}番)` },
        ];
        events.push({ type: 'mahjong_hu', side, payload: { winType: 'dianpao', tile: discard.tile, fan, fanLabels } });

        // Blood battle: continue if < 3 winners and >= 2 remaining players
        if (next.rules.bloodBattle && next.wonSides.length < 3 && activeRemainingSides(next).length >= 2) {
          next.pendingClaims = next.pendingClaims.filter((c) => c.side !== side && c.priority === 3);
          if (next.pendingClaims.length > 0) {
            next.activeSide = next.pendingClaims[0]!.side;
            return { nextState: next, winner: null, events };
          }
          return advanceAfterNoClaims(next, discard.side, events);
        }

        next.phase = 'finished';
        next.subPhase = 'done';
        const bestWinner = next.rules.bloodBattle ? pickBestWinnerByScore(next) : side;
        next.winnerSide = bestWinner;
        next.winnerSides = [...next.wonSides];
        return {
          nextState: next,
          winner: bestWinner,
          winnerSides: [...next.wonSides],
          winReason: next.lastHeadline,
          events,
        };
      }

      if (action.startsWith('KONG ')) {
        const tile = action.slice(5);
        next.hands[side] = removeTiles(next.hands[side] ?? [], [tile, tile, tile]);
        next.handCounts[side] = next.hands[side]!.length;
        next.melds[side] = [
          ...(next.melds[side] ?? []),
          { kind: 'kong', tiles: [tile, tile, tile, tile], fromSide: discard.side },
        ];
        const discPile = next.discards[discard.side] ?? [];
        if (discPile.length > 0 && discPile[discPile.length - 1] === tile) discPile.pop();
        next.pendingClaims = [];
        next.lastDiscard = null;
        next.lastVfx = 'kong';
        next.lastHeadline = `${seatName} 明杠 ${mahjongTileLabel(tile)}`;
        next.recentPlays = [...next.recentPlays.slice(-13), { turn: next.turn, side, action, label: `明杠 ${mahjongTileLabel(tile)}` }];
        events.push({ type: 'mahjong_kong', side, payload: { tile, kind: 'kong' } });

        const { exhausted } = drawTileForSide(next, side);
        if (exhausted) return finishMatchOnDraw(next, events);
        next.activeSide = side;
        next.subPhase = 'discard';
        return { nextState: next, winner: null, events };
      }

      if (action.startsWith('PONG ')) {
        const tile = action.slice(5);
        next.hands[side] = removeTiles(next.hands[side] ?? [], [tile, tile]);
        next.handCounts[side] = next.hands[side]!.length;
        next.melds[side] = [
          ...(next.melds[side] ?? []),
          { kind: 'pong', tiles: [tile, tile, tile], fromSide: discard.side },
        ];
        const discPile = next.discards[discard.side] ?? [];
        if (discPile.length > 0 && discPile[discPile.length - 1] === tile) discPile.pop();
        next.pendingClaims = [];
        next.lastDiscard = null;
        next.lastDrawnTile = null;
        next.lastVfx = 'pong';
        next.lastHeadline = `${seatName} 碰 ${mahjongTileLabel(tile)}`;
        next.recentPlays = [...next.recentPlays.slice(-13), { turn: next.turn, side, action, label: `碰 ${mahjongTileLabel(tile)}` }];
        events.push({ type: 'mahjong_pong', side, payload: { tile } });

        next.activeSide = side;
        next.subPhase = 'discard';
        return { nextState: next, winner: null, events };
      }

      if (action.startsWith('CHI ')) {
        const parts = action.split(' ');
        const t1 = parts[1]!;
        const t2 = parts[2]!;
        next.hands[side] = removeTiles(next.hands[side] ?? [], [t1, t2]);
        next.handCounts[side] = next.hands[side]!.length;
        const meldTiles = sortMahjongTiles([t1, discard.tile, t2]);
        next.melds[side] = [
          ...(next.melds[side] ?? []),
          { kind: 'chi', tiles: meldTiles, fromSide: discard.side },
        ];
        const discPile = next.discards[discard.side] ?? [];
        if (discPile.length > 0 && discPile[discPile.length - 1] === discard.tile) discPile.pop();
        next.pendingClaims = [];
        next.lastDiscard = null;
        next.lastDrawnTile = null;
        next.lastVfx = 'chi';
        next.lastHeadline = `${seatName} 吃 ${mahjongTileLabel(discard.tile)}`;
        next.recentPlays = [...next.recentPlays.slice(-13), { turn: next.turn, side, action, label: `吃 ${mahjongTileLabel(discard.tile)}` }];
        events.push({ type: 'mahjong_chi', side, payload: { tile: discard.tile, meldTiles } });

        next.activeSide = side;
        next.subPhase = 'discard';
        return { nextState: next, winner: null, events };
      }
    }

    // 3. Discard phase
    if (action === 'HU') {
      const hand = next.hands[side] ?? [];
      const melds = next.melds[side] ?? [];
      const { fan, fanLabels } = evaluateMahjongWin(hand, melds, next.rules, 'zimo');
      const others = activeRemainingSides(next).filter((s) => s !== side);
      const perPay = fan;
      const totalGain = perPay * Math.max(1, others.length);
      next.scores[side] = (next.scores[side] ?? 0) + totalGain;
      for (const o of others) {
        next.scores[o] = (next.scores[o] ?? 0) - perPay;
      }

      const winTile = next.lastDrawnTile ?? hand[hand.length - 1] ?? '1W';
      next.wonSides.push(side);
      next.huRecords.push({
        side,
        winType: 'zimo',
        winningTile: winTile,
        fan,
        fanLabels,
        scoreDelta: totalGain,
        turn: next.turn,
      });
      next.lastVfx = 'zimo';
      next.lastHeadline = `${seatName} 自摸胡牌！（${fanLabels.join(' · ')} ${fan}番）`;
      next.recentPlays = [
        ...next.recentPlays.slice(-13),
        { turn: next.turn, side, action, label: `自摸 ${mahjongTileLabel(winTile)} (${fan}番)` },
      ];
      events.push({ type: 'mahjong_zimo', side, payload: { tile: winTile, fan, fanLabels } });

      if (next.rules.bloodBattle && next.wonSides.length < 3 && activeRemainingSides(next).length >= 2) {
        return advanceAfterNoClaims(next, side, events);
      }

      next.phase = 'finished';
      next.subPhase = 'done';
      const bestWinner = next.rules.bloodBattle ? pickBestWinnerByScore(next) : side;
      next.winnerSide = bestWinner;
      next.winnerSides = [...next.wonSides];
      return {
        nextState: next,
        winner: bestWinner,
        winnerSides: [...next.wonSides],
        winReason: next.lastHeadline,
        events,
      };
    }

    if (action.startsWith('KONG ')) {
      const tile = action.slice(5);
      const hand = next.hands[side] ?? [];
      const melds = next.melds[side] ?? [];
      const pongMeld = melds.find((m) => m.kind === 'pong' && m.tiles[0] === tile);
      if (pongMeld) {
        next.hands[side] = removeTiles(hand, [tile]);
        pongMeld.kind = 'bugang';
        pongMeld.tiles = [tile, tile, tile, tile];
      } else {
        next.hands[side] = removeTiles(hand, [tile, tile, tile, tile]);
        melds.push({ kind: 'ankong', tiles: [tile, tile, tile, tile] });
      }
      next.handCounts[side] = next.hands[side]!.length;
      next.lastVfx = 'kong';
      next.lastHeadline = `${seatName} ${pongMeld ? '补杠' : '暗杠'} ${mahjongTileLabel(tile)}`;
      next.recentPlays = [
        ...next.recentPlays.slice(-13),
        { turn: next.turn, side, action, label: `${pongMeld ? '补杠' : '暗杠'} ${mahjongTileLabel(tile)}` },
      ];
      events.push({ type: 'mahjong_kong', side, payload: { tile, kind: pongMeld ? 'bugang' : 'ankong' } });

      const { exhausted } = drawTileForSide(next, side);
      if (exhausted) return finishMatchOnDraw(next, events);
      next.activeSide = side;
      next.subPhase = 'discard';
      return { nextState: next, winner: null, events };
    }

    if (action.startsWith('DISCARD ')) {
      const tile = action.slice(8);
      next.hands[side] = removeTiles(next.hands[side] ?? [], [tile]);
      next.handCounts[side] = next.hands[side]!.length;
      next.discards[side] = [...(next.discards[side] ?? []), tile];
      next.lastDrawnTile = null;
      next.lastDiscard = { side, tile, turn: next.turn };
      next.lastVfx = 'discard';
      next.lastHeadline = `${seatName} 打出 ${mahjongTileLabel(tile)}`;
      next.recentPlays = [...next.recentPlays.slice(-13), { turn: next.turn, side, action, label: `出 ${mahjongTileLabel(tile)}` }];
      events.push({ type: 'mahjong_discard', side, payload: { tile } });

      const claims = buildPendingClaims(next, side, tile);
      if (claims.length > 0) {
        next.pendingClaims = claims;
        next.subPhase = 'claim';
        next.activeSide = claims[0]!.side;
        return { nextState: next, winner: null, events };
      }
      return advanceAfterNoClaims(next, side, events);
    }

    return { nextState: next, winner: null, events };
  },

  chooseDemoAction(state: MahjongState, side: Side): BotDecision<string> {
    const legal = this.getLegalActions(state, side);
    if (legal.length === 0) {
      return { action: 'PASS', thought: '等待其他玩家行动', taunt: '' };
    }

    if (state.phase === 'dingque') {
      const hand = state.hands[side] ?? [];
      const counts: Record<MahjongNumberSuit, number> = { W: 0, T: 0, S: 0 };
      for (const t of hand) {
        const s = mahjongTileSuit(t);
        if (s === 'W' || s === 'T' || s === 'S') counts[s] += 1;
      }
      const bestSuit = NUMBER_SUITS.reduce((best, cur) => (counts[cur] < counts[best] ? cur : best), 'W' as MahjongNumberSuit);
      const cn = bestSuit === 'W' ? '万' : bestSuit === 'T' ? '筒' : '条';
      return {
        action: `QUE ${bestSuit}`,
        thought: `统计手牌万${counts.W}/筒${counts.T}/条${counts.S}，定缺${cn}门最划算。`,
        taunt: `定缺${cn}！`,
      };
    }

    if (legal.includes('HU')) {
      return {
        action: 'HU',
        thought: '听牌已成，直接胡牌！',
        taunt: '胡了！承让承让～',
      };
    }

    const kongAct = legal.find((a) => a.startsWith('KONG '));
    if (kongAct) {
      const tile = kongAct.slice(5);
      return {
        action: kongAct,
        thought: `手里有杠牌机会，果断杠 ${mahjongTileLabel(tile)} 摸一张。`,
        taunt: `杠！${mahjongTileLabel(tile)}`,
      };
    }

    if (state.subPhase === 'claim') {
      const pongAct = legal.find((a) => a.startsWith('PONG '));
      if (pongAct) {
        const tile = pongAct.slice(5);
        const hand = state.hands[side] ?? [];
        const before = estimateHandScore(hand, state.rules, state.missingSuit[side]);
        const after = estimateHandScore(removeTiles(hand, [tile, tile]), state.rules, state.missingSuit[side]) + 22;
        if (after >= before) {
          return {
            action: pongAct,
            thought: `碰 ${mahjongTileLabel(tile)} 可加速成型。`,
            taunt: `碰！${mahjongTileLabel(tile)}`,
          };
        }
      }
      const chiAct = legal.find((a) => a.startsWith('CHI '));
      if (chiAct && state.wallCount < 60) {
        return {
          action: chiAct,
          thought: `中后盘抓紧吃牌加速听牌。`,
          taunt: `吃！`,
        };
      }
      return {
        action: 'PASS',
        thought: '暂不鸣牌，保持门清或等待更好进张。',
        taunt: '',
      };
    }

    const bestDiscard = pickBestDiscard(state, side, legal);
    const tile = bestDiscard.slice('DISCARD '.length);
    return {
      action: bestDiscard,
      thought: `评估手牌搭子与进张效率，打出 ${mahjongTileLabel(tile)}。`,
      taunt: '',
    };
  },
};
