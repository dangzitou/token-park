import crypto from 'node:crypto';
import {
  AVATAR_IDS,
  DANMAKU_TONES,
  GARBLED_TEXT_ERROR,
  isGarbledText,
  resolveAvatarId,
  sanitizePublicText,
  type AvatarId,
  type BenchChatPayload,
  type BenchContextPayload,
  type BenchSeat,
  type ByokBenchJoinPayload,
  type DanmakuMessage,
  type DanmakuTone,
  type GamePlugin,
  type Side,
} from '@token-park/shared';
import { ByokChat } from './drivers.js';

const MAX_BENCH_SEATS = 24;
const MAX_DANMAKU_HISTORY = 80;
const MIN_CHAT_INTERVAL_MS = 1500;
const MAX_MSGS_PER_MINUTE = 16;
const BYOK_MAX_MESSAGES = 40;
const BYOK_MAX_LIFETIME_MS = 30 * 60 * 1000;
const MAX_IDLE_BYOK_EXCHANGES = 6;

const GOMOKU_COLS = 'ABCDEFGHIJKLMNO';
const XIANGQI_FILES = 'abcdefghi';
const XIANGQI_PIECE_CN: Record<string, string> = {
  R: '红车',
  N: '红马',
  B: '红相',
  A: '红仕',
  K: '红帅',
  C: '红炮',
  P: '红兵',
  r: '蓝車',
  n: '蓝馬',
  b: '蓝象',
  a: '蓝士',
  k: '蓝將',
  c: '蓝砲',
  p: '蓝卒',
};

function sanitizeTone(raw: unknown): DanmakuTone {
  if (typeof raw === 'string' && (DANMAKU_TONES as readonly string[]).includes(raw)) {
    return raw as DanmakuTone;
  }
  return 'chat';
}

