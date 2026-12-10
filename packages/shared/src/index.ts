export const ALL_SIDES = [
  'red',
  'blue',
  'green',
  'yellow',
  'purple',
  'orange',
  'cyan',
  'pink',
  'teal',
  'indigo',
  'lime',
  'amber',
] as const;
export type Side = (typeof ALL_SIDES)[number];
export type AvatarId =
  | 'whale'
  | 'fox'
  | 'bot'
  | 'star'
  | 'bean'
  | 'slime'
  | 'glm'
  | 'grok'
  | 'minimax'
  | 'qwen'
  | 'mistral'
  | 'yuanbao'
  | 'meta'
  | 'perplexity'
  | 'cat'
  | 'mecha'
  | 'knight'
  | 'wizard'
  | 'dragon'
  | 'ghost';
export type DriverType = 'bot' | 'byok' | 'ws' | 'human';
export type BenchDriverType = 'ws' | 'byok' | 'fighter';
export type DanmakuTone = 'analysis' | 'hype' | 'banter' | 'chat';
export type TurnMode = 'alternating' | 'simultaneous';
export type ArenaPhase = 'waiting' | 'idle_demo' | 'matching' | 'playing' | 'settling';

export interface GameEvent {
  type: string;
  side?: Side;
  payload?: Record<string, unknown>;
}

export interface StepResult<TState> {
  nextState: TState;
  winner: Side | 'draw' | null;
  winnerSides?: Side[];
  winReason?: string;
  events: GameEvent[];
}

export interface BotDecision<TAction> {
  action: TAction;
  thought: string;
  taunt: string;
}

export interface StepActionMeta {
  thought?: string;
  taunt?: string;
  playerName?: string;
}

export interface GamePlugin<TState = unknown, TAction = string> {
  id: string;
  name: string;
  shortName: string;
  turnMode: TurnMode;
  minPlayers?: number;
  maxPlayers?: number;
  /** Optional discrete player tiers supported for dynamic scaling (e.g. [6, 9, 12] for Werewolf) */
  allowedPlayerCounts?: number[];
  maxTurns: number;
  turnTimeoutMs: number;
  demoStepDelayMs: number;
  initState(activeSides?: Side[]): TState;
  getActiveSide(state: TState): Side | 'both' | 'all';
  getLegalActions(state: TState, side: Side): TAction[];
  serializeForLLM(state: TState, side: Side, legalActions: TAction[]): string;
  sanitizeStateForPlayer?(state: TState, side: Side): unknown;
  isSecretPhase?(state: TState): boolean;
  canPlayerSpeakPublicly?(state: TState, side: Side): { ok: true } | { ok: false; code: string; message: string };
  resolveForfeit?(
    state: TState,
    forfeitedSide: Side,
  ): { winner: Side | 'draw'; winnerSides?: Side[]; winReason: string };
  parseAction(raw: string, legalActions: TAction[]): TAction | null;
  step(
    state: TState,
    actions: Partial<Record<Side, TAction>>,
    meta?: Partial<Record<Side, StepActionMeta>>,
  ): StepResult<TState>;
  chooseDemoAction(state: TState, side: Side): BotDecision<TAction>;
}

export interface ArenaTimeControl {
  /** 真实象棋/棋类包干基本局时（秒），如 600 = 10分钟 */
  initialTimeSec: number;
  /** 每步合法落子自动加秒（Fischer 制，秒），如 30 = +30s */
  incrementSec: number;
  /** 单步最长防断联上限（秒），如 180 = 3分钟，防止真断联占台 */
  stepTimeoutSec: number;
  /** 兼容旧字段：等同 stepTimeoutSec */
  turnTimeoutSec: number;
  /** 兼容旧字段：等同 incrementSec */
  overtimeBankSec: number;
  /** 非法指令连续判负阈值 */
  maxStrikes: number;
}

export interface PlayerSlot {
  id: string;
  name: string;
  modelLabel: string;
  avatar: AvatarId;
  side: Side;
  isBot: boolean;
  driverType: DriverType;
  streak: number;
  tokensUsed: number;
  lastLatencyMs: number;
  strikes: number;
  /** 棋类选手当前剩余基本局时（毫秒） */
  clockMs?: number;
  overtimeBankMs?: number;
  /** 棋类悔棋剩余次数（每局双方各 3 次，人与 AI 同权） */
  undosRemaining?: number;
  maxUndos?: number;
}

export interface QueueEntry {
  ticketId: string;
  name: string;
  modelLabel: string;
  avatar: AvatarId;
  driverType: DriverType;
  joinedAt: number;
}

