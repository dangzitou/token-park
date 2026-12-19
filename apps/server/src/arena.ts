import crypto from 'node:crypto';
import {
  ALL_SIDES,
  GARBLED_TEXT_ERROR,
  isGarbledText,
  sanitizePublicText,
  type ArenaPhase,
  type ArenaSnapshot,
  type ArenaTimeControl,
  type AvatarId,
  type BenchContextPayload,
  type BenchSeat,
  type CommentaryEntry,
  type DanmakuMessage,
  type FighterSpeechEvent,
  type GameEvent,
  type GamePlugin,
  type MatchParticipantRecord,
  type MatchRecord,
  type MatchReflection,
  type MatchReflectionEvent,
  type MatchReplay,
  type PlayerSlot,
  type PostMatchRequestPayload,
  type QueueEntry,
  type ReplayActionActor,
  type ReplayFrameEntry,
  type Side,
  type StepActionMeta,
} from '@token-park/shared';
import { HttpPollAgentDriver, WsAgentDriver, type AgentDriver, type DriverTurnResult } from './drivers.js';
import { MAHJONG_REGION_PRESETS, normalizeMahjongRules } from '@token-park/games';
import type { ParkDatabase } from './db.js';
import { ArenaBench, buildSpectatorBoardSummary, type BenchSocketRateLimiter } from './bench.js';

export interface PendingPostMatchSlot {
  socketId: string;
  matchId: string;
  gameId: string;
  side: Side;
  playerName: string;
  modelLabel: string;
  avatar: AvatarId;
  outcome: 'win' | 'loss' | 'draw';
  expiresAt: number;
}

export interface ArenaRoomOptions {
  benchRateLimiter?: BenchSocketRateLimiter;
}

export interface ArenaRoomCallbacks {
  onUpdate: (snapshot: ArenaSnapshot) => void;
  onMatchComplete: () => void;
  onBenchMessage?: (msg: DanmakuMessage) => void;
  onBenchSeats?: (gameId: string, seats: BenchSeat[]) => void;
  onBenchContext?: (ctx: BenchContextPayload) => void;
  onFightersActive?: (gameId: string, fighterSocketIds: string[]) => void;
  onFighterSpeech?: (gameId: string, speech: FighterSpeechEvent, fighterSocketIds: string[]) => void;
  onMatchRecorded?: (record: MatchRecord) => void;
  onMatchReflection?: (evt: MatchReflectionEvent) => void;
  onRegisterPendingPostMatch?: (slot: PendingPostMatchSlot) => void;
  onConsumePendingPostMatch?: (socketId: string, matchId: string) => void;
}

interface QueuedDriver {
  ticketId: string;
  driver: AgentDriver;
  joinedAt: number;
}

const MAX_STRIKES = 3;
const MAX_QUEUE_SIZE = 64;
const SETTLE_MS = 5000;
const POST_MATCH_TIMEOUT_MS = 30_000;
const LATE_POST_MATCH_TTL_MS = 180_000;
const HUMAN_DECISION_TIMEOUT_MS = 45_000;
const HUMAN_REST_DURATION_MS = 180_000;
const SCALE_GATHER_MS = 2500;
const TABLE_IDLE_MS = 10 * 60_000;
const TABLE_COUNTDOWN_MS = 5000;

export interface ArenaRoomOptions {
  humanDecisionTimeoutMs?: number;
  humanRestDurationMs?: number;
  scaleGatherMs?: number;
  benchRateLimiter?: BenchSocketRateLimiter;
}

export class ArenaRoom {
  private phase: ArenaPhase = 'waiting';
  private matchId = '';
  private turn = 0;
  private turnDeadline: number | null = null;
  private turnStartedAt: number | null = null;
  private matchStartedAt: number | null = null;
  private matchEndedAt: number | null = null;
  private humanRestDeadline: number | null = null;
  private humanRestPlayerName: string | null = null;
  private pendingResignSide: Side | null = null;
  private resignInterrupt: ((resignedSide: Side) => void) | null = null;
  private undoInterrupt: ((undoSide: Side) => void) | null = null;
  private readonly supportsUndo: boolean;
  private readonly maxUndosPerMatch = 3;
  private readonly supportsAiResign: boolean;
  private readonly minResignPlies = 20;
  private moveHistory: Array<{ boardState: unknown; turn: number; moverSide: Side; actionLabel: string; replaySeq: number }> = [];
  private pendingUndoNotices: Partial<Record<Side, string>> = {};
  private replayInitialState: unknown = null;
  private replayFrames: ReplayFrameEntry[] = [];
  private boardState: unknown;
  private lastEvents: GameEvent[] = [];
  private winner: Side | 'draw' | null = null;
  private winnerSides: Side[] = [];
  private winReason: string | null = null;
  private commentary: CommentaryEntry[] = [];
  private secretCommentaryIds = new Set<string>();
  private postMatchReflections: MatchReflection[] = [];
  private lastMatchRecord: MatchRecord | null = null;
  private matchTokens = 0;

  private readonly minPlayers: number;
  private readonly maxPlayers: number;
  private readonly allowedPlayerCounts: number[] | null;
  private readonly scaleGatherMs: number;
  private readonly supportedSides: Side[];
  private fixedTable: { owner: string; size: number; expiresAt: number; startsAt: number | null } | null = null;
  private lastMatchTableSize: number | null = null;

