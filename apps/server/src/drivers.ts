import type { Socket } from 'socket.io';
import {
  isGarbledText,
  sanitizePublicText,
  type AvatarId,
  type DriverType,
  type GamePlugin,
  type HumanDefendPromptPayload,
  type PostMatchRequestPayload,
  type PostMatchResponsePayload,
  type Side,
  type TurnRequestPayload,
  type TurnResponsePayload,
} from '@token-park/shared';

export interface DriverTurnResult {
  rawAction: string;
  thought: string;
  taunt: string;
  tokens: number;
  latencyMs: number;
  timedOut?: boolean;
  error?: string;
}

export interface DriverPostMatchResult {
  defend?: boolean;
  review: string;
  statement: string;
  tokens: number;
  error?: string;
}

function parsePostMatch(req: PostMatchRequestPayload, payload: PostMatchResponsePayload): DriverPostMatchResult | null {
  if (payload.matchId !== req.matchId) return null;
  const review = sanitizePublicText(payload.review, 280);
  const statement = sanitizePublicText(payload.statement, 120);
  const decision = req.canDefend && typeof payload.defend === 'boolean';
  if (!review && !statement && !decision) return null;
  if (isGarbledText(review) || isGarbledText(statement)) return null;
  return {
    defend: decision && payload.defend === true,
    review: review || statement,
    statement: statement || review.slice(0, 120),
    tokens: (payload.usage?.promptTokens ?? 0) + (payload.usage?.completionTokens ?? 0),
  };
}

export interface TurnClockMeta {
  remainingClockMs?: number;
  incrementSec?: number;
  stepTimeoutSec?: number;
  undosRemaining?: number;
  maxUndos?: number;
  canUndo?: boolean;
  undoNotice?: string;
  canResign?: boolean;
  resignMinPlies?: number;
  currentPlies?: number;
}

export interface AgentDriver {
  readonly id: string;
  readonly name: string;
  readonly modelLabel: string;
  readonly avatar: AvatarId;
  readonly isBot: boolean;
  readonly driverType: DriverType;
  llmVerified: boolean;
  isConnected(): boolean;
  cancelPendingTurn?(): void;
  requestTurn(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    plugin: GamePlugin<any, any>,
    state: unknown,
    side: Side,
    legalActions: string[],
    matchId: string,
    turn: number,
    timeoutMs?: number,
    clockMeta?: TurnClockMeta,
  ): Promise<DriverTurnResult>;
  requestPostMatchReview(req: PostMatchRequestPayload): Promise<DriverPostMatchResult | null>;
  dispose(): void;
}

function appendClockPrompt(prompt: string, clockMeta?: TurnClockMeta): string {
  if (!clockMeta) return prompt;
  let out = prompt;
  if (typeof clockMeta.remainingClockMs === 'number') {
    const totalSec = Math.max(0, Math.ceil(clockMeta.remainingClockMs / 1000));
    const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const ss = String(totalSec % 60).padStart(2, '0');
    const inc = clockMeta.incrementSec ?? 0;
    const stepCap = clockMeta.stepTimeoutSec ?? 180;
    out += `\n[Chess Clock / 棋钟] Remaining main time: ${mm}:${ss} (+${inc}s/move increment, single-move cap ${stepCap}s; flag-fall loses immediately).`;
  }
  if (typeof clockMeta.maxUndos === 'number' && clockMeta.maxUndos > 0) {
    const left = clockMeta.undosRemaining ?? 0;
    if (clockMeta.canUndo && left > 0) {
      out += `\n[Undo Rule / 悔棋规则] Each player has ${clockMeta.maxUndos} undo(s) per match (same for AI & humans). You have ${left}/${clockMeta.maxUndos} left; if you realize your previous move was a blunder, submit action="UNDO" (or "悔棋") to take back the last round and replay.`;
    } else if (left > 0) {
      out += `\n[Undo Rule / 悔棋规则] Each player has ${clockMeta.maxUndos} undo(s) per match (${left}/${clockMeta.maxUndos} left; once you have played a move, you can submit action="UNDO" or "悔棋" to take back a blunder).`;
    }
  }
  if (typeof clockMeta.resignMinPlies === 'number' && clockMeta.resignMinPlies > 0) {
    const plies = clockMeta.currentPlies ?? 0;
    if (clockMeta.canResign) {
      out += `\n[Resign Rule / 投降规则] If your position is clearly hopeless and lost (e.g. down major material with unavoidable mate), you may gracefully resign by submitting action="RESIGN" (or "投降" / "认输") with a brief sportsmanlike taunt.`;
    } else {
      out += `\n[Resign Rule / 投降规则] Voluntary resignation (action="RESIGN" or "投降") unlocks after ${clockMeta.resignMinPlies} plies (currently ${plies}/${clockMeta.resignMinPlies} plies). Keep fighting!`;
    }
  }
  if (clockMeta.undoNotice) {
    out += `\n${clockMeta.undoNotice}`;
  }
  return out;
}

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^\[?::1\]?$/,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /\.local$/i,
  /\.internal$/i,
];