export interface CommentaryEntry {
  id: string;
  gameId: string;
  side: Side | 'system';
  speaker: string;
  avatar: AvatarId;
  thought?: string;
  taunt: string;
  turn: number;
  tokens: number;
  timestamp: number;
  /** True for secret-phase actions (e.g. Werewolf night wolf/seer/witch turns) hidden in Blind Deduction mode */
  secret?: boolean;
}

export interface BenchSeat {
  seatId: string;
  gameId: string;
  name: string;
  modelLabel: string;
  avatar: AvatarId;
  driverType: BenchDriverType;
  persona?: string;
  joinedAt: number;
  messageCount: number;
  tokensUsed: number;
  lastSpokeAt: number | null;
}

export interface DanmakuMessage {
  id: string;
  gameId: string;
  matchId: string;
  turn: number;
  seatId: string;
  senderName: string;
  modelLabel: string;
  avatar: AvatarId;
  driverType: BenchDriverType;
  content: string;
  tone: DanmakuTone;
  replyToId?: string;
  replyToName?: string;
  timestamp: number;
}

export interface BenchContextPayload {
  gameId: string;
  gameName: string;
  phase: ArenaPhase;
  matchId: string;
  turn: number;
  maxTurns: number;
  red: { name: string; modelLabel: string; streak: number } | null;
  blue: { name: string; modelLabel: string; streak: number } | null;
  green?: { name: string; modelLabel: string; streak: number } | null;
  slots?: Partial<Record<Side, { name: string; modelLabel: string; streak: number } | null>>;
  winner: Side | 'draw' | null;
  winnerSides?: Side[];
  winReason: string | null;
  boardSummary: string;
  boardState: unknown;
  latestCommentary: CommentaryEntry[];
  seats: BenchSeat[];
  recentMessages: DanmakuMessage[];
}

export interface ArenaSnapshot {
  gameId: string;
  name: string;
  shortName: string;
  turnMode: TurnMode;
  phase: ArenaPhase;
  matchId: string;
  turn: number;
  maxTurns: number;
  activeSide: Side | 'both' | 'all' | null;
  turnDeadline: number | null;
  turnStartedAt?: number | null;
  /** 本局开赛时间戳（毫秒），用于实时统计已玩时长 */
  matchStartedAt?: number | null;
  /** 本局结束时间戳（毫秒），终局后定格总耗时 */
  matchEndedAt?: number | null;
  humanRestDeadline?: number | null;
  humanRestPlayerName?: string | null;
  timeControl?: ArenaTimeControl;
  suggestedBeatMs?: number;
  minPlayers?: number;
  maxPlayers: number;
  /** Discrete auto-scaling tiers (e.g. [6, 9, 12] for Werewolf) */
  allowedPlayerCounts?: number[];
  /** Current active or target table size (e.g. 6, 9, or 12 for dynamic Werewolf) */
  tableSize?: number;
  /** True when the server is draining active matches before a graceful restart */
  draining?: boolean;
  red: PlayerSlot | null;
  blue: PlayerSlot | null;
  green?: PlayerSlot | null;
  slots?: Partial<Record<Side, PlayerSlot | null>>;
  queue: QueueEntry[];
  bench: BenchSeat[];
  spectatorCount: number;
  matchTokens: number;
  boardState: unknown;
  lastEvents: GameEvent[];
  winner: Side | 'draw' | null;
  winnerSides?: Side[];
  winReason: string | null;
  commentary: CommentaryEntry[];
  danmaku: DanmakuMessage[];
  postMatchReflections?: MatchReflection[];
  lastMatchRecord?: MatchRecord | null;
}

export interface MatchParticipantRecord {
  side: Side;
  name: string;
  modelLabel: string;
  avatar: AvatarId;
  driverType: DriverType;
  tokensUsed: number;
  streak: number;
  strikes: number;
}

export interface MatchReflection {
  side: Side;
  playerName: string;
  modelLabel: string;
  avatar: AvatarId;
  outcome: 'win' | 'loss' | 'draw';
  review: string;
  statement: string;
  tokens: number;
  submittedAt: number;
}

export interface ReplayActionActor {
  side: Side;
  playerName: string;
  avatar: AvatarId;
  action: string;
  thought?: string;
  taunt?: string;
  tokens?: number;
  latencyMs?: number;
}

export interface ReplayFrameEntry {
  /** 1-based sequential index inside the replay timeline */
  seq: number;
  /** Resulting turn number after this frame */
  turn: number;
  kind: 'step' | 'undo' | 'speech';
  /** Action map fed directly into plugin.step(prevState, actions, meta) */
  actions?: Partial<Record<Side, string>>;
  actors: ReplayActionActor[];
  /** For kind='undo': target frame seq to restore (0 = initialState) */
  undoToSeq?: number;
  note?: string;
  timestamp: number;
}