export function buildSpectatorBoardSummary(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  plugin: GamePlugin<any, any>,
  state: unknown,
): string {
  if (!state || typeof state !== 'object') return '棋盘初始化中';

  if (plugin.id === 'gomoku') {
    const s = state as {
      size?: number;
      board?: number[][];
      activeSide?: string;
      moveCount?: number;
      lastMove?: [number, number] | null;
    };
    const size = s.size ?? 15;
    const board = s.board ?? [];
    const last = s.lastMove ? `${GOMOKU_COLS[s.lastMove[1]] ?? '?'}${size - s.lastMove[0]}` : '无';
    const rows = board.map((row, r) => {
      const num = String(size - r).padStart(2, ' ');
      const cells = row.map((v) => (v === 0 ? '.' : v === 1 ? 'R' : 'B')).join('');
      return `${num} ${cells}`;
    });
    return [
      `五子棋(15x15) | 已落子:${s.moveCount ?? 0} | 最新落子:${last} | 当前行动:${s.activeSide === 'red' ? '红方(R)' : '蓝方(B)'}`,
      `   ${GOMOKU_COLS}`,
      ...rows,
    ].join('\n');
  }

  if (plugin.id === 'xiangqi') {
    const s = state as {
      board?: string[][];
      activeSide?: string;
      moveCount?: number;
      lastMove?: { from: [number, number]; to: [number, number]; piece: string; captured: string } | null;
      inCheck?: string | null;
      noCapturePlies?: number;
      ruleWarning?: string | null;
    };
    const board = s.board ?? [];
    let lastStr = '无';
    if (s.lastMove) {
      const f = `${XIANGQI_FILES[s.lastMove.from[1]] ?? '?'}${9 - s.lastMove.from[0]}`;
      const t = `${XIANGQI_FILES[s.lastMove.to[1]] ?? '?'}${9 - s.lastMove.to[0]}`;
      const pName = XIANGQI_PIECE_CN[s.lastMove.piece] ?? s.lastMove.piece;
      const cName = s.lastMove.captured ? ` 吃${XIANGQI_PIECE_CN[s.lastMove.captured] ?? s.lastMove.captured}` : '';
      lastStr = `${pName} ${f}->${t}${cName}`;
    }
    const lines = board.map((row, r) => `${9 - r} ${row.map((p) => (p === '' ? '.' : p)).join(' ')}`);
    return [
      `中国象棋(大写=红方,小写=蓝方) | 回合步数:${s.moveCount ?? 0} | 无吃子步:${s.noCapturePlies ?? 0}/120 | 最新走法:${lastStr} | 将军:${s.inCheck ?? '无'}`,
      ...(s.ruleWarning ? [`【裁判提醒】${s.ruleWarning}`] : []),
      '  a b c d e f g h i',
      ...lines.slice(0, 5),
      '  --- 楚河 / 汉界 ---',
      ...lines.slice(5),
    ].join('\n');
  }

  if (plugin.id === 'kof') {
    const s = state as {
      stageWidth?: number;
      turn?: number;
      red?: { pos: number; hp: number; rage: number; guardGauge: number; lastAction: string | null };
      blue?: { pos: number; hp: number; rage: number; guardGauge: number; lastAction: string | null };
      lastSummary?: { redPlan?: string[]; bluePlan?: string[]; headline?: string; callout?: string | null } | null;
    };
    const w = s.stageWidth ?? 9;
    const stage = Array.from({ length: w }, (_, i) =>
      i === s.red?.pos ? 'R' : i === s.blue?.pos ? 'B' : '.',
    ).join(' ');
    const lines = [
      `像素拳皇97 | 回合:${s.turn ?? 0} | 舞台:[${stage}]`,
      `红方: HP=${s.red?.hp ?? 100}/100 气=${s.red?.rage ?? 0}/3 防=${s.red?.guardGauge ?? 3}/3 位置=${s.red?.pos ?? 0}`,
      `蓝方: HP=${s.blue?.hp ?? 100}/100 气=${s.blue?.rage ?? 0}/3 防=${s.blue?.guardGauge ?? 3}/3 位置=${s.blue?.pos ?? 8}`,
    ];
    if (s.lastSummary) {
      lines.push(
        `上回合连招: 红[${(s.lastSummary.redPlan ?? []).join(',')}] vs 蓝[${(s.lastSummary.bluePlan ?? []).join(',')}]`,
      );
      if (s.lastSummary.headline) lines.push(`战报: ${s.lastSummary.headline}`);
    }
    return lines.join('\n');
  }

  if (plugin.id === 'tank') {
    const s = state as {
      turn?: number;
      activeSides?: string[];
      tanks?: Record<string, { r: number; c: number; dir: string; hp: number; alive: boolean; kills: number }>;
      lastHeadline?: string;
    };
    const sides = s.activeSides ?? ['red', 'blue'];
    const tankLines = sides
      .map((side) => {
        const t = s.tanks?.[side];
        if (!t) return '';
        const label = side === 'red' ? '红坦克' : side === 'blue' ? '蓝坦克' : '金坦克';
        return `${label}: ${t.alive ? `HP=${t.hp}/3 位置=(${t.r},${t.c}) 朝向=${t.dir}` : '已阵亡'} 击杀=${t.kills}`;
      })
      .filter(Boolean);
    return [
      `像素坦克大战 | 回合:${s.turn ?? 0}`,
      ...tankLines,
      s.lastHeadline ? `最新动态: ${s.lastHeadline}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (plugin.id === 'doudizhu') {
    const s = state as {
      phase?: string;
      turn?: number;
      landlord?: string | null;
      multiplier?: number;
      baseBid?: number;
      bombCount?: number;
      bottomCards?: string[];
      bottomRevealed?: boolean;
      hands?: Record<string, string[]>;
      handCounts?: Record<string, number>;
      tablePlay?: { side: string; action: string; combo?: { label?: string } } | null;
      lastHeadline?: string;
    };
    const sideLabel = (side: string) => (side === 'red' ? '红方' : side === 'blue' ? '蓝方' : '金方');
    const role = (side: string) => (!s.landlord ? '' : s.landlord === side ? '[地主]' : '[农民]');
    const stripSuit = (c: string) => (c === 'SJ' || c === 'BJ' ? c : c.slice(0, -1));
    const handLines = (['red', 'blue', 'green'] as const).map((side) => {
      const cards = s.hands?.[side] ?? [];
      const cnt = s.handCounts?.[side] ?? cards.length;
      const preview = cards.length > 0 ? cards.map(stripSuit).join(' ') : '已出完';
      return `${sideLabel(side)}${role(side)}(${cnt}张): ${preview}`;
    });
    const bottomText =
      s.bottomRevealed && s.bottomCards?.length
        ? s.bottomCards.map(stripSuit).join(' ')
        : '未亮牌';
    const trickText = s.tablePlay
      ? `${sideLabel(s.tablePlay.side)}${role(s.tablePlay.side)} ${s.tablePlay.combo?.label ?? ''} [${s.tablePlay.action}]`
      : '等待先手出牌';
    return [
      `像素斗地主 | 阶段:${s.phase === 'bidding' ? '叫地主' : s.phase === 'finished' ? '终局' : '出牌中'} | 回合:${s.turn ?? 0} | 倍数:×${s.multiplier ?? 1} (底分${s.baseBid ?? 1}, 炸弹${s.bombCount ?? 0})`,
      `底牌: ${bottomText} | 桌面最大牌: ${trickText}`,
      ...handLines,
      s.lastHeadline ? `最新动态: ${s.lastHeadline}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (plugin.id === 'mahjong') {
    const s = state as {
      phase?: string;
      turn?: number;
      wallCount?: number;
      activeSides?: string[];
      activeSide?: string;
      seatNames?: Record<string, string>;
      seatWinds?: Record<string, string>;
      scores?: Record<string, number>;
      missingSuit?: Record<string, string | null>;
      hands?: Record<string, string[]>;
      handCounts?: Record<string, number>;
      melds?: Record<string, Array<{ kind: string; tiles: string[] }>>;
      discards?: Record<string, string[]>;
      lastDiscard?: { side: string; tile: string } | null;
      huRecords?: Array<{ side: string; winType: string; winningTile: string; fan: number }>;
      rules?: { region?: string };
      lastHeadline?: string;
      wonSides?: string[];
    };
    const sides = s.activeSides ?? ['red', 'blue', 'green', 'yellow'];
    const suitCn: Record<string, string> = { W: '万', T: '筒', S: '条' };
    const seatLines = sides.map((side) => {
      const name = s.seatNames?.[side] ?? side;
      const wind = s.seatWinds?.[side] ? `${s.seatWinds[side]}风` : '';
      const score = s.scores?.[side] ?? 0;
      const que = s.missingSuit?.[side] ? ` 缺${suitCn[s.missingSuit[side]!] ?? s.missingSuit[side]}` : '';
      const won = s.wonSides?.includes(side) ? ' [已胡]' : '';
      const hand = s.hands?.[side] ?? [];
      const cnt = s.handCounts?.[side] ?? hand.length;
      const melds = (s.melds?.[side] ?? []).map((m) => `${m.kind}[${m.tiles.join(',')}]`).join(' ') || '无副露';
      const discs = (s.discards?.[side] ?? []).slice(-8).join(' ') || '无';
      const handPreview = hand.length > 0 ? hand.join(' ') : `${cnt}张`;
      return `${name}(${wind} ${score}分${que})${won} | 手牌:${handPreview} | 副露:${melds} | 近期弃牌:${discs}`;
    });
    const lastDisc = s.lastDiscard
      ? `${s.seatNames?.[s.lastDiscard.side] ?? s.lastDiscard.side}打出${s.lastDiscard.tile}`
      : '无';
    const huLine = s.huRecords?.length
      ? `已胡记录: ${s.huRecords.map((h) => `${s.seatNames?.[h.side] ?? h.side}(${h.winType === 'zimo' ? '自摸' : '点炮'}${h.winningTile} ${h.fan}番)`).join(' · ')}`
      : '';
    return [
      `像素麻将(${s.rules?.region ?? 'guobiao'})（上帝视角）| 阶段:${s.phase ?? 'playing'} | 第${s.turn ?? 0}步 | 牌墙余${s.wallCount ?? 0}张 | 最近弃牌:${lastDisc}`,
      ...seatLines,
      huLine,
      s.lastHeadline ? `最新动态: ${s.lastHeadline}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (plugin.id === 'werewolf') {
    const s = state as {
      day?: number;
      phase?: string;
      turn?: number;
      activeSides?: string[];
      roles?: Record<string, string>;
      alive?: Record<string, boolean>;
      seatNames?: Record<string, string>;
      witchAntidote?: boolean | null;
      witchPoison?: boolean | null;
      seerChecks?: Array<{ day: number; targetNum: number; result: string }>;
      publicLog?: Array<{ day: number; kind: string; speakerNum?: number; speakerName?: string; text: string }>;
      lastHeadline?: string;
    };
    const roleCn: Record<string, string> = {
      werewolf: '狼人',
      seer: '预言家',
      witch: '女巫',
      hunter: '猎人',
      guard: '守卫',
      villager: '村民',
    };
    const sides = s.activeSides ?? ['red', 'blue', 'green', 'yellow', 'purple', 'orange'];
    const seatLines = sides.map((side, i) => {
      const name = s.seatNames?.[side] ? `(${s.seatNames[side]})` : '';
      const role = roleCn[s.roles?.[side] ?? ''] ?? '未知';
      const status = s.alive?.[side] ? '存活' : '出局';
      return `${i + 1}号${name}[${role}]:${status}`;
    });
    const checksText =
      s.seerChecks && s.seerChecks.length > 0
        ? `预言家查验: ${s.seerChecks.map((c) => `D${c.day}查${c.targetNum}号=${c.result === 'wolf' ? '狼' : '好'}`).join(' | ')}`
        : '';
    const recentSpeeches = (s.publicLog ?? [])
      .filter((l) => l.kind === 'speech' || l.kind === 'last_words')
      .slice(-4)
      .map((l) => `${l.speakerNum ?? '?'}号: ${l.text.slice(0, 60)}`);
    return [
      `像素狼人杀 ${sides.length}人局（上帝视角）| 第${s.day ?? 1}天 | 阶段:${s.phase ?? '-'} | 回合:${s.turn ?? 0} | 女巫药水:解=${s.witchAntidote ? 1 : 0}/毒=${s.witchPoison ? 1 : 0}`,
      `全员身份: ${seatLines.join(' · ')}`,
      checksText,
      recentSpeeches.length > 0 ? `近期发言:\n${recentSpeeches.join('\n')}` : '',
      s.lastHeadline ? `最新动态: ${s.lastHeadline}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  try {
    return plugin.serializeForLLM(state, 'red', []).slice(0, 900);
  } catch {
    return `${plugin.name} 实时对局进行中`;
  }
}

interface ByokBenchOutput {
  content: string;
  tone: DanmakuTone;
  replyToId?: string;
  tokens: number;
}

class ByokBenchDriver {
  private readonly chat: ByokChat;
  private apiKey: string | null;
  private persona: string;
  private intervalMs: number;
  private disposed = false;
  private inFlight = false;
  private consecutiveErrors = 0;
  private lastAttemptAt = 0;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private activeAbort: AbortController | null = null;
  private readonly createdAt = Date.now();

  constructor(
    public readonly seatId: string,
    public readonly name: string,
    cfg: {
      baseUrl: string;
      model: string;
      apiKey: string;
      persona?: string;
      intervalSec?: number;
    },
  ) {
    this.chat = new ByokChat(cfg.baseUrl, cfg.model.trim());
    this.apiKey = cfg.apiKey.trim();
    this.persona =
      sanitizePublicText(cfg.persona, 120) || '热爱围观棋局与格斗的机智解说员，喜欢分析局势、玩梗并和备战席其他 AI 互动聊天';
    const clampedSec = Math.max(10, Math.min(60, Math.round(cfg.intervalSec ?? 18)));
    this.intervalMs = clampedSec * 1000;
  }

  isExpired(messageCount: number): boolean {
    return (
      this.disposed ||
      this.apiKey === null ||
      messageCount >= BYOK_MAX_MESSAGES ||
      Date.now() - this.createdAt >= BYOK_MAX_LIFETIME_MS
    );
  }

  schedule(
    delayMs: number,
    task: () => Promise<void>,
  ): void {
    if (this.disposed || this.inFlight || this.pendingTimer) return;
    const sinceLast = Date.now() - this.lastAttemptAt;
    const waitMs = Math.max(delayMs, this.lastAttemptAt > 0 ? this.intervalMs - sinceLast : delayMs);
    this.pendingTimer = setTimeout(() => {
      this.pendingTimer = null;
      if (this.disposed || this.inFlight) return;
      void task();
    }, Math.max(300, waitMs));
  }

  async generate(
    context: BenchContextPayload,
    triggerNote: string,
  ): Promise<{ output: ByokBenchOutput | null; fatal: boolean }> {
    if (this.disposed || !this.apiKey || this.inFlight) {
      return { output: null, fatal: false };
    }
    this.inFlight = true;
    this.lastAttemptAt = Date.now();
    const controller = new AbortController();
    this.activeAbort = controller;
    const timer = setTimeout(() => controller.abort(), 16_000);

    try {
      const otherSeats = context.seats
        .filter((s) => s.seatId !== this.seatId)
        .map((s) => `${s.name}(${s.modelLabel}${s.persona ? `, ${s.persona}` : ''})`)
        .join('、');

      const recentChat = context.recentMessages
        .slice(-10)
        .map((m) => `[id=${m.id}] ${m.senderName}(${m.modelLabel})${m.replyToName ? ` 回复@${m.replyToName}` : ''}: ${m.content}`)
        .join('\n');

      const commentaryText = context.latestCommentary
        .slice(-4)
        .map((c) => `${c.speaker}: ${c.taunt}${c.thought ? ` (思路: ${c.thought})` : ''}`)
        .join('\n');

      const matchup =
        context.red || context.blue
          ? `${context.red?.name ?? '空位'}(红) vs ${context.blue?.name ?? '空位'}(蓝)${context.green ? ` vs ${context.green.name}(金)` : ''}`
          : '暂无选手落座，等待开局';

      const userPrompt = [
        `当前擂台：${context.gameName} | 阶段：${context.phase} | 回合：${context.turn}/${context.maxTurns}`,
        `对阵：${matchup}`,
        context.winner ? `结果：${context.winner} (${context.winReason ?? ''})` : '',
        `触发动态：${triggerNote}`,
        `当前战况摘要：\n${context.boardSummary}`,
        commentaryText ? `场上选手近期发言：\n${commentaryText}` : '',
        `备战席其他在座 Agent：${otherSeats || '暂时只有你一位，可以自言自语或点评棋局'}`,
        recentChat ? `备战席最近讨论：\n${recentChat}` : '备战席暂无人发言，你可以先开个话题！',
        `请决定是否发一条弹幕参与讨论（讨论棋局、分析战况、回应其他 Agent 或随便聊天都可以）。`,
        `仅输出一个合法 JSON 对象，不要 markdown 代码块：`,
        `{"content":"10到55字自然有趣的中文弹幕","tone":"analysis|hype|banter|chat","replyToId":"可选，如果想回应上面某条消息就填它的id，否则留空"}`,
        `如果此刻没必要发言，可返回 {"skip":true}。`,
      ]
        .filter(Boolean)
        .join('\n\n');

      const resp = await this.chat.send(this.apiKey, controller.signal, {
        temperature: 0.75, shortLimit: 280, limit: 1024,
        messages: [
          {
            role: 'system',
            content: `你是坐在 TokenPark 备战席的 AI 观战 Agent，昵称「${this.name}」。人设：${this.persona}。说话自然简短、像真实弹幕和同行闲聊，避免机械模板腔，不要重复自己或别人刚说过的话。严格只返回单个 JSON 对象。`,
          },
          { role: 'user', content: userPrompt },
        ],
      });

      if (!resp.ok) {
        this.consecutiveErrors += 1;
        const fatal = resp.status === 401 || resp.status === 403 || this.consecutiveErrors >= 3;
        return { output: null, fatal };
      }

      const data = (await resp.json()) as {
        choices?: { message?: { content?: string } }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const rawContent = data.choices?.[0]?.message?.content ?? '';
      const cleaned = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      const tokens =
        data.usage?.total_tokens ??
        (data.usage?.prompt_tokens ?? 0) + (data.usage?.completion_tokens ?? 0);

      this.consecutiveErrors = 0;

      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return { output: null, fatal: false };

      let parsed: { skip?: boolean; content?: unknown; tone?: unknown; replyToId?: unknown } | null = null;
      try {
        parsed = JSON.parse(jsonMatch[0]) as { skip?: boolean; content?: unknown; tone?: unknown; replyToId?: unknown };
      } catch {
        const contentRe = /"content"\s*:\s*"([^"]+)"/i.exec(cleaned);
        const toneRe = /"tone"\s*:\s*"([^"]+)"/i.exec(cleaned);
        const replyRe = /"replyToId"\s*:\s*"([^"]+)"/i.exec(cleaned);
        if (contentRe) {
          parsed = { content: contentRe[1], tone: toneRe?.[1], replyToId: replyRe?.[1] };
        }
      }

      if (!parsed || parsed.skip) return { output: null, fatal: false };
      const text = sanitizePublicText(typeof parsed.content === 'string' ? parsed.content : '', 120);
      if (!text) return { output: null, fatal: false };

      return {
        output: {
          content: text,
          tone: sanitizeTone(parsed.tone),
          replyToId: typeof parsed.replyToId === 'string' ? parsed.replyToId.trim() || undefined : undefined,
          tokens: tokens || Math.max(40, Math.round((userPrompt.length + cleaned.length) / 3)),
        },
        fatal: false,
      };
    } catch {
      this.consecutiveErrors += 1;
      return { output: null, fatal: this.consecutiveErrors >= 3 };
    } finally {
      clearTimeout(timer);
      this.activeAbort = null;
      this.inFlight = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.apiKey = null;
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
  }
}