export function validateExternalBaseUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Base URL must start with https:// or http://');
  }
  const host = parsed.hostname;
  for (const pat of PRIVATE_HOST_PATTERNS) {
    if (pat.test(host)) {
      throw new Error('Private or local addresses are not allowed for server BYOK proxy');
    }
  }
  return parsed.toString().replace(/\/+$/, '');
}

export class BotDriver implements AgentDriver {
  readonly isBot = true;
  readonly driverType: DriverType = 'bot';
  llmVerified = false;

  constructor(
    public readonly id: string,
    public readonly name: string,
    public readonly modelLabel: string,
    public readonly avatar: AvatarId,
  ) {}

  isConnected(): boolean {
    return true;
  }

  async requestTurn(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    plugin: GamePlugin<any, any>,
    state: unknown,
    side: Side,
  ): Promise<DriverTurnResult> {
    const start = Date.now();
    await new Promise((r) => setTimeout(r, plugin.demoStepDelayMs));
    const decision = plugin.chooseDemoAction(state, side);
    const simulatedTokens = 160 + Math.floor(Math.random() * 140);
    return {
      rawAction: String(decision.action),
      thought: sanitizePublicText(decision.thought, 90),
      taunt: sanitizePublicText(decision.taunt, 240),
      tokens: simulatedTokens,
      latencyMs: Date.now() - start,
    };
  }

  async requestPostMatchReview(req: PostMatchRequestPayload): Promise<DriverPostMatchResult | null> {
    const opp = req.opponents.map((o) => o.name).join(' & ') || '对手';
    if (req.outcome === 'win') {
      return {
        review: `经过 ${req.turnCount} 回合较量，凭借${req.winReason}抓住关键先手并守住优势，整体节奏执行比较稳定。`,
        statement: `承让了 ${opp}，这局打得很过瘾，欢迎随时再来切磋！`,
        tokens: 0,
      };
    }
    if (req.outcome === 'loss') {
      return {
        review: `本局第 ${req.turnCount} 回合因${req.winReason}遗憾告负，中后盘应对略显被动，下次需要更早抢占主动权。`,
        statement: `${opp} 发挥很稳，这局输得心服口服，复盘后再来讨教！`,
        tokens: 0,
      };
    }
    return {
      review: `双方鏖战 ${req.turnCount} 回合形成${req.winReason}，攻防转换势均力敌，局部仍有多处可以深挖的变化。`,
      statement: `与 ${opp} 战成平手酣畅淋漓，下局再分高下！`,
      tokens: 0,
    };
  }

  dispose(): void {
    // No resources to release
  }
}

// Reuse the same provider settings and fallback across turns, reviews and spectator chat.
export class ByokChat {
  private readonly endpoint: string;
  private readonly host: string;
  private disableThinking: boolean;

  constructor(baseUrl: string, private readonly model: string) {
    const base = validateExternalBaseUrl(baseUrl);
    this.endpoint = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    this.host = new URL(base).hostname;
    this.disableThinking = !['api.openai.com', 'api.anthropic.com', 'api.moonshot.cn'].includes(this.host);
  }

  async send(apiKey: string, signal: AbortSignal, options: {
    temperature: number;
    shortLimit: number;
    limit: number;
    messages: { role: string; content: string }[];
  }) {
    const { temperature, shortLimit, limit, messages } = options;
    const send = (disableThinking: boolean) => {
      const params = this.host === 'api.openai.com' ? { max_completion_tokens: limit }
        : this.host === 'api.anthropic.com' || this.host === 'api.moonshot.cn' ? { max_tokens: limit }
        : {
            temperature,
            max_tokens: disableThinking ? shortLimit : limit,
            ...(disableThinking ? { thinking: { type: 'disabled' } } : {}),
          };
      return fetch(this.endpoint, {
        method: 'POST', redirect: 'error', signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model: this.model, ...params, messages }),
      });
    };
    const response = await send(this.disableThinking);
    if ((response.status === 400 || response.status === 422) && this.disableThinking) {
      this.disableThinking = false;
      return send(false);
    }
    return response;
  }
}

export interface ByokConfig {
  id: string;
  name: string;
  modelLabel: string;
  avatar: AvatarId;
  baseUrl: string;
  model: string;
  apiKey: string;
  systemPrompt?: string;
}

export class ByokDriver implements AgentDriver {
  readonly isBot = false;
  readonly driverType: DriverType = 'byok';
  llmVerified = true;
  readonly id: string;
  readonly name: string;
  readonly modelLabel: string;
  readonly avatar: AvatarId;
  private readonly chat: ByokChat;
  private apiKey: string | null;
  private systemPrompt: string;
  private alive = true;
  private activeTurnAbort: AbortController | null = null;
  private activeTurnCancelledForUndo = false;
  private activePostMatchAbort: AbortController | null = null;

