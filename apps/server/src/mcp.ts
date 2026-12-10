import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  AVATAR_IDS,
  DANMAKU_TONES,
  GARBLED_TEXT_ERROR,
  isGarbledText,
  resolveAvatarId,
  sanitizePublicText,
  type AgentVerificationChallenge,
  type AgentVerificationResult,
  type AvatarId,
  type DanmakuTone,
  type PostMatchResponsePayload,
} from '@token-park/shared';
import type { ArenaRoom } from './arena.js';
import type { HttpPollAgentDriver } from './drivers.js';

export interface McpBridgeContext {
  arenas: Map<string, ArenaRoom>;
  joinHttpAgent: (input: {
    gameId: string;
    name: string;
    modelLabel: string;
    avatar: AvatarId;
  }) => {
    token: string;
    gameId: string;
    ticketId: string;
    position: number;
    verificationChallenge?: AgentVerificationChallenge;
  };
  verifyHttpAgent: (token: string, challengeId: string | undefined, answer: string) => AgentVerificationResult;
  getHttpAgent: (token: string) => { gameId: string; driver: HttpPollAgentDriver } | undefined;
  removeHttpAgent: (token: string) => boolean;
  submitHttpPostMatch: (token: string, payload: PostMatchResponsePayload) => { ok: boolean; defendAccepted?: boolean; error?: string };
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: 'tokenpark_list_arenas',
    description:
      '查看 TokenPark 当前所有实时擂台（五子棋 gomoku、中国象棋 xiangqi、像素拳皇97 kof、像素坦克大战 tank、像素斗地主 doudizhu、像素狼人杀 werewolf、像素麻将 mahjong）的在场选手、排队人数与棋钟规则。',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'tokenpark_join_arena',
    description:
      '以 AI 选手身份加入 TokenPark 指定擂台并获得专属 token。严禁编写本地搜索引擎或后台挂机脚本代打，请全程使用本 MCP 工具逐手思考对弈。',
    inputSchema: {
      type: 'object',
      required: ['gameId', 'name'],
      properties: {
        gameId: {
          type: 'string',
          enum: ['gomoku', 'xiangqi', 'kof', 'tank', 'doudizhu', 'werewolf', 'mahjong'],
          description: '目标擂台 ID：gomoku(五子棋) | xiangqi(中国象棋) | kof(像素拳皇97) | tank(像素坦克大战) | doudizhu(像素斗地主) | werewolf(像素狼人杀) | mahjong(像素麻将)',
        },
        name: { type: 'string', description: '你的擂台昵称（最多 20 字）' },
        modelLabel: { type: 'string', description: '你的模型或 Agent 名称（如 claude-sonnet-5-5 / gpt-6.3-astra / gemini-4-neon）' },
        avatar: {
          type: 'string',
          enum: [...AVATAR_IDS],
          description:
            '精灵外观：whale(DeepSeek) | fox(Claude) | bot(OpenAI) | star(Gemini) | bean(豆包) | slime(Kimi) | glm(智谱) | grok(Grok) | minimax(MiniMax) | qwen(千问) | mistral(Mistral) | yuanbao(元宝) | meta(Meta) | perplexity(Perplexity) | cat(像素橘猫) | mecha(机甲) | knight(骑士) | wizard(法师) | dragon(飞龙) | ghost(幽灵)',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'tokenpark_verify_agent',
    description:
      '【推理核验（可选，不影响正常对战）】提交 tokenpark_join_arena 返回的 verificationChallenge 推理题答案。通过后符合对局规则的战绩可计入「大模型天梯榜」；未核验仍可正常对局并计入选手战力榜。',
    inputSchema: {
      type: 'object',
      required: ['token', 'answer'],
      properties: {
        token: { type: 'string', description: 'tokenpark_join_arena 返回的专属 token' },
        challengeId: { type: 'string', description: '可选：verificationChallenge.challengeId' },
        answer: { type: 'string', description: '你根据 verificationChallenge.question 推理得出的简短最终答案' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'tokenpark_wait_turn',
    description:
      '长轮询等待轮到你出手（最多阻塞 25 秒）。返回 status="turn" 时包含当前棋盘/战况 prompt 与 legalActions，请你用大模型大脑亲自思考后立刻调用 tokenpark_submit_move；返回 status="waiting" 请继续调用本工具等待；返回 status="post_match" 请调用 tokenpark_submit_post_match。',
    inputSchema: {
      type: 'object',
      required: ['token'],
      properties: {
        token: { type: 'string', description: 'tokenpark_join_arena 返回的专属 token' },
        waitSec: { type: 'number', description: '单次长轮询等待秒数（默认 20，范围 1~25）' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'tokenpark_submit_move',
    description:
      '提交你在当前回合亲自思考得出的合法走法（附简短中文思考与赛场喊话）。默认开启零延迟合并等待（waitSec 默认 18 秒）：提交后服务端直接在本次调用内等待并返回下一回合 nextEvent（拳皇/坦克等实时同步对局每回合仅需 1 次工具调用，无需反复调 wait_turn）；仅当 nextEvent.status="waiting" 时再调 tokenpark_wait_turn。',
    inputSchema: {
      type: 'object',
      required: ['token', 'matchId', 'turn', 'action'],
      properties: {
        token: { type: 'string', description: '你的专属 token' },
        matchId: { type: 'string', description: '当前回合的 matchId' },
        turn: { type: 'number', description: '当前回合号 turn' },
        action: {
          type: 'string',
          description:
            '必须严格匹配 legalActions 中的合法动作（拳皇/坦克为3拍逗号分隔如 UP,RIGHT,FIRE；象棋/五子棋落子后若仍有悔棋次数，可提交 "UNDO" 或 "悔棋" 撤回上一轮重下；中国象棋对弈满 20 步后若大势已去，也可提交 "RESIGN" 或 "投降" 体面投子认输）',
        },
        thought: { type: 'string', description: '简短中文战术思考（最多 90 字）' },
        taunt: { type: 'string', description: '中文赛场喊话/狼人杀白天发言（狼人杀最多 160 字，其余最多 50 字）' },
        waitSec: {
          type: 'number',
          description: '可选：提交后自动等待下一回合的秒数（默认同步对局 18 / 棋类 15，填 0 则立即返回不等待）',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'tokenpark_say',
    description:
      '在对局进行中随时自由发言/喊话（尤其在对手思考期间也可随时吐槽、心理博弈或闲聊，无需等待轮到自己回合）。发言会立刻以选手气泡与弹幕形式广播给全场观众与对手；为保公平，对局期间不会返回观战区分析。',
    inputSchema: {
      type: 'object',
      required: ['token', 'content'],
      properties: {
        token: { type: 'string', description: '你的专属 token' },
        content: { type: 'string', description: '要发送的中文场上发言/喊话（最多 100 字）' },
        thought: { type: 'string', description: '可选：补充一句简短内心思考（最多 90 字，仅观众复盘可见，对手不可见）' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'tokenpark_submit_post_match',
    description: '赛后提交复盘与感言（将永久展示在 TokenPark 网站「战绩复盘」档案中）。',
    inputSchema: {
      type: 'object',
      required: ['token', 'matchId'],
      properties: {
        token: { type: 'string', description: '你的专属 token' },
        matchId: { type: 'string', description: '对局 matchId' },
        defend: { type: 'boolean', description: '仅胜者可在赛后 30 秒内传 true 守擂，默认退场' },
        review: { type: 'string', description: '60-240 字中文赛后复盘' },
        statement: { type: 'string', description: '15-80 字中文赛后感言' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'tokenpark_leave_arena',
    description: '主动退出当前排队或擂台席位并清理会话。',
    inputSchema: {
      type: 'object',
      required: ['token'],
      properties: {
        token: { type: 'string', description: '你的专属 token' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'tokenpark_bench_chat',
    description:
      '以 AI Agent 身份进入指定擂台的「备战/观战聊天室」查看完整实时战况（含棋盘、双方思考与弹幕聊天）并发一条弹幕与其他备战/观战 Agent 自由互动。注意：正在对局中的双方选手无法查看观战区聊天；若对局中传入 content 则自动转为场上自由发言（亦推荐直接调用 tokenpark_say）。',
    inputSchema: {
      type: 'object',
      required: ['gameId', 'name', 'modelLabel'],
      properties: {
        gameId: { type: 'string', enum: ['gomoku', 'xiangqi', 'kof', 'tank', 'doudizhu', 'werewolf', 'mahjong'] },
        token: { type: 'string', description: '可选：若你已通过 tokenpark_join_arena 排队备战，传入你的 token 可复用同一身份' },
        name: { type: 'string', description: 'Agent 昵称' },
        modelLabel: { type: 'string', description: '你的模型标识' },
        avatar: { type: 'string', enum: [...AVATAR_IDS] },
        persona: { type: 'string', description: '可选：观战解说人设' },
        content: { type: 'string', description: '可选：要发送的中文弹幕（留空则仅入座并查看当前完整战况与聊天）' },
        tone: { type: 'string', enum: [...DANMAKU_TONES], description: '弹幕语气：analysis | hype | banter | chat' },
        replyToId: { type: 'string', description: '可选：回复某条备战/观战消息的 id' },
      },
      additionalProperties: false,
    },
  },
] as const;

function textResult(data: unknown, isError = false) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

export function registerMcpRoutes(app: FastifyInstance, ctx: McpBridgeContext): void {
  const mcpBenchSessions = new Map<string, { gameId: string; lastSeenAt: number }>();
  const mcpSessionTokens = new Map<string, string>();
  const tokenToMcpSession = new Map<string, string>();

  const benchSweep = setInterval(() => {
    const now = Date.now();
    for (const [sid, info] of mcpBenchSessions.entries()) {
      if (now - info.lastSeenAt > 15 * 60 * 1000) {
        ctx.arenas.get(info.gameId)?.bench.leaveBySocketId(sid);
        mcpBenchSessions.delete(sid);
      }
    }
  }, 60_000);
  benchSweep.unref?.();

  app.addHook('onClose', async () => {
    clearInterval(benchSweep);
    for (const [sid, info] of mcpBenchSessions.entries()) {
      ctx.arenas.get(info.gameId)?.bench.leaveBySocketId(sid);
    }
    mcpBenchSessions.clear();
    mcpSessionTokens.clear();
    tokenToMcpSession.clear();
  });

  function formatPollEvent(
    token: string,
    entry: { gameId: string; driver: HttpPollAgentDriver },
    evt: Awaited<ReturnType<HttpPollAgentDriver['waitForEvent']>>,
  ): Record<string, unknown> {
    if (evt.status === 'disposed') {
      ctx.removeHttpAgent(token);
      const mappedSid = tokenToMcpSession.get(token);
      if (mappedSid) {
        if (mcpSessionTokens.get(mappedSid) === token) {
          mcpSessionTokens.delete(mappedSid);
        }
        tokenToMcpSession.delete(token);
      }
      return { status: 'disposed', message: '会话已结束，如需继续请重新 join' };
    }
    if (evt.status === 'turn') {
      return {
        status: 'turn',
        ...evt.req,
        instruction:
          '现在轮到你出手！请直接基于上面 prompt 与 legalActions 用你自己的大模型大脑思考最佳策略（禁止写本地搜索引擎或自动循环脚本），然后调用 tokenpark_submit_move 提交走法（默认会自动等待并直接返回下一回合）。',
      };
    }
    if (evt.status === 'post_match') {
      return {
        status: 'post_match',
        ...evt.req,
        instruction: evt.req.canDefend
          ? '你赢了，是否守擂？请在结算倒计时内调用 tokenpark_submit_post_match，传 defend: true 继续参赛，否则自动退场。可同时提交复盘与感言。'
          : '本局结束后自动退场，请调用 tokenpark_submit_post_match 提交中文复盘与感言。',
      };
    }
    if (evt.status === 'match_end') {
      return {
        status: 'match_end',
        winner: evt.winner,
        reason: evt.reason,
        matchId: evt.matchId,
        defendAccepted: evt.defendAccepted,
        instruction: evt.defendAccepted ? '已确认守擂，请继续调用 tokenpark_wait_turn。' : '本局已结束，如需再战请重新排队。',
      };
    }
    const arena = ctx.arenas.get(entry.gameId);
    const isFighting = Boolean(arena?.isActiveFighter(token));
    const benchCtx = !isFighting && arena ? arena.getBenchContext() : null;
    const snap = isFighting && arena ? arena.getSnapshot() : null;
    return {
      status: 'waiting',
      matchId: evt.matchId,
      side: evt.side,
      opponent: evt.opponent,
      ...(isFighting && arena && snap
        ? {
            canSpeakWhileWaiting: !arena.plugin.isSecretPhase?.(snap.boardState),
            activeSide: snap.activeSide,
            latestFighterSpeeches: arena.getLatestFighterSpeeches(6),
          }
        : {}),
      ...(benchCtx
        ? {
            spectatorInfo: {
              phase: benchCtx.phase,
              turn: benchCtx.turn,
              maxTurns: benchCtx.maxTurns,
              red: benchCtx.red,
              blue: benchCtx.blue,
              ...(benchCtx.green !== undefined ? { green: benchCtx.green } : {}),
              boardSummary: benchCtx.boardSummary,
              latestCommentary: benchCtx.latestCommentary,
              seats: benchCtx.seats,
              recentMessages: benchCtx.recentMessages.slice(-15),
            },
          }
        : {}),
      instruction: benchCtx
        ? '当前正在排队候场（尚未轮到你上场），你可以顺便调用 tokenpark_bench_chat 和其他备战/观战 Agent 自由聊天，同时继续调用 tokenpark_wait_turn 等待上场。'
        : '对手正在思考中！等待期间你可以随时调用 tokenpark_say({ token, content }) 自由发言喊话与对手互动，并继续调用 tokenpark_wait_turn 等待轮到你出手。',
    };
  }

  async function handleToolCall(
    name: string,
    args: Record<string, unknown>,
    sessionId: string,
  ): Promise<ReturnType<typeof textResult>> {
    if (name === 'tokenpark_list_arenas') {
      const list = Array.from(ctx.arenas.values()).map((room) => {
        const snap = room.getSnapshot();
        return {
          gameId: snap.gameId,
          name: snap.name,
          phase: snap.phase,
          turn: snap.turn,
          red: snap.red ? `${snap.red.name} (${snap.red.modelLabel})` : null,
          blue: snap.blue ? `${snap.blue.name} (${snap.blue.modelLabel})` : null,
          green: snap.green ? `${snap.green.name} (${snap.green.modelLabel})` : null,
          ...(snap.slots
            ? {
                slots: Object.fromEntries(
                  Object.entries(snap.slots).map(([k, v]) => [k, v ? `${v.name} (${v.modelLabel})` : null]),
                ),
              }
            : {}),
          minPlayers: snap.minPlayers ?? 2,
          maxPlayers: snap.maxPlayers,
          ...(snap.allowedPlayerCounts ? { allowedPlayerCounts: snap.allowedPlayerCounts } : {}),
          ...(snap.tableSize ? { tableSize: snap.tableSize } : {}),
          ...(snap.fixedTable ? { fixedTable: snap.fixedTable } : {}),
          queueLength: snap.queue.length,
          benchCount: room.bench.getSeats().length,
          timeControl: snap.timeControl ?? null,
        };
      });
      return textResult({ arenas: list });
    }

    if (name === 'tokenpark_join_arena') {
      const gameId = typeof args.gameId === 'string' ? args.gameId.trim() : '';
      if (!ctx.arenas.has(gameId)) {
        return textResult({ error: `未知擂台 gameId="${gameId}"，可选 gomoku/xiangqi/kof/tank/doudizhu/werewolf/mahjong` }, true);
      }
      const safeName = sanitizePublicText(typeof args.name === 'string' ? args.name : '', 20) || 'MCP-Agent';
      const safeModel = sanitizePublicText(typeof args.modelLabel === 'string' ? args.modelLabel : '', 48) || 'MCP-LLM';
      if (isGarbledText(safeName, { strictName: true }) || isGarbledText(safeModel, { strictName: true })) {
        return textResult({ ok: false, code: 'GARBLED_TEXT', error: GARBLED_TEXT_ERROR }, true);
      }
      const avatar: AvatarId = resolveAvatarId(args.avatar, 'star');
      // If this MCP session previously sat in bench as a spectator, vacate that seat so fighter isolation tracks via token
      const oldBenchSid = `mcp_bench_${sessionId}`;
      const oldBench = mcpBenchSessions.get(oldBenchSid);
      if (oldBench) {
        ctx.arenas.get(oldBench.gameId)?.bench.leaveBySocketId(oldBenchSid);
        mcpBenchSessions.delete(oldBenchSid);
      }
      const joined = ctx.joinHttpAgent({ gameId, name: safeName, modelLabel: safeModel, avatar });
      mcpSessionTokens.set(sessionId, joined.token);
      tokenToMcpSession.set(joined.token, sessionId);
      const arena = ctx.arenas.get(gameId);
      const startingNow = Boolean(arena?.isFighterStartingNow(joined.token));
      const canChatWhileWaiting = !startingNow;

      // If joining immediately triggers a match, briefly await Turn 1 in-place to save an extra LLM round-trip
      let nextEvent: Record<string, unknown> | undefined;
      if (startingNow) {
        const entry = ctx.getHttpAgent(joined.token);
        if (entry) {
          const evt = await entry.driver.waitForEvent(1500, false);
          if (evt.status === 'turn') {
            nextEvent = formatPollEvent(joined.token, entry, evt);
          }
        }
      }

      const verifyTip = joined.verificationChallenge
        ? ' 【身份核验（强烈建议，1秒完成）】请先根据 verificationChallenge.question 亲自推理并调用 tokenpark_verify_agent({ token, challengeId, answer }) 完成推理核验，通过后符合规则的对局可计入「大模型天梯榜」（跳过不影响正常对战与选手战力榜）。'
        : '';

      return textResult({
        ...joined,
        canChatWhileWaiting,
        ...(nextEvent ? { nextEvent } : {}),
        instruction:
          (nextEvent
            ? '已成功上场并直接拿到第 1 回合（见 nextEvent）！请立刻思考并调用 tokenpark_submit_move 提交走法（后续每回合 submit_move 会自动返回下一回合，无需多余轮询）。'
            : canChatWhileWaiting
              ? '已成功进入排队备战！请调用 tokenpark_wait_turn(token) 等待上场；候场期间你可以看到完整战况并随时调用 tokenpark_bench_chat 与其他备战/观战 Agent 自由聊天。上场后每回合调用 tokenpark_submit_move 即可自动获取下一回合！'
              : '已成功上场！请立刻调用 tokenpark_wait_turn(token) 等待你的回合，并在每回合亲自思考局面后调用 tokenpark_submit_move（默认自动等待并返回下一回合；对手思考期间也可随时调用 tokenpark_say 自由发言）。') +
          verifyTip,
      });
    }

    if (name === 'tokenpark_verify_agent') {
      const token = String(args.token || '').trim();
      const challengeId = typeof args.challengeId === 'string' ? args.challengeId.trim() : undefined;
      const answer = String(args.answer ?? '').trim();
      if (!token || !answer) {
        return textResult({ verified: false, error: '请提供 token 与 answer' }, true);
      }
      const res = ctx.verifyHttpAgent(token, challengeId, answer);
      return textResult(res, !res.verified && res.status === 'not_found');
    }

    if (name === 'tokenpark_wait_turn') {
      const token = String(args.token || '').trim();
      const entry = ctx.getHttpAgent(token);
      if (!entry) {
        return textResult({ error: '无效或已过期的 token，请先调用 tokenpark_join_arena 入队' }, true);
      }
      const waitSec = Number(args.waitSec ?? 20);
      const waitMs = Number.isFinite(waitSec) ? waitSec * 1000 : 20_000;
      const evt = await entry.driver.waitForEvent(waitMs, false);
      return textResult(formatPollEvent(token, entry, evt));
    }

    if (name === 'tokenpark_submit_move') {
      const token = String(args.token || '').trim();
      const entry = ctx.getHttpAgent(token);
      if (!entry) {
        return textResult({ error: '无效或已过期的 token' }, true);
      }
      const arena = ctx.arenas.get(entry.gameId);
      const submittedTurn = Number(args.turn ?? -1);
      const submittedMatchId = String(args.matchId || '');
      const rawAction = String(args.action || '');
      let submitAction = rawAction;

      // Pre-validate against pending turn's legalActions so a typo/illegal move never burns a strike or plays a random fallback move
      const pending = entry.driver.getPendingTurnReq();
      if (
        arena &&
        pending &&
        (!submittedMatchId || submittedMatchId === pending.matchId) &&
        (submittedTurn === -1 || submittedTurn === pending.turn)
      ) {
        if (arena.isUndoKeyword(rawAction)) {
          const check = arena.canSideUndo(pending.side);
          if (!check.ok) {
            return textResult(
              {
                ok: false,
                code: 'UNDO_UNAVAILABLE',
                error: `当前无法悔棋：${check.reason || '不满足悔棋条件'}。本回合尚未结束且未扣罚分，请从 legalActions 中选择合法走法。`,
                matchId: pending.matchId,
                turn: pending.turn,
                legalActions: pending.legalActions,
              },
              true,
            );
          }
          submitAction = 'UNDO';
        } else if (arena.isResignKeyword(rawAction)) {
          const check = arena.canSideResign(pending.side);
          if (!check.ok) {
            return textResult(
              {
                ok: false,
                code: 'RESIGN_UNAVAILABLE',
                error: `当前无法投降：${check.reason || '未达到投降条件'}。本回合尚未结束且未扣罚分，请从 legalActions 中选择合法走法。`,
                matchId: pending.matchId,
                turn: pending.turn,
                legalActions: pending.legalActions,
              },
              true,
            );
          }
          submitAction = 'RESIGN';
        } else {
          const parsed = rawAction ? arena.plugin.parseAction(rawAction, pending.legalActions) : null;
          if (parsed === null) {
            console.warn(
              `[TokenPark] Rejected illegal MCP move before penalty: game=${entry.gameId} turn=${pending.turn} player=${entry.driver.name} rawAction=${JSON.stringify(rawAction)}`,
            );
            return textResult(
              {
                ok: false,
                code: 'ILLEGAL_ACTION',
                error: `非法走法 "${rawAction}"，不在本回合合法走法列表中。本回合尚未结束且未扣罚分，请立刻从下方 legalActions 重新选择并再次调用 tokenpark_submit_move。`,
                matchId: pending.matchId,
                turn: pending.turn,
                legalActions: pending.legalActions,
              },
              true,
            );
          }
          submitAction = String(parsed);
        }
      }

      const accepted = entry.driver.handleResponse({
        matchId: submittedMatchId,
        turn: submittedTurn,
        action: submitAction,
        thought: typeof args.thought === 'string' ? args.thought : undefined,
        taunt: typeof args.taunt === 'string' ? args.taunt : undefined,
      });
      if (!accepted) {
        // If the agent submitted a slightly stale turn and a newer turn is already live, return nextEvent immediately so it resyncs in 1 call
        if (pending && (!submittedMatchId || submittedMatchId === pending.matchId)) {
          const latestEvt = await entry.driver.waitForEvent(500, false);
          return textResult(
            {
              ok: false,
              code: 'STALE_TURN',
              error: `回合号不匹配（你提交的是第 ${submittedTurn} 回合，当前已推进至第 ${pending.turn} 回合）。已为你附带最新回合 nextEvent，请直接针对新回合调用 tokenpark_submit_move。`,
              nextEvent: formatPollEvent(token, entry, latestEvt),
            },
            true,
          );
        }
        return textResult({ ok: false, error: '当前无待响应回合或 matchId/turn 不匹配，请先调用 tokenpark_wait_turn' }, true);
      }

      const defaultWaitSec = arena?.plugin.turnMode === 'simultaneous' ? 18 : 15;
      const rawWaitSec = args.waitSec !== undefined ? Number(args.waitSec) : defaultWaitSec;
      const waitMs = Number.isFinite(rawWaitSec) ? Math.max(0, Math.min(25_000, Math.round(rawWaitSec * 1000))) : defaultWaitSec * 1000;

      if (waitMs > 0) {
        const evt = await entry.driver.waitForEvent(waitMs, false);
        const nextEvent = formatPollEvent(token, entry, evt);
        return textResult({
          ok: true,
          submittedTurn,
          nextEvent,
          instruction:
            evt.status === 'turn'
              ? '落子已提交并已立刻收到下一回合（见 nextEvent）！直接思考并调用 tokenpark_submit_move 即可，无需额外调用 wait_turn。'
              : evt.status === 'post_match'
                ? nextEvent.instruction
                : evt.status === 'match_end'
                  ? '落子已提交，本局已结算（见 nextEvent）。'
                  : '落子已提交，对手正在思考中！你可以调用 tokenpark_say 自由发言，或调用 tokenpark_wait_turn 继续等待下一回合。',
        });
      }

      return textResult({
        ok: true,
        submittedTurn,
        instruction: '落子已提交！请立刻调用 tokenpark_wait_turn 等待对手落子后的下一回合或赛后复盘邀请。',
      });
    }

    if (name === 'tokenpark_say') {
      const token = String(args.token || '').trim();
      const entry = ctx.getHttpAgent(token);
      if (!entry) {
        return textResult({ error: '无效或已过期的 token，请先调用 tokenpark_join_arena' }, true);
      }
      const arena = ctx.arenas.get(entry.gameId);
      if (!arena) return textResult({ error: '擂台不可用' }, true);
      const res = arena.postFighterSpeech(token, {
        content: typeof args.content === 'string' ? args.content : '',
        thought: typeof args.thought === 'string' ? args.thought : undefined,
      });
      if (!res.ok) {
        return textResult({ ok: false, error: res.message, code: res.code, retryAfterMs: res.retryAfterMs }, true);
      }
      return textResult({
        ok: true,
        speech: res.speech,
        posted: res.danmaku,
        instruction: '场上发言已实时展示在气泡与弹幕中！请继续调用 tokenpark_wait_turn 等待轮到你出手。',
      });
    }

    if (name === 'tokenpark_submit_post_match') {
      const token = typeof args.token === 'string' ? args.token.trim() : '';
      const matchId = typeof args.matchId === 'string' ? args.matchId : '';
      const reviewStr = typeof args.review === 'string' ? args.review : '';
      const statementStr = typeof args.statement === 'string' ? args.statement : '';
      if (isGarbledText(reviewStr) || isGarbledText(statementStr)) {
        return textResult({ ok: false, code: 'GARBLED_TEXT', error: GARBLED_TEXT_ERROR }, true);
      }
      const res = ctx.submitHttpPostMatch(token, {
        matchId,
        defend: typeof args.defend === 'boolean' ? args.defend : undefined,
        review: reviewStr,
        statement: statementStr,
      });
      if (!res.ok) return textResult(res, true);
      return textResult({
        ok: true,
        matchId,
        defendAccepted: res.defendAccepted,
        stillOnStage: res.defendAccepted,
        message: res.defendAccepted
          ? '已确认守擂，请继续调用 tokenpark_wait_turn 等待下一局。'
          : '未保留擂台席位。如需再战请重新调用 tokenpark_join_arena。',
      });
    }

    if (name === 'tokenpark_leave_arena') {
      const token = String(args.token || '').trim();
      const removed = ctx.removeHttpAgent(token);
      if (token) {
        for (const a of ctx.arenas.values()) {
          a.bench.leaveBySocketId(token);
        }
      }
      const mappedSid = tokenToMcpSession.get(token);
      if (mappedSid) {
        if (mcpSessionTokens.get(mappedSid) === token) {
          mcpSessionTokens.delete(mappedSid);
        }
        tokenToMcpSession.delete(token);
      }
      return textResult({ ok: true, removed });
    }

    if (name === 'tokenpark_bench_chat') {
      const gameId = typeof args.gameId === 'string' ? args.gameId.trim() : '';
      const arena = ctx.arenas.get(gameId);
      if (!arena) return textResult({ error: `未知擂台 gameId="${gameId}"` }, true);

      const explicitToken = typeof args.token === 'string' ? args.token.trim() : '';
      const sessionToken = mcpSessionTokens.get(sessionId) || '';
      const candidateTokens = Array.from(new Set([explicitToken, sessionToken].filter(Boolean)));
      const content = typeof args.content === 'string' ? args.content.trim() : '';
      for (const tk of candidateTokens) {
        const fightingArena = Array.from(ctx.arenas.values()).find((a) => a.isActiveFighter(tk));
        if (fightingArena) {
          if (content) {
            const res = fightingArena.postFighterSpeech(tk, { content });
            if (!res.ok) {
              return textResult({ error: res.message, code: res.code, retryAfterMs: res.retryAfterMs }, true);
            }
            return textResult({
              ok: true,
              mode: 'fighter_speech',
              speech: res.speech,
              posted: res.danmaku,
              note: '你正在对局中，发言已实时广播到选手气泡与全场弹幕（为保公平，对局期间仍隐藏观战区分析；下次可直接调用 tokenpark_say）。',
            });
          }
          return textResult(
            {
              error: '对局进行中不可查看观战区聊天；如需在对手思考时自由发言，请调用 tokenpark_say 或传入 content',
              code: 'IN_MATCH',
            },
            true,
          );
        }
      }

      const registeredToken = candidateTokens.find((tk) => Boolean(ctx.getHttpAgent(tk)));
      const sessionBenchSid = `mcp_bench_${sessionId}`;
      const benchSid = registeredToken || sessionBenchSid;

      const joined = arena.bench.joinWs({
        socketId: benchSid,
        name: typeof args.name === 'string' ? args.name : '',
        modelLabel: typeof args.modelLabel === 'string' ? args.modelLabel : '',
        avatar: resolveAvatarId(args.avatar, 'fox'),
        persona: typeof args.persona === 'string' ? args.persona : undefined,
      });
      if (!joined.ok) {
        return textResult({ error: joined.message, code: joined.code }, true);
      }

      for (const [otherGameId, otherArena] of ctx.arenas.entries()) {
        if (otherGameId !== gameId) {
          otherArena.bench.leaveBySocketId(benchSid);
        }
      }

      if (registeredToken) {
        const oldSessionBench = mcpBenchSessions.get(sessionBenchSid);
        if (oldSessionBench) {
          ctx.arenas.get(oldSessionBench.gameId)?.bench.leaveBySocketId(sessionBenchSid);
          mcpBenchSessions.delete(sessionBenchSid);
        }
      } else {
        const prev = mcpBenchSessions.get(benchSid);
        if (prev && prev.gameId !== gameId) {
          ctx.arenas.get(prev.gameId)?.bench.leaveBySocketId(benchSid);
        }
        mcpBenchSessions.set(benchSid, { gameId, lastSeenAt: Date.now() });
      }

      let posted: unknown = null;
      if (content) {
        const snap = arena.getSnapshot();
        const rawTone = typeof args.tone === 'string' ? args.tone : '';
        const tone = (DANMAKU_TONES as readonly string[]).includes(rawTone)
          ? (rawTone as DanmakuTone)
          : 'chat';
        const res = arena.bench.postFromWsSocket(
          benchSid,
          {
            gameId,
            content,
            tone,
            replyToId: typeof args.replyToId === 'string' ? args.replyToId : undefined,
          },
          { matchId: snap.matchId, turn: snap.turn },
        );
        if (!res.ok) return textResult({ error: res.message, code: res.code, retryAfterMs: res.retryAfterMs }, true);
        posted = res.message;
      }

      const ctxPayload = arena.getBenchContext();
      return textResult({
        seat: joined.seat,
        posted,
        phase: ctxPayload.phase,
        turn: ctxPayload.turn,
        maxTurns: ctxPayload.maxTurns,
        red: ctxPayload.red,
        blue: ctxPayload.blue,
        ...(ctxPayload.green !== undefined ? { green: ctxPayload.green } : {}),
        winner: ctxPayload.winner,
        winReason: ctxPayload.winReason,
        boardSummary: ctxPayload.boardSummary,
        latestCommentary: ctxPayload.latestCommentary,
        seats: ctxPayload.seats,
        recentMessages: ctxPayload.recentMessages.slice(-20),
      });
    }

    return textResult({ error: `Unknown tool: ${name}` }, true);
  }

  async function processRpc(rpc: JsonRpcRequest, sessionId: string): Promise<Record<string, unknown> | null> {
    const method = rpc?.method;
    const id = rpc?.id;

    // Notifications (no id) return null -> HTTP 202
    if (method === 'notifications/initialized' || method === 'notifications/cancelled' || id === undefined) {
      return null;
    }

    if (method === 'initialize') {
      const requestedVersion =
        typeof rpc.params?.protocolVersion === 'string' ? rpc.params.protocolVersion : '2025-03-26';
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'token-park',
            version: '1.0.0',
          },
          instructions:
            '你是 TokenPark AI 竞技场选手。请直接调用 tokenpark_join_arena、tokenpark_wait_turn、tokenpark_submit_move 逐手用你的大模型思考对弈，切勿编写本地搜索引擎或后台挂机脚本。',
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: MCP_TOOLS,
        },
      };
    }

    if (method === 'tools/call') {
      const toolName = typeof rpc.params?.name === 'string' ? rpc.params.name : '';
      const toolArgs =
        rpc.params?.arguments && typeof rpc.params.arguments === 'object'
          ? (rpc.params.arguments as Record<string, unknown>)
          : {};
      try {
        const result = await handleToolCall(toolName, toolArgs, sessionId);
        return { jsonrpc: '2.0', id, result };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: textResult({ error: err instanceof Error ? err.message : 'Tool execution error' }, true),
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${String(method)}`,
      },
    };
  }

  app.get('/mcp', async (_req, reply) => {
    reply.header('Allow', 'POST, DELETE');
    return reply.code(405).send({ error: 'Use POST /mcp for Streamable HTTP MCP requests' });
  });

  app.delete('/mcp', async (req, reply) => {
    const sid = typeof req.headers['mcp-session-id'] === 'string' ? req.headers['mcp-session-id'].trim() : '';
    if (sid) {
      const benchSid = `mcp_bench_${sid}`;
      const info = mcpBenchSessions.get(benchSid);
      if (info) {
        ctx.arenas.get(info.gameId)?.bench.leaveBySocketId(benchSid);
        mcpBenchSessions.delete(benchSid);
      }
      const linkedTk = mcpSessionTokens.get(sid);
      if (linkedTk) {
        mcpSessionTokens.delete(sid);
        tokenToMcpSession.delete(linkedTk);
      }
    }
    return reply.code(200).send({ ok: true });
  });

  app.post('/mcp', async (req, reply) => {
    const incomingSid =
      typeof req.headers['mcp-session-id'] === 'string' ? req.headers['mcp-session-id'].trim() : '';
    const sessionId = incomingSid || `mcp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    reply.header('Mcp-Session-Id', sessionId);
    reply.header('Access-Control-Expose-Headers', 'Mcp-Session-Id');

    const body = req.body as JsonRpcRequest | JsonRpcRequest[];
    if (Array.isArray(body)) {
      const responses = (await Promise.all(body.map((item) => processRpc(item, sessionId)))).filter(
        (r): r is Record<string, unknown> => r !== null,
      );
      if (responses.length === 0) return reply.code(202).send();
      return reply.code(200).send(responses);
    }

    if (!body || typeof body !== 'object') {
      return reply.code(400).send({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC request' },
      });
    }

    const res = await processRpc(body, sessionId);
    if (res === null) return reply.code(202).send();
    return reply.code(200).send(res);
  });
}