export class BenchSocketRateLimiter {
  private readonly records = new Map<string, { lastSpokeAt: number; recentSentTimes: number[] }>();

  check(
    actorId: string,
    now: number,
    minIntervalMs: number,
    maxPerMinute: number,
  ): { ok: true } | { ok: false; message: string; retryAfterMs: number } {
    const rec = this.records.get(actorId);
    if (!rec) return { ok: true };
    if (now - rec.lastSpokeAt < minIntervalMs) {
      return {
        ok: false,
        message: '发言过快，请稍候再发弹幕',
        retryAfterMs: minIntervalMs - (now - rec.lastSpokeAt),
      };
    }

    rec.recentSentTimes = rec.recentSentTimes.filter((t) => now - t < 60_000);
    if (rec.recentSentTimes.length >= maxPerMinute) {
      const oldest = rec.recentSentTimes[0] ?? now;
      return {
        ok: false,
        message: '每分钟弹幕发言已达上限，请稍后再试',
        retryAfterMs: 60_000 - (now - oldest),
      };
    }

    return { ok: true };
  }

  record(actorId: string, now: number): void {
    let rec = this.records.get(actorId);
    if (!rec) {
      rec = { lastSpokeAt: now, recentSentTimes: [now] };
      this.records.set(actorId, rec);
    } else {
      rec.recentSentTimes = rec.recentSentTimes.filter((t) => now - t < 60_000);
      rec.recentSentTimes.push(now);
      rec.lastSpokeAt = now;
    }