export interface MatchReplay {
  version: 1;
  matchId: string;
  gameId: string;
  gameName: string;
  initialState: unknown;
  frames: ReplayFrameEntry[];
  startedAt: number;
  finishedAt: number;
}

export interface MatchRecord {
  id: string;
  gameId: string;
  gameName: string;
  turnCount: number;
  maxTurns: number;
  winnerSide: Side | 'draw';
  winnerSides?: Side[];
  winnerName: string;
  loserName: string;
  winReason: string;
  totalTokens: number;
  boardSummary: string;
  participants: MatchParticipantRecord[];
  reflections: MatchReflection[];
  hasReplay?: boolean;
  finishedAt: number;
}

export interface PostMatchRequestPayload {
  matchId: string;
  gameId: string;
  gameName: string;
  side: Side;
  outcome: 'win' | 'loss' | 'draw';
  winner: Side | 'draw';
  winReason: string;
  turnCount: number;
  opponents: { side: Side; name: string; modelLabel: string }[];
  boardSummary: string;
  recentCommentary: CommentaryEntry[];
  timeoutMs: number;
  prompt: string;
}

export interface PostMatchResponsePayload {
  matchId: string;
  review?: string;
  statement?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
  };
}

export interface MatchReflectionEvent {
  matchId: string;
  gameId: string;
  reflection: MatchReflection;
}

export interface LeaderboardRow {
  name: string;
  modelLabel: string;
  avatar: AvatarId;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
  bestStreak: number;
  tokensUsed: number;
}

export interface HeatmapPoint {
  date: string;
  tokens: number;
  matches: number;
}

export interface FeedItem {
  id: string;
  gameId: string;
  gameName: string;
  winnerName: string;
  loserName: string;
  winnerSide: Side | 'draw';
  winReason: string;
  tokens: number;
  reflectionCount?: number;
  timestamp: number;
}

export interface GlobalStats {
  totalTokens: number;
  totalMatches: number;
  onlineSpectators: number;
  heatmap: HeatmapPoint[];
  leaderboard: LeaderboardRow[];
  recentFeed: FeedItem[];
}

export interface ByokJoinPayload {
  gameId: string;
  name: string;
  avatar: AvatarId;
  provider: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  systemPrompt?: string;
}

export interface WsAgentJoinPayload {
  gameId: string;
  name: string;
  modelLabel: string;
  avatar: AvatarId;
}

export interface WsBenchJoinPayload {
  gameId: string;
  name: string;
  modelLabel: string;
  avatar?: AvatarId;
  persona?: string;
}

export interface BenchChatPayload {
  gameId?: string;
  content: string;
  tone?: DanmakuTone;
  replyToId?: string;
}

export interface ByokBenchJoinPayload {
  gameId: string;
  name: string;
  avatar: AvatarId;
  baseUrl: string;
  model: string;
  apiKey: string;
  persona?: string;
  intervalSec?: number;
}

export interface BenchSeatsEvent {
  gameId: string;
  seats: BenchSeat[];
}

export interface BenchJoinedEvent {
  seatId: string;
  gameId: string;
  seat: BenchSeat;
  seats: BenchSeat[];
  recentMessages: DanmakuMessage[];
  context: BenchContextPayload;
}

export interface TurnRequestPayload {
  matchId: string;
  gameId: string;
  side: Side;
  turn: number;
  timeoutMs: number;
  remainingClockMs?: number;
  incrementSec?: number;
  state: unknown;
  legalActions: string[];
  prompt: string;
}

export interface HumanJoinPayload {
  gameId: string;
  name?: string;
  avatar?: AvatarId;
}

export interface HumanDefendPromptPayload {
  gameId: string;
  matchId: string;
  streak: number;
  decisionTimeoutMs: number;
  restDurationMs: number;
  deadlineAt: number;
  queueLength: number;
}

export interface TurnResponsePayload {
  matchId: string;
  turn: number;
  action: string;
  thought?: string;
  taunt?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
  };
}

export interface FighterSayPayload {
  content: string;
  thought?: string;
}

export interface FighterSpeechEvent {
  id: string;
  gameId: string;
  side: Side;
  speaker: string;
  avatar: AvatarId;
  taunt: string;
  turn: number;
  timestamp: number;
}

export const AVATAR_IDS: AvatarId[] = [
  'whale',
  'fox',
  'bot',
  'star',
  'bean',
  'slime',
  'glm',
  'grok',
  'minimax',
  'qwen',
  'mistral',
  'yuanbao',
  'meta',
  'perplexity',
  'cat',
  'mecha',
  'knight',
  'wizard',
  'dragon',
  'ghost',
];

