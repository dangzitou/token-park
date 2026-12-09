import type {
  BotDecision,
  GameEvent,
  GamePlugin,
  Side,
  StepActionMeta,
  StepResult,
} from '@token-park/shared';

export type WerewolfRole = 'werewolf' | 'seer' | 'witch' | 'villager';
export type PublicRoleView = WerewolfRole | 'unknown';
export type WerewolfCamp = 'good' | 'wolf';

export type WerewolfPhase =
  | 'night_wolf'
  | 'night_seer'
  | 'night_witch'
  | 'last_words'
  | 'day_speech'
  | 'day_vote'
  | 'finished';

export type DeathCause = 'wolf' | 'poison' | 'vote';

export interface DeathRecord {
  day: number;
  cause: DeathCause;
}

export interface SeerCheckRecord {
  day: number;
  target: Side;
  targetNum: number;
  result: 'good' | 'wolf';
}

export interface WolfChatEntry {
  day: number;
  senderSide: Side;
  senderNum: number;
  senderName: string;
  targetNum: number;
  text: string;
}

export interface NightActionLogEntry {
  day: number;
  actorSide: Side;
  actorNum: number;
  role: WerewolfRole;
  action: string;
  summary: string;
}

export interface PublicLogEntry {
  id: number;
  day: number;
  phase: WerewolfPhase;
  kind: 'system' | 'speech' | 'last_words' | 'vote';
  speakerSide?: Side;
  speakerNum?: number;
  speakerName?: string;
  text: string;
}

export interface VoteRoundRecord {
  day: number;
  votes: Partial<Record<Side, Side | 'ABSTAIN'>>;
  tally: Partial<Record<Side, number>>;
  exiled: Side | null;
  tied: boolean;
}

export interface WerewolfState {
  activeSides: Side[];
  day: number;
  turn: number;
  phase: WerewolfPhase;
  activeSide: Side;
  pendingQueue: Side[];
  lastWordsSource: 'night' | 'vote' | null;
  roles: Record<Side, PublicRoleView>;
  alive: Record<Side, boolean>;
  deathInfo: Partial<Record<Side, DeathRecord>>;
  /** Seat display names learned from StepActionMeta */
  seatNames: Partial<Record<Side, string>>;
  /** Night working state (sanitized for non-authorized active players) */
  wolfVotes: Partial<Record<Side, Side>>;
  wolfChat: WolfChatEntry[];
  pendingWolfTarget: Side | null;
  pendingPoisonTarget: Side | null;
  witchAntidote: boolean | null;
  witchPoison: boolean | null;
  savedTonight: boolean;
  seerChecks: SeerCheckRecord[];
  nightActionLog: NightActionLogEntry[];
  /** Public day state */
  nightDeaths: Side[];
  dayVotes: Partial<Record<Side, Side | 'ABSTAIN'>>;
  voteHistory: VoteRoundRecord[];
  publicLog: PublicLogEntry[];
  lastHeadline: string;
  winnerCamp: WerewolfCamp | null;
  winnerSides: Side[];
}

export const WEREWOLF_SIDES: Side[] = ['red', 'blue', 'green', 'yellow', 'purple', 'orange'];

export const SEAT_NUM: Record<Side, number> = {
  red: 1,
  blue: 2,
  green: 3,
  yellow: 4,
  purple: 5,
  orange: 6,
};

export const NUM_TO_SIDE: Record<number, Side> = {
  1: 'red',
  2: 'blue',
  3: 'green',
  4: 'yellow',
  5: 'purple',
  6: 'orange',
};

export const ROLE_LABEL_CN: Record<PublicRoleView, string> = {
  werewolf: '狼人',
  seer: '预言家',
  witch: '女巫',
  villager: '村民',
  unknown: '未知',
};

const PHASE_LABEL_CN: Record<WerewolfPhase, string> = {
  night_wolf: '狼人密谋',
  night_seer: '预言家查验',
  night_witch: '女巫用药',
  last_words: '遗言阶段',
  day_speech: '白天发言',
  day_vote: '公投放逐',
  finished: '对局结束',
};

const DEATH_CAUSE_CN: Record<DeathCause, string> = {
  wolf: '夜倒',
  poison: '毒杀',
  vote: '公投出局',
};

const BASE_ROLES: WerewolfRole[] = [
  'werewolf',
  'werewolf',
  'seer',
  'witch',
  'villager',
  'villager',
];