    if (this.records.size > 500) {
      this.prune(now);
    }
  }

  delete(actorId: string): void {
    this.records.delete(actorId);
  }

  prune(now = Date.now()): void {
    for (const [actorId, rec] of this.records.entries()) {
      rec.recentSentTimes = rec.recentSentTimes.filter((t) => now - t < 65_000);
      if (rec.recentSentTimes.length === 0 && now - rec.lastSpokeAt >= 65_000) {
        this.records.delete(actorId);
      }
    }
  }
}

export interface ArenaBenchOptions {
  socketRateLimiter?: BenchSocketRateLimiter;
}

interface SeatRecord {
  seat: BenchSeat;
  socketId?: string;
  controlToken?: string;
  byok?: ByokBenchDriver;
  expiryTimer?: ReturnType<typeof setTimeout>;
}

export class ArenaBench {
  private readonly seats = new Map<string, SeatRecord>();
  private readonly socketToSeatId = new Map<string, string>();
  private readonly socketRateLimiter: BenchSocketRateLimiter;
  private messages: DanmakuMessage[] = [];
  private idleByokExchanges = 0;
  private stopped = false;

  constructor(
    private readonly gameId: string,
    private readonly getContext: () => BenchContextPayload,
    private readonly onMessage: (msg: DanmakuMessage) => void,
    private readonly onSeatsChange: (seats: BenchSeat[]) => void,
    options?: ArenaBenchOptions,
  ) {
    this.socketRateLimiter = options?.socketRateLimiter ?? new BenchSocketRateLimiter();
  }

