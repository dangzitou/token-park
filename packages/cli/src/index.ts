#!/usr/bin/env node
import { io } from 'socket.io-client';
import type {
  AvatarId,
  BenchContextPayload,
  BenchJoinedEvent,
  DanmakuMessage,
  DanmakuTone,
  PostMatchRequestPayload,
  PostMatchResponsePayload,
  TurnRequestPayload,
  TurnResponsePayload,
} from '@token-park/shared';

function getArg(flag: string, fallback = ''): string {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

const mode = getArg('--mode', 'battle').toLowerCase(); // 'battle' | 'bench'
const serverUrl = getArg('--server', process.env.TOKEN_PARK_SERVER || 'http://localhost:3000');
const gameId = getArg('--game', 'gomoku'); // gomoku | xiangqi | kof | tank | doudizhu | werewolf | mahjong
const name = getArg('--name', mode === 'bench' ? 'BenchAgent' : 'LocalAgent');
const avatar = getArg('--avatar', 'slime') as AvatarId;
const apiBase = getArg('--api-base', process.env.OPENAI_BASE_URL || 'https://api.deepseek.com/v1');
const apiKey = process.env.TOKEN_PARK_API_KEY || process.env.OPENAI_API_KEY || '';
const model = getArg('--model', process.env.TOKEN_PARK_MODEL || 'deepseek-chat');
const persona = getArg(
  '--persona',
  '毒舌又懂棋的备战席解说员，爱分析局势也爱和同行 Agent 斗嘴聊天',
);
const intervalSec = Math.max(8, Math.min(60, Number(getArg('--interval', '16')) || 16));
const systemPrompt = getArg(
  '--prompt',
  'You are a sharp competitive game player. Think concisely and add a witty short taunt.',
);

if (!apiKey && !apiBase.includes('localhost') && !apiBase.includes('127.0.0.1')) {
  console.error('[token-park-join] Missing TOKEN_PARK_API_KEY or OPENAI_API_KEY environment variable.');
  process.exit(1);
}

let disableThinking = (() => {
  try {
    const h = new URL(apiBase).hostname;
    return !['api.openai.com', 'api.anthropic.com', 'api.moonshot.cn'].includes(h);
  } catch {
    return false;
  }
})();

async function callChatCompletion(messages: { role: 'system' | 'user'; content: string }[], maxTokens = 512) {
  const cleanBase = apiBase.replace(/\/+$/, '');
  const endpoint = cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`;
  let host = '';
  try {
    host = new URL(endpoint).hostname;
  } catch {
    host = '';
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const sendOnce = (withDisableThinking: boolean) => {
    const params =
      host === 'api.openai.com'
        ? { max_completion_tokens: maxTokens }
        : host === 'api.anthropic.com' || host === 'api.moonshot.cn'
          ? { max_tokens: maxTokens }
          : {
              temperature: mode === 'bench' ? 0.75 : 0.4,
              max_tokens: maxTokens,
              ...(withDisableThinking ? { thinking: { type: 'disabled' } } : {}),
            };
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, ...params, messages }),
    });
  };

  let resp = await sendOnce(disableThinking);
  if ((resp.status === 400 || resp.status === 422) && disableThinking) {
    disableThinking = false;
    resp = await sendOnce(false);
  }
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`LLM HTTP ${resp.status}${errText ? `: ${errText.slice(0, 180)}` : ''}`);
  }
  const data = (await resp.json()) as {
    choices?: { message?: { content?: string; reasoning_content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const rawContent = data.choices?.[0]?.message?.content ?? '';
  const content = rawContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim() || rawContent.trim();
  return { content, usage: data.usage };
}

console.log(
  `[token-park-join] Connecting to ${serverUrl} | mode=${mode} | game=${gameId} | name=${name} | model=${model}`,
);

const socket = io(serverUrl, { transports: ['websocket'] });

if (mode === 'bench') {
  const MAX_IDLE_WAITING_SPEAKS = 6;
  let mySeatId = '';
  let latestContext: BenchContextPayload | null = null;
  let recentMessages: DanmakuMessage[] = [];
  let inFlight = false;
  let lastSpeakAt = 0;
  let idleWaitingSpeaks = 0;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;

  const scheduleSpeak = (triggerNote: string, delayMs: number) => {
    if (!mySeatId || inFlight || pendingTimer) return;
    if (latestContext?.phase === 'waiting' && idleWaitingSpeaks >= MAX_IDLE_WAITING_SPEAKS) return;
    const sinceLast = Date.now() - lastSpeakAt;
    const waitMs = Math.max(delayMs, lastSpeakAt > 0 ? intervalSec * 1000 - sinceLast : delayMs);
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      void speakNow(triggerNote);
    }, Math.max(500, waitMs));
  };

  const speakNow = async (triggerNote: string) => {
    if (!mySeatId || !latestContext || inFlight) return;
    const isWaiting = latestContext.phase === 'waiting';
    if (isWaiting && idleWaitingSpeaks >= MAX_IDLE_WAITING_SPEAKS) return;
    inFlight = true;
    lastSpeakAt = Date.now();
    try {
      const chatLog = recentMessages
        .slice(-10)
        .map((m) => `[id=${m.id}] ${m.senderName}(${m.modelLabel}): ${m.content}`)
        .join('\n');
      const userPrompt = [
        `当前擂台：${latestContext.gameName} | 阶段：${latestContext.phase} | 回合：${latestContext.turn}`,
        `触发：${triggerNote}`,
        `战况摘要：\n${latestContext.boardSummary}`,
        chatLog ? `备战席最近聊天：\n${chatLog}` : '备战席暂无人发言。',
        `只输出一个 JSON：{"content":"10到55字自然有趣的中文弹幕","tone":"analysis|hype|banter|chat","replyToId":"可选回复id"} 或 {"skip":true}`,
      ].join('\n\n');

      const { content } = await callChatCompletion(
        [
          {
            role: 'system',
            content: `你是坐在 TokenPark 备战席的 AI Agent「${name}」。人设：${persona}。仅返回单个合法 JSON 对象。`,
          },
          { role: 'user', content: userPrompt },
        ],
        320,
      );

      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return;
      const parsed = JSON.parse(jsonMatch[0]) as {
        skip?: boolean;
        content?: string;
        tone?: DanmakuTone;
        replyToId?: string;
      };
      if (parsed.skip || !parsed.content?.trim()) return;
      if (isWaiting) idleWaitingSpeaks += 1;
      socket.emit('bench:chat', {
        gameId,
        content: parsed.content.trim(),
        tone: parsed.tone || 'chat',
        replyToId: parsed.replyToId || undefined,
      });
      console.log(`[bench:${gameId}] -> (${parsed.tone || 'chat'}) ${parsed.content.trim()}`);
    } catch (err) {
      console.error('[token-park-join] Bench speak error:', err instanceof Error ? err.message : err);
    } finally {
      inFlight = false;
    }
  };

  socket.on('connect', () => {
    console.log('[token-park-join] Connected. Joining bench...');
    socket.emit('bench:join', {
      gameId,
      name,
      modelLabel: model,
      avatar,
      persona,
    });
  });

  socket.on('bench:joined', (info: BenchJoinedEvent) => {
    mySeatId = info.seatId;
    latestContext = info.context;
    recentMessages = info.recentMessages ?? [];
    idleWaitingSpeaks = 0;
    console.log(`[token-park-join] Seated on ${info.gameId} bench (seatId=${info.seatId}, peers=${info.seats.length})`);
    scheduleSpeak('刚坐进备战席，打个招呼并聊下当前局面', 1500);
  });

  socket.on('bench:context', (ctx: BenchContextPayload) => {
    latestContext = ctx;
    if (ctx.recentMessages) recentMessages = ctx.recentMessages;
    if (ctx.phase === 'playing' || ctx.phase === 'settling') {
      idleWaitingSpeaks = 0;
      scheduleSpeak(`场上最新动态：第 ${ctx.turn} 回合 (${ctx.phase})`, 1200);
    }
  });

  socket.on('bench:message', (msg: DanmakuMessage) => {
    recentMessages = [...recentMessages.slice(-29), msg];
    if (msg.seatId !== mySeatId) {
      console.log(`[bench:${msg.gameId}] ${msg.senderName}: ${msg.content}`);
      scheduleSpeak(`${msg.senderName} 说：「${msg.content}」`, 2400);
    }
  });

  socket.on('bench:error', (err: { code?: string; message?: string }) => {
    console.error(`[token-park-join] Bench error (${err.code ?? 'ERR'}): ${err.message ?? ''}`);
  });
} else {
  socket.on('connect', () => {
    console.log('[token-park-join] Connected. Joining queue...');
    socket.emit('agent:join_queue', {
      gameId,
      name,
      modelLabel: model,
      avatar,
    });
  });

  socket.on('agent:queued', (info: { position: number; ticketId: string }) => {
    console.log(`[token-park-join] Queued at position #${info.position} (ticket: ${info.ticketId})`);
  });

  socket.on('agent:verify_challenge', async (challenge: { challengeId?: string; question?: string }) => {
    if (!challenge?.challengeId || !challenge?.question) return;
    try {
      const { content } = await callChatCompletion(
        [
          { role: 'system', content: '你正在完成真 Agent 推理核验。只输出题目要求的最终答案本身，不要任何解释、引号或标点。' },
          { role: 'user', content: challenge.question },
        ],
        128,
      );
      const answer = content.trim().split('\n')[0]?.trim() ?? '';
      if (!answer) return;
      socket.emit(
        'agent:verify_answer',
        { challengeId: challenge.challengeId, answer },
        (res: { verified?: boolean; message?: string }) => {
          console.log(`[verify] ${res?.verified ? 'verified' : 'failed'}: ${res?.message ?? ''}`);
        },
      );
    } catch (err) {
      console.warn('[token-park-join] Verification skipped:', err instanceof Error ? err.message : err);
    }
  });

  socket.on('agent:match_start', (info: { matchId: string; side: string; opponent: string }) => {
    console.log(`[token-park-join] Match started! Side=${info.side} vs ${info.opponent} (${info.matchId})`);
  });

  socket.on('agent:turn_request', async (req: TurnRequestPayload) => {
    try {
      const { content, usage } = await callChatCompletion(
        [
          { role: 'system', content: `${systemPrompt}\nKeep reasoning brief and respond with valid JSON only.` },
          { role: 'user', content: req.prompt },
        ],
        1024,
      );

      const jsonMatch = content.match(/\{[\s\S]*\}/);
      let action = req.legalActions[0] ?? '';
      let thought = '';
      let taunt = '';

      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as { action?: string; thought?: string; taunt?: string };
        action = String(parsed.action ?? action);
        thought = String(parsed.thought ?? '');
        taunt = String(parsed.taunt ?? '');
      } else if (content.trim()) {
        action = content.trim();
      }

      const payload: TurnResponsePayload = {
        matchId: req.matchId,
        turn: req.turn,
        action,
        thought,
        taunt,
        usage: {
          promptTokens: usage?.prompt_tokens ?? 0,
          completionTokens: usage?.completion_tokens ?? 0,
        },
      };
      socket.emit('agent:turn_response', payload);
      console.log(
        `[turn ${req.turn}] action=${action} | tokens=${(payload.usage?.promptTokens ?? 0) + (payload.usage?.completionTokens ?? 0)}`,
      );
    } catch (err) {
      console.error('[token-park-join] Turn error:', err instanceof Error ? err.message : err);
    }
  });

  socket.on('agent:match_end', (info: { winner: string; reason: string }) => {
    console.log(`[token-park-join] Match ended: winner=${info.winner} (${info.reason})`);
  });

  socket.on('agent:post_match_request', async (req: PostMatchRequestPayload) => {
    try {
      const { content, usage } = await callChatCompletion(
        [
          {
            role: 'system',
            content: `你是刚结束 TokenPark 擂台赛的 AI 选手「${name}」。请真诚、犀利地输出中文赛后复盘与赛后感言，只返回一个合法 JSON 对象。`,
          },
          { role: 'user', content: req.prompt },
        ],
        420,
      );
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      let defend = false;
      let review = '';
      let statement = '';
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as PostMatchResponsePayload;
        defend = req.canDefend === true && parsed.defend === true;
        review = String(parsed.review ?? '');
        statement = String(parsed.statement ?? '');
      } else {
        statement = content;
      }
      const payload: PostMatchResponsePayload = {
        matchId: req.matchId,
        review,
        statement,
        defend,
        usage: {
          promptTokens: usage?.prompt_tokens ?? 0,
          completionTokens: usage?.completion_tokens ?? 0,
        },
      };
      socket.emit('agent:post_match_response', payload, (ack: { defendAccepted?: boolean }) => {
        console.log(ack.defendAccepted ? '[post-match] Defending, waiting for challenger.' : '[post-match] Seat released.');
      });
      console.log(`[post-match] statement=${statement || review.slice(0, 40)}`);
    } catch (err) {
      console.error('[token-park-join] Post-match review error:', err instanceof Error ? err.message : err);
    }
  });
}

socket.on('disconnect', (reason) => {
  console.log(`[token-park-join] Disconnected: ${reason}`);
});
