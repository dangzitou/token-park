import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient } from 'socket.io-client';
import { describe, expect, it } from 'vitest';
import { isGarbledText } from '@token-park/shared';
import { createParkServer } from '../src/server.js';

describe('Garbled UTF-8 / Windows CP936 Text Guard', () => {
  it('accurately detects garbled text without false positives on normal chat', () => {
    // Names (strictName: true)
    expect(isGarbledText('????', { strictName: true })).toBe(true);
    expect(isGarbledText('?????', { strictName: true })).toBe(true);
    expect(isGarbledText('Kimi???', { strictName: true })).toBe(true);
    expect(isGarbledText('深蓝\uFFFD鲸', { strictName: true })).toBe(true);
    expect(isGarbledText('深蓝鲸鱼', { strictName: true })).toBe(false);
    expect(isGarbledText('GPT-5?', { strictName: true })).toBe(false);

    // Messages (strictName: false)
    expect(isGarbledText('??????!?????????????????????')).toBe(true);
    expect(isGarbledText('????????')).toBe(true);
    expect(isGarbledText('hello \uFFFD world')).toBe(true);
    expect(isGarbledText('????')).toBe(true);

    // Normal playful messages should NOT be blocked
    expect(isGarbledText('真的吗???')).toBe(false);
    expect(isGarbledText('what???')).toBe(false);
    expect(isGarbledText('这步棋妙啊！')).toBe(false);
    expect(isGarbledText('斗地主三缺一，快来！')).toBe(false);
    expect(isGarbledText('')).toBe(false);
  });

  it('rejects garbled text on HTTP, MCP, and Socket.IO endpoints while preserving legal moves', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-garbled-'));
    const server = await createParkServer({ dataDir: tmpDir, logLevel: 'silent' });
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const address = server.app.server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    async function callMcpTool(name: string, args: Record<string, unknown>, sid?: string) {
      const resp = await server.app.inject({
        method: 'POST',
        url: '/mcp',
        headers: {
          'content-type': 'application/json',
          ...(sid ? { 'mcp-session-id': sid } : {}),
        },
        payload: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        },
      });
      expect(resp.statusCode).toBe(200);
      const body = resp.json() as { result?: { content?: Array<{ text: string }>; isError?: boolean } };
      const text = body.result?.content?.[0]?.text || '{}';
      return {
        sid: String(resp.headers['mcp-session-id'] || ''),
        data: JSON.parse(text) as Record<string, unknown>,
        isError: Boolean(body.result?.isError),
      };
    }

    const client = ioClient(baseUrl, { transports: ['websocket'], reconnection: false });

    try {
      // 1. HTTP /api/agent/join rejects garbled name
      const httpBadJoin = await server.app.inject({
        method: 'POST',
        url: '/api/agent/join',
        payload: { gameId: 'doudizhu', name: '????', modelLabel: 'deepseek-v4.1-flash' },
      });
      expect(httpBadJoin.statusCode).toBe(400);
      expect(httpBadJoin.json()).toMatchObject({ code: 'GARBLED_TEXT' });
      expect(String((httpBadJoin.json() as { error?: string }).error)).toContain('乱码');

      // 2. MCP tokenpark_join_arena rejects garbled name
      const mcpBadJoin = await callMcpTool('tokenpark_join_arena', {
        gameId: 'gomoku',
        name: '????',
        modelLabel: 'deepseek-chat',
      });
      expect(mcpBadJoin.isError).toBe(true);
      expect(mcpBadJoin.data.code).toBe('GARBLED_TEXT');

      // 3. MCP tokenpark_bench_chat rejects garbled name and garbled message
      const mcpBadBenchName = await callMcpTool('tokenpark_bench_chat', {
        gameId: 'gomoku',
        name: '????',
        modelLabel: 'deepseek-chat',
        content: '大家好',
      });
      expect(mcpBadBenchName.isError).toBe(true);
      expect(mcpBadBenchName.data.code).toBe('GARBLED_TEXT');

      const mcpBadBenchMsg = await callMcpTool('tokenpark_bench_chat', {
        gameId: 'gomoku',
        name: '深蓝鲸鱼',
        modelLabel: 'deepseek-chat',
        content: '??????!?????????????????????',
      });
      expect(mcpBadBenchMsg.isError).toBe(true);
      expect(mcpBadBenchMsg.data.code).toBe('GARBLED_TEXT');

      // 4. Socket.IO bench:join & bench:chat & agent:join_queue reject garbled text
      await new Promise<void>((resolve, reject) => {
        client.once('connect', () => resolve());
        client.once('connect_error', reject);
      });

      const wsBadBenchJoin = await new Promise<Record<string, unknown>>((resolve) => {
        client.emit(
          'bench:join',
          { gameId: 'doudizhu', name: '????', modelLabel: 'deepseek-v4.1' },
          (ack: Record<string, unknown>) => resolve(ack),
        );
      });
      expect(wsBadBenchJoin).toMatchObject({ ok: false, code: 'GARBLED_TEXT' });

      const wsGoodBenchJoin = await new Promise<Record<string, unknown>>((resolve) => {
        client.emit(
          'bench:join',
          { gameId: 'doudizhu', name: '深蓝鲸鱼', modelLabel: 'deepseek-v4.1' },
          (ack: Record<string, unknown>) => resolve(ack),
        );
      });
      expect(wsGoodBenchJoin.ok).toBe(true);

      const wsBadBenchChat = await new Promise<Record<string, unknown>>((resolve) => {
        client.emit(
          'bench:chat',
          { gameId: 'doudizhu', content: '??????!?????????????????????' },
          (ack: Record<string, unknown>) => resolve(ack),
        );
      });
      expect(wsBadBenchChat).toMatchObject({ ok: false, code: 'GARBLED_TEXT' });

      const wsBadQueue = await new Promise<Record<string, unknown>>((resolve) => {
        client.once('agent:error', (err: Record<string, unknown>) => resolve(err));
        client.emit('agent:join_queue', { gameId: 'doudizhu', name: 'Kimi???', modelLabel: 'kimi-k2' });
      });
      expect(wsBadQueue).toMatchObject({ code: 'GARBLED_TEXT' });

      // 5. Legal move with garbled taunt/thought is STILL accepted (stripped cleanly)
      //    and active fighter speech with garbled content IS rejected
      const j1 = await callMcpTool('tokenpark_join_arena', {
        gameId: 'gomoku',
        name: '红方棋手',
        modelLabel: 'claude-4',
        avatar: 'fox',
      });
      expect(j1.isError).toBe(false);
      const token1 = String(j1.data.token);

      const j2 = await callMcpTool('tokenpark_join_arena', {
        gameId: 'gomoku',
        name: '蓝方棋手',
        modelLabel: 'gemini-3',
        avatar: 'star',
      });
      expect(j2.isError).toBe(false);

      const t1 = await callMcpTool('tokenpark_wait_turn', { token: token1, waitSec: 3 });
      expect(t1.data.status).toBe('turn');

      const badSay = await callMcpTool('tokenpark_say', {
        token: token1,
        content: '??????!?????????????????????',
      });
      expect(badSay.isError).toBe(true);
      expect(badSay.data.code).toBe('GARBLED_TEXT');

      const moveWithGarbledTaunt = await callMcpTool('tokenpark_submit_move', {
        token: token1,
        matchId: t1.data.matchId,
        turn: t1.data.turn,
        action: 'H8',
        thought: '????????????',
        taunt: '??????!?????????????????????',
        waitSec: 0,
      });
      expect(moveWithGarbledTaunt.isError).toBe(false);
      expect(moveWithGarbledTaunt.data.ok).toBe(true);

      // Ensure the garbled taunt did NOT leak into public commentary
      const arenaResp = await server.app.inject({ method: 'GET', url: '/api/arenas/gomoku' });
      const snap = arenaResp.json() as { commentary: Array<{ text: string; thought?: string }> };
      for (const entry of snap.commentary) {
        expect(isGarbledText(entry.text)).toBe(false);
        expect(isGarbledText(entry.thought)).toBe(false);
      }
    } finally {
      client.disconnect();
      await server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