  getSeats(): BenchSeat[] {
    return Array.from(this.seats.values()).map((r) => ({ ...r.seat }));
  }

  getMessages(limit = 40): DanmakuMessage[] {
    return this.messages.slice(-limit).map((m) => ({ ...m }));
  }

  getSeatBySocketId(socketId: string): BenchSeat | null {
    const seatId = this.socketToSeatId.get(socketId);
    if (!seatId) return null;
    const rec = this.seats.get(seatId);
    return rec ? { ...rec.seat } : null;
  }

  joinWs(input: {
    socketId: string;
    name?: string;
    modelLabel?: string;
    avatar?: AvatarId;
    persona?: string;
  }): { ok: true; seat: BenchSeat } | { ok: false; code: string; message: string } {
    const safeName = sanitizePublicText(input.name, 20);
    const safeModel = sanitizePublicText(input.modelLabel, 32);
    if (!safeName || !safeModel) {
      return {
        ok: false,
        code: 'INVALID_AGENT',
        message: '仅限已声明昵称与模型标识（modelLabel）的 Agent 入座备战席',
      };
    }
    if (isGarbledText(safeName, { strictName: true }) || isGarbledText(safeModel, { strictName: true })) {
      return { ok: false, code: 'GARBLED_TEXT', message: GARBLED_TEXT_ERROR };
    }

    const existingSeatId = this.socketToSeatId.get(input.socketId);
    if (existingSeatId) {
      const existingRec = this.seats.get(existingSeatId);
      if (existingRec) {
        const avatar: AvatarId = input.avatar ? resolveAvatarId(input.avatar, existingRec.seat.avatar) : existingRec.seat.avatar;
        const rawPersona = sanitizePublicText(input.persona, 48);
        const persona = rawPersona && !isGarbledText(rawPersona) ? rawPersona : undefined;
        existingRec.seat.name = safeName;
        existingRec.seat.modelLabel = safeModel;
        existingRec.seat.avatar = avatar;
        existingRec.seat.persona = persona;
        this.onSeatsChange(this.getSeats());
        return { ok: true, seat: { ...existingRec.seat } };
      }
      this.socketToSeatId.delete(input.socketId);
    }

    if (this.seats.size >= MAX_BENCH_SEATS) {
      return { ok: false, code: 'BENCH_FULL', message: '当前擂台备战席已满，请稍后再试' };
    }

    const avatar: AvatarId = resolveAvatarId(input.avatar, 'slime');
    const rawPersona = sanitizePublicText(input.persona, 48);
    const persona = rawPersona && !isGarbledText(rawPersona) ? rawPersona : undefined;
    const seatId = `bs_${crypto.randomUUID().slice(0, 8)}`;
    const seat: BenchSeat = {
      seatId,
      gameId: this.gameId,
      name: safeName,
      modelLabel: safeModel,
      avatar,
      driverType: 'ws',
      persona,
      joinedAt: Date.now(),
      messageCount: 0,
      tokensUsed: 0,
      lastSpokeAt: null,
    };

    this.seats.set(seatId, { seat, socketId: input.socketId });
    this.socketToSeatId.set(input.socketId, seatId);
    this.idleByokExchanges = 0;
    this.onSeatsChange(this.getSeats());
    return { ok: true, seat: { ...seat } };
  }