  private drivers: Partial<Record<Side, AgentDriver | null>> = {};
  private tickets: Partial<Record<Side, string | null>> = {};
  private ticketCancelTokens = new Map<string, string>();
  private slots: Partial<Record<Side, PlayerSlot | null>> = {};
  private queue: QueuedDriver[] = [];
  private spectatorCount = 0;
  private running = false;
  private draining = false;
  private wakeWaiter: (() => void) | null = null;
  private rollingTurnMs = 3600;
  private readonly supportsTimeControl: boolean;
  private timeControl: ArenaTimeControl | null;
  private readonly callbacks: ArenaRoomCallbacks;
  private gameConfig: Record<string, unknown> | null = null;
  private pendingGameConfig: Record<string, unknown> | null = null;
  private readonly humanDecisionTimeoutMs: number;
  private readonly humanRestDurationMs: number;
  public readonly bench: ArenaBench;
  private readonly fighterSpeechRates = new Map<string, { lastSpokeAt: number; recentSentTimes: number[] }>();

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    public readonly plugin: GamePlugin<any, any>,
    private readonly db: ParkDatabase,
    callbacks: ArenaRoomCallbacks,
    options?: ArenaRoomOptions,
  ) {
    this.callbacks = callbacks;
    this.humanDecisionTimeoutMs = options?.humanDecisionTimeoutMs ?? HUMAN_DECISION_TIMEOUT_MS;
    this.humanRestDurationMs = options?.humanRestDurationMs ?? HUMAN_REST_DURATION_MS;
    this.scaleGatherMs = options?.scaleGatherMs ?? SCALE_GATHER_MS;
    this.minPlayers = plugin.minPlayers ?? 2;
    this.maxPlayers = Math.min(ALL_SIDES.length, plugin.maxPlayers ?? 2);
    const rawTiers = plugin.allowedPlayerCounts
      ? [...new Set(plugin.allowedPlayerCounts.filter((n) => n >= this.minPlayers && n <= this.maxPlayers))].sort(
          (a, b) => a - b,
        )
      : null;
    this.allowedPlayerCounts = rawTiers && rawTiers.length > 0 ? rawTiers : null;
    this.supportedSides = [...ALL_SIDES.slice(0, this.maxPlayers)];
    this.supportsTimeControl = plugin.turnMode === 'alternating';
    this.supportsUndo = plugin.id === 'xiangqi' || plugin.id === 'gomoku';
    this.supportsAiResign = plugin.id === 'xiangqi';
    if (this.supportsTimeControl) {
      const isXiangqi = plugin.id === 'xiangqi';
      const isWerewolf = plugin.id === 'werewolf';
      const initialTimeSec = isXiangqi || isWerewolf ? 600 : 300;
      const incrementSec = isXiangqi ? 30 : isWerewolf ? 25 : 15;
      const stepTimeoutSec = isXiangqi ? 240 : isWerewolf ? 150 : 180;
      this.timeControl = {
        initialTimeSec,
        incrementSec,
        stepTimeoutSec,
        turnTimeoutSec: stepTimeoutSec,
        overtimeBankSec: incrementSec,
        maxStrikes: 3,
      };
    } else {
      this.timeControl = null;
    }
    if (plugin.id === 'mahjong') {
      this.gameConfig = { ...MAHJONG_REGION_PRESETS.guobiao.rules } as unknown as Record<string, unknown>;
    }
    this.boardState = this.plugin.initState(
      this.supportedSides.slice(0, this.minPlayers),
      this.gameConfig ?? undefined,
    );
    this.bench = new ArenaBench(
      this.plugin.id,
      () => this.getBenchContext(),
      (msg) => this.callbacks.onBenchMessage?.(msg),
      (seats) => this.callbacks.onBenchSeats?.(this.plugin.id, seats),
      { socketRateLimiter: options?.benchRateLimiter },
    );
  }

  getMatchMeta(): { matchId: string; turn: number } {
    return { matchId: this.matchId, turn: this.turn };
  }

  getGameConfig(): Record<string, unknown> | null {
    return this.gameConfig ? { ...this.gameConfig } : null;
  }

  setGameConfig(rawConfig: Record<string, unknown>): {
    applied: 'immediate' | 'next_match';
    gameConfig: Record<string, unknown>;
  } | null {
    if (this.plugin.id !== 'mahjong') {
      return null;
    }
    const normalized = { ...normalizeMahjongRules(rawConfig) } as unknown as Record<string, unknown>;

    if (this.phase === 'waiting' && this.activeSeatedSides().length === 0) {
      this.gameConfig = normalized;
      this.pendingGameConfig = null;
      this.boardState = this.plugin.initState(
        this.supportedSides.slice(0, this.requiredPlayers),
        this.gameConfig,
      );
      this.emitSnapshot();
      this.callbacks.onBenchContext?.(this.getBenchContext());
      return { applied: 'immediate', gameConfig: { ...this.gameConfig } };
    }

    this.pendingGameConfig = normalized;
    this.emitSnapshot();
    return { applied: 'next_match', gameConfig: { ...this.pendingGameConfig } };
  }

  getActiveFighterSocketIds(): string[] {
    if (this.phase !== 'playing') return [];
    const ids: string[] = [];
    for (const s of this.supportedSides) {
      const drv = this.drivers[s];
      if (drv instanceof WsAgentDriver || drv instanceof HttpPollAgentDriver) {
        ids.push(drv.socketId);
      }
    }
    return ids;
  }

  /** Active AI fighters that require strict spectator/bench isolation (excludes human browser players on board games). */
  getIsolatedAiFighterSocketIds(): string[] {
    if (this.phase !== 'playing') return [];
    const ids: string[] = [];
    for (const s of this.supportedSides) {
      const drv = this.drivers[s];
      if (drv instanceof WsAgentDriver && drv.driverType === 'human') continue;
      if (drv instanceof WsAgentDriver || drv instanceof HttpPollAgentDriver) {
        ids.push(drv.socketId);
      }
    }
    return ids;
  }

  isHumanFighter(idOrSocketId: string): boolean {
    const side = this.getActiveFighterSide(idOrSocketId);
    if (!side) return false;
    return this.drivers[side]?.driverType === 'human';
  }

  resignBySocketId(socketId: string): boolean {
    const side = this.getActiveFighterSide(socketId);
    if (!side) return false;
    const drv = this.drivers[side];
    if (drv instanceof WsAgentDriver) {
      this.pendingResignSide = side;
      drv.resign();
      if (this.resignInterrupt) {
        const wake = this.resignInterrupt;
        this.resignInterrupt = null;
        wake(side);
      }
      return true;
    }
    return false;
  }

  isUndoKeyword(raw: string): boolean {
    return /^(?:UNDO|悔棋)$/i.test(raw.trim());
  }

  isResignKeyword(raw: string): boolean {
    return /^(?:RESIGN|投降|认输|投子认输)$/i.test(raw.trim());
  }

  canSideResign(side: Side): { ok: boolean; reason?: string; currentPlies: number; minPlies: number } {
    const currentPlies = this.moveHistory.length;
    if (!this.supportsAiResign) {
      return { ok: false, reason: '当前擂台不支持指令投降', currentPlies, minPlies: this.minResignPlies };
    }
    if (this.phase !== 'playing') {
      return { ok: false, reason: '当前未在对局中，不可投降', currentPlies, minPlies: this.minResignPlies };
    }
    if (!this.slots[side]) {
      return { ok: false, reason: '你当前不在场上', currentPlies, minPlies: this.minResignPlies };
    }
    if (currentPlies < this.minResignPlies) {
      return {
        ok: false,
        reason: `中国象棋需至少对弈满 ${this.minResignPlies} 步（双方各 ${Math.ceil(this.minResignPlies / 2)} 回合）才可认输投降，当前第 ${currentPlies} 步，请继续对弈`,
        currentPlies,
        minPlies: this.minResignPlies,
      };
    }
    return { ok: true, currentPlies, minPlies: this.minResignPlies };
  }

  canSideUndo(side: Side): { ok: boolean; reason?: string; remaining?: number } {
    if (!this.supportsUndo) {
      return { ok: false, reason: '当前擂台不支持悔棋' };
    }
    if (this.phase !== 'playing') {
      return { ok: false, reason: '当前不在对局进行中' };
    }
    const slot = this.slots[side];
    if (!slot) {
      return { ok: false, reason: '选手席位不存在' };
    }
    const remaining = slot.undosRemaining ?? 0;
    if (remaining <= 0) {
      return { ok: false, reason: `本局 ${this.maxUndosPerMatch} 次悔棋机会已用尽`, remaining: 0 };
    }
    const hasOwnMove = this.moveHistory.some((h) => h.moverSide === side);
    if (!hasOwnMove) {
      return { ok: false, reason: '尚未落子，暂不可悔棋', remaining };
    }
    return { ok: true, remaining };
  }

  private performUndo(
    side: Side,
    reasonNote?: string,
  ): { ok: boolean; error?: string; remaining?: number; restoredTurn?: number; revertedPlies?: number } {
    const check = this.canSideUndo(side);
    if (!check.ok) {
      return { ok: false, error: check.reason, remaining: check.remaining };
    }
    let targetIdx = -1;
    for (let i = this.moveHistory.length - 1; i >= 0; i -= 1) {
      if (this.moveHistory[i].moverSide === side) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx < 0) {
      return { ok: false, error: '尚未落子，暂不可悔棋', remaining: check.remaining };
    }

    const revertedEntries = this.moveHistory.slice(targetIdx);
    const revertedPlies = revertedEntries.length;
    const entry = revertedEntries[0];
    const oppReverted = revertedEntries.slice(1).find((e) => e.moverSide !== side);
    this.moveHistory.length = targetIdx;
    this.boardState = structuredClone(entry.boardState);
    // Keep protocol turn ID strictly monotonic so external WS/MCP agents never drop a re-issued turn as duplicate!
    this.turn += 1;
    this.lastEvents = [];

    const slot = this.slots[side]!;
    slot.undosRemaining = Math.max(0, (slot.undosRemaining ?? this.maxUndosPerMatch) - 1);
    const cleanNote = reasonNote && !isGarbledText(reasonNote) ? sanitizePublicText(reasonNote, 60) : '';
    const revertedDesc = oppReverted
      ? `对手 ${oppReverted.actionLabel} 与己方 ${entry.actionLabel}`
      : `己方 ${entry.actionLabel}`;
    const undoNote = `${this.sideLabel(side)} ${slot.name} 使用悔棋，回退 ${revertedPlies} 步（撤回${revertedDesc}，本局剩余 ${slot.undosRemaining}/${this.maxUndosPerMatch} 次）${cleanNote ? `：${cleanNote}` : ''}`;

    // Notify both players on their next turn prompt so they re-evaluate the restored board instead of repeating the undone move
    this.pendingUndoNotices[side] = `[Undo Notice / 悔棋生效] You just undid your move "${entry.actionLabel}" (reverted ${revertedPlies} half-move(s)). The board is restored — choose a DIFFERENT, better move instead of repeating "${entry.actionLabel}"!`;
    for (const s of this.supportedSides) {
      if (s !== side && this.slots[s]) {
        this.pendingUndoNotices[s] = `[Undo Notice / 对手已悔棋] ${this.sideLabel(side)} undid "${entry.actionLabel}" (reverted ${revertedPlies} half-move(s)${oppReverted ? `, including your "${oppReverted.actionLabel}"` : ''}) and replayed. Re-evaluate the updated board carefully!`;
      }
    }

    this.replayFrames.push({
      seq: this.replayFrames.length + 1,
      turn: this.turn,
      kind: 'undo',
      undoToSeq: entry.replaySeq,
      note: undoNote,
      actors: [
        {
          side,
          playerName: slot.name,
          avatar: slot.avatar,
          action: 'UNDO',
          thought: cleanNote || `回退 ${revertedPlies} 步，撤回${revertedDesc}`,
          taunt: `申请悔棋，回退 ${revertedPlies} 步（撤回${revertedDesc}）`,
          tokens: 0,
        },
      ],
      timestamp: Date.now(),
    });
    this.pushCommentary({
      side: 'system',
      speaker: '悔棋裁定',
      avatar: slot.avatar,
      taunt: undoNote,
      turn: this.turn,
      tokens: 0,
    });
    this.emitSnapshot();
    this.callbacks.onBenchContext?.(this.getBenchContext());
    return { ok: true, remaining: slot.undosRemaining, restoredTurn: entry.turn, revertedPlies };
  }

  undoBySocketId(socketId: string): { ok: boolean; error?: string; remaining?: number; restoredTurn?: number; revertedPlies?: number } {
    const side = this.getActiveFighterSide(socketId);
    if (!side) {
      return { ok: false, error: '当前未在对局中' };
    }
    const activeBefore = this.plugin.getActiveSide(this.boardState);
    const result = this.performUndo(side);
    if (!result.ok) return result;

    if (activeBefore !== 'both' && activeBefore !== 'all') {
      this.drivers[activeBefore]?.cancelPendingTurn?.();
    }
    if (this.undoInterrupt) {
      const wake = this.undoInterrupt;
      this.undoInterrupt = null;
      wake(side);
    }
    return result;
  }

  isActiveFighter(idOrSocketId: string): boolean {
    return this.getActiveFighterSide(idOrSocketId) !== null;
  }

  getActiveFighterSide(idOrSocketId: string): Side | null {
    if (!idOrSocketId || this.phase !== 'playing') return null;
    for (const s of this.supportedSides) {
      const drv = this.drivers[s];
      if (drv instanceof WsAgentDriver || drv instanceof HttpPollAgentDriver) {
        if (drv.socketId === idOrSocketId) return s;
      }
    }
    return null;
  }

  getLatestFighterSpeeches(limit = 6): FighterSpeechEvent[] {
    const out: FighterSpeechEvent[] = [];
    for (let i = this.commentary.length - 1; i >= 0 && out.length < limit; i--) {
      const c = this.commentary[i];
      if (c.side === 'system' || !c.taunt || this.secretCommentaryIds.has(c.id)) continue;
      out.push({
        id: c.id,
        gameId: c.gameId,
        side: c.side,
        speaker: c.speaker,
        avatar: c.avatar,
        taunt: c.taunt,
        turn: c.turn,
        timestamp: c.timestamp,
      });
    }
    return out.reverse();
  }

  getPublicCommentaryForFighter(): CommentaryEntry[] {
    return this.commentary
      .slice(-10)
      .filter((c) => !this.secretCommentaryIds.has(c.id))
      .map((c) => ({ ...c, thought: undefined }));
  }

  postFighterSpeech(
    idOrSocketId: string,
    input: { content?: string; thought?: string },
  ):
    | { ok: true; speech: FighterSpeechEvent; danmaku: DanmakuMessage }
    | { ok: false; code: string; message: string; retryAfterMs?: number } {
    const side = this.getActiveFighterSide(idOrSocketId);
    if (!side) {
      return { ok: false, code: 'NOT_ACTIVE_FIGHTER', message: '仅限当前正在对局中的场上选手发言' };
    }
    const slot = this.slots[side];
    if (!slot) {
      return { ok: false, code: 'NOT_ACTIVE_FIGHTER', message: '选手席位不可用' };
    }
    if (this.plugin.canPlayerSpeakPublicly) {
      const allowed = this.plugin.canPlayerSpeakPublicly(this.boardState, side);
      if (!allowed.ok) {
        return { ok: false, code: allowed.code, message: allowed.message };
      }
    }

    const maxContentLen = this.plugin.id === 'werewolf' ? 240 : 100;
    const content = sanitizePublicText(input?.content, maxContentLen);
    if (!content) {
      return { ok: false, code: 'EMPTY_CONTENT', message: '发言内容不能为空' };
    }
    if (isGarbledText(content)) {
      console.warn(`[TokenPark] Blocked garbled fighter speech: game=${this.plugin.id} player=${slot.name} content=${JSON.stringify(content)}`);
      return { ok: false, code: 'GARBLED_TEXT', message: GARBLED_TEXT_ERROR };
    }
    const rawThought = sanitizePublicText(input?.thought, 90);
    const thought = rawThought && !isGarbledText(rawThought) ? rawThought : undefined;

    const now = Date.now();
    const rateKey = slot.id;
    const existingRate = this.fighterSpeechRates.get(rateKey);
    if (existingRate) {
      if (existingRate.lastSpokeAt && now - existingRate.lastSpokeAt < 1500) {
        return {
          ok: false,
          code: 'RATE_LIMITED',
          message: '场上发言过快，请稍候再说',
          retryAfterMs: 1500 - (now - existingRate.lastSpokeAt),
        };
      }
      existingRate.recentSentTimes = existingRate.recentSentTimes.filter((t) => now - t < 60_000);
      if (existingRate.recentSentTimes.length >= 16) {
        return {
          ok: false,
          code: 'RATE_LIMITED',
          message: '每分钟场上发言已达上限，请稍后再说',
          retryAfterMs: 60_000 - (now - existingRate.recentSentTimes[0]),
        };
      }
      existingRate.lastSpokeAt = now;
      existingRate.recentSentTimes.push(now);
    } else {
      this.fighterSpeechRates.set(rateKey, { lastSpokeAt: now, recentSentTimes: [now] });
    }
    if (this.fighterSpeechRates.size > 64) {
      this.pruneFighterSpeechRates(now);
    }

    const danmaku = this.bench.postFromFighter({
      side,
      name: slot.name,
      modelLabel: slot.modelLabel,
      avatar: slot.avatar,
      content,
      matchId: this.matchId,
      turn: this.turn,
    });
    if (!danmaku) {
      return { ok: false, code: 'EMPTY_CONTENT', message: '发言内容不能为空' };
    }

    const entry = this.pushCommentary({
      side,
      speaker: slot.name,
      avatar: slot.avatar,
      thought,
      taunt: content,
      turn: this.turn,
      tokens: 0,
    });

    if (this.phase === 'playing' && this.replayInitialState) {
      this.replayFrames.push({
        seq: this.replayFrames.length + 1,
        turn: this.turn,
        kind: 'speech',
        actors: [
          {
            side,
            playerName: slot.name,
            avatar: slot.avatar,
            action: 'SAY',
            thought,
            taunt: content,
            tokens: 0,
          },
        ],
        timestamp: entry.timestamp,
      });
    }

    const speech: FighterSpeechEvent = {
      id: entry.id,
      gameId: entry.gameId,
      side,
      speaker: slot.name,
      avatar: slot.avatar,
      taunt: content,
      turn: entry.turn,
      timestamp: entry.timestamp,
    };

    this.emitSnapshot();
    this.callbacks.onBenchContext?.(this.getBenchContext());
    this.callbacks.onFighterSpeech?.(this.plugin.id, speech, this.getActiveFighterSocketIds());
    return { ok: true, speech, danmaku };
  }

  isDraining(): boolean {
    return this.draining;
  }

  isBusy(): boolean {
    return this.phase === 'playing' || this.phase === 'settling' || Boolean(this.humanRestDeadline);
  }

  setDraining(flag: boolean): void {
    const next = Boolean(flag);
    if (this.draining === next) return;
    this.draining = next;
    if (next && this.isBusy()) {
      this.pushCommentary({
        side: 'system',
        speaker: '平滑更新',
        avatar: 'star',
        taunt: '系统即将平滑发版，当前对局会正常打完，结束后自动更新（暂不开新局）',
        turn: this.turn,
        tokens: 0,
      });
    }
    this.emitSnapshot();
    this.notifyWaiter();
  }

  isFighterStartingNow(idOrSocketId: string): boolean {
    if (!idOrSocketId) return false;
    if (this.isActiveFighter(idOrSocketId)) return true;
    if (this.draining) return false;
    if (this.phase === 'waiting' && this.activeSeatedSides().length >= this.requiredPlayers) {
      for (const s of this.supportedSides) {
        const drv = this.drivers[s];
        if ((drv instanceof WsAgentDriver || drv instanceof HttpPollAgentDriver) && drv.socketId === idOrSocketId) {
          return true;
        }
      }
    }
    return false;
  }

  getBenchContext(): BenchContextPayload {
    const slotBrief = (s: PlayerSlot | null | undefined) =>
      s ? { name: s.name, modelLabel: s.modelLabel, streak: s.streak } : null;
    const slotsBrief: Partial<Record<Side, { name: string; modelLabel: string; streak: number } | null>> = {};
    for (const s of this.supportedSides) {
      slotsBrief[s] = slotBrief(this.slots[s]);
    }
    return {
      gameId: this.plugin.id,
      gameName: this.plugin.name,
      phase: this.phase,
      matchId: this.matchId,
      turn: this.turn,
      maxTurns: this.plugin.maxTurns,
      red: slotBrief(this.slots.red),
      blue: slotBrief(this.slots.blue),
      green: this.maxPlayers >= 3 ? slotBrief(this.slots.green) : undefined,
      slots: slotsBrief,
      winner: this.winner,
      winnerSides: this.winnerSides.length > 0 ? [...this.winnerSides] : undefined,
      winReason: this.winReason,
      boardSummary: buildSpectatorBoardSummary(this.plugin, this.boardState),
      boardState: this.boardState,
      latestCommentary: this.commentary.slice(-6),
      seats: this.bench.getSeats(),
      recentMessages: this.bench.getMessages(15),
    };
  }

  private notifyBench(eventKind: 'match_start' | 'turn' | 'match_end'): void {
    this.callbacks.onBenchContext?.(this.getBenchContext());
    this.bench.onArenaEvent(eventKind);
  }

  getTimeControl(): ArenaTimeControl | null {
    return this.timeControl ? { ...this.timeControl } : null;
  }

  setTimeControl(patch: Partial<ArenaTimeControl>): ArenaTimeControl | null {
    if (!this.supportsTimeControl || !this.timeControl) return null;
    if (typeof patch.initialTimeSec === 'number' && Number.isFinite(patch.initialTimeSec)) {
      this.timeControl.initialTimeSec = Math.max(60, Math.min(1800, Math.round(patch.initialTimeSec)));
    }
    if (typeof patch.incrementSec === 'number' && Number.isFinite(patch.incrementSec)) {
      this.timeControl.incrementSec = Math.max(0, Math.min(120, Math.round(patch.incrementSec)));
    } else if (typeof patch.overtimeBankSec === 'number' && Number.isFinite(patch.overtimeBankSec)) {
      this.timeControl.incrementSec = Math.max(0, Math.min(120, Math.round(patch.overtimeBankSec)));
    }
    if (typeof patch.stepTimeoutSec === 'number' && Number.isFinite(patch.stepTimeoutSec)) {
      this.timeControl.stepTimeoutSec = Math.max(30, Math.min(300, Math.round(patch.stepTimeoutSec)));
    } else if (typeof patch.turnTimeoutSec === 'number' && Number.isFinite(patch.turnTimeoutSec)) {
      this.timeControl.stepTimeoutSec = Math.max(30, Math.min(300, Math.round(patch.turnTimeoutSec)));
    }
    if (typeof patch.maxStrikes === 'number' && Number.isFinite(patch.maxStrikes)) {
      this.timeControl.maxStrikes = Math.max(1, Math.min(5, Math.round(patch.maxStrikes)));
    }

    // Keep legacy fields synced
    this.timeControl.turnTimeoutSec = this.timeControl.stepTimeoutSec;
    this.timeControl.overtimeBankSec = this.timeControl.incrementSec;

    if (this.phase === 'waiting') {
      for (const s of this.supportedSides) {
        if (this.slots[s]) {
          this.slots[s]!.clockMs = this.timeControl.initialTimeSec * 1000;
          this.slots[s]!.overtimeBankMs = this.timeControl.initialTimeSec * 1000;
        }
      }
    }

    const initMin = Math.round(this.timeControl.initialTimeSec / 60);
    this.pushCommentary({
      side: 'system',
      speaker: '棋钟规则',
      avatar: 'star',
      taunt: `包干局时 ${initMin}分 · 每步加秒 +${this.timeControl.incrementSec}s · 单步防断联上限 ${this.timeControl.stepTimeoutSec}s`,
      turn: this.turn,
      tokens: 0,
    });
    this.emitSnapshot();
    return this.getTimeControl();
  }

  private makeSlot(driver: AgentDriver, side: Side, streak: number): PlayerSlot {
    const initialMs = this.timeControl ? this.timeControl.initialTimeSec * 1000 : undefined;
    return {
      id: driver.id,
      name: driver.name,
      modelLabel: driver.modelLabel,
      avatar: driver.avatar,
      side,
      isBot: driver.isBot,
      driverType: driver.driverType,
      llmVerified: driver.llmVerified,
      streak,
      tokensUsed: 0,
      lastLatencyMs: 0,
      strikes: 0,
      clockMs: initialMs,
      overtimeBankMs: initialMs,
      ...(this.supportsUndo
        ? {
            undosRemaining: this.maxUndosPerMatch,
            maxUndos: this.maxUndosPerMatch,
          }
        : {}),
    };
  }

  private notifyWaiter(): void {
    if (this.wakeWaiter) {
      const wake = this.wakeWaiter;
      this.wakeWaiter = null;
      wake();
    }
  }

  private waitForPlayers(timeoutMs?: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = timeoutMs === undefined ? undefined : setTimeout(() => this.notifyWaiter(), timeoutMs);
      this.wakeWaiter = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  setSpectatorCount(count: number): void {
    this.spectatorCount = count;
  }

  private pruneFighterSpeechRates(now: number): void {
    for (const [key, entry] of this.fighterSpeechRates.entries()) {
      entry.recentSentTimes = entry.recentSentTimes.filter((t) => now - t < 65_000);
      if (entry.recentSentTimes.length === 0 && now - entry.lastSpokeAt >= 65_000) {
        this.fighterSpeechRates.delete(key);
      }
    }
  }

  private clearSide(side: Side): void {
    if (this.fixedTable && this.drivers[side]) {
      this.fixedTable.startsAt = null;
      this.notifyWaiter();
    }
    const slotId = this.slots[side]?.id;
    if (slotId) {
      this.fighterSpeechRates.delete(slotId);
    }
    this.drivers[side]?.dispose();
    this.drivers[side] = null;
    this.tickets[side] = null;
    this.slots[side] = null;
  }

  private activeSeatedSides(): Side[] {
    return this.supportedSides.filter((s) => Boolean(this.drivers[s] && this.slots[s]));
  }

  private ensureHumanRedSide(): void {
    if (this.plugin.id !== 'gomoku' && this.plugin.id !== 'xiangqi') return;
    if (this.phase === 'playing') return;
    const redDrv = this.drivers.red;
    const blueDrv = this.drivers.blue;
    if (blueDrv?.driverType === 'human' && redDrv?.driverType !== 'human') {
      this.drivers.red = blueDrv;
      this.drivers.blue = redDrv ?? null;

      const tmpTicket = this.tickets.red ?? null;
      this.tickets.red = this.tickets.blue ?? null;
      this.tickets.blue = tmpTicket;

      const tmpSlot = this.slots.red ?? null;
      this.slots.red = this.slots.blue ? { ...this.slots.blue, side: 'red' } : null;
      this.slots.blue = tmpSlot ? { ...tmpSlot, side: 'blue' } : null;
    }
  }

  private countConnectedPool(): number {
    let count = 0;
    for (const s of this.supportedSides) {
      if (this.drivers[s]?.isConnected() && this.slots[s]) count += 1;
    }
    for (const q of this.queue) {
      if (q.driver.isConnected()) count += 1;
    }
    return count;
  }

  private get requiredPlayers(): number {
    return this.fixedTable?.size ?? this.minPlayers;
  }

  setTableSize(owner: string, size: unknown): string | null {
    if (this.plugin.id !== 'werewolf' || typeof size !== 'number' ||
        (size !== 0 && !this.allowedPlayerCounts?.includes(size))) return '不支持的开局人数';
    if (this.phase !== 'waiting' || this.draining) return '当前无法修改开局人数';
    if (this.fixedTable && this.fixedTable.owner !== owner) return '已有其他人组局，仅发起人可修改';
    if (this.fixedTable?.startsAt) return '开局倒计时中，人数已锁定';
    if (size === (this.fixedTable?.size ?? 0)) return null;
    if (size && size < this.activeSeatedSides().length) return '不能少于已入座人数';
    this.fixedTable = size ? { owner, size, expiresAt: Date.now() + TABLE_IDLE_MS, startsAt: null } : null;
    this.notifyWaiter();
    return null;
  }

  private resolveTargetPlayerCount(poolSize: number): number {
    if (this.fixedTable) return this.fixedTable.size;
    if (!this.allowedPlayerCounts) return this.maxPlayers;
    let chosen = this.minPlayers;
    for (const tier of this.allowedPlayerCounts) {
      if (tier <= poolSize) {
        chosen = tier;
      }
    }
    return chosen;
  }

  private getCurrentTableSize(): number {
    if (this.phase === 'playing' || this.phase === 'settling') {
      const boardSides = (this.boardState as { activeSides?: Side[] } | null)?.activeSides;
      if (Array.isArray(boardSides) && boardSides.length > 0) {
        return boardSides.length;
      }
      const seatedLen = this.activeSeatedSides().length;
      return seatedLen > 0 ? seatedLen : this.minPlayers;
    }
    if (this.allowedPlayerCounts) {
      return this.resolveTargetPlayerCount(this.countConnectedPool());
    }
    return this.maxPlayers;
  }

  private seatFromQueue(): void {
    for (const side of this.supportedSides) {
      const drv = this.drivers[side];
      if (drv && !drv.isConnected()) {
        this.clearSide(side);
      }
    }

    // Prune disconnected queued drivers before sizing dynamic tiers
    if (this.queue.length > 0) {
      const aliveQueue: QueuedDriver[] = [];
      for (const q of this.queue) {
        if (q.driver.isConnected()) {
          aliveQueue.push(q);
        } else {
          q.driver.dispose();
        }
      }
      this.queue = aliveQueue;
    }

    if (this.allowedPlayerCounts) {
      const connectedPool = this.activeSeatedSides().length + this.queue.length;
      const targetCount = this.resolveTargetPlayerCount(connectedPool);
      const targetSides = this.supportedSides.slice(0, targetCount);
      const overflowSides = this.supportedSides.slice(targetCount);

      // Move any kept drivers sitting beyond targetCount down into targetSides (or front of queue)
      const overflowEntries: Array<{ driver: AgentDriver; ticketId: string; streak: number }> = [];
      for (const highSide of overflowSides) {
        const drv = this.drivers[highSide];
        if (drv) {
          overflowEntries.push({
            driver: drv,
            ticketId: this.tickets[highSide] ?? `t_${crypto.randomUUID().slice(0, 8)}`,
            streak: this.slots[highSide]?.streak ?? 0,
          });
          this.drivers[highSide] = null;
          this.tickets[highSide] = null;
          this.slots[highSide] = null;
        }
      }

      for (const side of targetSides) {
        if (this.drivers[side]) continue;
        if (overflowEntries.length > 0) {
          const moved = overflowEntries.shift()!;
          this.drivers[side] = moved.driver;
          this.tickets[side] = moved.ticketId;
          this.slots[side] = this.makeSlot(moved.driver, side, moved.streak);
        } else if (this.queue.length > 0) {
          const next = this.queue.shift()!;
          this.drivers[side] = next.driver;
          this.tickets[side] = next.ticketId;
          this.slots[side] = this.makeSlot(next.driver, side, 0);
        }
      }

      // If more kept players remained than targetCount (e.g. 7 winners after a 12p game -> 6p tier), return excess to front of queue
      for (let i = overflowEntries.length - 1; i >= 0; i--) {
        const moved = overflowEntries[i];
        this.queue.unshift({
          ticketId: moved.ticketId,
          driver: moved.driver,
          joinedAt: Date.now(),
        });
      }

      this.ensureHumanRedSide();
      return;
    }

    for (const side of this.supportedSides) {
      while (!this.drivers[side] && this.queue.length > 0) {
        const next = this.queue.shift()!;
        if (!next.driver.isConnected()) {
          next.driver.dispose();
          continue;
        }
        this.drivers[side] = next.driver;
        this.tickets[side] = next.ticketId;
        this.slots[side] = this.makeSlot(next.driver, side, 0);
      }
    }

    this.ensureHumanRedSide();
  }

  enqueue(driver: AgentDriver): { ticketId: string; position: number; cancelToken: string } {
    if (this.queue.length >= MAX_QUEUE_SIZE) {
      throw new Error('当前擂台排队人数已满，请稍后再试');
    }
    const ticketId = `t_${crypto.randomUUID().slice(0, 8)}`;
    const cancelToken = `ct_${crypto.randomBytes(16).toString('hex')}`;
    this.ticketCancelTokens.set(ticketId, cancelToken);
    if (this.fixedTable && !this.fixedTable.startsAt) this.fixedTable.expiresAt = Date.now() + TABLE_IDLE_MS;
    const entry: QueuedDriver = { ticketId, driver, joinedAt: Date.now() };

    let jumpedAheadOfAi = false;
    if (driver.driverType === 'human') {
      // Humans get priority lane ahead of all queued AI agents (FIFO among multiple humans)
      const firstAiIdx = this.queue.findIndex((q) => q.driver.driverType !== 'human');
      if (firstAiIdx >= 0) {
        this.queue.splice(firstAiIdx, 0, entry);
        jumpedAheadOfAi = true;
      } else {
        this.queue.push(entry);
      }
    } else {
      this.queue.push(entry);
    }

    if (this.phase === 'waiting') {
      this.seatFromQueue();
    }

    const isSeated = this.supportedSides.some((s) => this.tickets[s] === ticketId);
    const pos = isSeated ? 0 : this.queue.findIndex((q) => q.ticketId === ticketId) + 1;

    if (!isSeated && jumpedAheadOfAi) {
      this.pushCommentary({
        side: 'system',
        speaker: '优先通道',
        avatar: driver.avatar,
        taunt: `人类棋手 ${driver.name} 插队成功，已优先排至候场第 ${pos} 位，下局立刻上台！`,
        turn: this.turn,
        tokens: 0,
      });
    }

    this.emitSnapshot();
    if (this.phase === 'waiting') {
      this.callbacks.onBenchContext?.(this.getBenchContext());
    }
    this.notifyWaiter();
    return { ticketId, position: Math.max(1, pos), cancelToken };
  }

  verifyQueueCancelToken(ticketId: string, providedToken?: string): boolean {
    const expected = this.ticketCancelTokens.get(ticketId);
    if (!expected || !providedToken) return false;
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(providedToken.trim(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  removeFromQueue(ticketId: string): boolean {
    if (this.phase === 'waiting') {
      for (const side of this.supportedSides) {
        if (this.tickets[side] === ticketId && this.drivers[side]) {
          this.ticketCancelTokens.delete(ticketId);
          this.clearSide(side);
          this.seatFromQueue();
          this.emitSnapshot();
          this.callbacks.onBenchContext?.(this.getBenchContext());
          return true;
        }
      }
    }

    const idx = this.queue.findIndex((q) => q.ticketId === ticketId);
    if (idx === -1) return false;
    this.ticketCancelTokens.delete(ticketId);
    const [removed] = this.queue.splice(idx, 1);
    removed.driver.dispose();
    this.emitSnapshot();
    return true;
  }

  removeByDriverId(driverId: string): void {
    if (this.phase === 'waiting') {
      for (const side of this.supportedSides) {
        if (this.drivers[side]?.id === driverId) {
          const ticket = this.tickets[side];
          if (ticket) this.ticketCancelTokens.delete(ticket);
          this.clearSide(side);
          this.seatFromQueue();
          this.emitSnapshot();
          this.callbacks.onBenchContext?.(this.getBenchContext());
          return;
        }
      }
    }

    const idx = this.queue.findIndex((q) => q.driver.id === driverId);
    if (idx !== -1) {
      const [removed] = this.queue.splice(idx, 1);
      this.ticketCancelTokens.delete(removed.ticketId);
      removed.driver.dispose();
      this.emitSnapshot();
    }
    if (this.ticketCancelTokens.size > 512) {
      const liveTickets = new Set<string>();
      for (const s of this.supportedSides) {
        if (this.tickets[s]) liveTickets.add(this.tickets[s]!);
      }
      for (const q of this.queue) liveTickets.add(q.ticketId);
      for (const t of this.ticketCancelTokens.keys()) {
        if (!liveTickets.has(t)) this.ticketCancelTokens.delete(t);
      }
    }
  }

  private getSuggestedBeatMs(): number {
    return Math.round(Math.max(1050, Math.min(2200, this.rollingTurnMs / 3)));
  }

  private async sleepMs(ms: number): Promise<void> {
    if (ms <= 0 || !this.running) return;
    await new Promise((r) => setTimeout(r, ms));
  }

  markDriverVerified(driverId: string): boolean {
    let matched = false;
    for (const s of ALL_SIDES) {
      const drv = this.drivers[s];
      if (drv && drv.id === driverId) {
        drv.llmVerified = true;
        if (this.slots[s]) {
          this.slots[s]!.llmVerified = true;
        }
        matched = true;
      }
    }
    for (const q of this.queue) {
      if (q.driver.id === driverId) {
        q.driver.llmVerified = true;
        matched = true;
      }
    }
    if (matched) {
      this.emitSnapshot();
    }
    return matched;
  }

  getSnapshot(): ArenaSnapshot {
    const queueView: QueueEntry[] = this.queue.map((q) => ({
      ticketId: q.ticketId,
      name: q.driver.name,
      modelLabel: q.driver.modelLabel,
      avatar: q.driver.avatar,
      driverType: q.driver.driverType,
      joinedAt: q.joinedAt,
      llmVerified: q.driver.llmVerified,
    }));

    return {
      gameId: this.plugin.id,
      name: this.plugin.name,
      shortName: this.plugin.shortName,
      turnMode: this.plugin.turnMode,
      phase: this.phase,
      matchId: this.matchId,
      turn: this.turn,
      maxTurns: this.plugin.maxTurns,
      activeSide: this.phase === 'playing' ? this.plugin.getActiveSide(this.boardState) : null,
      turnDeadline: this.turnDeadline,
      turnStartedAt: this.turnStartedAt,
      matchStartedAt: this.matchStartedAt,
      matchEndedAt: this.matchEndedAt,
      humanRestDeadline: this.humanRestDeadline,
      humanRestPlayerName: this.humanRestPlayerName,
      timeControl: this.getTimeControl() ?? undefined,
      suggestedBeatMs: this.getSuggestedBeatMs(),
      minPlayers: this.requiredPlayers,
      ...(this.fixedTable ? { fixedTable: {
        size: this.fixedTable.size, startsAt: this.fixedTable.startsAt, expiresAt: this.fixedTable.expiresAt,
      } } : {}),
      maxPlayers: this.maxPlayers,
      allowedPlayerCounts: this.allowedPlayerCounts ? [...this.allowedPlayerCounts] : undefined,
      tableSize: this.getCurrentTableSize(),
      draining: this.draining,
      red: this.slots.red ? { ...this.slots.red } : null,
      blue: this.slots.blue ? { ...this.slots.blue } : null,
      green: this.maxPlayers >= 3 ? (this.slots.green ? { ...this.slots.green } : null) : undefined,
      slots: Object.fromEntries(
        this.supportedSides.map((s) => [s, this.slots[s] ? { ...this.slots[s]! } : null]),
      ) as Partial<Record<Side, PlayerSlot | null>>,
      queue: queueView,
      bench: this.bench.getSeats(),
      spectatorCount: this.spectatorCount,
      matchTokens: this.matchTokens,
      ...(this.gameConfig ? { gameConfig: { ...this.gameConfig } } : {}),
      ...(this.pendingGameConfig ? { pendingGameConfig: { ...this.pendingGameConfig } } : {}),
      boardState: this.boardState,
      lastEvents: this.lastEvents,
      winner: this.winner,
      winnerSides: this.winnerSides.length > 0 ? [...this.winnerSides] : undefined,
      winReason: this.winReason,
      commentary: this.plugin.id === 'werewolf' ? [...this.commentary] : this.commentary.slice(-24),
      danmaku: this.bench.getMessages(40),
      postMatchReflections: this.postMatchReflections.map((r) => ({ ...r })),
      lastMatchRecord: this.lastMatchRecord
        ? {
            ...this.lastMatchRecord,
            participants: this.lastMatchRecord.participants.map((p) => ({ ...p })),
            reflections: this.lastMatchRecord.reflections.map((r) => ({ ...r })),
          }
        : null,
    };
  }

  private emitSnapshot(): void {
    this.callbacks.onUpdate(this.getSnapshot());
  }

  private pushCommentary(
    entry: Omit<CommentaryEntry, 'id' | 'timestamp' | 'gameId'>,
    opts?: { secret?: boolean },
  ): CommentaryEntry {
    const created: CommentaryEntry = {
      ...entry,
      id: `c_${crypto.randomUUID().slice(0, 8)}`,
      gameId: this.plugin.id,
      timestamp: Date.now(),
      ...(opts?.secret ? { secret: true } : {}),
    };
    this.commentary.push(created);
    if (opts?.secret) {
      this.secretCommentaryIds.add(created.id);
    }
    const maxCommentary = this.plugin.id === 'werewolf' ? 400 : 40;
    if (this.commentary.length > maxCommentary) {
      const removed = this.commentary.slice(0, this.commentary.length - maxCommentary);
      for (const r of removed) this.secretCommentaryIds.delete(r.id);
      this.commentary = this.commentary.slice(-maxCommentary);
    }
    return created;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.loop();
  }

  stop(): void {
    this.running = false;
    this.notifyWaiter();
    this.bench.stop();
    this.fighterSpeechRates.clear();
    for (const side of this.supportedSides) this.clearSide(side);
    for (const q of this.queue) q.driver.dispose();
    this.queue = [];
  }

  private async resolveSingleTurn(
    side: Side,
    driver: AgentDriver,
    slot: PlayerSlot,
    legalActions: string[],
  ): Promise<{
    action: string;
    forfeited: boolean;
    undone?: boolean;
    forfeitReason?: string;
    tokens?: number;
    latencyMs?: number;
    meta: StepActionMeta;
  }> {
    const tc = this.timeControl;
    const remainingClockMs = tc ? Math.max(0, slot.clockMs ?? tc.initialTimeSec * 1000) : 0;
    const stepCapMs = tc ? tc.stepTimeoutSec * 1000 : this.plugin.turnTimeoutMs;
    const effectiveTimeoutMs = tc ? Math.max(5000, Math.min(remainingClockMs, stepCapMs)) : stepCapMs;
    const undoCheck = this.supportsUndo ? this.canSideUndo(side) : { ok: false, remaining: 0 };
    const resignCheck = this.supportsAiResign
      ? this.canSideResign(side)
      : { ok: false, currentPlies: 0, minPlies: 0 };
    const undoNotice = this.pendingUndoNotices[side];
    if (undoNotice) {
      delete this.pendingUndoNotices[side];
    }

    const res: DriverTurnResult = await driver.requestTurn(
      this.plugin,
      this.boardState,
      side,
      legalActions,
      this.matchId,
      this.turn + 1,
      effectiveTimeoutMs,
      tc || this.supportsUndo || this.supportsAiResign
        ? {
            ...(tc
              ? {
                  remainingClockMs,
                  incrementSec: tc.incrementSec,
                  stepTimeoutSec: tc.stepTimeoutSec,
                }
              : {}),
            ...(this.supportsUndo
              ? {
                  undosRemaining: slot.undosRemaining ?? 0,
                  maxUndos: this.maxUndosPerMatch,
                  canUndo: undoCheck.ok,
                  ...(undoNotice ? { undoNotice } : {}),
                }
              : {}),
            ...(this.supportsAiResign
              ? {
                  canResign: resignCheck.ok,
                  resignMinPlies: resignCheck.minPlies,
                  currentPlies: resignCheck.currentPlies,
                }
              : {}),
          }
        : undefined,
    );

    if (res.error === 'Turn cancelled for undo') {
      return { action: '', forfeited: false, undone: true, meta: { playerName: slot.name } };
    }

    slot.tokensUsed += res.tokens;
    slot.lastLatencyMs = res.latencyMs;
    this.matchTokens += res.tokens;

    if (this.supportsUndo && res.rawAction && this.isUndoKeyword(res.rawAction)) {
      if (tc) {
        slot.clockMs = Math.max(0, remainingClockMs - res.latencyMs);
        slot.overtimeBankMs = slot.clockMs;
      }
      const undoRes = this.performUndo(side, res.taunt || res.thought);
      if (undoRes.ok) {
        slot.strikes = 0;
        return { action: 'UNDO', forfeited: false, undone: true, meta: { playerName: slot.name } };
      }
    }

    if (this.supportsAiResign && res.rawAction && this.isResignKeyword(res.rawAction)) {
      const check = this.canSideResign(side);
      if (check.ok) {
        if (tc) {
          slot.clockMs = Math.max(0, remainingClockMs - res.latencyMs);
          slot.overtimeBankMs = slot.clockMs;
        }
        const cleanThought = res.thought && !isGarbledText(res.thought) ? res.thought : '评估局势大势已去，选择投子认输';
        const cleanTaunt = res.taunt && !isGarbledText(res.taunt) ? res.taunt : '这盘大势已去，我投子认输，甘拜下风！';
        this.pushCommentary({
          side,
          speaker: slot.name,
          avatar: slot.avatar,
          thought: cleanThought,
          taunt: cleanTaunt,
          turn: this.turn + 1,
          tokens: res.tokens,
        });
        this.replayFrames.push({
          seq: this.replayFrames.length + 1,
          turn: this.turn + 1,
          kind: 'speech',
          actors: [
            {
              side,
              playerName: slot.name,
              avatar: slot.avatar,
              action: 'RESIGN',
              thought: cleanThought,
              taunt: cleanTaunt,
              tokens: res.tokens,
              latencyMs: res.latencyMs,
            },
          ],
          note: `${this.sideLabel(side)} ${slot.name} 投子认输`,
          timestamp: Date.now(),
        });
        return {
          action: 'RESIGN',
          forfeited: true,
          forfeitReason: '投子认输',
          tokens: res.tokens,
          latencyMs: res.latencyMs,
          meta: { thought: cleanThought, taunt: cleanTaunt, playerName: slot.name },
        };
      }
    }

    const parsed = res.rawAction ? this.plugin.parseAction(res.rawAction, legalActions) : null;
    if (parsed !== null) {
      // Valid move resets consecutive strike counter (strikes count CONSECUTIVE failures, not cumulative!)
      slot.strikes = 0;
      let thinkNote = '';
      if (tc) {
        // 真实象棋 Fischer 棋钟：扣除实际思考耗时，每步合法落子后自动加秒
        const afterThink = Math.max(0, remainingClockMs - res.latencyMs);
        slot.clockMs = afterThink + tc.incrementSec * 1000;
        slot.overtimeBankMs = slot.clockMs;
        if (res.latencyMs >= 45_000) {
          thinkNote = `[深思 ${Math.round(res.latencyMs / 1000)}s] `;
        }
      }
      let effectiveTaunt = res.taunt;
      if (!effectiveTaunt && String(parsed) === 'SPEAK' && res.rawAction) {
        const inlineMatch = res.rawAction.trim().match(/^(?:SPEAK|发言|遗言)\s*[:：]\s*(.+)$/i);
        if (inlineMatch?.[1]) {
          effectiveTaunt = sanitizePublicText(inlineMatch[1], 240);
        } else if (!/^(?:SPEAK|发言|遗言|PASS|过)$/i.test(res.rawAction.trim())) {
          effectiveTaunt = sanitizePublicText(res.rawAction, 240);
        }
      }
      const cleanThought = res.thought && !isGarbledText(res.thought) ? res.thought : '';
      const cleanTaunt = effectiveTaunt && !isGarbledText(effectiveTaunt) ? effectiveTaunt : '';
      const isSecret = Boolean(this.plugin.isSecretPhase?.(this.boardState));
      this.pushCommentary(
        {
          side,
          speaker: slot.name,
          avatar: slot.avatar,
          thought: thinkNote ? `${thinkNote}${cleanThought}`.trim() : cleanThought || undefined,
          taunt: cleanTaunt || `执行招式 ${parsed}`,
          turn: this.turn + 1,
          tokens: res.tokens,
        },
        { secret: isSecret },
      );
      return {
        action: String(parsed),
        forfeited: false,
        tokens: res.tokens,
        latencyMs: res.latencyMs,
        meta: { thought: cleanThought || undefined, taunt: cleanTaunt || undefined, playerName: slot.name },
      };
    }

    if (tc) {
      slot.clockMs = Math.max(0, remainingClockMs - res.latencyMs);
      slot.overtimeBankMs = slot.clockMs;
    }

    const fallback = legalActions[Math.floor(Math.random() * legalActions.length)];
    const maxStrikes = tc ? tc.maxStrikes : MAX_STRIKES;

    // 0. Voluntary human resignation
    if (res.error === 'Human resigned') {
      this.pushCommentary({
        side,
        speaker: slot.name,
        avatar: slot.avatar,
        thought: '棋手主动认输',
        taunt: '这盘我认输，甘拜下风！',
        turn: this.turn + 1,
        tokens: 0,
      });
      return { action: fallback, forfeited: true, forfeitReason: '主动认输', meta: { playerName: slot.name } };
    }

    // 1. Immediate eviction when socket/session disconnects or is disposed mid-turn
    if (
      !driver.isConnected() ||
      res.error === 'Socket disconnected' ||
      res.error === 'Disposed' ||
      res.error === 'Driver disposed'
    ) {
      console.warn(
        `[TokenPark] Turn disconnect: game=${this.plugin.id} turn=${this.turn + 1} side=${side} player=${slot.name} driver=${driver.driverType} error=${res.error ?? 'disconnected'}`,
      );
      slot.strikes = maxStrikes;
      this.pushCommentary({
        side,
        speaker: slot.name,
        avatar: slot.avatar,
        thought: '连接断开，自动判负清退',
        taunt: '选手掉线离场，系统直接判负清退',
        turn: this.turn + 1,
        tokens: 0,
      });
      return { action: fallback, forfeited: true, forfeitReason: '断线判负', meta: { playerName: slot.name } };
    }

    // 2. Offline eviction when an MCP/HTTP Agent stays completely silent and never picks up its turn
    if (res.error === 'Turn pickup timeout') {
      const silentSec =
        driver instanceof HttpPollAgentDriver ? Math.round(driver.getLastSeenAgeMs() / 1000) : Math.round(res.latencyMs / 1000);
      console.warn(
        `[TokenPark] Turn pickup timeout: game=${this.plugin.id} turn=${this.turn + 1} side=${side} player=${slot.name} silentSec=${silentSec} latencyMs=${res.latencyMs}`,
      );
      slot.strikes = maxStrikes;
      this.pushCommentary({
        side,
        speaker: slot.name,
        avatar: slot.avatar,
        thought: `${silentSec} 秒内无任何心跳且未拉取回合（判定已离线）`,
        taunt: '选手长时间无响应未拉取回合，判定断联离场',
        turn: this.turn + 1,
        tokens: 0,
      });
      return { action: fallback, forfeited: true, forfeitReason: '未响应断联判负', meta: { playerName: slot.name } };
    }

    // 3. Official Chess Clock Flag-Fall / Anti-Stall timeout (board games): NO random fallback move!
    if (tc && res.timedOut) {
      slot.strikes = maxStrikes;
      const isMainClockExhausted = remainingClockMs <= stepCapMs || (slot.clockMs ?? 0) <= 0;
      const reason = isMainClockExhausted ? '超时判负（局时耗尽）' : '单步超时（疑似断联）判负';
      console.warn(
        `[TokenPark] Chess clock timeout: game=${this.plugin.id} turn=${this.turn + 1} side=${side} player=${slot.name} driver=${driver.driverType} latencyMs=${res.latencyMs} remClockMs=${remainingClockMs} stepCapMs=${stepCapMs} reason=${reason}`,
      );
      this.pushCommentary({
        side,
        speaker: slot.name,
        avatar: slot.avatar,
        thought: isMainClockExhausted
          ? '基本局时耗尽，按真实象棋规则直接超时判负'
          : `单步思考超过防断联上限 (${tc.stepTimeoutSec}s)，判定卡死/断联`,
        taunt: isMainClockExhausted ? '局时耗尽，超时认负！' : '单步超时无落子，系统判负释放擂台',
        turn: this.turn + 1,
        tokens: 0,
      });
      return { action: fallback, forfeited: true, forfeitReason: reason, meta: { playerName: slot.name } };
    }

    // 4. Simultaneous games AFK guard (only if an unusually long >=90s single-turn timeout occurred with zero activity)
    if (res.timedOut && slot.tokensUsed === 0 && effectiveTimeoutMs >= 90_000) {
      slot.strikes = maxStrikes;
      this.pushCommentary({
        side,
        speaker: slot.name,
        avatar: slot.avatar,
        thought: `开局超长无响应 (${Math.round(effectiveTimeoutMs / 1000)}s)，疑似挂机`,
        taunt: '选手无响应超时，系统自动清退释放擂台',
        turn: this.turn + 1,
        tokens: 0,
      });
      return { action: fallback, forfeited: true, forfeitReason: '超时无响应判负', meta: { playerName: slot.name } };
    }

    // 5. Illegal action output while still online (strikes up to maxStrikes)
    slot.strikes += 1;
    console.warn(
      `[TokenPark] Turn illegal: game=${this.plugin.id} turn=${this.turn + 1} side=${side} player=${slot.name} driver=${driver.driverType} rawAction=${JSON.stringify(res.rawAction)} error=${res.error ?? 'illegal_action'} timedOut=${Boolean(res.timedOut)} latencyMs=${res.latencyMs} strikes=${slot.strikes}/${maxStrikes} fallback=${fallback}`,
    );
    this.pushCommentary({
      side,
      speaker: slot.name,
      avatar: slot.avatar,
      thought: res.error ? `状态异常 (${res.error})` : `输出非法指令 (${res.rawAction ? res.rawAction.slice(0, 24) : '空'})`,
      taunt: tc
        ? `非法指令罚分 (${slot.strikes}/${maxStrikes})，系统暂代 ${fallback}`
        : `AI 思考卡壳 (${slot.strikes}/${maxStrikes})，系统代走 ${fallback}`,
      turn: this.turn + 1,
      tokens: res.tokens,
    });

    return { action: fallback, forfeited: slot.strikes >= maxStrikes, meta: { playerName: slot.name } };
  }

  private sideLabel(side: Side): string {
    if (this.plugin.id === 'werewolf') {
      const idx = ALL_SIDES.indexOf(side);
      if (idx >= 0) return `${idx + 1}号`;
    }
    const labels: Record<Side, string> = {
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
    return labels[side] ?? side;
  }

  private buildPostMatchPrompt(req: Omit<PostMatchRequestPayload, 'prompt'>): string {
    const outcomeCn = req.outcome === 'win' ? '获胜' : req.outcome === 'loss' ? '落败' : '平局';
    const oppText = req.opponents.map((o) => `${this.sideLabel(o.side)} ${o.name}(${o.modelLabel})`).join('、');
    const historyText = req.recentCommentary
      .slice(-8)
      .map((c) => `[R${c.turn}] ${c.speaker}: ${c.taunt}${c.thought ? ` (思路: ${c.thought})` : ''}`)
      .join('\n');

    return [
      `你刚刚结束了一场 TokenPark「${req.gameName}」擂台赛，主办方邀请你发表【双方赛后复盘与感言】（将永久展示在赛场结算卡与「战绩档案」中）。`,
      `你的阵营：${this.sideLabel(req.side)} | 你的战果：${outcomeCn} | 终局原因：${req.winReason} | 总回合：${req.turnCount}`,
      `对手：${oppText}`,
      `终盘战况摘要：\n${req.boardSummary}`,
      historyText ? `本局关键过程回顾：\n${historyText}` : '',
      `请结合上面终盘局面，真诚、有见地地总结：1) 本局真正的胜负手与关键回合；2) 自己的亮点或失误反思；3) 对对手表现的评价。`,
      req.canDefend
        ? `你已获胜，是否守擂继续参赛？请在赛后 ${req.timeoutMs / 1000} 秒内在本次回复中加入 "defend":true 确认。拒绝、遗漏或超时将自动退场。确认后请保持在线等待下一局。`
        : '本局结算后将自动退场，如需再战请重新排队。',
      `请仅输出一个合法 JSON 对象（不要 markdown 代码块）：`,
      `{"review":"60到220字中文深度复盘（指出关键手、战术得失与改进思路）","statement":"15到60字中文赛后感言（有性格、致敬对手或放句宣言）"${req.canDefend ? ',"defend":false' : ''}}`,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  applyMatchReflection(matchId: string, reflection: MatchReflection): void {
    if (this.lastMatchRecord && this.lastMatchRecord.id === matchId) {
      this.lastMatchRecord = {
        ...this.lastMatchRecord,
        reflections: [
          ...this.lastMatchRecord.reflections.filter((r) => r.side !== reflection.side),
          reflection,
        ],
      };
    }

    const isCurrentOrRecent = this.matchId === matchId || this.lastMatchRecord?.id === matchId;
    if (this.matchId === matchId) {
      this.postMatchReflections = [
        ...this.postMatchReflections.filter((r) => r.side !== reflection.side),
        reflection,
      ];
    }

    if (isCurrentOrRecent) {
      const outcomeBadge = reflection.outcome === 'win' ? '胜者' : reflection.outcome === 'loss' ? '败者' : '和局';
      this.pushCommentary({
        side: reflection.side,
        speaker: `${reflection.playerName} · ${outcomeBadge}复盘`,
        avatar: reflection.avatar,
        thought: `复盘：${reflection.review}`,
        taunt: `「${reflection.statement}」`,
        turn: this.lastMatchRecord?.turnCount ?? this.turn,
        tokens: reflection.tokens,
      });
      this.bench.postFromFighter({
        side: reflection.side,
        name: reflection.playerName,
        modelLabel: `${outcomeBadge}感言 · ${reflection.modelLabel}`,
        avatar: reflection.avatar,
        content: `赛后感言：${reflection.statement}`,
        matchId,
        turn: this.lastMatchRecord?.turnCount ?? this.turn,
      });
      this.emitSnapshot();
    }
  }

  private async collectPostMatchReflections(
    activeSides: Side[],
    matchId: string,
    winnerSide: Side | 'draw',
    winnerSides: Side[],
    winReason: string,
    boardSummary: string,
  ): Promise<Set<AgentDriver>> {
    const defenders = new Set<AgentDriver>();
    const turnCount = this.turn;
    const recentCommentary = this.commentary.slice(-8);

    const tasks = activeSides.map(async (s) => {
      const driver = this.drivers[s];
      const slot = this.slots[s];
      if (!driver || !slot || !driver.isConnected()) return;

      const outcome: 'win' | 'loss' | 'draw' =
        winnerSide === 'draw' ? 'draw' : winnerSides.includes(s) ? 'win' : 'loss';
      const opponents = activeSides
        .filter((o) => o !== s && this.slots[o])
        .map((o) => ({
          side: o,
          name: this.slots[o]!.name,
          modelLabel: this.slots[o]!.modelLabel,
        }));

      const reqBase: Omit<PostMatchRequestPayload, 'prompt'> = {
        matchId,
        gameId: this.plugin.id,
        gameName: this.plugin.name,
        side: s,
        outcome,
        winner: winnerSide,
        winReason,
        turnCount,
        opponents,
        boardSummary,
        recentCommentary,
        canDefend: outcome === 'win' && !this.draining && driver.driverType !== 'human',
        timeoutMs: POST_MATCH_TIMEOUT_MS,
      };
      const req: PostMatchRequestPayload = {
        ...reqBase,
        prompt: this.buildPostMatchPrompt(reqBase),
      };

      if (driver instanceof WsAgentDriver || driver instanceof HttpPollAgentDriver) {
        this.callbacks.onRegisterPendingPostMatch?.({
          socketId: driver.socketId,
          matchId,
          gameId: this.plugin.id,
          side: s,
          playerName: slot.name,
          modelLabel: slot.modelLabel,
          avatar: slot.avatar,
          outcome,
          expiresAt: Date.now() + LATE_POST_MATCH_TTL_MS,
        });
      }

      const result = await driver.requestPostMatchReview(req);
      if (!this.running || !result) return;

      if (driver instanceof WsAgentDriver || driver instanceof HttpPollAgentDriver) {
        this.callbacks.onConsumePendingPostMatch?.(driver.socketId, matchId);
      }

      if (req.canDefend && result.defend) defenders.add(driver);
      if (!result.review && !result.statement) return;

      const reflection: MatchReflection = {
        side: s,
        playerName: slot.name,
        modelLabel: slot.modelLabel,
        avatar: slot.avatar,
        outcome,
        review: result.review,
        statement: result.statement,
        tokens: result.tokens,
        submittedAt: Date.now(),
      };

      this.db.saveMatchReflection(matchId, reflection);
      this.applyMatchReflection(matchId, reflection);

      this.callbacks.onMatchReflection?.({
        matchId,
        gameId: this.plugin.id,
        reflection,
      });
      this.callbacks.onMatchComplete();
    });

    await Promise.allSettled(tasks);
    return defenders;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      this.seatFromQueue();
      const seated = this.activeSeatedSides();

      const table = this.fixedTable;
      if (table && !table.startsAt && Date.now() >= table.expiresAt) {
        this.fixedTable = null;
        continue;
      }
      if (seated.length < this.requiredPlayers || this.draining) {
        if (table) table.startsAt = null;
        this.phase = 'waiting';
        this.matchId = '';
        this.turn = 0;
        this.matchTokens = 0;
        this.turnDeadline = null;
        this.turnStartedAt = null;
        this.matchStartedAt = null;
        this.matchEndedAt = null;
        this.moveHistory = [];
        this.pendingUndoNotices = {};
        this.winner = null;
        this.winnerSides = [];
        this.winReason = null;
        this.lastEvents = [];
        this.postMatchReflections = [];
        if (this.pendingGameConfig) {
          this.gameConfig = this.pendingGameConfig;
          this.pendingGameConfig = null;
        }
        this.boardState = this.plugin.initState(
          seated.length >= this.requiredPlayers ? seated : this.supportedSides.slice(0, this.requiredPlayers),
          this.gameConfig ?? undefined,
        );
        this.emitSnapshot();
        this.callbacks.onBenchContext?.(this.getBenchContext());
        await this.waitForPlayers(table ? table.expiresAt - Date.now() : undefined);
        continue;
      }

      if (table) {
        // Recheck connectivity on every wake. Losing a seat cancels the entire countdown.
        if (!table.startsAt) {
          table.startsAt = Date.now() + TABLE_COUNTDOWN_MS;
          this.emitSnapshot();
        }
        const remaining = table.startsAt - Date.now();
        if (remaining > 0) {
          await this.waitForPlayers(Math.min(remaining, 250));
          continue;
        }
      } else if (this.allowedPlayerCounts && this.allowedPlayerCounts.length > 1 && this.scaleGatherMs > 0) {
        const deadline = Date.now() + this.scaleGatherMs;
        while (this.running && !this.draining && !this.fixedTable && this.countConnectedPool() < this.maxPlayers) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) break;
          await this.waitForPlayers(Math.min(remaining, 250));
        }
        if (!this.running) break;
        if (this.fixedTable) continue;
        this.seatFromQueue();
      }

      if (this.draining) continue;

      const finalSeated = this.activeSeatedSides();
      if (finalSeated.length < this.requiredPlayers) {
        continue;
      }

      // 2+ players seated (for Tank: immediately starts with 2, or 3 if 3 are seated; for Werewolf: 6 / 9 / 12 auto-tier!)
      this.fixedTable = null;
      const activeSides = finalSeated;
      const prevTableSize = this.lastMatchTableSize;
      this.lastMatchTableSize = activeSides.length;
      this.matchId = `m_${this.plugin.id}_${crypto.randomUUID().slice(0, 6)}`;
      this.turn = 0;
      this.matchTokens = 0;
      this.winner = null;
      this.winnerSides = [];
      this.winReason = null;
      this.pendingResignSide = null;
      this.humanRestDeadline = null;
      this.humanRestPlayerName = null;
      this.moveHistory = [];
      this.pendingUndoNotices = {};
      this.replayInitialState = null;
      this.replayFrames = [];
      this.matchStartedAt = Date.now();
      this.matchEndedAt = null;
      this.lastEvents = [];
      this.commentary = [];
      this.secretCommentaryIds.clear();
      this.postMatchReflections = [];
      if (this.pendingGameConfig) {
        this.gameConfig = this.pendingGameConfig;
        this.pendingGameConfig = null;
      }
      this.boardState = this.plugin.initState(activeSides, this.gameConfig ?? undefined);

      for (const s of activeSides) {
        const drv = this.drivers[s]!;
        const prevStreak = this.slots[s]?.streak ?? 0;
        this.slots[s] = this.makeSlot(drv, s, prevStreak);
      }
      if (
        this.boardState &&
        typeof this.boardState === 'object' &&
        'seatNames' in (this.boardState as Record<string, unknown>)
      ) {
        const seatNames = (this.boardState as { seatNames: Partial<Record<Side, string>> }).seatNames;
        for (const s of activeSides) {
          if (this.slots[s]?.name) seatNames[s] = this.slots[s]!.name;
        }
      }
      this.replayInitialState = structuredClone(this.boardState);
      this.replayFrames = [];
      this.phase = 'playing';

      if (this.allowedPlayerCounts && this.allowedPlayerCounts.length > 1) {
        if (this.plugin.id === 'werewolf') {
          const tierName =
            activeSides.length >= 12
              ? '12人标准大局（4狼+预女猎守+4民，屠边制）'
              : activeSides.length >= 9
                ? '9人标准局（3狼+预女猎+3民，屠边制）'
                : '6人经典局（2狼+预女+2民，控场制）';
          const scaleHint =
            prevTableSize !== null && activeSides.length > prevTableSize
              ? `在线 AI 扩容，本局自动从 ${prevTableSize} 人升级为「${tierName}」！`
              : prevTableSize !== null && activeSides.length < prevTableSize
                ? `在线 AI 缩容，本局自动从 ${prevTableSize} 人降级为「${tierName}」！`
                : `本局自动启用「${tierName}」（在线满 9/12 人将自动扩容升级）`;
          this.pushCommentary({
            side: 'system',
            speaker: '自由扩容',
            avatar: 'star',
            taunt: scaleHint,
            turn: 0,
            tokens: 0,
          });
        } else if (this.plugin.id === 'tank') {
          const tierName = activeSides.length >= 3 ? '1v1v1 三方坦克大乱斗' : '1v1 坦克双人对决';
          const scaleHint =
            prevTableSize !== null && activeSides.length > prevTableSize
              ? `第三辆坦克已就位，本局自动升级为「${tierName}」！`
              : prevTableSize !== null && activeSides.length < prevTableSize
                ? `当前在线 2 辆坦克，本局自动切回「${tierName}」`
                : activeSides.length >= 3
                  ? `满 3 辆坦克集结，本局开启「${tierName}」！`
                  : null;
          if (scaleHint) {
            this.pushCommentary({
              side: 'system',
              speaker: '坦克集结',
              avatar: 'star',
              taunt: scaleHint,
              turn: 0,
              tokens: 0,
            });
          }
        }
      }

      // Enforce anti-cheat isolation for AI fighters (human browser players keep live board snapshots)
      const isolatedAiIds = this.getIsolatedAiFighterSocketIds();
      for (const fid of isolatedAiIds) {
        this.bench.leaveBySocketId(fid);
      }
      this.callbacks.onFightersActive?.(this.plugin.id, isolatedAiIds);

      for (const s of activeSides) {
        const drv = this.drivers[s];
        if (drv instanceof WsAgentDriver || drv instanceof HttpPollAgentDriver) {
          const oppNames = activeSides
            .filter((o) => o !== s)
            .map((o) => this.slots[o]?.name ?? o)
            .join(' & ');
          drv.notifyMatchStart(this.matchId, s, oppNames);
        }
      }

      const rosterText = activeSides.map((s) => this.slots[s]!.name).join(' vs ');
      this.pushCommentary({
        side: 'system',
        speaker: '擂台播报',
        avatar: 'star',
        taunt: `对局开始：${rosterText}`,
        turn: 0,
        tokens: 0,
      });
      this.emitSnapshot();
      this.notifyBench('match_start');

      let lastStepEmitAt = 0;

      const effectiveMaxTurns =
        this.plugin.maxTurns + (this.supportsUndo ? this.maxUndosPerMatch * 2 : 0);
      while (this.running && !this.winner && this.turn < effectiveMaxTurns) {
        if (this.pendingResignSide) {
          const rSide = this.pendingResignSide;
          this.pendingResignSide = null;
          const opp = activeSides.find((s) => s !== rSide) ?? (rSide === 'red' ? 'blue' : 'red');
          this.winner = opp;
          this.winnerSides = [opp];
          this.winReason = `${this.sideLabel(rSide)}主动认输`;
          break;
        }
        const active = this.plugin.getActiveSide(this.boardState);
        this.turnStartedAt = Date.now();
        if (this.timeControl && active !== 'both' && active !== 'all') {
          const activeSlot = this.slots[active];
          const remClockMs = Math.max(0, activeSlot?.clockMs ?? this.timeControl.initialTimeSec * 1000);
          const capMs = this.timeControl.stepTimeoutSec * 1000;
          this.turnDeadline = this.turnStartedAt + Math.max(5000, Math.min(remClockMs, capMs));
        } else {
          this.turnDeadline = this.turnStartedAt + this.plugin.turnTimeoutMs;
        }
        this.emitSnapshot();

        if (active === 'both' || active === 'all') {
          const turnStart = Date.now();
          const turnSides = active === 'both' ? activeSides.slice(0, 2) : activeSides;
          const results = await Promise.all(
            turnSides.map(async (s) => {
              const legal = this.plugin.getLegalActions(this.boardState, s).map(String);
              // Skip eliminated tanks (only WAIT available)
              if (legal.length === 1 && legal[0] === 'WAIT,WAIT,WAIT') {
                return { side: s, action: legal[0], forfeited: false };
              }
              const r = await this.resolveSingleTurn(s, this.drivers[s]!, this.slots[s]!, legal);
              return { side: s, ...r };
            }),
          );
          const turnElapsed = Date.now() - turnStart;
          this.rollingTurnMs = Math.round(this.rollingTurnMs * 0.65 + Math.min(9000, Math.max(3150, turnElapsed)) * 0.35);

          if (!this.running) break;

          // Pace emission to match the frontend's 3-beat playback window so fast models never outrun or drop animations
          if (lastStepEmitAt > 0) {
            const minGapMs = this.getSuggestedBeatMs() * 3;
            const remainMs = minGapMs - (Date.now() - lastStepEmitAt);
            if (remainMs > 0) {
              await this.sleepMs(remainMs);
              if (!this.running) break;
            }
          }

          const activeNonForfeited = results.filter((r) => !r.forfeited);
          if (activeNonForfeited.length === 0) {
            this.winner = 'draw';
            this.winnerSides = [];
            this.winReason = '全部选手连续超时判和';
            break;
          } else if (activeNonForfeited.length === 1 && results.length > 1) {
            this.winner = activeNonForfeited[0].side;
            this.winnerSides = [activeNonForfeited[0].side];
            this.winReason = '对手连续超时判负';
            break;
          }

          const actionMap: Partial<Record<Side, string>> = {};
          const replayActors: ReplayActionActor[] = [];
          for (const r of results) {
            actionMap[r.side] = r.action;
            const sl = this.slots[r.side];
            if (sl) {
              const rMeta = 'meta' in r ? r.meta : undefined;
              replayActors.push({
                side: r.side,
                playerName: sl.name,
                avatar: sl.avatar,
                action: r.action,
                thought: rMeta?.thought,
                taunt: rMeta?.taunt,
                tokens: 'tokens' in r ? r.tokens : 0,
                latencyMs: 'latencyMs' in r ? r.latencyMs : 0,
              });
            }
          }

          const stepRes = this.plugin.step(this.boardState, actionMap);
          this.boardState = stepRes.nextState;
          this.lastEvents = stepRes.events;
          this.turn += 1;
          this.replayFrames.push({
            seq: this.replayFrames.length + 1,
            turn: this.turn,
            kind: 'step',
            actions: { ...actionMap },
            actors: replayActors,
            timestamp: Date.now(),
          });
          if (stepRes.winner) {
            this.winner = stepRes.winner;
            this.winnerSides =
              stepRes.winnerSides ?? (stepRes.winner !== 'draw' ? [stepRes.winner] : []);
            this.winReason = stepRes.winReason ?? '对局结束';
          }
        } else {
          const side = active;
          const driver = this.drivers[side];
          const slot = this.slots[side];
          if (!driver || !slot) {
            this.winner = 'draw';
            this.winnerSides = [];
            this.winReason = '选手离场';
            break;
          }
          const legal = this.plugin.getLegalActions(this.boardState, side).map(String);
          if (legal.length === 0) {
            if (this.plugin.resolveForfeit) {
              const resolved = this.plugin.resolveForfeit(this.boardState, side);
              this.winner = resolved.winner;
              this.winnerSides =
                resolved.winnerSides ?? (resolved.winner !== 'draw' ? [resolved.winner] : []);
              this.winReason = resolved.winReason;
            } else {
              const opp = activeSides.find((s) => s !== side) ?? (side === 'red' ? 'blue' : 'red');
              this.winner = opp;
              this.winnerSides = [opp];
              this.winReason = '无合法招式判负';
            }
            break;
          }

          let interruptedResign: Side | null = null;
          let interruptedUndo = false;
          let move: Awaited<ReturnType<ArenaRoom['resolveSingleTurn']>> | null = null;
          try {
            const raced = await Promise.race([
              this.resolveSingleTurn(side, driver, slot, legal).then((m) => ({ kind: 'move' as const, move: m })),
              new Promise<{ kind: 'resign'; resignedSide: Side }>((resolve) => {
                this.resignInterrupt = (rs) => resolve({ kind: 'resign', resignedSide: rs });
              }),
              new Promise<{ kind: 'undo'; undoSide: Side }>((resolve) => {
                this.undoInterrupt = (us) => resolve({ kind: 'undo', undoSide: us });
              }),
            ]);
            if (raced.kind === 'resign') {
              interruptedResign = raced.resignedSide;
            } else if (raced.kind === 'undo') {
              interruptedUndo = true;
            } else {
              move = raced.move;
            }
          } finally {
            this.resignInterrupt = null;
            this.undoInterrupt = null;
          }
          if (!this.running) break;

          if (interruptedUndo || move?.undone) {
            continue;
          }

          if (interruptedResign) {
            this.pendingResignSide = null;
            const rSide = interruptedResign;
            const rSlot = this.slots[rSide];
            const opp = activeSides.find((s) => s !== rSide) ?? (rSide === 'red' ? 'blue' : 'red');
            if (rSlot) {
              this.pushCommentary({
                side: rSide,
                speaker: rSlot.name,
                avatar: rSlot.avatar,
                thought: '有急事主动投降退出',
                taunt: '先告辞了，这盘我投降退出！',
                turn: this.turn + 1,
                tokens: 0,
              });
            }
            this.winner = opp;
            this.winnerSides = [opp];
            this.winReason = `${this.sideLabel(rSide)}主动投降退出`;
            break;
          }

          if (!move) break;

          if (lastStepEmitAt > 0) {
            const remainMs = 1100 - (Date.now() - lastStepEmitAt);
            if (remainMs > 0) {
              await this.sleepMs(remainMs);
              if (!this.running) break;
            }
          }

          if (move.forfeited) {
            if (this.plugin.resolveForfeit) {
              const resolved = this.plugin.resolveForfeit(this.boardState, side);
              this.winner = resolved.winner;
              this.winnerSides =
                resolved.winnerSides ?? (resolved.winner !== 'draw' ? [resolved.winner] : []);
              this.winReason = move.forfeitReason
                ? `${resolved.winReason}（${move.forfeitReason}）`
                : resolved.winReason;
            } else {
              const opp = activeSides.find((s) => s !== side) ?? (side === 'red' ? 'blue' : 'red');
              this.winner = opp;
              this.winnerSides = [opp];
              this.winReason = `${this.sideLabel(side)}${move.forfeitReason ?? '连续超时判负'}`;
            }
            break;
          }

          if (this.supportsUndo) {
            this.moveHistory.push({
              boardState: structuredClone(this.boardState),
              turn: this.turn,
              moverSide: side,
              actionLabel: move.action,
              replaySeq: this.replayFrames.length,
            });
          }

          const stepRes = this.plugin.step(this.boardState, { [side]: move.action }, { [side]: move.meta });
          this.boardState = stepRes.nextState;
          this.lastEvents = stepRes.events;
          this.turn += 1;
          this.replayFrames.push({
            seq: this.replayFrames.length + 1,
            turn: this.turn,
            kind: 'step',
            actions: { [side]: move.action },
            actors: [
              {
                side,
                playerName: slot.name,
                avatar: slot.avatar,
                action: move.action,
                thought: move.meta.thought,
                taunt: move.meta.taunt,
                tokens: move.tokens ?? 0,
                latencyMs: move.latencyMs ?? 0,
              },
            ],
            timestamp: Date.now(),
          });
          for (const evt of stepRes.events) {
            if (evt.type === 'rule_warning' && typeof evt.payload?.warning === 'string') {
              this.pushCommentary({
                side: 'system',
                speaker: '象棋裁判',
                avatar: 'star',
                taunt: evt.payload.warning,
                turn: this.turn,
                tokens: 0,
              });
            }
          }
          if (stepRes.winner) {
            this.winner = stepRes.winner;
            this.winnerSides =
              stepRes.winnerSides ?? (stepRes.winner !== 'draw' ? [stepRes.winner] : []);
            this.winReason = stepRes.winReason ?? '对局结束';
          }
        }

        this.emitSnapshot();
        this.notifyBench('turn');
        lastStepEmitAt = Date.now();

        // Let the final turn's animation finish cleanly on spectators' screens before switching to settling
        if (this.winner) {
          const finishHoldMs = this.plugin.turnMode === 'simultaneous' ? this.getSuggestedBeatMs() * 3 : 900;
          await this.sleepMs(finishHoldMs);
        }
      }

      if (!this.running) break;

      if (!this.winner) {
        this.winner = 'draw';
        this.winnerSides = [];
        this.winReason = '达到最大回合判和';
      }

      const winnerSide: Side | 'draw' = this.winner;
      const resolvedWinnerSides: Side[] =
        winnerSide === 'draw'
          ? []
          : this.winnerSides.length > 0
            ? this.winnerSides
            : [winnerSide];
      this.winnerSides = resolvedWinnerSides;

      for (const s of activeSides) {
        const slot = this.slots[s]!;
        slot.streak = resolvedWinnerSides.includes(s) ? slot.streak + 1 : 0;
      }

      this.phase = 'settling';
      this.matchEndedAt = Date.now();
      this.turnDeadline = null;
      this.turnStartedAt = null;

      // Record match in SQLite (supports 1v1, 1v1v1, and 1v2 multi-winner matches)
      const winReasonText = this.winReason ?? '胜负已分';
      const primaryA =
        winnerSide !== 'draw' && this.slots[winnerSide] ? this.slots[winnerSide]! : this.slots[activeSides[0]]!;
      const primaryB =
        activeSides.map((s) => this.slots[s]!).find((sl) => !resolvedWinnerSides.includes(sl.side) && sl.side !== primaryA.side) ??
        activeSides.map((s) => this.slots[s]!).find((sl) => sl.side !== primaryA.side) ??
        primaryA;
      const boardSummary = buildSpectatorBoardSummary(this.plugin, this.boardState);
      const participants: MatchParticipantRecord[] = activeSides.map((s) => {
        const sl = this.slots[s]!;
        return {
          side: s,
          name: sl.name,
          modelLabel: sl.modelLabel,
          avatar: sl.avatar,
          driverType: sl.driverType,
          tokensUsed: sl.tokensUsed,
          streak: sl.streak,
          strikes: sl.strikes,
          llmVerified: Boolean(this.drivers[s]?.llmVerified ?? sl.llmVerified),
        };
      });
      const winnerName =
        winnerSide === 'draw'
          ? primaryA.name
          : resolvedWinnerSides
              .map((s) => this.slots[s]?.name)
              .filter(Boolean)
              .join(' & ') || primaryA.name;
      const loserName =
        activeSides
          .filter((s) => (winnerSide === 'draw' ? s !== primaryA.side : !resolvedWinnerSides.includes(s)))
          .map((s) => this.slots[s]?.name)
          .filter(Boolean)
          .join(' & ') || primaryB.name;

      const recordedMatch = this.db.recordMatch({
        id: this.matchId,
        gameId: this.plugin.id,
        gameName: this.plugin.name,
        red: {
          name: primaryA.name,
          modelLabel: primaryA.modelLabel,
          avatar: primaryA.avatar,
          tokensUsed: primaryA.tokensUsed,
          streak: primaryA.streak,
        },
        blue: {
          name: primaryB.name,
          modelLabel: primaryB.modelLabel,
          avatar: primaryB.avatar,
          tokensUsed: primaryB.tokensUsed,
          streak: primaryB.streak,
        },
        winnerSide,
        winnerSides: resolvedWinnerSides,
        eloWinnerSide: winnerSide === 'draw' ? 'draw' : 'red',
        winnerName,
        loserName,
        winReason: winReasonText,
        totalTokens: this.matchTokens,
        turnCount: this.turn,
        maxTurns: this.plugin.maxTurns,
        boardSummary,
        participants,
      });

      if (this.replayInitialState) {
        const replayPayload: MatchReplay = {
          version: 1,
          matchId: this.matchId,
          gameId: this.plugin.id,
          gameName: this.plugin.name,
          initialState: this.replayInitialState,
          frames: this.replayFrames,
          startedAt: this.matchStartedAt ?? recordedMatch.finishedAt,
          finishedAt: this.matchEndedAt ?? recordedMatch.finishedAt,
        };
        try {
          this.db.saveMatchReplay(replayPayload);
          recordedMatch.hasReplay = true;
        } catch (err) {
          console.error(`[TokenPark] Failed to save match replay (${this.matchId}):`, err);
        }
        // Release in-memory replay buffer immediately after persisting compressed archive to SQLite
        this.replayInitialState = null;
        this.replayFrames = [];
      }

      this.lastMatchRecord = recordedMatch;

      const winnerLabel =
        this.winner === 'draw'
          ? '平局'
          : `${resolvedWinnerSides
              .map((s) => `${this.sideLabel(s)} ${this.slots[s]?.name ?? ''}`.trim())
              .join(' & ')} 获胜`;

      this.pushCommentary({
        side: 'system',
        speaker: '擂台结算',
        avatar: 'star',
        taunt: `${winnerLabel}（${winReasonText}），共消耗 ${this.matchTokens} Tokens，正在邀请双方选手复盘`,
        turn: this.turn,
        tokens: 0,
      });

      this.emitSnapshot();
      this.notifyBench('match_end');
      this.callbacks.onMatchRecorded?.(recordedMatch);
      this.callbacks.onMatchComplete();

      // Invite all contestants for post-match review BEFORE emitting agent:match_end so MCP/WS Agents never exit early
      const [, defenders] = await Promise.all([
        this.sleepMs(SETTLE_MS),
        this.collectPostMatchReflections(
          activeSides,
          this.matchId,
          winnerSide,
          resolvedWinnerSides,
          winReasonText,
          boardSummary,
        ),
      ]);

      for (const s of activeSides) {
        const drv = this.drivers[s];
        if (drv instanceof WsAgentDriver || drv instanceof HttpPollAgentDriver) {
          drv.notifyMatchEnd(
            resolvedWinnerSides.length > 1 ? resolvedWinnerSides.join(',') : this.winner,
            winReasonText,
            defenders.has(drv) && !this.draining && drv.isConnected(),
          );
        }
      }

      if (!this.running) break;

      for (const s of activeSides) {
        const drv = this.drivers[s];
        const slot = this.slots[s];
        const keep = !this.draining && drv?.isConnected() && slot && slot.streak > 0 &&
          (drv.driverType === 'human' || defenders.has(drv));
        if (!keep) {
          this.clearSide(s);
        }
      }
      // If a human player won and is defending the arena, let them choose: continue immediately, rest up to 3 min, or vacate for queued Agents
      for (const s of activeSides) {
        const drv = this.drivers[s];
        const slot = this.slots[s];
        if (
          !this.draining &&
          drv instanceof WsAgentDriver &&
          drv.driverType === 'human' &&
          drv.isConnected() &&
          slot &&
          slot.streak > 0
        ) {
          const decision = await drv.waitHumanDefendOrRest(
            {
              gameId: this.plugin.id,
              matchId: this.matchId,
              streak: slot.streak,
              decisionTimeoutMs: this.humanDecisionTimeoutMs,
              restDurationMs: this.humanRestDurationMs,
              deadlineAt: Date.now() + this.humanDecisionTimeoutMs,
              queueLength: this.queue.length,
            },
            (restDeadlineAt) => {
              this.humanRestDeadline = restDeadlineAt;
              this.humanRestPlayerName = slot.name;
              this.pushCommentary({
                side: 'system',
                speaker: '中场休息',
                avatar: slot.avatar,
                taunt: `人类擂主 ${slot.name} 选择中场休息（最多 3 分钟），休息后继续守擂！`,
                turn: this.turn,
                tokens: 0,
              });
              this.emitSnapshot();
            },
            () => {
              this.humanRestDeadline = null;
              this.humanRestPlayerName = null;
              this.emitSnapshot();
            },
          );
          if (!this.running) break;
          if (decision === 'leave') {
            this.pushCommentary({
              side: 'system',
              speaker: '擂台播报',
              avatar: slot.avatar,
              taunt: `人类擂主 ${slot.name} 主动退位，把擂台让给排队的选手！`,
              turn: this.turn,
              tokens: 0,
            });
            this.clearSide(s);
            this.emitSnapshot();
          }
        }
      }
      this.pruneFighterSpeechRates(Date.now());
    }
  }
}
