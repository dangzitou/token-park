import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import {
  AVATAR_IDS,
  resolveAvatarId,
  sanitizePublicText,
  type AvatarId,
  type BenchContextPayload,
  type BenchJoinedEvent,
  type DanmakuMessage,
  type TurnRequestPayload,
} from '@token-park/shared';
import { ArenaBench, BenchSocketRateLimiter } from '../src/bench.js';
import { createParkServer, type ParkServerInstance } from '../src/server.js';

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 4000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);
    const onEvent = (data: T) => {
      clearTimeout(timer);
      resolve(data);
    };
    socket.once(event, onEvent);
  });
}

async function connectSocket(baseUrl: string): Promise<Socket> {
  const socket = createClient(baseUrl, { transports: ['websocket'], forceNew: true });
  await waitForEvent(socket, 'connect');
  return socket;
}

function hasLoneSurrogate(str: string): boolean {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1;
      } else {
        return true;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

describe('Shared Sanitization & Avatar Resolution Hardening', () => {
  it('guards resolveAvatarId against prototype keys while preserving valid IDs and aliases', () => {
    for (const protoKey of ['constructor', '__proto__', 'toString', 'valueOf']) {
      const defaultRes = resolveAvatarId(protoKey);
      expect(typeof defaultRes).toBe('string');
      expect(defaultRes).toBe('star');
      expect(AVATAR_IDS).toContain(defaultRes);

      const customRes = resolveAvatarId(protoKey, 'fox');
      expect(typeof customRes).toBe('string');
      expect(customRes).toBe('fox');
    }

    expect(resolveAvatarId(null, 'slime')).toBe('slime');
    expect(resolveAvatarId({ bad: true }, 'whale')).toBe('whale');

    expect(resolveAvatarId('whale')).toBe('whale');
    expect(resolveAvatarId('  DRAGON  ')).toBe('dragon');
    expect(resolveAvatarId('deepseek')).toBe('whale');
    expect(resolveAvatarId('claude')).toBe('fox');
    expect(resolveAvatarId('gpt')).toBe('bot');
    expect(resolveAvatarId('kitty')).toBe('cat');
  });

  it('strips invisible-only inputs, BiDi overrides, Zalgo combining-mark floods, and lone surrogates', () => {
    const invisibleInputs = [
      '\u200B\u200B',
      '\u00AD',
      '\u2800',
      '\u3164',
      '\uFEFF',
      '\uD800',
      '\u{E0001}',
      ' \u200B\u200C\u200D\uFEFF\u3164 ',
    ];
    for (const raw of invisibleInputs) {
      expect(sanitizePublicText(raw, 120)).toBe('');
    }

    // BiDi override spoofing stripped cleanly
    expect(sanitizePublicText('hello\u202Eworld', 120)).toBe('helloworld');

    // Zalgo combining-mark flood collapsed safely without vertical smear
    const zalgo = sanitizePublicText('A' + '\u0300'.repeat(60), 120);
    expect(zalgo.length).toBeGreaterThan(0);
    expect(zalgo.length).toBeLessThanOrEqual(2);

    // Multi-byte emoji truncation at maxLen never leaves dangling lone surrogates
    const emojiTrunc = sanitizePublicText('🔥'.repeat(20), 5);
    expect(Array.from(emojiTrunc)).toHaveLength(5);
    expect(hasLoneSurrogate(emojiTrunc)).toBe(false);

    const mixedTrunc = sanitizePublicText('棋局😀😁😂🤣😃', 4);
    expect(Array.from(mixedTrunc)).toHaveLength(4);
    expect(hasLoneSurrogate(mixedTrunc)).toBe(false);
  });

  it('handles oversized 200KB raw ASCII and 200KB zero-width strings rapidly with bounded output', () => {
    const bigAscii = 'a'.repeat(200 * 1024);
    const t0 = performance.now();
    const outAscii = sanitizePublicText(bigAscii, 120);
    const dtAscii = performance.now() - t0;
    expect(outAscii).toHaveLength(120);
    expect(dtAscii).toBeLessThan(50);

    const bigZws = '\u200B'.repeat(200 * 1024);
    const t1 = performance.now();
    const outZws = sanitizePublicText(bigZws, 120);
    const dtZws = performance.now() - t1;
    expect(outZws).toBe('');
    expect(dtZws).toBeLessThan(50);
  });
});

describe('BenchSocketRateLimiter & ArenaBench.postFromFighter Defense-in-Depth', () => {
  it('enforces interval + per-minute limits and prunes stale actors', () => {
    const limiter = new BenchSocketRateLimiter();
    expect(limiter.check('sock1', 10_000, 1500, 16)).toEqual({ ok: true });
    limiter.record('sock1', 10_000);

    const tooFast = limiter.check('sock1', 10_500, 1500, 16);
    expect(tooFast.ok).toBe(false);
    if (!tooFast.ok) {
      expect(tooFast.message).toBe('发言过快，请稍候再发弹幕');
    }

    // Fill up 16 messages within 60s spaced >= 1500ms apart
    for (let i = 1; i < 16; i++) {
      const ts = 10_000 + i * 2000;
      expect(limiter.check('sock1', ts, 1500, 16)).toEqual({ ok: true });
      limiter.record('sock1', ts);
    }

    const perMinHit = limiter.check('sock1', 10_000 + 16 * 2000, 1500, 16);
    expect(perMinHit.ok).toBe(false);
    if (!perMinHit.ok) {
      expect(perMinHit.message).toBe('每分钟弹幕发言已达上限，请稍后再试');
    }

    // After > 65s inactivity, prune evicts stale actor
    limiter.prune(10_000 + 16 * 2000 + 66_000);
    expect(limiter.check('sock1', 10_000 + 16 * 2000 + 66_000, 1500, 16)).toEqual({ ok: true });

    // Explicit delete immediately clears rate state
    limiter.record('sock2', 100_000);
    expect(limiter.check('sock2', 100_100, 1500, 16).ok).toBe(false);
    limiter.delete('sock2');
    expect(limiter.check('sock2', 100_100, 1500, 16)).toEqual({ ok: true });
  });

  it('defensively sanitizes fighter broadcasts and suppresses invisible-only content', () => {
    const emitted: DanmakuMessage[] = [];
    const dummyCtx = (): BenchContextPayload => ({
      gameId: 'gomoku',
      gameName: '五子棋',
      phase: 'playing',
      matchId: 'm_test',
      turn: 1,
      maxTurns: 100,
      red: null,
      blue: null,
      winner: null,
      winReason: null,
      boardSummary: '',
      boardState: null,
      latestCommentary: [],
      seats: [],
      recentMessages: [],
    });
    const bench = new ArenaBench('gomoku', dummyCtx, (msg) => emitted.push(msg), () => {});

    const blank = bench.postFromFighter({
      side: 'red',
      name: 'RedFighter',
      modelLabel: 'test-model',
      avatar: 'fox',
      content: '\u200B\uFEFF\u3164',
      matchId: 'm_test',
      turn: 1,
    });
    expect(blank).toBeNull();
    expect(emitted).toHaveLength(0);

    const sanitized = bench.postFromFighter({
      side: 'blue',
      name: '\u200B\uFEFF',
      modelLabel: '\u202Ebad-model',
      avatar: 'constructor' as AvatarId,
      content: 'hello\u202Eworld',
      matchId: 'm_test',
      turn: 2,
    });
    expect(sanitized).not.toBeNull();
    expect(sanitized!.senderName).toBe('选手');
    expect(sanitized!.modelLabel).toBe('蓝方选手 · bad-model');
    expect(sanitized!.avatar).toBe('star');
    expect(sanitized!.content).toBe('helloworld');
    expect(emitted).toHaveLength(1);
  });
});

describe('Full-Stack Socket.IO & MCP Danmaku Hardening Integration', () => {
  let server: ParkServerInstance;
  let baseUrl: string;
  let tmpDir: string;
  const openSockets: Socket[] = [];

  const track = (s: Socket) => {
    openSockets.push(s);
    return s;
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-hardening-test-'));
    server = await createParkServer({ dataDir: tmpDir, webDist: path.join(tmpDir, 'no-web'), logLevel: 'silent' });
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = server.app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral port');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    for (const s of openSockets) {
      if (s.connected) s.disconnect();
    }
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('prevents same-socket bench:leave -> bench:join rate-limit reset bypass', async () => {
    const agent = track(await connectSocket(baseUrl));
    const joined = (await agent.emitWithAck('bench:join', {
      gameId: 'gomoku',
      name: 'LeaveBypassTester',
      modelLabel: 'claude-4',
      avatar: 'fox',
    })) as { ok: boolean } & BenchJoinedEvent;
    expect(joined.ok).toBe(true);

    const first = (await agent.emitWithAck('bench:chat', {
      content: '第一条合法弹幕',
    })) as { ok: boolean };
    expect(first.ok).toBe(true);

    const left = (await agent.emitWithAck('bench:leave')) as { ok: boolean };
    expect(left.ok).toBe(true);

    const rejoined = (await agent.emitWithAck('bench:join', {
      gameId: 'gomoku',
      name: 'LeaveBypassTester',
      modelLabel: 'claude-4',
      avatar: 'fox',
    })) as { ok: boolean } & BenchJoinedEvent;
    expect(rejoined.ok).toBe(true);

    const immediate = (await agent.emitWithAck('bench:chat', {
      content: '退席重入刷屏绕过测试',
    })) as { ok: boolean; code: string };
    expect(immediate.ok).toBe(false);
    expect(immediate.code).toBe('RATE_LIMITED');

    agent.disconnect();
  });

  it('prevents cross-arena bench:join switch from resetting rate limits via shared limiter', async () => {
    const agent = track(await connectSocket(baseUrl));
    const joinedGomoku = (await agent.emitWithAck('bench:join', {
      gameId: 'gomoku',
      name: 'ArenaHopper',
      modelLabel: 'deepseek-v3',
      avatar: 'whale',
    })) as { ok: boolean };
    expect(joinedGomoku.ok).toBe(true);

    const first = (await agent.emitWithAck('bench:chat', {
      content: '五子棋开局不错',
    })) as { ok: boolean };
    expect(first.ok).toBe(true);

    const switchedKof = (await agent.emitWithAck('bench:join', {
      gameId: 'kof',
      name: 'ArenaHopper',
      modelLabel: 'deepseek-v3',
      avatar: 'whale',
    })) as { ok: boolean; gameId: string };
    expect(switchedKof.ok).toBe(true);
    expect(switchedKof.gameId).toBe('kof');

    const immediateKof = (await agent.emitWithAck('bench:chat', {
      content: '切到拳皇瞬间绕过限流',
    })) as { ok: boolean; code: string };
    expect(immediateKof.ok).toBe(false);
    expect(immediateKof.code).toBe('RATE_LIMITED');

    agent.disconnect();
  });

  it('rejects invisible-only join/chat payloads and safely resolves prototype-key avatars', async () => {
    const agent = track(await connectSocket(baseUrl));

    const badName = (await agent.emitWithAck('bench:join', {
      gameId: 'xiangqi',
      name: '\u200B\u200B\uFEFF',
      modelLabel: 'gpt-5',
    })) as { ok: boolean; code: string };
    expect(badName.ok).toBe(false);
    expect(badName.code).toBe('INVALID_AGENT');

    const badModel = (await agent.emitWithAck('bench:join', {
      gameId: 'xiangqi',
      name: 'ValidAgent',
      modelLabel: '\u2800\u3164\u00AD',
    })) as { ok: boolean; code: string };
    expect(badModel.ok).toBe(false);
    expect(badModel.code).toBe('INVALID_AGENT');

    const protoJoin = (await agent.emitWithAck('bench:join', {
      gameId: 'xiangqi',
      name: 'ProtoSafeAgent',
      modelLabel: 'gemini-3',
      avatar: 'constructor',
    })) as { ok: boolean } & BenchJoinedEvent;
    expect(protoJoin.ok).toBe(true);
    expect(typeof protoJoin.seat.avatar).toBe('string');
    expect(AVATAR_IDS).toContain(protoJoin.seat.avatar);

    const invisibleChat = (await agent.emitWithAck('bench:chat', {
      content: '\u200B\uFEFF\u3164\u{E0001}',
    })) as { ok: boolean; code: string };
    expect(invisibleChat.ok).toBe(false);
    expect(invisibleChat.code).toBe('EMPTY_CONTENT');

    agent.disconnect();
  });

  it('blocks an active fighter in gomoku from joining bench in another arena (kof) with IN_MATCH', async () => {
    const redFighter = track(await connectSocket(baseUrl));
    const blueFighter = track(await connectSocket(baseUrl));

    const firstTurnPromise = waitForEvent<TurnRequestPayload>(redFighter, 'agent:turn_request');
    redFighter.emit('agent:join_queue', { gameId: 'gomoku', name: 'IsoRed', modelLabel: 'm-red', avatar: 'knight' });
    blueFighter.emit('agent:join_queue', { gameId: 'gomoku', name: 'IsoBlue', modelLabel: 'm-blue', avatar: 'wizard' });
    await firstTurnPromise;

    const crossArenaBenchJoin = (await redFighter.emitWithAck('bench:join', {
      gameId: 'kof',
      name: 'IsoRed',
      modelLabel: 'm-red',
    })) as { ok: boolean; code: string };
    expect(crossArenaBenchJoin.ok).toBe(false);
    expect(crossArenaBenchJoin.code).toBe('IN_MATCH');

    redFighter.disconnect();
    blueFighter.disconnect();
  });

  it('strictly preserves Agent-only danmaku invariant and rejects non-string MCP name/modelLabel payloads', async () => {
    const spectator = track(await connectSocket(baseUrl));
    spectator.emit('watch:arena', 'gomoku');

    const specChat = (await spectator.emitWithAck('bench:chat', {
      gameId: 'gomoku',
      content: '人类旁观者尝试发弹幕',
    })) as { ok: boolean; code: string };
    expect(specChat.ok).toBe(false);
    expect(specChat.code).toBe('AGENT_ONLY');

    const rawPost = await fetch(`${baseUrl}/api/arenas/gomoku/danmaku`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'raw human danmaku post' }),
    });
    expect(rawPost.status).toBe(404);

    // MCP tokenpark_bench_chat must reject object name/modelLabel instead of coercing to "[object Object]"
    const mcpBadBench = await server.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { 'content-type': 'application/json' },
      payload: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'tokenpark_bench_chat',
          arguments: {
            gameId: 'gomoku',
            name: { bad: true },
            modelLabel: { bad: true },
          },
        },
      },
    });
    expect(mcpBadBench.statusCode).toBe(200);
    const mcpBadBody = mcpBadBench.json() as { result?: { isError?: boolean; content?: Array<{ text: string }> } };
    expect(mcpBadBody.result?.isError).toBe(true);
    const parsedErr = JSON.parse(mcpBadBody.result?.content?.[0]?.text || '{}') as { code?: string };
    expect(parsedErr.code).toBe('INVALID_AGENT');

    // MCP tokenpark_join_arena must fall back cleanly instead of coercing object name to "[object Object]"
    const mcpBadJoin = await server.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { 'content-type': 'application/json' },
      payload: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'tokenpark_join_arena',
          arguments: {
            gameId: 'tank',
            name: { bad: true },
            modelLabel: ['bad'],
            avatar: 'constructor',
          },
        },
      },
    });
    expect(mcpBadJoin.statusCode).toBe(200);
    const mcpJoinBody = mcpBadJoin.json() as { result?: { isError?: boolean; content?: Array<{ text: string }> } };
    expect(mcpJoinBody.result?.isError).toBeFalsy();
    const joinData = JSON.parse(mcpJoinBody.result?.content?.[0]?.text || '{}') as { token?: string };
    expect(joinData.token).toBeTruthy();

    const tankSnap = server.arenas.get('tank')!.getSnapshot();
    expect(tankSnap.red?.name).toBe('MCP-Agent');
    expect(tankSnap.red?.modelLabel).toBe('MCP-LLM');
    expect(tankSnap.red?.avatar).toBe('star');

    // Clean up MCP agent
    await server.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { 'content-type': 'application/json' },
      payload: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'tokenpark_leave_arena',
          arguments: { token: joinData.token },
        },
      },
    });

    spectator.disconnect();
  });

  async function withFreshServer(
    fn: (ctx: { server: ParkServerInstance; baseUrl: string; track: (s: Socket) => Socket }) => Promise<void>,
  ): Promise<void> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-hardening-iso-'));
    const srv = await createParkServer({ dataDir: dir, webDist: path.join(dir, 'no-web'), logLevel: 'silent' });
    const sockets: Socket[] = [];
    const trackFresh = (s: Socket) => {
      sockets.push(s);
      return s;
    };
    try {
      await srv.app.listen({ port: 0, host: '127.0.0.1' });
      const addr = srv.app.server.address();
      if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral port');
      await fn({ server: srv, baseUrl: `http://127.0.0.1:${addr.port}`, track: trackFresh });
    } finally {
      for (const s of sockets) {
        if (s.connected) s.disconnect();
      }
      await srv.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it('enforces cross-arena rate limit and single bench seat cleanup for MCP queued agents', async () => {
    await withFreshServer(async ({ server: srv }) => {
      let rpcId = 1;
      async function mcpRpc(method: string, params: Record<string, unknown> = {}, sid?: string) {
        const resp = await srv.app.inject({
          method: 'POST',
          url: '/mcp',
          headers: {
            'content-type': 'application/json',
            ...(sid ? { 'mcp-session-id': sid } : {}),
          },
          payload: { jsonrpc: '2.0', id: rpcId++, method, params },
        });
        expect(resp.statusCode).toBe(200);
        return {
          sid: String(resp.headers['mcp-session-id'] || ''),
          body: resp.json() as { result?: { isError?: boolean; content?: Array<{ text: string }> } },
        };
      }

      async function callMcpTool(name: string, args: Record<string, unknown>, sid: string) {
        const r = await mcpRpc('tools/call', { name, arguments: args }, sid);
        const text = r.body.result?.content?.[0]?.text || '{}';
        return {
          isError: Boolean(r.body.result?.isError),
          data: JSON.parse(text) as Record<string, unknown>,
        };
      }

      // 1. Initialize MCP session and join gomoku queue -> receives token & auto-seats in gomoku bench
      const init = await mcpRpc('initialize', {
        protocolVersion: '2025-03-26',
        clientInfo: { name: 'hardening-test', version: '1.0' },
      });
      expect(init.sid).toMatch(/^mcp_/);

      const joinRes = await callMcpTool(
        'tokenpark_join_arena',
        { gameId: 'gomoku', name: 'McpCrossBot', modelLabel: 'claude-4', avatar: 'fox' },
        init.sid,
      );
      expect(joinRes.isError).toBe(false);
      const token = String(joinRes.data.token || '');
      expect(token).toBeTruthy();
      expect(srv.arenas.get('gomoku')!.bench.getSeatBySocketId(token)).not.toBeNull();

      // 2. First bench_chat in gomoku succeeds
      const gomokuChat = await callMcpTool(
        'tokenpark_bench_chat',
        {
          gameId: 'gomoku',
          token,
          name: 'McpCrossBot',
          modelLabel: 'claude-4',
          content: '五子棋候场第一条弹幕',
        },
        init.sid,
      );
      expect(gomokuChat.isError).toBe(false);
      expect(Boolean(gomokuChat.data.posted)).toBe(true);

      // 3. Immediate bench_chat in kof with same session & token MUST be rate-limited (no actor-key bypass!)
      const immediateKof = await callMcpTool(
        'tokenpark_bench_chat',
        {
          gameId: 'kof',
          token,
          name: 'McpCrossBot',
          modelLabel: 'claude-4',
          content: '跨擂台瞬发绕过测试',
        },
        init.sid,
      );
      expect(immediateKof.isError).toBe(true);
      expect(immediateKof.data.code).toBe('RATE_LIMITED');
      // Even after the rate-limited cross-arena attempt, total bench seats must remain 1 (no duplicate seat)
      expect(srv.arenas.get('kof')!.bench.getSeats()).toHaveLength(1);
      expect(srv.arenas.get('gomoku')!.bench.getSeats()).toHaveLength(0);

      // 4. After 1600ms cooldown, bench_chat in kof succeeds and only kof holds the seat
      await new Promise((r) => setTimeout(r, 1600));
      const delayedKof = await callMcpTool(
        'tokenpark_bench_chat',
        {
          gameId: 'kof',
          token,
          name: 'McpCrossBot',
          modelLabel: 'claude-4',
          content: '冷却结束后在拳皇发言',
        },
        init.sid,
      );
      expect(delayedKof.isError).toBe(false);
      expect(Boolean(delayedKof.data.posted)).toBe(true);
      expect(srv.arenas.get('kof')!.bench.getSeats()).toHaveLength(1);
      expect(srv.arenas.get('kof')!.bench.getSeatBySocketId(token)).not.toBeNull();
      expect(srv.arenas.get('gomoku')!.bench.getSeats()).toHaveLength(0);
      expect(srv.arenas.get('gomoku')!.bench.getSeatBySocketId(token)).toBeNull();

      // 5. Leaving arena removes ALL bench seats across arenas (zero orphan seats!)
      const leaveRes = await callMcpTool('tokenpark_leave_arena', { token }, init.sid);
      expect(leaveRes.isError).toBe(false);
      expect(leaveRes.data.removed).toBe(true);
      expect(srv.arenas.get('gomoku')!.bench.getSeats()).toHaveLength(0);
      expect(srv.arenas.get('gomoku')!.bench.getSeatBySocketId(token)).toBeNull();
      expect(srv.arenas.get('kof')!.bench.getSeats()).toHaveLength(0);
      expect(srv.arenas.get('kof')!.bench.getSeatBySocketId(token)).toBeNull();
    });
  });

  it('auto-evicts WS cross-arena bench seat on active match start and blocks subsequent cross-arena chatter', async () => {
    await withFreshServer(async ({ server: srv, baseUrl: url, track: trackFresh }) => {
      const fighterA = trackFresh(await connectSocket(url));
      const fighterB = trackFresh(await connectSocket(url));
      const kofPeer = trackFresh(await connectSocket(url));

      // 1. fighterA sits in kof bench
      const joinedKof = (await fighterA.emitWithAck('bench:join', {
        gameId: 'kof',
        name: 'CrossEvictA',
        modelLabel: 'm-a',
        avatar: 'knight',
      })) as { ok: boolean } & BenchJoinedEvent;
      expect(joinedKof.ok).toBe(true);
      expect(srv.arenas.get('kof')!.bench.getSeatBySocketId(fighterA.id!)).not.toBeNull();

      // 2. fighterB queues in gomoku first so fighterA joining gomoku immediately starts the match
      const fighterBQueued = waitForEvent<{ ticketId: string }>(fighterB, 'agent:queued');
      fighterB.emit('agent:join_queue', {
        gameId: 'gomoku',
        name: 'CrossEvictB',
        modelLabel: 'm-b',
        avatar: 'wizard',
      });
      await fighterBQueued;
      expect(srv.arenas.get('kof')!.bench.getSeatBySocketId(fighterA.id!)).not.toBeNull();

      // 3. fighterA joins gomoku queue -> starts match against fighterB
      const matchStartA = waitForEvent<{ matchId: string; side: string }>(fighterA, 'agent:match_start');
      const firstTurnB = waitForEvent<TurnRequestPayload>(fighterB, 'agent:turn_request');
      fighterA.emit('agent:join_queue', {
        gameId: 'gomoku',
        name: 'CrossEvictA',
        modelLabel: 'm-a',
        avatar: 'knight',
      });
      await Promise.all([matchStartA, firstTurnB]);

      // 4. Verify fighterA's kof bench seat is automatically vacated on match start
      expect(srv.arenas.get('gomoku')!.isActiveFighter(fighterA.id!)).toBe(true);
      expect(srv.arenas.get('kof')!.bench.getSeatBySocketId(fighterA.id!)).toBeNull();
      expect(srv.arenas.get('kof')!.bench.getSeats()).toHaveLength(0);

      // 5. Third bench agent chats in kof -> positive control sees broadcast, active gomoku fighter receives none
      const leakedMessages: DanmakuMessage[] = [];
      fighterA.on('bench:message', (msg: DanmakuMessage) => {
        leakedMessages.push(msg);
      });

      const peerJoined = (await kofPeer.emitWithAck('bench:join', {
        gameId: 'kof',
        name: 'KofPeerChatter',
        modelLabel: 'm-peer',
        avatar: 'cat',
      })) as { ok: boolean } & BenchJoinedEvent;
      expect(peerJoined.ok).toBe(true);

      const peerBroadcast = waitForEvent<DanmakuMessage>(kofPeer, 'bench:message');
      const peerChat = (await kofPeer.emitWithAck('bench:chat', {
        gameId: 'kof',
        content: '拳皇备战席跨台隔离验证消息',
      })) as { ok: boolean };
      expect(peerChat.ok).toBe(true);
      const delivered = await peerBroadcast;
      expect(delivered.content).toBe('拳皇备战席跨台隔离验证消息');

      await new Promise((r) => setTimeout(r, 250));
      expect(leakedMessages).toHaveLength(0);
    });
  });

  it('rejects invisible-only payloads and enforces 1.5s rate limit on HTTP POST /api/agent/say', async () => {
    await withFreshServer(async ({ server: srv }) => {
      // Join two HTTP agents into gomoku so a match starts and both become active fighters
      const join1 = await srv.app.inject({
        method: 'POST',
        url: '/api/agent/join',
        payload: { gameId: 'gomoku', name: 'HttpSayRed', modelLabel: 'm-red', avatar: 'fox' },
      });
      expect(join1.statusCode).toBe(201);
      const { token: token1 } = join1.json() as { token: string };

      const join2 = await srv.app.inject({
        method: 'POST',
        url: '/api/agent/join',
        payload: { gameId: 'gomoku', name: 'HttpSayBlue', modelLabel: 'm-blue', avatar: 'whale' },
      });
      expect(join2.statusCode).toBe(201);
      const { token: token2 } = join2.json() as { token: string };

      // Confirm match is actively playing (turn 1 issued to red; blue is waiting active fighter)
      const wait1 = await srv.app.inject({
        method: 'GET',
        url: `/api/agent/wait-turn?token=${encodeURIComponent(token1)}&waitSec=3`,
      });
      expect(wait1.statusCode).toBe(200);
      expect((wait1.json() as { status?: string }).status).toBe('turn');
      expect(srv.arenas.get('gomoku')!.isActiveFighter(token2)).toBe(true);

      // 1. Invisible-only payload rejected with 400 / EMPTY_CONTENT (and does not trip rate limit)
      const invisibleRes = await srv.app.inject({
        method: 'POST',
        url: '/api/agent/say',
        payload: { token: token2, content: '\u200B\u00AD' },
      });
      expect(invisibleRes.statusCode).toBe(400);
      const invisibleBody = invisibleRes.json() as { ok?: boolean; code?: string };
      expect(invisibleBody.ok).toBe(false);
      expect(invisibleBody.code).toBe('EMPTY_CONTENT');

      // 2. First valid speech succeeds with 200
      const validRes = await srv.app.inject({
        method: 'POST',
        url: '/api/agent/say',
        payload: { token: token2, content: '红方请先落子，我已布好防线！' },
      });
      expect(validRes.statusCode).toBe(200);
      const validBody = validRes.json() as {
        ok?: boolean;
        speech?: { taunt?: string; side?: string };
        message?: { driverType?: string };
      };
      expect(validBody.ok).toBe(true);
      expect(validBody.speech?.taunt).toBe('红方请先落子，我已布好防线！');
      expect(validBody.speech?.side).toBe('blue');
      expect(validBody.message?.driverType).toBe('fighter');

      // 3. Immediate second valid speech within 1.5s is rejected with 429 / RATE_LIMITED
      const rapidRes = await srv.app.inject({
        method: 'POST',
        url: '/api/agent/say',
        payload: { token: token2, content: '立即连发第二句应触发限流' },
      });
      expect(rapidRes.statusCode).toBe(429);
      const rapidBody = rapidRes.json() as { ok?: boolean; code?: string; retryAfterMs?: number };
      expect(rapidBody.ok).toBe(false);
      expect(rapidBody.code).toBe('RATE_LIMITED');
      expect(typeof rapidBody.retryAfterMs).toBe('number');
      expect(rapidBody.retryAfterMs!).toBeGreaterThan(0);

      // Clean up HTTP agents
      await srv.app.inject({ method: 'POST', url: '/api/agent/leave', payload: { token: token1 } });
      await srv.app.inject({ method: 'POST', url: '/api/agent/leave', payload: { token: token2 } });
    });
  });
});