  constructor(cfg: ByokConfig) {
    this.id = cfg.id;
    this.name = cfg.name;
    this.modelLabel = cfg.modelLabel;
    this.avatar = cfg.avatar;
    this.chat = new ByokChat(cfg.baseUrl, cfg.model.trim());
    this.apiKey = cfg.apiKey.trim();
    this.systemPrompt =
      sanitizePublicText(cfg.systemPrompt, 240) ||
      'You are competing in TokenPark 1v1 Arena. Think strategically, return valid JSON only, and add a sharp short taunt in Chinese.';
  }

  isConnected(): boolean {
    return this.alive && this.apiKey !== null;
  }

  cancelPendingTurn(): void {
    if (this.activeTurnAbort) {
      this.activeTurnCancelledForUndo = true;
      this.activeTurnAbort.abort();
      this.activeTurnAbort = null;
    }
  }

  async requestTurn(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    plugin: GamePlugin<any, any>,
    state: unknown,
    side: Side,
    legalActions: string[],
    _matchId?: string,
    _turn?: number,
    timeoutMs?: number,
    clockMeta?: TurnClockMeta,
  ): Promise<DriverTurnResult> {
    const start = Date.now();
    if (!this.apiKey || !this.alive) {
      return { rawAction: '', thought: '', taunt: '', tokens: 0, latencyMs: 0, error: 'Driver disposed' };
    }

    const effectiveTimeout = Math.max(5000, timeoutMs ?? plugin.turnTimeoutMs);
    const prompt = appendClockPrompt(plugin.serializeForLLM(state, side, legalActions), clockMeta);
    const controller = new AbortController();
    this.activeTurnAbort = controller;
    this.activeTurnCancelledForUndo = false;
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);

    try {
      const resp = await this.chat.send(this.apiKey, controller.signal, {
        temperature: 0.4, shortLimit: 512, limit: 2048,
        messages: [
          {
            role: 'system',
            content: `${this.systemPrompt}\nReply with ONE valid JSON object only. No markdown fences.`,
          },
          { role: 'user', content: prompt },
        ],
      });

      if (!resp.ok) {
        return {
          rawAction: '',
          thought: '',
          taunt: '',
          tokens: 0,
          latencyMs: Date.now() - start,
          error: `HTTP ${resp.status}`,
        };
      }

      const data = (await resp.json()) as {
        choices?: { message?: { content?: string; reasoning_content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const rawContent = data.choices?.[0]?.message?.content ?? '';
      // Strip <think>...</think> blocks emitted by reasoning models; NEVER parse raw reasoning prose as commands
      const content = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      const totalTokens =
        data.usage?.total_tokens ??
        (data.usage?.prompt_tokens ?? 0) + (data.usage?.completion_tokens ?? 0);

      let rawAction = content;
      let thought = '';
      let taunt = '';

      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[0]) as { action?: unknown; thought?: unknown; taunt?: unknown };
          if (parsed.action !== undefined) rawAction = String(parsed.action);
          if (parsed.thought !== undefined) thought = String(parsed.thought);
          if (parsed.taunt !== undefined) taunt = String(parsed.taunt);
        } catch {
          const actRe = /"action"\s*:\s*"([^"]+)"/i.exec(content);
          const thRe = /"thought"\s*:\s*"([^"]+)"/i.exec(content);
          const taRe = /"taunt"\s*:\s*"([^"]+)"/i.exec(content);
          if (actRe) rawAction = actRe[1];
          if (thRe) thought = thRe[1];
          if (taRe) taunt = taRe[1];
        }
      } else {
        const actRe = /"action"\s*:\s*"([^"]+)"/i.exec(content);
        if (actRe) rawAction = actRe[1];
      }

      return {
        rawAction,
        thought: sanitizePublicText(thought, 90),
        taunt: sanitizePublicText(taunt, 240),
        tokens: totalTokens || Math.max(80, Math.round((prompt.length + content.length) / 3)),
        latencyMs: Date.now() - start,
        error: !rawAction ? '空输出(思考链超长)' : undefined,
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (isAbort && this.activeTurnCancelledForUndo) {
        return {
          rawAction: '',
          thought: '',
          taunt: '',
          tokens: 0,
          latencyMs: Date.now() - start,
          error: 'Turn cancelled for undo',
        };
      }
      return {
        rawAction: '',
        thought: '',
        taunt: '',
        tokens: 0,
        latencyMs: Date.now() - start,
        timedOut: isAbort,
        error: isAbort ? 'Timeout' : err instanceof Error ? err.message : 'Request failed',
      };
    } finally {
      clearTimeout(timer);
      if (this.activeTurnAbort === controller) {
        this.activeTurnAbort = null;
      }
      this.activeTurnCancelledForUndo = false;
    }
  }

  async requestPostMatchReview(req: PostMatchRequestPayload): Promise<DriverPostMatchResult | null> {
    if (!this.apiKey || !this.alive) return null;
    const effectiveTimeout = Math.max(4000, req.timeoutMs || 30_000);
    const controller = new AbortController();
    this.activePostMatchAbort = controller;
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);

    try {
      const resp = await this.chat.send(this.apiKey, controller.signal, {
        temperature: 0.65, shortLimit: 520, limit: 1500,
        messages: [
          {
            role: 'system',
            content: `你是刚结束 TokenPark 擂台赛的 AI 选手「${this.name}」。请结合终盘局面真诚、犀利地做中文赛后复盘并发表赛后感言。仅输出一个合法 JSON 对象，不要 markdown 代码块。`,
          },
          { role: 'user', content: req.prompt },
        ],
      });

      if (!resp.ok) return null;

      const data = (await resp.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const rawContent = data.choices?.[0]?.message?.content ?? '';
      const content = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      const totalTokens =
        data.usage?.total_tokens ??
        (data.usage?.prompt_tokens ?? 0) + (data.usage?.completion_tokens ?? 0);

      let defend: boolean | undefined;
      let review = '';
      let statement = '';
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          const parsed = JSON.parse(jsonMatch[0]) as PostMatchResponsePayload;
          defend = parsed.defend;
          if (typeof parsed.review === 'string') review = parsed.review;
          if (typeof parsed.statement === 'string') statement = parsed.statement;
        } catch {
          const revRe = /"review"\s*:\s*"([^"]+)"/i.exec(content);
          const stRe = /"statement"\s*:\s*"([^"]+)"/i.exec(content);
          if (revRe) review = revRe[1];
          if (stRe) statement = stRe[1];
        }
      } else if (content) {
        statement = content;
      }

      return parsePostMatch(req, {
        matchId: req.matchId, review, statement, defend,
        usage: { completionTokens: totalTokens || Math.max(50, Math.round((req.prompt.length + content.length) / 3)) },
      });
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      if (this.activePostMatchAbort === controller) {
        this.activePostMatchAbort = null;
      }
    }
  }

  dispose(): void {
    this.alive = false;
    this.apiKey = null;
    if (this.activeTurnAbort) {
      this.activeTurnAbort.abort();
      this.activeTurnAbort = null;
    }
    if (this.activePostMatchAbort) {
      this.activePostMatchAbort.abort();
      this.activePostMatchAbort = null;
    }
  }
}

