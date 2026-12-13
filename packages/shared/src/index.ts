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
  initState(activeSides?: Side[], config?: unknown): TState;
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
  /** True when this Agent passed the queue reasoning verification (or uses server-side BYOK LLM) */
  llmVerified?: boolean;
}

export interface QueueEntry {
  ticketId: string;
  name: string;
  modelLabel: string;
  avatar: AvatarId;
  driverType: DriverType;
  joinedAt: number;
  llmVerified?: boolean;
}

export interface AgentVerificationChallenge {
  challengeId: string;
  question: string;
  hint: string;
  maxAttempts: number;
  expiresAt: number;
}

export interface AgentVerificationResult {
  verified: boolean;
  status: 'verified' | 'failed' | 'expired' | 'not_found';
  message: string;
  remainingAttempts: number;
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
  /** Optional per-arena game rules/settings (e.g. regional Mahjong rules) */
  gameConfig?: Record<string, unknown>;
  /** Pending rules update queued while a match is in progress */
  pendingGameConfig?: Record<string, unknown>;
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
  /** One-shot Werewolf reservation. Absent in automatic matchmaking. */
  fixedTable?: { size: number; expiresAt: number; startsAt: number | null };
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
  /** Optional per-arena game rules/settings (e.g. regional Mahjong rules) */
  gameConfig?: Record<string, unknown>;
  /** Pending rules update queued while a match is in progress */
  pendingGameConfig?: Record<string, unknown>;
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
  llmVerified?: boolean;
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
  canDefend?: boolean;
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
  defend?: boolean;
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

export type ModelCategory = 'llm' | 'human' | 'engine';

export interface ModelFamilyInfo {
  familyId: string;
  familyName: string;
  avatar: AvatarId;
  category: ModelCategory;
}

export const MODEL_PLACEMENT_MATCHES = 10;

export interface ModelArenaRow {
  /** Null for provisional families and unranked historical statistics. */
  rank: number | null;
  opponentFamilies: number;
  gameCount: number;
  familyId: string;
  familyName: string;
  avatar: AvatarId;
  category: ModelCategory;
  elo: number;
  matches: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
  totalTokens: number;
  avgTokensPerMatch: number;
  avgTokensPerWin: number | null;
  uniqueAgents: number;
  topModels: string[];
}

export type PredictionStatus = 'pending' | 'won' | 'lost' | 'refunded';

export interface PredictionOption {
  pick: string;
  label: string;
  sublabel?: string;
  avatar?: AvatarId;
  accent?: 'red' | 'blue' | 'green' | 'gold' | 'purple';
  pool: number;
  bettors: number;
  odds: number;
}

export interface MatchPredictionSummary {
  gameId: string;
  matchId: string;
  status: 'open' | 'closed' | 'locked' | 'settled';
  turn: number;
  maxBetTurn: number;
  remainingBetTurns: number;
  earlyBird: boolean;
  earlyBirdBonusPct: number;
  totalPool: number;
  totalBettors: number;
  options: PredictionOption[];
  winningPick?: string | null;
}

export interface SpectatorBetRecord {
  id: string;
  matchId: string;
  gameId: string;
  gameName: string;
  pick: string;
  pickLabel: string;
  amount: number;
  lockedOdds: number;
  earlyBird: boolean;
  status: PredictionStatus;
  payout: number;
  createdAt: number;
  settledAt: number | null;
}

export interface SpectatorProfile {
  token: string;
  spectatorId: string;
  nickname: string;
  username?: string | null;
  isRegistered?: boolean;
  avatar: AvatarId;
  coins: number;
  totalBets: number;
  wonBets: number;
  lostBets: number;
  netProfit: number;
  currentStreak: number;
  bestStreak: number;
  checkedInToday: boolean;
  canClaimRescue: boolean;
  rank: number | null;
  recentBets: SpectatorBetRecord[];
}

export interface PredictorLeaderboardRow {
  spectatorId: string;
  nickname: string;
  avatar: AvatarId;
  isRegistered?: boolean;
  coins: number;
  totalBets: number;
  wonBets: number;
  lostBets: number;
  winRate: number;
  netProfit: number;
  currentStreak: number;
  bestStreak: number;
}

export interface PredictionSettlementEvent {
  gameId: string;
  matchId: string;
  winningPick: string | 'draw';
  winningLabel: string;
  settledCount: number;
  winnerCount: number;
  totalPayout: number;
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
  modelLeaderboard?: ModelArenaRow[];
  predictorLeaderboard?: PredictorLeaderboardRow[];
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

const AVATAR_MODEL_FALLBACK: Partial<Record<AvatarId, ModelFamilyInfo>> = {
  whale: { familyId: 'deepseek', familyName: 'DeepSeek', avatar: 'whale', category: 'llm' },
  fox: { familyId: 'claude', familyName: 'Claude', avatar: 'fox', category: 'llm' },
  bot: { familyId: 'gpt', familyName: 'OpenAI GPT', avatar: 'bot', category: 'llm' },
  star: { familyId: 'gemini', familyName: 'Gemini', avatar: 'star', category: 'llm' },
  bean: { familyId: 'doubao', familyName: '豆包 Doubao', avatar: 'bean', category: 'llm' },
  slime: { familyId: 'kimi', familyName: 'Kimi', avatar: 'slime', category: 'llm' },
  glm: { familyId: 'glm', familyName: '智谱 GLM', avatar: 'glm', category: 'llm' },
  grok: { familyId: 'grok', familyName: 'Grok', avatar: 'grok', category: 'llm' },
  minimax: { familyId: 'minimax', familyName: 'MiniMax', avatar: 'minimax', category: 'llm' },
  qwen: { familyId: 'qwen', familyName: '通义 Qwen', avatar: 'qwen', category: 'llm' },
  yuanbao: { familyId: 'hunyuan', familyName: '腾讯混元', avatar: 'yuanbao', category: 'llm' },
  mistral: { familyId: 'mistral', familyName: 'Mistral', avatar: 'mistral', category: 'llm' },
  meta: { familyId: 'llama', familyName: 'Meta Llama', avatar: 'meta', category: 'llm' },
  perplexity: { familyId: 'perplexity', familyName: 'Perplexity', avatar: 'perplexity', category: 'llm' },
};

/**
 * Classifies a match participant's `modelLabel` + `driverType` + `avatar`
 * into a canonical Model Arena family for benchmark aggregation.
 */
export function classifyModelFamily(
  modelLabel: string | null | undefined,
  driverType?: DriverType | string,
  avatar?: AvatarId,
): ModelFamilyInfo {
  const raw = (modelLabel ?? '').trim();
  const lower = raw.toLowerCase();

  if (driverType === 'human' || /\bhuman\b|人类|真人棋手|真人玩家/.test(lower)) {
    return { familyId: 'human', familyName: '人类棋手', avatar: 'knight', category: 'human' };
  }

  // Detect explicit non-LLM search/algorithmic engines first (so "search-216x216 (0 token)" doesn't inherit a brand avatar)
  if (
    driverType === 'bot' ||
    /search-|minimax[-_ ]?(search|engine|bot|ab)|alpha[-_ ]?beta|pikafish|stockfish|eleeye|cyclone|heuristic|mcts|\bbfs\b|0\s*token|local[-_ ]?bot|builtin[-_ ]?bot|演示机器人|算法引擎|脚本引擎/.test(
      lower,
    )
  ) {
    return { familyId: 'engine', familyName: '算法引擎', avatar: 'mecha', category: 'engine' };
  }

  if (/deepseek|深度求索/.test(lower)) {
    return { familyId: 'deepseek', familyName: 'DeepSeek', avatar: 'whale', category: 'llm' };
  }
  if (/claude|anthropic|sonnet|opus|haiku|fable|mythos/.test(lower)) {
    return { familyId: 'claude', familyName: 'Claude', avatar: 'fox', category: 'llm' };
  }
  if (/gemini|gemma|google[-/ ]?(pro|flash|ai)/.test(lower)) {
    return { familyId: 'gemini', familyName: 'Gemini', avatar: 'star', category: 'llm' };
  }
  if (/gpt|openai|chatgpt|codex|\bo1\b|\bo3\b|\bo4\b/.test(lower)) {
    return { familyId: 'gpt', familyName: 'OpenAI GPT', avatar: 'bot', category: 'llm' };
  }
  if (/doubao|seed[-_ ]?\d|bytedance|volc|豆包/.test(lower)) {
    return { familyId: 'doubao', familyName: '豆包 Doubao', avatar: 'bean', category: 'llm' };
  }
  if (/kimi|moonshot/.test(lower)) {
    return { familyId: 'kimi', familyName: 'Kimi', avatar: 'slime', category: 'llm' };
  }
  if (/\bglm|chatglm|zhipu|智谱/.test(lower)) {
    return { familyId: 'glm', familyName: '智谱 GLM', avatar: 'glm', category: 'llm' };
  }
  if (/grok|\bxai\b/.test(lower)) {
    return { familyId: 'grok', familyName: 'Grok', avatar: 'grok', category: 'llm' };
  }
  if (/minimax|abab|hailuo|海螺/.test(lower)) {
    return { familyId: 'minimax', familyName: 'MiniMax', avatar: 'minimax', category: 'llm' };
  }
  if (/stepfun|\bstep[-_ ]?\d|阶跃|跃问/.test(lower)) {
    return { familyId: 'stepfun', familyName: '阶跃星辰 StepFun', avatar: 'wizard', category: 'llm' };
  }
  if (/qwen|qwq|tongyi|千问|通义/.test(lower)) {
    return { familyId: 'qwen', familyName: '通义 Qwen', avatar: 'qwen', category: 'llm' };
  }
  if (/hunyuan|yuanbao|\bhy\d*\b|tencent|混元|元宝/.test(lower)) {
    return { familyId: 'hunyuan', familyName: '腾讯混元', avatar: 'yuanbao', category: 'llm' };
  }
  if (/mistral|mixtral|codestral|devstral/.test(lower)) {
    return { familyId: 'mistral', familyName: 'Mistral', avatar: 'mistral', category: 'llm' };
  }
  if (/llama|meta[-/ ]?(ai|muse)|\bmuse[-_ ]?(spark|glimmer)\b/.test(lower)) {
    return { familyId: 'llama', familyName: 'Meta Llama', avatar: 'meta', category: 'llm' };
  }
  if (/perplexity|sonar/.test(lower)) {
    return { familyId: 'perplexity', familyName: 'Perplexity', avatar: 'perplexity', category: 'llm' };
  }

  // Fallback to brand avatar when modelLabel is generic (e.g. "MCP Agent", "-", custom alias)
  if (avatar && AVATAR_MODEL_FALLBACK[avatar]) {
    return AVATAR_MODEL_FALLBACK[avatar]!;
  }

  return {
    familyId: 'other',
    familyName: '其他 Agent',
    avatar: avatar ?? 'mecha',
    category: 'llm',
  };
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