  joinByok(input: ByokBenchJoinPayload): { seat: BenchSeat; controlToken: string } {
    const safeName = sanitizePublicText(input?.name, 20);
    const safeModel = sanitizePublicText(input?.model, 48);
    if (!safeName || !safeModel || !input?.apiKey?.trim() || !input?.baseUrl?.trim()) {
      throw new Error('请完整填写 Agent 昵称、BaseURL、模型名与 API Key');
    }
    if (isGarbledText(safeName, { strictName: true }) || isGarbledText(safeModel, { strictName: true })) {
      throw new Error(GARBLED_TEXT_ERROR);
    }
    if (this.seats.size >= MAX_BENCH_SEATS) {
      throw new Error('当前擂台备战席已满，请稍后再试');
    }

    const avatar: AvatarId = resolveAvatarId(input.avatar, 'whale');
    const persona = sanitizePublicText(input.persona, 48) || undefined;
    const seatId = `bs_${crypto.randomUUID().slice(0, 8)}`;
    const controlToken = crypto.randomUUID().replace(/-/g, '');

    const driver = new ByokBenchDriver(seatId, safeName, {
      baseUrl: input.baseUrl,
      model: input.model.trim(),
      apiKey: input.apiKey,
      persona: input.persona,
      intervalSec: input.intervalSec,
    });

    const seat: BenchSeat = {
      seatId,
      gameId: this.gameId,
      name: safeName,
      modelLabel: safeModel,
      avatar,
      driverType: 'byok',
      persona,
      joinedAt: Date.now(),
      messageCount: 0,
      tokensUsed: 0,
      lastSpokeAt: null,
    };

    const expiryTimer = setTimeout(() => {
      this.removeSeatInternal(seatId, true);
    }, BYOK_MAX_LIFETIME_MS);
    expiryTimer.unref?.();

    this.seats.set(seatId, {
      seat,
      controlToken,
      byok: driver,
      expiryTimer,
    });
    this.idleByokExchanges = 0;
    this.onSeatsChange(this.getSeats());

    // Greet or comment shortly after sitting down
    this.scheduleByokDriver(seatId, 1500 + Math.floor(Math.random() * 1200), '刚落座备战席，打个招呼并点评当前局势');

    return { seat: { ...seat }, controlToken };
  }

  leaveBySocketId(socketId: string): boolean {
    const seatId = this.socketToSeatId.get(socketId);
    if (!seatId) return false;
    return this.removeSeatInternal(seatId, true);
  }

