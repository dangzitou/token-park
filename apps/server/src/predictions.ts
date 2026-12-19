import {
  ALL_SIDES,
  type ArenaSnapshot,
  type MatchPredictionSummary,
  type MatchRecord,
  type PlayerSlot,
  type PredictionOption,
  type Side,
} from '@token-park/shared';
import type { ParkDatabase } from './db.js';

const SEED_POOL_PER_OPTION = 200;
const EARLY_BIRD_BONUS_PCT = 15;

/**
 * Per-game opening betting window (anti-snipe fairness cutoff).
 * Once `snapshot.turn > maxBetTurn`, betting automatically closes (`status = 'closed'`)
 * so spectators cannot wait until a match is nearly decided to place free-money bets.
 */
export function getBetWindowForArena(snapshot: Pick<ArenaSnapshot, 'gameId' | 'tableSize'>): {
  maxBetTurn: number;
  earlyBirdMaxTurn: number;
} {
  switch (snapshot.gameId) {
    case 'gomoku':
      return { maxBetTurn: 10, earlyBirdMaxTurn: 4 };
    case 'xiangqi':
      return { maxBetTurn: 16, earlyBirdMaxTurn: 6 };
    case 'kof':
      return { maxBetTurn: 4, earlyBirdMaxTurn: 2 };
    case 'tank':
      return { maxBetTurn: 5, earlyBirdMaxTurn: 2 };
    case 'doudizhu':
      return { maxBetTurn: 8, earlyBirdMaxTurn: 4 };
    case 'mahjong':
      return { maxBetTurn: 16, earlyBirdMaxTurn: 6 };
    case 'werewolf': {
      const tableSize = Math.max(6, snapshot.tableSize ?? 6);
      return { maxBetTurn: tableSize + 4, earlyBirdMaxTurn: 4 };
    }
    default:
      return { maxBetTurn: 10, earlyBirdMaxTurn: 4 };
  }
}

const SIDE_CN: Record<Side, string> = {
  red: '红方',
  blue: '蓝方',
  green: '绿方',
  yellow: '黄方',
  purple: '紫方',
  orange: '橙方',
  cyan: '青方',
  pink: '粉方',
  teal: '碧方',
  indigo: '靛方',
  lime: '柠方',
  amber: '琥珀',
};

interface RawOptionSpec {
  pick: string;
  label: string;
  sublabel?: string;
  avatar?: PlayerSlot['avatar'];
  accent: PredictionOption['accent'];
}

function getActiveSlots(snapshot: ArenaSnapshot): PlayerSlot[] {
  if (snapshot.slots) {
    const out: PlayerSlot[] = [];
    for (const s of ALL_SIDES) {
      const slot = snapshot.slots[s];
      if (slot) out.push(slot);
    }
    if (out.length > 0) return out;
  }
  const fallback: PlayerSlot[] = [];
  if (snapshot.red) fallback.push(snapshot.red);
  if (snapshot.blue) fallback.push(snapshot.blue);
  if (snapshot.green) fallback.push(snapshot.green);
  return fallback;
}

function buildOptionSpecs(snapshot: ArenaSnapshot): RawOptionSpec[] {
  const slots = getActiveSlots(snapshot);
  const slotBySide = new Map<Side, PlayerSlot>(slots.map((s) => [s.side, s]));

  if (snapshot.gameId === 'werewolf') {
    const tableSize = snapshot.tableSize ?? Math.max(6, slots.length);
    const wolfCount = tableSize >= 12 ? 4 : tableSize >= 9 ? 3 : 2;
    const goodCount = Math.max(1, tableSize - wolfCount);
    return [
      {
        pick: 'good',
        label: '好人阵营胜',
        sublabel: `${goodCount} 名神民（预/女/民）`,
        accent: 'blue',
      },
      {
        pick: 'wolf',
        label: '狼人阵营胜',
        sublabel: `${wolfCount} 名狼人阵营`,
        accent: 'red',
      },
    ];
  }

  if (snapshot.gameId === 'doudizhu') {
    const board = (snapshot.boardState ?? {}) as { landlord?: Side | null };
    const landlordSide = board.landlord ?? null;
    const landlordSlot = landlordSide ? slotBySide.get(landlordSide) : null;
    const farmerNames = landlordSide
      ? slots
          .filter((s) => s.side !== landlordSide)
          .map((s) => s.name)
          .join(' & ')
      : '';
    return [
      {
        pick: 'landlord',
        label: '地主胜',
        sublabel: landlordSlot ? `${landlordSlot.name}（${SIDE_CN[landlordSide!]}）` : '叫分决出地主',
        avatar: landlordSlot?.avatar,
        accent: 'gold',
      },
      {
        pick: 'farmers',
        label: '农民阵营胜',
        sublabel: farmerNames || '双农民联手',
        accent: 'green',
      },
    ];
  }

  if ((snapshot.gameId === 'tank' && slots.length >= 3) || (snapshot.gameId === 'mahjong' && slots.length >= 4)) {
    const accents: PredictionOption['accent'][] = ['red', 'blue', 'green', 'gold'];
    return slots.slice(0, snapshot.gameId === 'mahjong' ? 4 : 3).map((sl, idx) => ({
      pick: sl.side,
      label: sl.name,
      sublabel: `${SIDE_CN[sl.side]} · ${sl.modelLabel}`,
      avatar: sl.avatar,
      accent: accents[idx] ?? 'blue',
    }));
  }

  const red = snapshot.red;
  const blue = snapshot.blue;
  return [
    {
      pick: 'red',
      label: red?.name ?? '红方',
      sublabel: red ? `红方 · ${red.modelLabel}` : '等待入座',
      avatar: red?.avatar,
      accent: 'red',
    },
    {
      pick: 'blue',
      label: blue?.name ?? '蓝方',
      sublabel: blue ? `蓝方 · ${blue.modelLabel}` : '等待入座',
      avatar: blue?.avatar,
      accent: 'blue',
    },
  ];
}