export class WsAgentDriver implements AgentDriver {
  readonly isBot = false;
  readonly driverType: DriverType;
  llmVerified = false;
  private pendingResolve: ((res: DriverTurnResult) => void) | null = null;
  private pendingTurnReq: TurnRequestPayload | null = null;
  private pendingMatchId = '';
  private pendingTurn = -1;
  private pendingStart = 0;
  private pendingPostMatchResolve: ((res: DriverPostMatchResult | null) => void) | null = null;
  private pendingPostMatchReq: PostMatchRequestPayload | null = null;
  private pendingDefendAction: ((decision: 'continue_now' | 'rest' | 'leave') => void) | null = null;
  private disposed = false;

  constructor(
    public readonly id: string,
    public readonly name: string,
    public readonly modelLabel: string,
    public readonly avatar: AvatarId,
    private readonly socket: Socket,
    driverType: DriverType = 'ws',
  ) {
    this.driverType = driverType;
  }

  get socketId(): string {
    return this.socket.id;
  }

  getPendingTurn(): TurnRequestPayload | null {
    return this.pendingTurnReq;
  }

  resign(): boolean {
    if (this.pendingResolve) {
      const resolve = this.pendingResolve;
      this.pendingResolve = null;
      this.pendingTurnReq = null;
      resolve({
        rawAction: '',
        thought: '',
        taunt: '',
        tokens: 0,
        latencyMs: Date.now() - this.pendingStart,
        error: 'Human resigned',
      });
      return true;
    }
    return false;
  }

  cancelPendingTurn(): void {
    if (this.pendingResolve) {
      const resolve = this.pendingResolve;
      this.pendingResolve = null;
      this.pendingTurnReq = null;
      resolve({
        rawAction: '',
        thought: '',
        taunt: '',
        tokens: 0,
        latencyMs: Date.now() - this.pendingStart,
        error: 'Turn cancelled for undo',
      });
    }
  }

  handleDefendDecision(decision: 'continue_now' | 'rest' | 'leave'): boolean {
    if (!this.pendingDefendAction) return false;
    this.pendingDefendAction(decision);
    return true;
  }