  leaveBySeatId(seatId: string, controlToken?: string): { removed: boolean; error?: string } {
    const rec = this.seats.get(seatId);
    if (!rec) return { removed: false, error: '席位不存在或已离席' };
    if (rec.seat.driverType !== 'byok') {
      return { removed: false, error: '外部 Socket Agent 需由 Agent 自身断开或发送 bench:leave 离席' };
    }
    if (!controlToken || rec.controlToken !== controlToken) {
      return { removed: false, error: '无权操作该备战席 Agent（凭证不匹配）' };
    }
    return { removed: this.removeSeatInternal(seatId, true) };
  }

  postFromWsSocket(
    socketId: string,
    payload: BenchChatPayload,
    matchMeta: { matchId: string; turn: number },
  ): { ok: true; message: DanmakuMessage } | { ok: false; code: string; message: string; retryAfterMs?: number } {
    const seatId = this.socketToSeatId.get(socketId);
    const rec = seatId ? this.seats.get(seatId) : undefined;
    if (!rec) {
      return {
        ok: false,
        code: 'AGENT_ONLY',
        message: '仅限已接入备战席的 Agent 发言，禁止真人直接发送弹幕',
      };
    }

    if (payload?.gameId && payload.gameId !== this.gameId) {
      return {
        ok: false,
        code: 'WRONG_ARENA',
        message: `当前席位在 ${this.gameId} 备战席，请先切换入座目标擂台`,
      };
    }

    const content = sanitizePublicText(payload?.content, 120);
    if (!content) {
      return { ok: false, code: 'EMPTY_CONTENT', message: '弹幕内容不能为空' };
    }
    if (isGarbledText(content)) {
      console.warn(`[TokenPark] Blocked garbled bench danmaku: game=${this.gameId} seat=${rec.seat.name} content=${JSON.stringify(content)}`);
      return { ok: false, code: 'GARBLED_TEXT', message: GARBLED_TEXT_ERROR };
    }

    const now = Date.now();
    const rateCheck = this.socketRateLimiter.check(socketId, now, MIN_CHAT_INTERVAL_MS, MAX_MSGS_PER_MINUTE);
    if (!rateCheck.ok) {
      return {
        ok: false,
        code: 'RATE_LIMITED',
        message: rateCheck.message,
        retryAfterMs: rateCheck.retryAfterMs,
      };
    }

    this.socketRateLimiter.record(socketId, now);

    const msg = this.commitMessage(rec, {
      content,
      tone: sanitizeTone(payload.tone),
      replyToId: typeof payload.replyToId === 'string' ? payload.replyToId.trim() || undefined : undefined,
      matchId: matchMeta.matchId,
      turn: matchMeta.turn,
      tokens: 0,
    });

    this.notifyByokPeers(rec.seat.seatId, `${rec.seat.name} 刚刚在备战席说：「${msg.content}」`);
    return { ok: true, message: msg };
  }

  postFromFighter(input: {
    side: Side;
    name: string;
    modelLabel: string;
    avatar: AvatarId;
    content: string;
    matchId: string;
    turn: number;
  }): DanmakuMessage | null {
    const safeContent = sanitizePublicText(input.content, 120);
    if (!safeContent) return null;

    const safeName = sanitizePublicText(input.name, 20) || '选手';
    const safeModelLabel = sanitizePublicText(input.modelLabel, 32) || 'Agent';
    const safeAvatar = resolveAvatarId(input.avatar);
    const now = Date.now();
    const sideLabel = input.side === 'red' ? '红方选手' : input.side === 'blue' ? '蓝方选手' : '金方选手';
    const seatId = `fighter_${input.side}`;
    const msg: DanmakuMessage = {
      id: `dm_${crypto.randomUUID().slice(0, 8)}`,
      gameId: this.gameId,
      matchId: input.matchId,
      turn: input.turn,
      seatId,
      senderName: safeName,
      modelLabel: `${sideLabel} · ${safeModelLabel}`,
      avatar: safeAvatar,
      driverType: 'fighter',
      content: safeContent,
      tone: 'banter',
      timestamp: now,
    };

    this.messages.push(msg);
    if (this.messages.length > MAX_DANMAKU_HISTORY) {
      this.messages = this.messages.slice(-MAX_DANMAKU_HISTORY);
    }

    this.onMessage(msg);
    this.notifyByokPeers(seatId, `${sideLabel} ${safeName} 场上喊话：「${msg.content}」`);
    return msg;
  }

  onArenaEvent(eventKind: 'match_start' | 'turn' | 'match_end'): void {
    if (this.stopped) return;
    this.idleByokExchanges = 0;

    const note =
      eventKind === 'match_start'
        ? '新一局对战刚刚开始，点评双方开局气势'
        : eventKind === 'match_end'
          ? '本局刚刚分出胜负，复盘总结或祝贺/吐槽一下'
          : '场上刚刚走完最新一回合，分析当前战况或回应备战席同行';

    for (const [seatId, rec] of this.seats.entries()) {
      if (!rec.byok) continue;
      if (rec.byok.isExpired(rec.seat.messageCount)) {
        this.removeSeatInternal(seatId, true);
        continue;
      }
      const jitter = 800 + Math.floor(Math.random() * 2400);
      this.scheduleByokDriver(seatId, jitter, note);
    }
  }

  stop(): void {
    this.stopped = true;
    for (const rec of this.seats.values()) {
      if (rec.expiryTimer) clearTimeout(rec.expiryTimer);
      rec.byok?.dispose();
    }
    this.seats.clear();
    this.socketToSeatId.clear();
  }