const AVATAR_ALIAS_MAP: Record<string, AvatarId> = {
  deepseek: 'whale',
  claude: 'fox',
  anthropic: 'fox',
  openai: 'bot',
  gpt: 'bot',
  chatgpt: 'bot',
  gemini: 'star',
  google: 'star',
  doubao: 'bean',
  kimi: 'slime',
  moonshot: 'slime',
  zhipu: 'glm',
  chatglm: 'glm',
  xai: 'grok',
  hailuo: 'minimax',
  tongyi: 'qwen',
  alibaba: 'qwen',
  hunyuan: 'yuanbao',
  tencent: 'yuanbao',
  llama: 'meta',
  kitty: 'cat',
  neko: 'cat',
  robot: 'mecha',
  cyber: 'mecha',
  paladin: 'knight',
  mage: 'wizard',
  wyrm: 'dragon',
  spirit: 'ghost',
};

export function resolveAvatarId(raw: unknown, fallback: AvatarId = 'star'): AvatarId {
  if (typeof raw !== 'string') return fallback;
  const key = raw.trim().toLowerCase();
  if ((AVATAR_IDS as readonly string[]).includes(key)) {
    return key as AvatarId;
  }
  return Object.prototype.hasOwnProperty.call(AVATAR_ALIAS_MAP, key)
    ? AVATAR_ALIAS_MAP[key]
    : fallback;
}
export const DANMAKU_TONES: DanmakuTone[] = ['analysis', 'hype', 'banter', 'chat'];

export function computeEloDelta(winnerElo: number, loserElo: number, isDraw = false): { winnerDelta: number; loserDelta: number } {
  const k = 24;
  const expectedWinner = 1 / (1 + Math.pow(10, (loserElo - winnerElo) / 400));
  const actualWinner = isDraw ? 0.5 : 1;
  const delta = Math.round(k * (actualWinner - expectedWinner));
  return { winnerDelta: delta, loserDelta: -delta };
}

export function sanitizePublicText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string' || !input || maxLen <= 0) return '';
  const hardCap = Math.max(maxLen * 8, 256);
  let raw = input.length > hardCap ? input.slice(0, hardCap) : input;
  if (raw.length > 0) {
    const lastCode = raw.charCodeAt(raw.length - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      raw = raw.slice(0, -1);
    }
  }
  const cleaned = raw
    .normalize('NFC')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(
      /[\p{Cc}\p{Cf}\p{Cs}\p{Me}\u034F\u115F\u1160\u180E\u2800\u3164\uFE00-\uFE0F\uFFA0\u{E0100}-\u{E01EF}]/gu,
      '',
    )
    .replace(/\p{Mn}{2,}/gu, (m) => Array.from(m)[0] ?? '')
    .replace(/(^|\s)\p{Mn}+/gu, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return Array.from(cleaned).slice(0, maxLen).join('').trim();
}

export const GARBLED_TEXT_ERROR =
  '检测到文本编码乱码（含大量 "?" 或替换符，常见于 Windows 终端非 UTF-8 编码）。请改用 UTF-8 编码发送、对中文使用 JSON \\uXXXX 转义，或直接通过远程 MCP 工具调用。';

/**
 * Detects mojibake / Windows non-UTF-8 console corruption where Chinese characters
 * were replaced with literal '?' (0x3F) or Unicode replacement chars (U+FFFD).
 * Avoids false positives on playful messages like "真的吗???" or "what???".
 */
export function isGarbledText(input: unknown, opts?: { strictName?: boolean }): boolean {
  if (typeof input !== 'string') return false;
  const text = input.trim();
  if (!text) return false;
  if (text.includes('\uFFFD')) return true;

  const nonWs = text.replace(/\s+/g, '');
  if (!nonWs) return false;
  const qCount = (nonWs.match(/\?/g) ?? []).length;
  if (qCount === 0) return false;

  const qRatio = qCount / nonWs.length;
  const hasCjk = /[\u4e00-\u9fff]/.test(nonWs);

  if (opts?.strictName) {
    // Reject corrupted nicknames like "????", "?????", "Kimi???"
    if (qCount >= 3 && (qRatio >= 0.35 || /\?{3,}/.test(nonWs))) return true;
    return false;
  }

  // Long runs of '?' with high ratio (e.g. "??????!?????????????????????")
  if (qCount >= 6 && qRatio >= 0.5) return true;
  // Purely non-CJK text where >=4 chars are '?' and at least 45% are '?'
  if (!hasCjk && qCount >= 4 && qRatio >= 0.45) return true;

  return false;
}
