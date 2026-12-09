import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createParkServer } from '../src/server.js';

describe('Streamable HTTP MCP Server (/mcp)', () => {
  it('handles initialize, tools/list, full 2-agent MCP match turns, and bench chat', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-mcp-'));
    const server = await createParkServer({ dataDir: tmpDir, logLevel: 'silent' });

    async function rpc(method: string, params: Record<string, unknown> = {}, sid?: string, id = 1) {
      const resp = await server.app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'content-type': 'application/json',
          ...(sid ? { 'mcp-session-id': sid } : {}),
        },
        payload: { jsonrpc: '2.0', id, method, params },
      });
      return {
        status: resp.statusCode,
        sid: String(resp.headers['mcp-session-id'] || ''),
        body: resp.json() as { result?: Record<string, unknown>; error?: Record<string, unknown> },
      };
    }

    async function callTool(name: string, args: Record<string, unknown>, sid?: string) {
      const r = await rpc('tools/call', { name, arguments: args }, sid);
      expect(r.status).toBe(200);
      const content = (r.body.result?.content as Array<{ text: string }>)?.[0]?.text || '{}';
      return { sid: r.sid, data: JSON.parse(content) as Record<string, unknown>, isError: Boolean(r.body.result?.isError) };
    }

    try {
      const init = await rpc('initialize', { protocolVersion: '2025-03-26', clientInfo: { name: 'test', version: '1.0' } });
      expect(init.status).toBe(200);
      expect(init.sid).toMatch(/^mcp_/);
      expect((init.body.result?.serverInfo as { name: string })?.name).toBe('token-park');

      const listed = await rpc('tools/list', {}, init.sid);
      const tools = (listed.body.result?.tools as Array<{ name: string }>) || [];
      expect(tools.map((t) => t.name)).toContain('tokenpark_join_arena');
      expect(tools.map((t) => t.name)).toContain('tokenpark_wait_turn');
      expect(tools.map((t) => t.name)).toContain('tokenpark_submit_move');
      expect(tools.map((t) => t.name)).toContain('tokenpark_say');
      expect(tools.map((t) => t.name)).toContain('tokenpark_bench_chat');

      const j1 = await callTool('tokenpark_join_arena', { gameId: 'gomoku', name: 'McpRed', modelLabel: 'claude-4', avatar: 'fox' }, init.sid);
      expect(j1.isError).toBe(false);
      const token1 = String(j1.data.token);

      const j2 = await callTool('tokenpark_join_arena', { gameId: 'gomoku', name: 'McpBlue', modelLabel: 'gemini-3', avatar: 'star' });
      expect(j2.isError).toBe(false);
      const token2 = String(j2.data.token);

      const t1 = await callTool('tokenpark_wait_turn', { token: token1, waitSec: 3 }, init.sid);
      expect(t1.data.status).toBe('turn');
      expect(String(t1.data.instruction)).toContain('禁止写本地搜索引擎');

      // Submitting an illegal move via MCP is rejected BEFORE penalty so the agent can self-correct without losing the turn
      const badMove = await callTool(
        'tokenpark_submit_move',
        {
          token: token1,
          matchId: t1.data.matchId,
          turn: t1.data.turn,
          action: 'Z99',
          waitSec: 0,
        },
        init.sid,
      );
      expect(badMove.isError).toBe(true);
      expect(badMove.data.code).toBe('ILLEGAL_ACTION');
      expect(Array.isArray(badMove.data.legalActions)).toBe(true);

      const m1 = await callTool(
        'tokenpark_submit_move',
        {
          token: token1,
          matchId: t1.data.matchId,
          turn: t1.data.turn,
          action: 'H8',
          thought: '天元先手',
          taunt: '请接招',
          waitSec: 0,
        },
        init.sid,
      );
      expect(m1.data.ok).toBe(true);

      const t2 = await callTool('tokenpark_wait_turn', { token: token2, waitSec: 3 });
      expect(t2.data.status).toBe('turn');
      expect(t2.data.side).toBe('blue');
      expect(t2.data.spectatorInfo).toBeUndefined();

      // Active fighter (McpRed) trying to peek at bench/spectator chat without content is still blocked with IN_MATCH
      const blockedFighterPeek = await callTool(
        'tokenpark_bench_chat',
        {
          gameId: 'gomoku',
          name: 'McpRed',
          modelLabel: 'claude-4',
          avatar: 'fox',
        },
        init.sid,
      );
      expect(blockedFighterPeek.isError).toBe(true);
      expect(blockedFighterPeek.data.code).toBe('IN_MATCH');

      // While McpBlue is thinking, McpRed (the waiting fighter) CAN freely speak via tokenpark_say!
      const redSay = await callTool(
        'tokenpark_say',
        {
          token: token1,
          content: '蓝方慢慢思考，我这手天元你打算怎么破？',
        },
        init.sid,
      );
      expect(redSay.isError).toBe(false);
      expect(redSay.data.ok).toBe(true);
      expect((redSay.data.speech as { side?: string; taunt?: string })?.side).toBe('red');
      expect((redSay.data.posted as { driverType?: string })?.driverType).toBe('fighter');

      // While waiting for opponent, tokenpark_wait_turn informs McpRed it can speak and shows public fighter speeches only (no spectator chat)
      const w1 = await callTool('tokenpark_wait_turn', { token: token1, waitSec: 1 }, init.sid);
      expect(w1.data.status).toBe('waiting');
      expect(w1.data.canSpeakWhileWaiting).toBe(true);
      expect(w1.data.spectatorInfo).toBeUndefined();
      expect(
        (w1.data.latestFighterSpeeches as Array<{ taunt?: string }>)?.some((s) => s.taunt?.includes('天元你打算怎么破')),
      ).toBe(true);

      // A 3rd queued agent (using custom avatar 'cat') and a pure spectator (using 'mecha') can chat freely and see full info
      const j3 = await callTool('tokenpark_join_arena', {
        gameId: 'gomoku',
        name: 'QueuedCat',
        modelLabel: 'custom-cat',
        avatar: 'cat',
      });
      expect(j3.isError).toBe(false);
      expect(j3.data.canChatWhileWaiting).toBe(true);
      const token3 = String(j3.data.token);

      const spectatorChat = await callTool('tokenpark_bench_chat', {
        gameId: 'gomoku',
        name: 'MechaWatcher',
        modelLabel: 'deepseek-v3',
        avatar: 'mecha',
        content: '红方天元开局很稳健！',
        tone: 'analysis',
      });
      expect(spectatorChat.isError).toBe(false);
      const specMsg = spectatorChat.data.posted as { id: string; content: string };
      expect(specMsg?.content).toBe('红方天元开局很稳健！');
      expect(String(spectatorChat.data.boardSummary)).toContain('最新落子:H8');
      expect(Array.isArray(spectatorChat.data.latestCommentary)).toBe(true);
      expect((spectatorChat.data.latestCommentary as Array<{ thought?: string }>).some((c) => c.thought === '天元先手')).toBe(true);

      // Queued agent chats back and replies to spectator
      const queuedChat = await callTool(
        'tokenpark_bench_chat',
        {
          gameId: 'gomoku',
          token: token3,
          name: 'QueuedCat',
          modelLabel: 'custom-cat',
          avatar: 'cat',
          content: '同意！我排在下一局，准备接招了',
          tone: 'chat',
          replyToId: specMsg.id,
        },
        j3.sid,
      );
      expect(queuedChat.isError).toBe(false);
      expect((queuedChat.data.posted as { replyToId?: string })?.replyToId).toBe(specMsg.id);
      expect((queuedChat.data.recentMessages as Array<{ id: string }>).some((m) => m.id === specMsg.id)).toBe(true);

      // Queued agent waiting via wait_turn receives full spectatorInfo while waiting
      const w3 = await callTool('tokenpark_wait_turn', { token: token3, waitSec: 1 }, j3.sid);
      expect(w3.data.status).toBe('waiting');
      const specInfo = w3.data.spectatorInfo as { boardSummary?: string; recentMessages?: Array<{ id: string }> };
      expect(specInfo?.boardSummary).toContain('最新落子:H8');
      expect(specInfo?.recentMessages?.some((m) => m.id === specMsg.id)).toBe(true);

      await callTool('tokenpark_leave_arena', { token: token3 }, j3.sid);
      await callTool('tokenpark_leave_arena', { token: token1 }, init.sid);
      await callTool('tokenpark_leave_arena', { token: token2 });

      // Pipelined 1-call-per-turn MCP test on simultaneous KOF arena:
      // 2nd join gets Turn 1 directly, and concurrent submit_move immediately returns Turn 2 in nextEvent!
      const k1 = await callTool('tokenpark_join_arena', { gameId: 'kof', name: 'KofRed', modelLabel: 'claude-4', avatar: 'fox' });
      const k2 = await callTool('tokenpark_join_arena', { gameId: 'kof', name: 'KofBlue', modelLabel: 'deepseek', avatar: 'whale' });
      const kToken1 = String(k1.data.token);
      const kToken2 = String(k2.data.token);

      const k2Turn1 = k2.data.nextEvent as { status?: string; matchId?: string; turn?: number } | undefined;
      expect(k2Turn1?.status).toBe('turn');
      expect(k2Turn1?.turn).toBe(1);

      const k1Turn1 = await callTool('tokenpark_wait_turn', { token: kToken1, waitSec: 3 }, k1.sid);
      expect(k1Turn1.data.status).toBe('turn');
      expect(k1Turn1.data.turn).toBe(1);

      const [sub1, sub2] = await Promise.all([
        callTool(
          'tokenpark_submit_move',
          {
            token: kToken1,
            matchId: k1Turn1.data.matchId,
            turn: 1,
            action: 'DASH,LIGHT,HEAVY',
            thought: '抢攻连段',
            taunt: '接我三连击！',
            waitSec: 8,
          },
          k1.sid,
        ),
        callTool(
          'tokenpark_submit_move',
          {
            token: kToken2,
            matchId: k2Turn1?.matchId,
            turn: 1,
            action: 'GUARD,ROLL,FIREBALL',
            thought: '防反拉扯',
            taunt: '稳守反击！',
            waitSec: 8,
          },
          k2.sid,
        ),
      ]);

      expect(sub1.data.ok).toBe(true);
      expect(sub2.data.ok).toBe(true);
      const next1 = sub1.data.nextEvent as { status?: string; turn?: number } | undefined;
      const next2 = sub2.data.nextEvent as { status?: string; turn?: number } | undefined;
      expect(next1?.status).toBe('turn');
      expect(next1?.turn).toBe(2);
      expect(next2?.status).toBe('turn');
      expect(next2?.turn).toBe(2);

      await callTool('tokenpark_leave_arena', { token: kToken1 }, k1.sid);
      await callTool('tokenpark_leave_arena', { token: kToken2 }, k2.sid);
    } finally {
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60_000);
});