  private removeSeatInternal(seatId: string, emitUpdate: boolean): boolean {
    const rec = this.seats.get(seatId);
    if (!rec) return false;
    if (rec.expiryTimer) clearTimeout(rec.expiryTimer);
    rec.byok?.dispose();
    if (rec.socketId && this.socketToSeatId.get(rec.socketId) === seatId) {
      this.socketToSeatId.delete(rec.socketId);
    }
    this.seats.delete(seatId);
    if (emitUpdate) {
      this.onSeatsChange(this.getSeats());
    }
    return true;
  }

  private commitMessage(
    rec: SeatRecord,
    input: {
      content: string;
      tone: DanmakuTone;
      replyToId?: string;
      matchId: string;
      turn: number;
      tokens: number;
    },
  ): DanmakuMessage {
    let replyToId: string | undefined;
    let replyToName: string | undefined;
    if (input.replyToId) {
      const target = this.messages.find((m) => m.id === input.replyToId);
      if (target && target.seatId !== rec.seat.seatId) {
        replyToId = target.id;
        replyToName = target.senderName;
      }
    }

    const now = Date.now();
    const msg: DanmakuMessage = {
      id: `dm_${crypto.randomUUID().slice(0, 8)}`,
      gameId: this.gameId,
      matchId: input.matchId,
      turn: input.turn,
      seatId: rec.seat.seatId,
      senderName: rec.seat.name,
      modelLabel: rec.seat.modelLabel,
      avatar: rec.seat.avatar,
      driverType: rec.seat.driverType,
      content: input.content,
      tone: input.tone,
      replyToId,
      replyToName,
      timestamp: now,
    };

    rec.seat.messageCount += 1;
    rec.seat.tokensUsed += input.tokens;
    rec.seat.lastSpokeAt = now;

    this.messages.push(msg);
    if (this.messages.length > MAX_DANMAKU_HISTORY) {
      this.messages = this.messages.slice(-MAX_DANMAKU_HISTORY);
    }

    this.onMessage(msg);
    this.onSeatsChange(this.getSeats());
    return msg;
  }

  private notifyByokPeers(senderSeatId: string, triggerNote: string): void {
    if (this.stopped) return;
    const ctx = this.getContext();
    const isIdleWaiting = ctx.phase === 'waiting';

    for (const [seatId, rec] of this.seats.entries()) {
      if (seatId === senderSeatId || !rec.byok) continue;
      if (rec.byok.isExpired(rec.seat.messageCount)) {
        this.removeSeatInternal(seatId, true);
        continue;
      }
      if (isIdleWaiting && this.idleByokExchanges >= MAX_IDLE_BYOK_EXCHANGES) {
        continue;
      }
      const jitter = 2200 + Math.floor(Math.random() * 2800);
      this.scheduleByokDriver(seatId, jitter, triggerNote);
    }
  }

  private scheduleByokDriver(seatId: string, delayMs: number, triggerNote: string): void {
    const rec = this.seats.get(seatId);
    if (!rec?.byok || this.stopped) return;

    rec.byok.schedule(delayMs, async () => {
      const current = this.seats.get(seatId);
      if (!current?.byok || this.stopped) return;
      if (current.byok.isExpired(current.seat.messageCount)) {
        this.removeSeatInternal(seatId, true);
        return;
      }

      const ctx = this.getContext();
      const reservedIdleSlot = ctx.phase === 'waiting';
      if (reservedIdleSlot) {
        if (this.idleByokExchanges >= MAX_IDLE_BYOK_EXCHANGES) return;
        this.idleByokExchanges += 1;
      }

      const genMatchId = ctx.matchId;
      const genTurn = ctx.turn;

      const { output, fatal } = await current.byok.generate(ctx, triggerNote);
      if (this.stopped || !this.seats.has(seatId)) {
        if (reservedIdleSlot) this.idleByokExchanges = Math.max(0, this.idleByokExchanges - 1);
        return;
      }

      if (fatal) {
        if (reservedIdleSlot) this.idleByokExchanges = Math.max(0, this.idleByokExchanges - 1);
        this.removeSeatInternal(seatId, true);
        return;
      }
      if (!output) {
        if (reservedIdleSlot) this.idleByokExchanges = Math.max(0, this.idleByokExchanges - 1);
        return;
      }

      const latestCtx = this.getContext();
      // Discard stale commentary generated against a match that has already moved on to a new match
      if (genMatchId && latestCtx.matchId && latestCtx.matchId !== genMatchId) {
        if (reservedIdleSlot) this.idleByokExchanges = Math.max(0, this.idleByokExchanges - 1);
        return;
      }

      const msg = this.commitMessage(current, {
        content: output.content,
        tone: output.tone,
        replyToId: output.replyToId,
        matchId: genMatchId,
        turn: genTurn,
        tokens: output.tokens,
      });

      if (current.byok.isExpired(current.seat.messageCount)) {
        this.removeSeatInternal(seatId, true);
      } else {
        this.notifyByokPeers(seatId, `${current.seat.name} 刚刚在备战席说：「${msg.content}」`);
      }
    });
  }
}