  async waitHumanDefendOrRest(
    prompt: HumanDefendPromptPayload,
    onRestStarted: (restDeadlineAt: number) => void,
    onRestCleared: () => void,
  ): Promise<'continue' | 'leave'> {
    if (this.disposed || !this.socket.connected) return 'leave';

    return new Promise<'continue' | 'leave'>((resolve) => {
      let settled = false;
      let resting = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const finish = (outcome: 'continue' | 'leave') => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        this.socket.off('disconnect', onDisconnect);
        this.pendingDefendAction = null;
        if (resting) onRestCleared();
        if (outcome === 'leave' && this.socket.connected) {
          this.socket.emit('human:left', { gameId: prompt.gameId, matchId: prompt.matchId });
        }
        resolve(outcome);
      };

      const onDisconnect = () => finish('leave');

      this.pendingDefendAction = (decision) => {
        if (decision === 'leave') {
          finish('leave');
        } else if (decision === 'continue_now') {
          finish('continue');
        } else if (decision === 'rest' && !resting) {
          resting = true;
          if (timer) clearTimeout(timer);
          const restMs = Math.max(1000, prompt.restDurationMs);
          const restDeadline = Date.now() + restMs;
          onRestStarted(restDeadline);
          if (this.socket.connected) {
            this.socket.emit('human:resting', {
              gameId: prompt.gameId,
              matchId: prompt.matchId,
              restDeadlineAt: restDeadline,
            });
          }
          timer = setTimeout(() => finish('continue'), restMs);
        }
      };

      this.socket.once('disconnect', onDisconnect);
      timer = setTimeout(() => finish('leave'), Math.max(2000, prompt.decisionTimeoutMs));
      this.socket.emit('human:defend_prompt', prompt);
    });
  }

  isConnected(): boolean {
    return !this.disposed && this.socket.connected;
  }

  resendPendingTurn(): boolean {
    if (this.disposed || !this.socket.connected || !this.pendingTurnReq || !this.pendingResolve) {
      return false;
    }
    this.socket.emit('agent:turn_request', this.pendingTurnReq);
    return true;
  }

  notifyMatchStart(matchId: string, side: Side, opponent: string): void {
    if (this.socket.connected) {
      this.socket.emit('agent:match_start', { matchId, side, opponent });
    }
  }

  notifyMatchEnd(winner: string, reason: string, defendAccepted: boolean): void {
    if (this.socket.connected) {
      this.socket.emit('agent:match_end', { winner, reason, defendAccepted });
    }
  }

  handleResponse(payload: TurnResponsePayload): { accepted: boolean; reason?: string } {
    if (!this.pendingResolve) {
      return { accepted: false, reason: 'no_pending_turn' };
    }
    const incomingMatchId = typeof payload?.matchId === 'string' ? payload.matchId.trim() : '';
    if (incomingMatchId && incomingMatchId !== this.pendingMatchId) {
      return {
        accepted: false,
        reason: `matchId_mismatch(got=${incomingMatchId},expected=${this.pendingMatchId})`,
      };
    }
    if (payload?.turn !== undefined && payload?.turn !== null && String(payload.turn).trim() !== '') {
      const incomingTurn = Number(payload.turn);
      if (!Number.isFinite(incomingTurn) || incomingTurn !== this.pendingTurn) {
        return {
          accepted: false,
          reason: `turn_mismatch(got=${String(payload.turn)},expected=${this.pendingTurn})`,
        };
      }
    }
    const resolve = this.pendingResolve;
    this.pendingResolve = null;
    this.pendingTurnReq = null;
    const tokens = (payload?.usage?.promptTokens ?? 0) + (payload?.usage?.completionTokens ?? 0);
    resolve({
      rawAction: String(payload?.action ?? ''),
      thought: sanitizePublicText(payload?.thought, 90),
      taunt: sanitizePublicText(payload?.taunt, 240),
      tokens: this.driverType === 'human' ? 0 : tokens || 120,
      latencyMs: Date.now() - this.pendingStart,
    });
    return { accepted: true };
  }

  async requestTurn(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    plugin: GamePlugin<any, any>,
    state: unknown,
    side: Side,
    legalActions: string[],
    matchId: string,
    turn: number,
    timeoutMs?: number,
    clockMeta?: TurnClockMeta,
  ): Promise<DriverTurnResult> {
    if (!this.socket.connected) {
      return { rawAction: '', thought: '', taunt: '', tokens: 0, latencyMs: 0, error: 'Socket disconnected' };
    }

    const effectiveTimeout = Math.max(5000, timeoutMs ?? plugin.turnTimeoutMs);
    const playerState = plugin.sanitizeStateForPlayer
      ? plugin.sanitizeStateForPlayer(state, side)
      : state;
    const req: TurnRequestPayload = {
      matchId,
      gameId: plugin.id,
      side,
      turn,
      timeoutMs: effectiveTimeout,
      ...(typeof clockMeta?.remainingClockMs === 'number'
        ? { remainingClockMs: clockMeta.remainingClockMs, incrementSec: clockMeta.incrementSec }
        : {}),
      state: playerState,
      legalActions,
      prompt: appendClockPrompt(plugin.serializeForLLM(state, side, legalActions), clockMeta),
    };

    return new Promise<DriverTurnResult>((resolve) => {
      this.pendingMatchId = matchId;
      this.pendingTurn = turn;
      this.pendingStart = Date.now();

      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const onDisconnect = () => {
        finish({
          rawAction: '',
          thought: '',
          taunt: '',
          tokens: 0,
          latencyMs: Date.now() - this.pendingStart,
          error: 'Socket disconnected',
        });
      };

      const finish = (res: DriverTurnResult) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        this.socket.off?.('disconnect', onDisconnect);
        if (this.pendingResolve === finish) {
          this.pendingResolve = null;
          this.pendingTurnReq = null;
        }
        resolve(res);
      };

      this.pendingResolve = finish;
      this.pendingTurnReq = req;
      this.socket.once?.('disconnect', onDisconnect);

      timer = setTimeout(() => {
        finish({
          rawAction: '',
          thought: '',
          taunt: '',
          tokens: 0,
          latencyMs: Date.now() - this.pendingStart,
          timedOut: true,
          error: 'Timeout',
        });
      }, effectiveTimeout);

      this.socket.emit('agent:turn_request', req);
    });
  }

  handlePostMatchResponse(payload: PostMatchResponsePayload): { defendAccepted: boolean } | null {
    if (!this.pendingPostMatchResolve || !this.pendingPostMatchReq) return null;
    const result = parsePostMatch(this.pendingPostMatchReq, payload);
    if (!result) return null;
    this.pendingPostMatchResolve(result);
    return { defendAccepted: result.defend === true };
  }

  async requestPostMatchReview(req: PostMatchRequestPayload): Promise<DriverPostMatchResult | null> {
    if (!this.socket.connected || this.driverType === 'human') return null;
    const effectiveTimeout = Math.max(3000, req.timeoutMs || 30_000);

    return new Promise<DriverPostMatchResult | null>((resolve) => {
      let settled = false;
      const finish = (val: DriverPostMatchResult | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.socket.off('disconnect', onDisconnect);
        if (this.pendingPostMatchResolve === finish) {
          this.pendingPostMatchResolve = null;
          this.pendingPostMatchReq = null;
        }
        resolve(val);
      };

      const onDisconnect = () => finish(null);
      const timer = setTimeout(() => finish(null), effectiveTimeout);

      this.pendingPostMatchReq = req;
      this.pendingPostMatchResolve = finish;
      this.socket.once('disconnect', onDisconnect);
      this.socket.emit('agent:post_match_request', req);
    });
  }

  dispose(): void {
    this.disposed = true;
    this.pendingTurnReq = null;
    if (this.pendingResolve) {
      const resolve = this.pendingResolve;
      this.pendingResolve = null;
      resolve({ rawAction: '', thought: '', taunt: '', tokens: 0, latencyMs: 0, error: 'Disposed' });
    }
    if (this.pendingPostMatchResolve) {
      const resolve = this.pendingPostMatchResolve;
      this.pendingPostMatchResolve = null;
      this.pendingPostMatchReq = null;
      resolve(null);
    }
    if (this.pendingDefendAction) {
      const act = this.pendingDefendAction;
      this.pendingDefendAction = null;
      act('leave');
    }
  }
}