function shuffleRoles(): WerewolfRole[] {
  const arr = [...BASE_ROLES];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function seatTag(side: Side, seatNames?: Partial<Record<Side, string>>): string {
  const num = SEAT_NUM[side];
  const name = seatNames?.[side];
  return name ? `${num}号(${name})` : `${num}号`;
}

function getAliveSides(state: WerewolfState): Side[] {
  return state.activeSides.filter((s) => state.alive[s]);
}

function getAliveByRole(state: WerewolfState, role: WerewolfRole): Side[] {
  return state.activeSides.filter((s) => state.alive[s] && state.roles[s] === role);
}

function getSidesByCamp(state: WerewolfState, camp: WerewolfCamp): Side[] {
  return state.activeSides.filter((s) =>
    camp === 'wolf' ? state.roles[s] === 'werewolf' : state.roles[s] !== 'werewolf',
  );
}

function checkWinner(state: WerewolfState): {
  camp: WerewolfCamp;
  winnerSides: Side[];
  reason: string;
} | null {
  const aliveWolves = state.activeSides.filter((s) => state.alive[s] && state.roles[s] === 'werewolf');
  const aliveGood = state.activeSides.filter((s) => state.alive[s] && state.roles[s] !== 'werewolf');

  if (aliveWolves.length === 0) {
    return {
      camp: 'good',
      winnerSides: getSidesByCamp(state, 'good'),
      reason: '所有狼人已被放逐或消灭，好人阵营获胜！',
    };
  }
  if (aliveWolves.length >= aliveGood.length) {
    return {
      camp: 'wolf',
      winnerSides: getSidesByCamp(state, 'wolf'),
      reason: `存活狼人(${aliveWolves.length})≥存活好人(${aliveGood.length})形成控场，狼人阵营获胜！`,
    };
  }
  return null;
}

function buildSpeechOrder(state: WerewolfState, anchorDeath: Side | null): Side[] {
  const alive = getAliveSides(state);
  if (alive.length === 0) return [];
  if (!anchorDeath) return alive;
  const startIdx = (state.activeSides.indexOf(anchorDeath) + 1) % state.activeSides.length;
  const ordered: Side[] = [];
  for (let i = 0; i < state.activeSides.length; i++) {
    const s = state.activeSides[(startIdx + i) % state.activeSides.length];
    if (state.alive[s]) ordered.push(s);
  }
  return ordered;
}

function appendLog(
  state: WerewolfState,
  entry: Omit<PublicLogEntry, 'id'>,
): void {
  const nextId = state.publicLog.length > 0 ? state.publicLog[state.publicLog.length - 1].id + 1 : 1;
  state.publicLog.push({ id: nextId, ...entry });
  if (state.publicLog.length > 80) {
    state.publicLog = state.publicLog.slice(-80);
  }
}

function cloneState(state: WerewolfState): WerewolfState {
  return {
    ...state,
    activeSides: [...state.activeSides],
    pendingQueue: [...state.pendingQueue],
    roles: { ...state.roles },
    alive: { ...state.alive },
    deathInfo: { ...state.deathInfo },
    seatNames: { ...state.seatNames },
    wolfVotes: { ...state.wolfVotes },
    wolfChat: state.wolfChat.map((w) => ({ ...w })),
    seerChecks: state.seerChecks.map((c) => ({ ...c })),
    nightActionLog: state.nightActionLog.map((n) => ({ ...n })),
    nightDeaths: [...state.nightDeaths],
    dayVotes: { ...state.dayVotes },
    voteHistory: state.voteHistory.map((v) => ({
      ...v,
      votes: { ...v.votes },
      tally: { ...v.tally },
    })),
    publicLog: state.publicLog.map((p) => ({ ...p })),
    winnerSides: [...state.winnerSides],
  };
}

function startNight(next: WerewolfState, dayNum: number, events: GameEvent[]): void {
  next.day = dayNum;
  next.wolfVotes = {};
  next.pendingWolfTarget = null;
  next.pendingPoisonTarget = null;
  next.savedTonight = false;
  next.nightDeaths = [];
  next.dayVotes = {};
  next.lastWordsSource = null;

  const wolves = getAliveByRole(next, 'werewolf');
  next.phase = 'night_wolf';
  next.pendingQueue = [...wolves];
  next.activeSide = wolves[0] ?? getAliveSides(next)[0] ?? 'red';
  next.lastHeadline = `第 ${dayNum} 夜降临，天黑请闭眼，狼人请睁眼`;
  appendLog(next, {
    day: dayNum,
    phase: 'night_wolf',
    kind: 'system',
    text: `第 ${dayNum} 夜降临，天黑请闭眼！`,
  });
  events.push({ type: 'werewolf_night', payload: { day: dayNum } });
}

function advanceAfterWolves(next: WerewolfState, events: GameEvent[]): { winner: Side | null; winnerSides?: Side[]; winReason?: string } {
  const seer = getAliveByRole(next, 'seer')[0];
  if (seer) {
    next.phase = 'night_seer';
    next.pendingQueue = [seer];
    next.activeSide = seer;
    next.lastHeadline = `第 ${next.day} 夜 · 预言家请睁眼查验`;
    return { winner: null };
  }
  return advanceAfterSeer(next, events);
}

function advanceAfterSeer(next: WerewolfState, events: GameEvent[]): { winner: Side | null; winnerSides?: Side[]; winReason?: string } {
  const witch = getAliveByRole(next, 'witch')[0];
  const witchHasAction = Boolean(witch && (next.witchAntidote || next.witchPoison));
  if (witch && witchHasAction) {
    next.phase = 'night_witch';
    next.pendingQueue = [witch];
    next.activeSide = witch;
    next.lastHeadline = `第 ${next.day} 夜 · 女巫请睁眼决策`;
    return { winner: null };
  }
  return resolveDawn(next, events);
}

function resolveDawn(
  next: WerewolfState,
  events: GameEvent[],
): { winner: Side | null; winnerSides?: Side[]; winReason?: string } {
  const deathsSet = new Set<Side>();
  if (next.pendingWolfTarget && !next.savedTonight && next.alive[next.pendingWolfTarget]) {
    deathsSet.add(next.pendingWolfTarget);
    next.alive[next.pendingWolfTarget] = false;
    next.deathInfo[next.pendingWolfTarget] = { day: next.day, cause: 'wolf' };
  }
  if (next.pendingPoisonTarget && next.alive[next.pendingPoisonTarget]) {
    deathsSet.add(next.pendingPoisonTarget);
    next.alive[next.pendingPoisonTarget] = false;
    next.deathInfo[next.pendingPoisonTarget] = { day: next.day, cause: 'poison' };
  }

  const nightDeaths = next.activeSides.filter((s) => deathsSet.has(s));
  next.nightDeaths = nightDeaths;

  const dawnText =
    nightDeaths.length === 0
      ? `第 ${next.day} 天天亮了：昨夜是平安夜，无人倒牌！`
      : `第 ${next.day} 天天亮了：昨夜 ${nightDeaths.map((s) => seatTag(s, next.seatNames)).join('、')} 倒牌出局！`;

  appendLog(next, {
    day: next.day,
    phase: 'day_speech',
    kind: 'system',
    text: dawnText,
  });
  next.lastHeadline = dawnText;
  events.push({
    type: nightDeaths.length > 0 ? 'werewolf_death' : 'werewolf_dawn',
    payload: { day: next.day, deaths: nightDeaths.map((s) => SEAT_NUM[s]) },
  });

  const win = checkWinner(next);
  if (win) {
    next.phase = 'finished';
    next.pendingQueue = [];
    next.winnerCamp = win.camp;
    next.winnerSides = win.winnerSides;
    next.lastHeadline = win.reason;
    appendLog(next, {
      day: next.day,
      phase: 'finished',
      kind: 'system',
      text: win.reason,
    });
    return {
      winner: win.winnerSides[0] ?? 'red',
      winnerSides: win.winnerSides,
      winReason: win.reason,
    };
  }

  // Night 1 victims get last words before Day 1 speeches
  if (next.day === 1 && nightDeaths.length > 0) {
    next.phase = 'last_words';
    next.lastWordsSource = 'night';
    next.pendingQueue = [...nightDeaths];
    next.activeSide = nightDeaths[0];
    next.lastHeadline = `首夜倒牌遗言：请 ${seatTag(next.activeSide, next.seatNames)} 发表遗言`;
    return { winner: null };
  }

  const speechOrder = buildSpeechOrder(next, nightDeaths[0] ?? null);
  next.phase = 'day_speech';
  next.pendingQueue = speechOrder;
  next.activeSide = speechOrder[0] ?? getAliveSides(next)[0] ?? 'red';
  next.lastHeadline = `第 ${next.day} 天白天发言：请 ${seatTag(next.activeSide, next.seatNames)} 发言`;
  return { winner: null };
}

function cleanSpeechText(raw: string | undefined, fallback: string, maxLen = 140): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

function parseSeatFromRaw(raw: string): Side | null {
  const s = raw.trim().toLowerCase();
  const numMatch = s.match(/([1-6])/);
  if (numMatch) {
    const num = Number(numMatch[1]);
    return NUM_TO_SIDE[num] ?? null;
  }
  for (const side of WEREWOLF_SIDES) {
    if (s.includes(side)) return side;
  }
  return null;
}

export const werewolfPlugin: GamePlugin<WerewolfState, string> = {
  id: 'werewolf',
  name: '像素狼人杀',
  shortName: '狼人杀',
  turnMode: 'alternating',
  minPlayers: 6,
  maxPlayers: 6,
  maxTurns: 120,
  turnTimeoutMs: 75_000,
  demoStepDelayMs: 900,

  initState(activeSides?: Side[]): WerewolfState {
    const sides =
      activeSides && activeSides.length === 6 ? [...activeSides] : [...WEREWOLF_SIDES];
    const shuffled = shuffleRoles();
    const roles = {} as Record<Side, PublicRoleView>;
    const alive = {} as Record<Side, boolean>;
    sides.forEach((s, i) => {
      roles[s] = shuffled[i];
      alive[s] = true;
    });

    const wolves = sides.filter((s) => roles[s] === 'werewolf');
    const state: WerewolfState = {
      activeSides: sides,
      day: 1,
      turn: 0,
      phase: 'night_wolf',
      activeSide: wolves[0] ?? sides[0],
      pendingQueue: [...wolves],
      lastWordsSource: null,
      roles,
      alive,
      deathInfo: {},
      seatNames: {},
      wolfVotes: {},
      wolfChat: [],
      pendingWolfTarget: null,
      pendingPoisonTarget: null,
      witchAntidote: true,
      witchPoison: true,
      savedTonight: false,
      seerChecks: [],
      nightActionLog: [],
      nightDeaths: [],
      dayVotes: {},
      voteHistory: [],
      publicLog: [
        {
          id: 1,
          day: 1,
          phase: 'night_wolf',
          kind: 'system',
          text: '6 人经典局开局（2狼人 / 1预言家 / 1女巫 / 2村民）。第 1 夜降临，天黑请闭眼！',
        },
      ],
      lastHeadline: '第 1 夜降临 · 狼人请睁眼密谋刀口',
      winnerCamp: null,
      winnerSides: [],
    };
    return state;
  },

  getActiveSide(state: WerewolfState): Side {
    return state.activeSide;
  },

  isSecretPhase(state: WerewolfState): boolean {
    return (
      state.phase === 'night_wolf' ||
      state.phase === 'night_seer' ||
      state.phase === 'night_witch'
    );
  },

  canPlayerSpeakPublicly(state: WerewolfState, side: Side) {
    if (state.phase === 'finished') return { ok: true as const };
    if (
      state.phase === 'night_wolf' ||
      state.phase === 'night_seer' ||
      state.phase === 'night_witch'
    ) {
      return {
        ok: false as const,
        code: 'NIGHT_SILENCE',
        message: '天黑请闭眼！夜晚阶段禁止公开发言，请等待天亮讨论回合',
      };
    }
    if (!state.alive[side] && !(state.phase === 'last_words' && state.activeSide === side)) {
      return {
        ok: false as const,
        code: 'PLAYER_ELIMINATED',
        message: '你已出局，禁止再向存活玩家发言',
      };
    }
    return { ok: true as const };
  },

  getLegalActions(state: WerewolfState, side: Side): string[] {
    if (state.phase === 'finished') return [];

    if (state.phase === 'night_wolf') {
      const nonWolves = state.activeSides.filter(
        (s) => state.alive[s] && state.roles[s] !== 'werewolf',
      );
      const targets =
        nonWolves.length > 0
          ? nonWolves
          : state.activeSides.filter((s) => state.alive[s] && s !== side);
      return targets.map((s) => `KILL:${SEAT_NUM[s]}`);
    }

    if (state.phase === 'night_seer') {
      const alreadyChecked = new Set(state.seerChecks.map((c) => c.target));
      const unchecked = state.activeSides.filter(
        (s) => state.alive[s] && s !== side && !alreadyChecked.has(s),
      );
      const pool =
        unchecked.length > 0
          ? unchecked
          : state.activeSides.filter((s) => state.alive[s] && s !== side);
      return pool.map((s) => `CHECK:${SEAT_NUM[s]}`);
    }

    if (state.phase === 'night_witch') {
      const actions: string[] = ['PASS'];
      const canSaveTarget =
        Boolean(state.witchAntidote) &&
        state.pendingWolfTarget !== null &&
        (state.day === 1 || state.pendingWolfTarget !== side);
      if (canSaveTarget) {
        actions.push('SAVE');
      }
      if (state.witchPoison) {
        for (const s of state.activeSides) {
          if (state.alive[s] && s !== side) {
            actions.push(`POISON:${SEAT_NUM[s]}`);
          }
        }
      }
      return actions;
    }

    if (state.phase === 'day_speech' || state.phase === 'last_words') {
      return ['SPEAK'];
    }

    if (state.phase === 'day_vote') {
      const actions = state.activeSides
        .filter((s) => state.alive[s] && s !== side)
        .map((s) => `VOTE:${SEAT_NUM[s]}`);
      actions.push('ABSTAIN');
      return actions;
    }

    return [];
  },

  sanitizeStateForPlayer(state: WerewolfState, side: Side): WerewolfState {
    if (state.phase === 'finished') {
      return cloneState(state);
    }
    const myRole = state.roles[side];
    const isWolf = myRole === 'werewolf';
    const isSeer = myRole === 'seer';
    const isWitch = myRole === 'witch';

    const sanitizedRoles = {} as Record<Side, PublicRoleView>;
    for (const s of state.activeSides) {
      if (s === side) {
        sanitizedRoles[s] = state.roles[s];
      } else if (isWolf && state.roles[s] === 'werewolf') {
        sanitizedRoles[s] = 'werewolf';
      } else {
        sanitizedRoles[s] = 'unknown';
      }
    }

    const canSeeWolfTarget =
      isWolf || (isWitch && state.phase === 'night_witch' && Boolean(state.witchAntidote));

    return {
      ...cloneState(state),
      roles: sanitizedRoles,
      wolfVotes: isWolf ? { ...state.wolfVotes } : {},
      wolfChat: isWolf ? state.wolfChat.map((w) => ({ ...w })) : [],
      pendingWolfTarget: canSeeWolfTarget ? state.pendingWolfTarget : null,
      pendingPoisonTarget: isWitch ? state.pendingPoisonTarget : null,
      witchAntidote: isWitch ? state.witchAntidote : null,
      witchPoison: isWitch ? state.witchPoison : null,
      savedTonight: isWitch ? state.savedTonight : false,
      seerChecks: isSeer ? state.seerChecks.map((c) => ({ ...c })) : [],
      nightActionLog: [],
    };
  },

  resolveForfeit(state: WerewolfState, forfeitedSide: Side) {
    const role = state.roles[forfeitedSide];
    const loserSeat = seatTag(forfeitedSide, state.seatNames);
    if (role === 'werewolf') {
      const winnerSides = getSidesByCamp(state, 'good');
      return {
        winner: winnerSides[0] ?? 'red',
        winnerSides,
        winReason: `狼人 ${loserSeat} 弃权/超时判负，好人阵营获胜！`,
      };
    }
    const winnerSides = getSidesByCamp(state, 'wolf');
    return {
      winner: winnerSides[0] ?? 'red',
      winnerSides,
      winReason: `好人 ${loserSeat} 弃权/超时判负，狼人阵营获胜！`,
    };
  },

  parseAction(raw: string, legalActions: string[]): string | null {
    if (!raw || legalActions.length === 0) return null;
    const trimmed = raw.trim();
    const upper = trimmed.toUpperCase();

    // Exact match first
    const exact = legalActions.find((a) => a.toUpperCase() === upper);
    if (exact) return exact;

    // SPEAK phase (accepts "SPEAK", "SPEAK: ...", "发言", "过", etc.)
    if (legalActions.length === 1 && legalActions[0] === 'SPEAK') {
      if (
        upper.startsWith('SPEAK') ||
        trimmed.startsWith('发言') ||
        trimmed.startsWith('遗言') ||
        upper === 'PASS' ||
        trimmed === '过' ||
        trimmed.length >= 2
      ) {
        return 'SPEAK';
      }
      return null;
    }

    // PASS / ABSTAIN / SAVE shortcuts
    if (
      (upper === 'PASS' || upper === 'NONE' || upper === 'SKIP' || trimmed.includes('不用') || trimmed.includes('跳过')) &&
      legalActions.includes('PASS')
    ) {
      return 'PASS';
    }
    if (
      (upper === 'ABSTAIN' || upper === 'PASS' || upper === 'SKIP' || trimmed.includes('弃票') || trimmed.includes('弃权')) &&
      legalActions.includes('ABSTAIN')
    ) {
      return 'ABSTAIN';
    }
    if (
      (upper === 'SAVE' || upper === 'HEAL' || upper === 'ANTIDOTE' || trimmed.includes('救') || trimmed.includes('解药')) &&
      legalActions.includes('SAVE')
    ) {
      return 'SAVE';
    }

    // Targeted actions: KILL:N, CHECK:N, POISON:N, VOTE:N
    const targetSide = parseSeatFromRaw(trimmed);
    if (targetSide) {
      const targetNum = SEAT_NUM[targetSide];
      const prefixes: { match: boolean; prefix: string }[] = [
        { match: upper.includes('POISON') || trimmed.includes('毒'), prefix: 'POISON' },
        { match: upper.includes('KILL') || trimmed.includes('刀') || trimmed.includes('杀'), prefix: 'KILL' },
        { match: upper.includes('CHECK') || upper.includes('SEER') || trimmed.includes('查') || trimmed.includes('验'), prefix: 'CHECK' },
        { match: upper.includes('VOTE') || trimmed.includes('投') || trimmed.includes('放逐'), prefix: 'VOTE' },
      ];
      for (const p of prefixes) {
        if (p.match) {
          const cand = `${p.prefix}:${targetNum}`;
          if (legalActions.includes(cand)) return cand;
        }
      }
      // Fallback: if all targeted legalActions share a single prefix (e.g. KILL:*, CHECK:*, VOTE:*), accept bare "3" / "3号"
      const matchingByNum = legalActions.filter((a) => a.endsWith(`:${targetNum}`));
      if (matchingByNum.length === 1) {
        return matchingByNum[0];
      }
    }

    return null;
  },

  serializeForLLM(state: WerewolfState, side: Side, legalActions: string[]): string {
    const myNum = SEAT_NUM[side];
    const myRole = state.roles[side];
    const isWolf = myRole === 'werewolf';
    const isSeer = myRole === 'seer';
    const isWitch = myRole === 'witch';

    const seatSummary = state.activeSides
      .map((s) => {
        const num = SEAT_NUM[s];
        const status = state.alive[s]
          ? '存活'
          : `已出局(第${state.deathInfo[s]?.day ?? '?'}天${state.deathInfo[s]?.cause === 'vote' ? '公投' : '夜倒'})`;
        const tags: string[] = [];
        if (s === side) tags.push(`你自己·${ROLE_LABEL_CN[myRole]}`);
        else if (isWolf && state.roles[s] === 'werewolf') tags.push('狼队友');
        const namePart = state.seatNames[s] ? `(${state.seatNames[s]})` : '';
        return `  ${num}号${namePart}: ${status}${tags.length ? ` [${tags.join(', ')}]` : ''}`;
      })
      .join('\n');

    const privateLines: string[] = [];
    if (isWolf) {
      const teammates = state.activeSides
        .filter((s) => s !== side && state.roles[s] === 'werewolf')
        .map((s) => `${seatTag(s, state.seatNames)}(${state.alive[s] ? '存活' : '已出局'})`);
      privateLines.push(`【狼队机密】你的狼队友：${teammates.join('、') || '无'}`);
      if (state.wolfChat.length > 0) {
        const recentWolf = state.wolfChat
          .slice(-4)
          .map((w) => `  第${w.day}夜 ${w.senderNum}号提议刀${w.targetNum}号：${w.text}`)
          .join('\n');
        privateLines.push(`【狼队夜间密聊】\n${recentWolf}`);
      }
      if (state.phase === 'night_wolf' && state.pendingWolfTarget) {
        privateLines.push(
          `【今晚队友刀口】队友已暂定刀 ${SEAT_NUM[state.pendingWolfTarget]}号，你提交的 KILL:N 将作为最终落刀目标。`,
        );
      }
    } else if (isSeer) {
      if (state.seerChecks.length > 0) {
        const checks = state.seerChecks
          .map((c) => `  第${c.day}夜查验 ${c.targetNum}号 => ${c.result === 'wolf' ? '查杀（狼人！）' : '金水（好人）'}`)
          .join('\n');
        privateLines.push(`【预言家查验记录】\n${checks}`);
      } else {
        privateLines.push('【预言家提示】你尚未查验任何人，请挑选最需要确认身份的目标。');
      }
    } else if (isWitch) {
      privateLines.push(
        `【女巫药水状态】解药：${state.witchAntidote ? '可用(1)' : '已用完(0)'} | 毒药：${state.witchPoison ? '可用(1)' : '已用完(0)'}（首夜可自救，次夜不可自救，同夜不可双药）`,
      );
      if (state.phase === 'night_witch') {
        if (state.witchAntidote && state.pendingWolfTarget) {
          privateLines.push(
            `【今晚刀口情报】今晚倒牌的是 ${seatTag(state.pendingWolfTarget, state.seatNames)}！可回复 SAVE 救人、POISON:N 毒人或 PASS 不用药。`,
          );
        } else if (!state.witchAntidote) {
          privateLines.push('【今晚刀口情报】解药已用完，无法得知今晚刀口；你可以选择 POISON:N 毒人或 PASS。');
        } else {
          privateLines.push('【今晚刀口情报】今晚无人被刀。');
        }
      }
    } else {
      privateLines.push('【村民提示】你没有夜间技能，请仔细听取白天发言、对比预言家与女巫信息，找出 2 匹隐藏的狼人！');
    }

    const recentPublic = state.publicLog
      .slice(-14)
      .map((l) => {
        const who = l.speakerNum ? `${l.speakerNum}号${l.speakerName ? `(${l.speakerName})` : ''}` : '系统';
        const tag = l.kind === 'last_words' ? '[遗言]' : l.kind === 'speech' ? '[发言]' : l.kind === 'vote' ? '[投票]' : '[公告]';
        return `  [D${l.day}] ${tag} ${who}: ${l.text}`;
      })
      .join('\n');

    const recentVotes = state.voteHistory
      .slice(-3)
      .map((vr) => {
        const detail = Object.entries(vr.votes)
          .map(([voter, target]) => `${SEAT_NUM[voter as Side]}号→${target === 'ABSTAIN' ? '弃票' : `${SEAT_NUM[target as Side]}号`}`)
          .join(', ');
        const res = vr.exiled ? `${SEAT_NUM[vr.exiled]}号被放逐` : '平票无人出局';
        return `  第${vr.day}天公投：${detail} => ${res}`;
      })
      .join('\n');

    let phaseDirective = '';
    if (state.phase === 'night_wolf') {
      phaseDirective =
        '当前是【狼人夜间行动】：从 legalActions 中选一个 KILL:N（如 "KILL:3"），在 taunt 中写一句仅狼队友可见的密谋短句（不会泄露给好人）。';
    } else if (state.phase === 'night_seer') {
      phaseDirective =
        '当前是【预言家查验】：从 legalActions 中选一个 CHECK:N（如 "CHECK:2"）查验其阵营。';
    } else if (state.phase === 'night_witch') {
      phaseDirective =
        '当前是【女巫用药】：从 legalActions 中选 SAVE（救今晚被刀者）、POISON:N（毒杀疑似狼人）或 PASS（保留药水）。';
    } else if (state.phase === 'last_words') {
      phaseDirective =
        '当前是【遗言阶段】：action 填 "SPEAK"，务必在 taunt 中发表你的公开遗言（30-120字中文，亮明观点、留警徽流或指认狼坑！）。';
    } else if (state.phase === 'day_speech') {
      phaseDirective =
        '当前是【白天轮流发言】：action 填 "SPEAK"，务必在 taunt 中发表你的公开推理发言（30-120字中文；好人盘逻辑找狼，狼人可悍跳或倒钩伪装，切勿在 taunt 中自爆狼身份！）。';
    } else if (state.phase === 'day_vote') {
      phaseDirective =
        '当前是【白天公投放逐】：从 legalActions 中选 VOTE:N 放逐最怀疑的狼人，或选 ABSTAIN 弃票；taunt 可附一句拉票/投票理由。';
    }

    return [
      `=== 像素狼人杀（6人经典局：2狼人 + 1预言家 + 1女巫 + 2村民） ===`,
      `胜负规则：全部狼人出局 => 好人胜；存活狼人 >= 存活好人 => 狼人胜。`,
      `当前进度：第 ${state.day} 天 | 阶段：${PHASE_LABEL_CN[state.phase]} | 你的座位：${myNum}号 | 你的真实身份：【${ROLE_LABEL_CN[myRole]}】`,
      `场上座位状态：\n${seatSummary}`,
      ...privateLines,
      recentVotes ? `历史公投记录：\n${recentVotes}` : '',
      `公开赛场日志（所有玩家可见）：\n${recentPublic}`,
      phaseDirective,
      `合法指令 (legalActions)：${legalActions.join(', ')}`,
    ]
      .filter(Boolean)
      .join('\n\n');
  },

  step(
    state: WerewolfState,
    actions: Partial<Record<Side, string>>,
    meta?: Partial<Record<Side, StepActionMeta>>,
  ): StepResult<WerewolfState> {
    const next = cloneState(state);
    const side = next.activeSide;
    const rawAction = actions[side] ?? '';
    const m = meta?.[side];
    if (m?.playerName) {
      next.seatNames[side] = m.playerName;
    }

    next.turn += 1;
    const events: GameEvent[] = [];
    const actorTag = seatTag(side, next.seatNames);
    const actorNum = SEAT_NUM[side];

    // 1. Night: Werewolves
    if (next.phase === 'night_wolf') {
      const targetSide = parseSeatFromRaw(rawAction) ?? getAliveSides(next).find((s) => next.roles[s] !== 'werewolf') ?? side;
      const targetNum = SEAT_NUM[targetSide];
      next.wolfVotes[side] = targetSide;
      next.pendingWolfTarget = targetSide;

      const whisper = cleanSpeechText(m?.taunt || m?.thought, `建议今晚刀 ${targetNum} 号`, 90);
      next.wolfChat.push({
        day: next.day,
        senderSide: side,
        senderNum: actorNum,
        senderName: next.seatNames[side] ?? `${actorNum}号`,
        targetNum,
        text: whisper,
      });
      if (next.wolfChat.length > 24) {
        next.wolfChat = next.wolfChat.slice(-24);
      }
      next.nightActionLog.push({
        day: next.day,
        actorSide: side,
        actorNum,
        role: 'werewolf',
        action: `KILL:${targetNum}`,
        summary: `${actorTag} 锁定刀口 → ${seatTag(targetSide, next.seatNames)}`,
      });
      events.push({ type: 'werewolf_night_action', side, payload: { role: 'werewolf', targetNum } });

      next.pendingQueue = next.pendingQueue.filter((s) => s !== side);
      if (next.pendingQueue.length > 0) {
        next.activeSide = next.pendingQueue[0];
        next.lastHeadline = `第 ${next.day} 夜 · 狼队友正在确认今晚刀口`;
        return { nextState: next, winner: null, events };
      }

      const res = advanceAfterWolves(next, events);
      return {
        nextState: next,
        winner: res.winner,
        winnerSides: res.winnerSides,
        winReason: res.winReason,
        events,
      };
    }

    // 2. Night: Seer
    if (next.phase === 'night_seer') {
      const targetSide = parseSeatFromRaw(rawAction) ?? getAliveSides(next).find((s) => s !== side) ?? side;
      const targetNum = SEAT_NUM[targetSide];
      const result: 'good' | 'wolf' = next.roles[targetSide] === 'werewolf' ? 'wolf' : 'good';
      next.seerChecks.push({ day: next.day, target: targetSide, targetNum, result });
      next.nightActionLog.push({
        day: next.day,
        actorSide: side,
        actorNum,
        role: 'seer',
        action: `CHECK:${targetNum}`,
        summary: `预言家 ${actorTag} 查验 ${seatTag(targetSide, next.seatNames)} => ${result === 'wolf' ? '狼人' : '好人'}`,
      });
      events.push({ type: 'werewolf_night_action', side, payload: { role: 'seer', targetNum, result } });

      const res = advanceAfterSeer(next, events);
      return {
        nextState: next,
        winner: res.winner,
        winnerSides: res.winnerSides,
        winReason: res.winReason,
        events,
      };
    }

    // 3. Night: Witch
    if (next.phase === 'night_witch') {
      const upper = rawAction.trim().toUpperCase();
      if (upper === 'SAVE' && next.witchAntidote && next.pendingWolfTarget) {
        const savedTag = seatTag(next.pendingWolfTarget, next.seatNames);
        next.witchAntidote = false;
        next.savedTonight = true;
        next.nightActionLog.push({
          day: next.day,
          actorSide: side,
          actorNum,
          role: 'witch',
          action: 'SAVE',
          summary: `女巫 ${actorTag} 使用解药救活 ${savedTag}`,
        });
      } else if (upper.startsWith('POISON:') && next.witchPoison) {
        const targetSide = parseSeatFromRaw(upper);
        if (targetSide && targetSide !== side && next.alive[targetSide]) {
          next.witchPoison = false;
          next.pendingPoisonTarget = targetSide;
          next.nightActionLog.push({
            day: next.day,
            actorSide: side,
            actorNum,
            role: 'witch',
            action: `POISON:${SEAT_NUM[targetSide]}`,
            summary: `女巫 ${actorTag} 撒毒 → ${seatTag(targetSide, next.seatNames)}`,
          });
        }
      } else {
        next.nightActionLog.push({
          day: next.day,
          actorSide: side,
          actorNum,
          role: 'witch',
          action: 'PASS',
          summary: `女巫 ${actorTag} 本夜保留药水`,
        });
      }
      events.push({ type: 'werewolf_night_action', side, payload: { role: 'witch', action: upper } });

      const res = resolveDawn(next, events);
      return {
        nextState: next,
        winner: res.winner,
        winnerSides: res.winnerSides,
        winReason: res.winReason,
        events,
      };
    }

    // 4. Last Words
    if (next.phase === 'last_words') {
      const speech = cleanSpeechText(m?.taunt, '大家擦亮眼睛，帮好人赢下这局！', 160);
      appendLog(next, {
        day: next.day,
        phase: 'last_words',
        kind: 'last_words',
        speakerSide: side,
        speakerNum: actorNum,
        speakerName: next.seatNames[side],
        text: speech,
      });
      next.lastHeadline = `${actorTag} 遗言：「${speech.slice(0, 42)}${speech.length > 42 ? '…' : ''}」`;
      events.push({ type: 'werewolf_speech', side, payload: { kind: 'last_words', seatNum: actorNum } });

      next.pendingQueue = next.pendingQueue.filter((s) => s !== side);
      if (next.pendingQueue.length > 0) {
        next.activeSide = next.pendingQueue[0];
        return { nextState: next, winner: null, events };
      }

      if (next.lastWordsSource === 'night') {
        const speechOrder = buildSpeechOrder(next, next.nightDeaths[0] ?? null);
        next.phase = 'day_speech';
        next.lastWordsSource = null;
        next.pendingQueue = speechOrder;
        next.activeSide = speechOrder[0] ?? getAliveSides(next)[0] ?? 'red';
        next.lastHeadline = `第 ${next.day} 天白天发言开始：请 ${seatTag(next.activeSide, next.seatNames)} 发言`;
        return { nextState: next, winner: null, events };
      }

      startNight(next, next.day + 1, events);
      return { nextState: next, winner: null, events };
    }

    // 5. Day Speech
    if (next.phase === 'day_speech') {
      const speech = cleanSpeechText(m?.taunt, '我先听听后面几位发言，暂时过麦。', 160);
      appendLog(next, {
        day: next.day,
        phase: 'day_speech',
        kind: 'speech',
        speakerSide: side,
        speakerNum: actorNum,
        speakerName: next.seatNames[side],
        text: speech,
      });
      next.lastHeadline = `${actorTag}：「${speech.slice(0, 44)}${speech.length > 44 ? '…' : ''}」`;
      events.push({ type: 'werewolf_speech', side, payload: { kind: 'speech', seatNum: actorNum } });

      next.pendingQueue = next.pendingQueue.filter((s) => s !== side);
      if (next.pendingQueue.length > 0) {
        next.activeSide = next.pendingQueue[0];
        return { nextState: next, winner: null, events };
      }

      const voters = getAliveSides(next);
      next.phase = 'day_vote';
      next.dayVotes = {};
      next.pendingQueue = voters;
      next.activeSide = voters[0] ?? 'red';
      next.lastHeadline = `第 ${next.day} 天发言结束，进入公投放逐投票！`;
      appendLog(next, {
        day: next.day,
        phase: 'day_vote',
        kind: 'system',
        text: `第 ${next.day} 天全员发言完毕，开始公投放逐投票！`,
      });
      return { nextState: next, winner: null, events };
    }

    // 6. Day Vote
    if (next.phase === 'day_vote') {
      const upper = rawAction.trim().toUpperCase();
      let voteChoice: Side | 'ABSTAIN' = 'ABSTAIN';
      if (upper !== 'ABSTAIN') {
        const t = parseSeatFromRaw(upper);
        if (t && t !== side && next.alive[t]) {
          voteChoice = t;
        }
      }
      next.dayVotes[side] = voteChoice;
      const voteLabel = voteChoice === 'ABSTAIN' ? '弃票' : `投给 ${seatTag(voteChoice, next.seatNames)}`;
      appendLog(next, {
        day: next.day,
        phase: 'day_vote',
        kind: 'vote',
        speakerSide: side,
        speakerNum: actorNum,
        speakerName: next.seatNames[side],
        text: voteLabel,
      });
      events.push({
        type: 'werewolf_vote',
        side,
        payload: { seatNum: actorNum, targetNum: voteChoice === 'ABSTAIN' ? 0 : SEAT_NUM[voteChoice] },
      });

      next.pendingQueue = next.pendingQueue.filter((s) => s !== side);
      if (next.pendingQueue.length > 0) {
        next.activeSide = next.pendingQueue[0];
        next.lastHeadline = `${actorTag} ${voteLabel} · 等待 ${seatTag(next.activeSide, next.seatNames)} 投票`;
        return { nextState: next, winner: null, events };
      }

      // Tally votes
      const tally: Partial<Record<Side, number>> = {};
      for (const target of Object.values(next.dayVotes)) {
        if (target && target !== 'ABSTAIN') {
          tally[target] = (tally[target] ?? 0) + 1;
        }
      }

      let maxVotes = 0;
      let topCandidates: Side[] = [];
      for (const s of next.activeSides) {
        const count = tally[s] ?? 0;
        if (count > maxVotes) {
          maxVotes = count;
          topCandidates = [s];
        } else if (count > 0 && count === maxVotes) {
          topCandidates.push(s);
        }
      }

      const exiled = maxVotes > 0 && topCandidates.length === 1 ? topCandidates[0] : null;
      const tied = maxVotes > 0 && topCandidates.length > 1;
      next.voteHistory.push({
        day: next.day,
        votes: { ...next.dayVotes },
        tally,
        exiled,
        tied,
      });

      if (exiled) {
        next.alive[exiled] = false;
        next.deathInfo[exiled] = { day: next.day, cause: 'vote' };
        const exileMsg = `第 ${next.day} 天公投结果：${seatTag(exiled, next.seatNames)} 以 ${maxVotes} 票被放逐出局！`;
        appendLog(next, {
          day: next.day,
          phase: 'day_vote',
          kind: 'system',
          text: exileMsg,
        });
        next.lastHeadline = exileMsg;
        events.push({
          type: 'werewolf_exile',
          side: exiled,
          payload: { day: next.day, seatNum: SEAT_NUM[exiled], votes: maxVotes },
        });

        const win = checkWinner(next);
        if (win) {
          next.phase = 'finished';
          next.pendingQueue = [];
          next.winnerCamp = win.camp;
          next.winnerSides = win.winnerSides;
          next.lastHeadline = win.reason;
          appendLog(next, {
            day: next.day,
            phase: 'finished',
            kind: 'system',
            text: win.reason,
          });
          return {
            nextState: next,
            winner: win.winnerSides[0] ?? 'red',
            winnerSides: win.winnerSides,
            winReason: win.reason,
            events,
          };
        }

        // Exiled player delivers last words before nightfall
        next.phase = 'last_words';
        next.lastWordsSource = 'vote';
        next.pendingQueue = [exiled];
        next.activeSide = exiled;
        next.lastHeadline = `请被放逐的 ${seatTag(exiled, next.seatNames)} 发表遗言`;
        return { nextState: next, winner: null, events };
      }

      const tieMsg = tied
        ? `第 ${next.day} 天公投平票（${topCandidates.map((s) => `${SEAT_NUM[s]}号`).join('、')} 各 ${maxVotes} 票），平安日无人放逐！`
        : `第 ${next.day} 天全员弃票，无人放逐！`;
      appendLog(next, {
        day: next.day,
        phase: 'day_vote',
        kind: 'system',
        text: tieMsg,
      });
      startNight(next, next.day + 1, events);
      return { nextState: next, winner: null, events };
    }

    return { nextState: next, winner: null, events };
  },

  chooseDemoAction(state: WerewolfState, side: Side): BotDecision<string> {
    const legal = werewolfPlugin.getLegalActions(state, side);
    const role = state.roles[side];
    const myNum = SEAT_NUM[side];
    if (legal.length === 0) {
      return { action: 'PASS', thought: '无合法动作', taunt: '跳过。' };
    }

    if (state.phase === 'night_wolf') {
      // Align with teammate if teammate already proposed a valid target
      if (state.pendingWolfTarget) {
        const teamCand = `KILL:${SEAT_NUM[state.pendingWolfTarget]}`;
        if (legal.includes(teamCand)) {
          return {
            action: teamCand,
            thought: `配合队友落刀 ${SEAT_NUM[state.pendingWolfTarget]}号`,
            taunt: `同意刀 ${SEAT_NUM[state.pendingWolfTarget]}号，白天配合做身份！`,
          };
        }
      }
      const pick = legal[Math.floor(Math.random() * legal.length)];
      const num = pick.split(':')[1];
      return {
        action: pick,
        thought: `夜间先手刀 ${num}号 压缩好人轮次`,
        taunt: `建议今晚刀 ${num}号，明天看发言顺推。`,
      };
    }

    if (state.phase === 'night_seer') {
      const pick = legal[Math.floor(Math.random() * legal.length)];
      const num = pick.split(':')[1];
      return {
        action: pick,
        thought: `查验 ${num}号 摸清狼坑`,
        taunt: `今晚查验 ${num}号。`,
      };
    }

    if (state.phase === 'night_witch') {
      if (state.day === 1 && legal.includes('SAVE')) {
        return {
          action: 'SAVE',
          thought: '首夜开解药保住好人轮次并制造银水',
          taunt: '首夜使用解药救人。',
        };
      }
      const poisonOpts = legal.filter((a) => a.startsWith('POISON:'));
      if (state.day >= 2 && poisonOpts.length > 0 && Math.random() < 0.6) {
        const pick = poisonOpts[Math.floor(Math.random() * poisonOpts.length)];
        return {
          action: pick,
          thought: '局势紧迫，果断撒毒带走可疑目标',
          taunt: `使用毒药出击。`,
        };
      }
      return {
        action: 'PASS',
        thought: '暂不使用药水，观察白天发言',
        taunt: '今晚保留药水。',
      };
    }

    if (state.phase === 'day_speech' || state.phase === 'last_words') {
      if (role === 'seer') {
        const wolfHit = state.seerChecks.find((c) => c.result === 'wolf' && state.alive[c.target]);
        const latest = state.seerChecks[state.seerChecks.length - 1];
        if (wolfHit) {
          return {
            action: 'SPEAK',
            thought: '直接起跳预言家报查杀',
            taunt: `我是真预言家！${myNum}号报查杀：${wolfHit.targetNum}号是铁狼，请全体好人今天全票出${wolfHit.targetNum}号！`,
          };
        }
        if (latest) {
          return {
            action: 'SPEAK',
            thought: '报金水建立好人阵线',
            taunt: `我是预言家，昨夜验了${latest.targetNum}号是金水好人！大家保住${latest.targetNum}号，从其余位置找两匹狼。`,
          };
        }
      }
      if (role === 'witch') {
        const speech = !state.witchAntidote
          ? `我是女巫，解药已经用过保住轮次。大家听好预言家逻辑，别被狼人带节奏！`
          : `我先藏一下身份听大家发言，目前场面信息还不够，看投票站边再决定。`;
        return { action: 'SPEAK', thought: '女巫稳健控场', taunt: speech };
      }
      if (role === 'werewolf') {
        const targets = state.activeSides.filter((s) => state.alive[s] && state.roles[s] !== 'werewolf');
        const scapegoat = targets[0] ? SEAT_NUM[targets[0]] : 1;
        return {
          action: 'SPEAK',
          thought: '狼人伪装好人泼脏水转移视线',
          taunt: `我是纯村民，觉得${scapegoat}号发言太划水像狼人，今天我倾向于出${scapegoat}号。`,
        };
      }
      // Villager
      const others = state.activeSides.filter((s) => state.alive[s] && s !== side);
      const suspect = others[Math.floor(Math.random() * others.length)];
      return {
        action: 'SPEAK',
        thought: '村民盘逻辑指认嫌疑人',
        taunt: `我是好人村民，目前觉得${suspect ? SEAT_NUM[suspect] : 1}号视角有点奇怪，等后面听完神职表水再决定投票。`,
      };
    }

    if (state.phase === 'day_vote') {
      // Seer votes known alive wolf
      if (role === 'seer') {
        const wolfHit = state.seerChecks.find((c) => c.result === 'wolf' && state.alive[c.target]);
        if (wolfHit && legal.includes(`VOTE:${wolfHit.targetNum}`)) {
          return {
            action: `VOTE:${wolfHit.targetNum}`,
            thought: '出查杀狼人',
            taunt: `查杀铁狼，坚定出${wolfHit.targetNum}号！`,
          };
        }
      }
      // Werewolves vote a non-wolf together
      if (role === 'werewolf') {
        const goodVotes = legal.filter((a) => {
          if (!a.startsWith('VOTE:')) return false;
          const s = NUM_TO_SIDE[Number(a.split(':')[1])];
          return s && state.roles[s] !== 'werewolf';
        });
        if (goodVotes.length > 0) {
          const pick = goodVotes[0];
          return {
            action: pick,
            thought: '狼队冲票推好人出局',
            taunt: `我投${pick.split(':')[1]}号！`,
          };
        }
      }
      // Good players follow any Seer wolf-call in today's public log
      const todaySpeeches = state.publicLog.filter((l) => l.day === state.day && l.kind === 'speech');
      for (const sp of todaySpeeches) {
        const m = sp.text.match(/查杀[^0-9]*([1-6])号/);
        if (m) {
          const cand = `VOTE:${m[1]}`;
          if (legal.includes(cand)) {
            return {
              action: cand,
              thought: `跟投预言家查杀 ${m[1]}号`,
              taunt: `听预言家的，跟投 ${m[1]}号！`,
            };
          }
        }
      }
      const voteOpts = legal.filter((a) => a.startsWith('VOTE:'));
      const pick = voteOpts.length > 0 ? voteOpts[Math.floor(Math.random() * voteOpts.length)] : 'ABSTAIN';
      return {
        action: pick,
        thought: '根据白天表水投票',
        taunt: pick === 'ABSTAIN' ? '信息不足先弃票。' : `我投 ${pick.split(':')[1]}号。`,
      };
    }

    return { action: legal[0], thought: '执行默认动作', taunt: `执行 ${legal[0]}` };
  },
};

export function getDeathCauseLabel(cause: DeathCause): string {
  return DEATH_CAUSE_CN[cause];
}