export function resolvePredictionOutcome(
  snapshot: ArenaSnapshot,
  record?: MatchRecord | null,
): { winningPick: string | 'draw'; winningPicks?: string[]; winningLabel: string } {
  const winnerSide = record?.winnerSide ?? snapshot.winner ?? 'draw';
  const winnerSides =
    record?.winnerSides && record.winnerSides.length > 0
      ? record.winnerSides
      : snapshot.winnerSides && snapshot.winnerSides.length > 0
        ? snapshot.winnerSides
        : winnerSide !== 'draw'
          ? [winnerSide]
          : [];

  if (winnerSide === 'draw') {
    return { winningPick: 'draw', winningLabel: '平局（全额退还像素币）' };
  }

  if (snapshot.gameId === 'werewolf') {
    const board = (snapshot.boardState ?? {}) as { winnerCamp?: string | null };
    if (board.winnerCamp === 'wolf') {
      return { winningPick: 'wolf', winningLabel: '狼人阵营胜' };
    }
    if (board.winnerCamp === 'good') {
      return { winningPick: 'good', winningLabel: '好人阵营胜' };
    }
    const reason = record?.winReason ?? snapshot.winReason ?? '';
    if (reason.includes('狼人')) {
      return { winningPick: 'wolf', winningLabel: '狼人阵营胜' };
    }
    return { winningPick: 'good', winningLabel: '好人阵营胜' };
  }

  if (snapshot.gameId === 'doudizhu') {
    const board = (snapshot.boardState ?? {}) as { landlord?: Side | null };
    const landlord = board.landlord ?? null;
    if (landlord && winnerSides.length === 1 && winnerSides[0] === landlord) {
      return { winningPick: 'landlord', winningLabel: '地主胜' };
    }
    if (landlord && !winnerSides.includes(landlord)) {
      return { winningPick: 'farmers', winningLabel: '农民阵营胜' };
    }
    const reason = record?.winReason ?? snapshot.winReason ?? '';
    if (reason.includes('地主')) {
      return { winningPick: 'landlord', winningLabel: '地主胜' };
    }
    return { winningPick: 'farmers', winningLabel: '农民阵营胜' };
  }

  const slots = getActiveSlots(snapshot);
  if (snapshot.gameId === 'mahjong' && winnerSides.length > 1) {
    const labels = winnerSides.map((ws) => {
      const winSlot = slots.find((s) => s.side === ws);
      return winSlot ? winSlot.name : SIDE_CN[ws] ?? ws;
    });
    return {
      winningPick: winnerSides[0]!,
      winningPicks: [...winnerSides],
      winningLabel: `${labels.join(' & ')} 胜`,
    };
  }
  const winSlot = slots.find((s) => s.side === winnerSide);
  return {
    winningPick: winnerSide,
    winningPicks: [winnerSide],
    winningLabel: winSlot ? `${winSlot.name} 胜` : `${SIDE_CN[winnerSide] ?? winnerSide} 胜`,
  };
}

export function buildMatchPredictionSummary(
  snapshot: ArenaSnapshot,
  db: ParkDatabase,
): MatchPredictionSummary {
  const specs = buildOptionSpecs(snapshot);
  const poolMap = snapshot.matchId ? db.getMatchPredictionPool(snapshot.matchId) : new Map();
  const { maxBetTurn, earlyBirdMaxTurn } = getBetWindowForArena(snapshot);

  const status: MatchPredictionSummary['status'] =
    snapshot.phase === 'playing' && snapshot.matchId
      ? snapshot.turn <= maxBetTurn
        ? 'open'
        : 'closed'
      : snapshot.phase === 'settling' && snapshot.matchId
        ? 'settled'
        : 'locked';

  const remainingBetTurns = status === 'open' ? Math.max(0, maxBetTurn - snapshot.turn + 1) : 0;
  const earlyBird = status === 'open' && snapshot.turn <= earlyBirdMaxTurn;
  const earlyBirdBonusPct = earlyBird ? EARLY_BIRD_BONUS_PCT : 0;

  let totalPool = 0;
  let totalBettors = 0;
  const effPools = specs.map((spec) => {
    const entry = poolMap.get(spec.pick) ?? { pool: 0, bettors: 0 };
    totalPool += entry.pool;
    totalBettors += entry.bettors;
    return entry.pool + SEED_POOL_PER_OPTION;
  });
  const totalEff = effPools.reduce((a, b) => a + b, 0);

  const options: PredictionOption[] = specs.map((spec, idx) => {
    const entry = poolMap.get(spec.pick) ?? { pool: 0, bettors: 0 };
    const baseOdds = Math.min(6.0, Math.max(1.15, totalEff / Math.max(1, effPools[idx])));
    const finalOdds = Number((baseOdds * (earlyBird ? 1 + EARLY_BIRD_BONUS_PCT / 100 : 1)).toFixed(2));
    return {
      pick: spec.pick,
      label: spec.label,
      sublabel: spec.sublabel,
      avatar: spec.avatar,
      accent: spec.accent,
      pool: entry.pool,
      bettors: entry.bettors,
      odds: finalOdds,
    };
  });

  const winningPick =
    status === 'settled' ? resolvePredictionOutcome(snapshot, snapshot.lastMatchRecord).winningPick : null;

  return {
    gameId: snapshot.gameId,
    matchId: snapshot.matchId,
    status,
    turn: snapshot.turn,
    maxBetTurn,
    remainingBetTurns,
    earlyBird,
    earlyBirdBonusPct,
    totalPool,
    totalBettors,
    options,
    winningPick,
  };
}