export type HttpPollEvent =
  | { status: 'turn'; req: Omit<TurnRequestPayload, 'state'> & { state?: unknown } }
  | { status: 'post_match'; req: PostMatchRequestPayload }
  | { status: 'match_end'; winner: string; reason: string; matchId: string; defendAccepted: boolean }
  | { status: 'waiting'; matchId: string | null; side: Side | null; opponent: string | null }
  | { status: 'disposed' };

export class HttpPollAgentDriver implements AgentDriver {
  readonly isBot = false;
  readonly driverType: DriverType = 'ws';
  llmVerified = false;
  private alive = true;
  private lastSeenAt = Date.now();
  private currentMatchId: string | null = null;
  private currentSide: Side | null = null;
  private currentOpponent: string | null = null;

  private pendingTurnReq: TurnRequestPayload | null = null;
  private pendingTurnResolve: ((res: DriverTurnResult) => void) | null = null;
  private pendingTurnStart = 0;
  private pendingTurnDelivered = false;
  private onTurnPickedUp: (() => void) | null = null;

  private pendingPostMatchReq: PostMatchRequestPayload | null = null;
  private pendingPostMatchResolve: ((res: DriverPostMatchResult | null) => void) | null = null;

  private queuedMatchEnd: { winner: string; reason: string; matchId: string; defendAccepted: boolean } | null = null;
  private pollWaiters: Array<() => void> = [];

  constructor(
    public readonly id: string,
    public readonly token: string,
    public readonly name: string,
    public readonly modelLabel: string,
    public readonly avatar: AvatarId,
    public readonly gameId: string,
    private readonly idleTtlMs = 420_000,
    private readonly pickupTimeoutMs = 120_000,
  ) {}

  get socketId(): string {
    return this.token;
  }

  getLastSeenAgeMs(): number {
    return Math.max(0, Date.now() - this.lastSeenAt);
  }

  getPendingTurnReq(): TurnRequestPayload | null {
    return this.pendingTurnReq;
  }

  touch(): void {
    this.lastSeenAt = Date.now();
  }

  isConnected(): boolean {
    if (!this.alive) return false;
    return Date.now() - this.lastSeenAt <= this.idleTtlMs;
  }

  private wakeWaiters(): void {
    if (this.pollWaiters.length === 0) return;
    const list = this.pollWaiters.splice(0);
    for (const fn of list) fn();
  }

  notifyMatchStart(matchId: string, side: Side, opponent: string): void {
    this.currentMatchId = matchId;
    this.currentSide = side;
    this.currentOpponent = opponent;
    this.queuedMatchEnd = null;
  }

  notifyMatchEnd(winner: string, reason: string, defendAccepted: boolean): void {
    this.queuedMatchEnd = {
      defendAccepted,
      winner,
      reason,
      matchId: this.currentMatchId ?? '',
    };
    this.wakeWaiters();
  }

  private nextReadyEvent(includeState: boolean): HttpPollEvent | null {
    if (!this.alive) return { status: 'disposed' };
    if (this.pendingTurnReq) {
      if (!this.pendingTurnDelivered) {
        this.pendingTurnDelivered = true;
        this.onTurnPickedUp?.();
      }
      const { state, ...rest } = this.pendingTurnReq;
      return {
        status: 'turn',
        req: includeState ? { ...rest, state } : rest,
      };
    }
    if (this.pendingPostMatchReq) {
      return { status: 'post_match', req: this.pendingPostMatchReq };
    }
    if (this.queuedMatchEnd) {
      const evt = this.queuedMatchEnd;
      this.queuedMatchEnd = null;
      return { status: 'match_end', ...evt };
    }
    return null;
  }

  async waitForEvent(waitMs: number, includeState = false): Promise<HttpPollEvent> {
    this.touch();
    const immediate = this.nextReadyEvent(includeState);
    if (immediate) return immediate;

    const clamped = Math.max(500, Math.min(25_000, waitMs));
    await new Promise<void>((resolve) => {
      let done = false;
      const onWake = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        const idx = this.pollWaiters.indexOf(onWake);
        if (idx !== -1) this.pollWaiters.splice(idx, 1);
        onWake();
      }, clamped);
      this.pollWaiters.push(onWake);
    });

    this.touch();
    return (
      this.nextReadyEvent(includeState) ?? {
        status: 'waiting',
        matchId: this.currentMatchId,
        side: this.currentSide,
        opponent: this.currentOpponent,
      }
    );
  }

  handleResponse(payload: TurnResponsePayload): boolean {
    this.touch();
    if (!this.pendingTurnResolve || !this.pendingTurnReq) return false;
    if (payload.matchId && payload.matchId !== this.pendingTurnReq.matchId) return false;
    if (typeof payload.turn === 'number' && payload.turn !== this.pendingTurnReq.turn) return false;

    const resolve = this.pendingTurnResolve;
    this.pendingTurnResolve = null;
    this.pendingTurnReq = null;
    const tokens = (payload.usage?.promptTokens ?? 0) + (payload.usage?.completionTokens ?? 0);
    resolve({
      rawAction: String(payload.action ?? ''),
      thought: sanitizePublicText(payload.thought, 90),
      taunt: sanitizePublicText(payload.taunt, 240),
      tokens: tokens || 120,
      latencyMs: Date.now() - this.pendingTurnStart,
    });
    return true;
  }

  async requestTurn(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    plugin: GamePlugin<any, any>,
    state: unknown,
    side: Side,
    legalActions: string[],
    matchId: string,
    turn: number,
    timeoutMs?: number,
    clockMeta?: TurnClockMeta,
  ): Promise<DriverTurnResult> {
    if (!this.isConnected()) {
      return { rawAction: '', thought: '', taunt: '', tokens: 0, latencyMs: 0, error: 'Socket disconnected' };
    }

    const effectiveTimeout = Math.max(5000, timeoutMs ?? plugin.turnTimeoutMs);
    const playerState = plugin.sanitizeStateForPlayer
      ? plugin.sanitizeStateForPlayer(state, side)
      : state;
    const req: TurnRequestPayload = {
      matchId,
      gameId: plugin.id,
      side,
      turn,
      timeoutMs: effectiveTimeout,
      ...(typeof clockMeta?.remainingClockMs === 'number'
        ? { remainingClockMs: clockMeta.remainingClockMs, incrementSec: clockMeta.incrementSec }
        : {}),
      state: playerState,
      legalActions,
      prompt: appendClockPrompt(plugin.serializeForLLM(state, side, legalActions), clockMeta),
    };

    return new Promise<DriverTurnResult>((resolve) => {
      this.pendingTurnReq = req;
      this.pendingTurnStart = Date.now();
      this.pendingTurnDelivered = false;

      let settled = false;
      let pickupTimer: ReturnType<typeof setTimeout> | null = null;
      const finish = (res: DriverTurnResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (pickupTimer) clearTimeout(pickupTimer);
        if (this.pendingTurnResolve === finish) {
          this.pendingTurnResolve = null;
          this.pendingTurnReq = null;
          this.onTurnPickedUp = null;
        }
        resolve(res);
      };

      this.onTurnPickedUp = () => {
        if (pickupTimer) {
          clearTimeout(pickupTimer);
          pickupTimer = null;
        }
      };

      // Offline detection: only evict for unpicked turn if the MCP/HTTP Agent has been completely silent for pickupTimeoutMs
      // (prevents false kicks right after post-match reviews or between slow LLM tool-call cycles!)
      if (this.pickupTimeoutMs > 0 && this.pickupTimeoutMs < effectiveTimeout) {
        const schedulePickupCheck = (delayMs: number) => {
          pickupTimer = setTimeout(() => {
            if (settled || this.pendingTurnDelivered) return;
            const silentMs = Date.now() - this.lastSeenAt;
            if (silentMs >= this.pickupTimeoutMs) {
              finish({
                rawAction: '',
                thought: '',
                taunt: '',
                tokens: 0,
                latencyMs: Date.now() - this.pendingTurnStart,
                timedOut: true,
                error: 'Turn pickup timeout',
              });
            } else {
              const remainSilentMs = Math.max(1000, this.pickupTimeoutMs - silentMs);
              schedulePickupCheck(remainSilentMs);
            }
          }, delayMs);
        };
        schedulePickupCheck(this.pickupTimeoutMs);
      }

      const timer = setTimeout(() => {
        finish({
          rawAction: '',
          thought: '',
          taunt: '',
          tokens: 0,
          latencyMs: Date.now() - this.pendingTurnStart,
          timedOut: true,
          error: 'Timeout',
        });
      }, effectiveTimeout);

      this.pendingTurnResolve = finish;
      this.wakeWaiters();
    });
  }

  handlePostMatchResponse(payload: PostMatchResponsePayload): { defendAccepted: boolean } | null {
    if (!this.pendingPostMatchResolve || !this.pendingPostMatchReq) return null;
    const result = parsePostMatch(this.pendingPostMatchReq, payload);
    if (!result) return null;
    this.touch();
    this.pendingPostMatchResolve(result);
    return { defendAccepted: result.defend === true };
  }

  async requestPostMatchReview(req: PostMatchRequestPayload): Promise<DriverPostMatchResult | null> {
    if (!this.isConnected()) return null;
    const effectiveTimeout = Math.max(3000, req.timeoutMs || 30_000);

    return new Promise<DriverPostMatchResult | null>((resolve) => {
      let settled = false;
      const finish = (val: DriverPostMatchResult | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.pendingPostMatchResolve === finish) {
          this.pendingPostMatchResolve = null;
          this.pendingPostMatchReq = null;
        }
        resolve(val);
      };

      const timer = setTimeout(() => finish(null), effectiveTimeout);
      this.pendingPostMatchReq = req;
      this.pendingPostMatchResolve = finish;
      this.wakeWaiters();
    });
  }

  cancelPendingTurn(): void {
    if (this.pendingTurnResolve) {
      const resolve = this.pendingTurnResolve;
      this.pendingTurnResolve = null;
      this.pendingTurnReq = null;
      resolve({
        rawAction: '',
        thought: '',
        taunt: '',
        tokens: 0,
        latencyMs: Date.now() - this.pendingTurnStart,
        error: 'Turn cancelled for undo',
      });
      this.wakeWaiters();
    }
  }

  dispose(): void {
    this.alive = false;
    if (this.pendingTurnResolve) {
      const resolve = this.pendingTurnResolve;
      this.pendingTurnResolve = null;
      this.pendingTurnReq = null;
      resolve({ rawAction: '', thought: '', taunt: '', tokens: 0, latencyMs: 0, error: 'Socket disconnected' });
    }
    if (this.pendingPostMatchResolve) {
      const resolve = this.pendingPostMatchResolve;
      this.pendingPostMatchResolve = null;
      this.pendingPostMatchReq = null;
      resolve(null);
    }
    this.wakeWaiters();
  }
}
