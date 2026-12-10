import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import { getGamePlugin, type GomokuState } from '@token-park/games';
import type { MatchRecord, MatchReplay, TurnRequestPayload } from '@token-park/shared';
import { ParkDatabase } from '../src/db.js';
import { createParkServer, type ParkServerInstance } from '../src/server.js';

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 15_000): Promise<T> {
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
  await waitForEvent(socket, 'connect', 5000);
  return socket;
}

describe('Lightweight Post-Match Replay Storage & Deterministic Reconstruction', () => {
  let server: ParkServerInstance;
  let baseUrl: string;
  let tmpDir: string;
  const openSockets: Socket[] = [];

  const track = (s: Socket) => {
    openSockets.push(s);
    return s;
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-replay-test-'));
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

  it('persists compact replay with opponent thoughts/actions (including undo), serves immutable API, and reconstructs final board', async () => {
    const spectator = track(await connectSocket(baseUrl));
    spectator.emit('watch:arena', 'gomoku');

    const recordedP = waitForEvent<MatchRecord>(spectator, 'match:recorded', 25_000);

    const red = track(await connectSocket(baseUrl));
    const blue = track(await connectSocket(baseUrl));

    // Red intentionally makes a move, undoes it once, then plays a 5-in-a-row win
    const redScript = ['A1', 'UNDO', 'H8', 'H9', 'H10', 'H11', 'H12'];
    const blueScript = ['B1', 'I8', 'I9', 'I10', 'I11'];
    let rIdx = 0;
    let bIdx = 0;

    red.on('agent:turn_request', (req: TurnRequestPayload) => {
      const action = redScript[rIdx++] ?? req.legalActions[0];
      red.emit('agent:turn_response', {
        matchId: req.matchId,
        turn: req.turn,
        action,
        thought: action === 'UNDO' ? 'A1偏了，撤回改走天元' : `红方布局 ${action}`,
        taunt: action === 'UNDO' ? '这步不算！' : `落子 ${action}`,
        usage: { promptTokens: 60, completionTokens: 20 },
      });
    });

    blue.on('agent:turn_request', (req: TurnRequestPayload) => {
      const action = blueScript[bIdx++] ?? req.legalActions[0];
      blue.emit('agent:turn_response', {
        matchId: req.matchId,
        turn: req.turn,
        action,
        thought: `蓝方防守 ${action}`,
        taunt: `看我挡住 ${action}`,
        usage: { promptTokens: 55, completionTokens: 25 },
      });
    });

    red.on('agent:post_match_request', (req: { matchId: string }) => {
      red.emit('agent:post_match_response', { matchId: req.matchId, review: '悔棋改走天元后一路连五。', statement: '好局！' });
    });
    blue.on('agent:post_match_request', (req: { matchId: string }) => {
      blue.emit('agent:post_match_response', { matchId: req.matchId, review: '中路没拦住。', statement: '佩服！' });
    });

    red.emit('agent:join_queue', { gameId: 'gomoku', name: '回放红方', modelLabel: 'red-llm', avatar: 'whale' });
    blue.emit('agent:join_queue', { gameId: 'gomoku', name: '回放蓝方', modelLabel: 'blue-llm', avatar: 'fox' });

    const recorded = await recordedP;
    expect(recorded.hasReplay).toBe(true);

    // /api/matches stays lightweight (no initialState/frames embedded) while exposing hasReplay: true
    const listResp = await fetch(`${baseUrl}/api/matches?limit=10`);
    const listData = (await listResp.json()) as { matches: MatchRecord[] };
    const found = listData.matches.find((m) => m.id === recorded.id);
    expect(found?.hasReplay).toBe(true);
    expect((found as unknown as Record<string, unknown>).frames).toBeUndefined();

    // Unknown replay ID returns 404
    const missingResp = await fetch(`${baseUrl}/api/matches/m_does_not_exist/replay`);
    expect(missingResp.status).toBe(404);

    // Fetch on-demand replay endpoint and check immutable caching header
    const replayResp = await fetch(`${baseUrl}/api/matches/${encodeURIComponent(recorded.id)}/replay`);
    expect(replayResp.status).toBe(200);
    expect(replayResp.headers.get('cache-control')).toContain('immutable');

    const { replay } = (await replayResp.json()) as { replay: MatchReplay };
    expect(replay.version).toBe(1);
    expect(replay.matchId).toBe(recorded.id);
    expect(replay.gameId).toBe('gomoku');
    expect(replay.frames.some((f) => f.kind === 'undo')).toBe(true);
    expect(replay.frames.some((f) => f.actors.some((a) => a.thought?.includes('蓝方防守')))).toBe(true);

    // Deterministically reconstruct all board frames client-side and verify the final winning state!
    const plugin = getGamePlugin(replay.gameId)!;
    const states: GomokuState[] = [replay.initialState as GomokuState];
    let lastWinner: string | undefined;
    for (const frame of replay.frames) {
      if (frame.kind === 'undo') {
        states.push(states[frame.undoToSeq ?? 0]);
        lastWinner = undefined;
      } else {
        const res = plugin.step(states[states.length - 1], frame.actions ?? {});
        states.push(res.nextState as GomokuState);
        lastWinner = res.winner;
      }
    }

    const finalState = states[states.length - 1];
    expect(lastWinner).toBe('red');
    expect(finalState.winningLine?.length).toBe(5);
    // Undone A1 stone must NOT exist on the reconstructed final board!
    expect(finalState.board[14][0]).toBe(0);
    // H8..H12 winning stones MUST all be Red (1)
    for (let r = 3; r <= 7; r += 1) {
      expect(finalState.board[r][7]).toBe(1);
    }

    // Verify stored row in SQLite is gzip-compressed (replay_gzip populated, replay_json blanked, smaller than raw JSON)
    const rawDb = new DatabaseSync(path.join(tmpDir, 'token-park.db'));
    const storedRow = rawDb
      .prepare('SELECT replay_json, length(replay_gzip) AS gz_len FROM match_replays WHERE match_id = ?')
      .get(recorded.id) as { replay_json: string; gz_len: number };
    rawDb.close();
    const rawJsonBytes = Buffer.byteLength(JSON.stringify(replay), 'utf8');
    expect(storedRow.replay_json).toBe('');
    expect(storedRow.gz_len).toBeGreaterThan(0);
    expect(storedRow.gz_len).toBeLessThan(rawJsonBytes);

    spectator.disconnect();
    red.disconnect();
    blue.disconnect();
  }, 30_000);

  it('auto-compresses legacy uncompressed replay rows and round-trips long Werewolf dialogue cleanly', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-gzip-migrate-'));
    try {
      const db1 = new ParkDatabase(dir);
      const longReplay: MatchReplay = {
        version: 1,
        matchId: 'm_werewolf_legacy',
        gameId: 'werewolf',
        gameName: '像素狼人杀',
        initialState: { day: 1, phase: 'day_speech', roles: { red: 'wolf', blue: 'seer' } },
        frames: Array.from({ length: 45 }, (_, i) => ({
          seq: i + 1,
          turn: i + 1,
          kind: i % 3 === 0 ? ('speech' as const) : ('step' as const),
          actors: [
            {
              side: 'red' as const,
              playerName: '1号狼王',
              avatar: 'wolf' as const,
              action: i % 3 === 0 ? 'SAY' : 'SPEAK',
              thought: `第 ${i + 1} 轮隐藏心理活动：分析全场票型与预言家真假金水。`,
              taunt: `第 ${i + 1} 轮公开发言：各位好人请听我逻辑，昨晚平安夜说明女巫大概率开了药！`,
              tokens: 180,
            },
          ],
          timestamp: Date.now() + i * 1000,
        })),
        startedAt: Date.now() - 120_000,
        finishedAt: Date.now(),
      };
      db1.close();

      // Simulate legacy uncompressed row directly in SQLite
      const raw = new DatabaseSync(path.join(dir, 'token-park.db'));
      const rawJson = JSON.stringify(longReplay);
      raw
        .prepare("INSERT INTO match_replays (match_id, game_id, replay_json, replay_gzip, finished_at) VALUES (?, ?, ?, NULL, ?)")
        .run(longReplay.matchId, longReplay.gameId, rawJson, longReplay.finishedAt);
      raw.close();

      // Re-opening ParkDatabase must automatically gzip-compress the legacy row!
      const db2 = new ParkDatabase(dir);
      const loaded = db2.getMatchReplay(longReplay.matchId);
      expect(loaded).not.toBeNull();
      expect(loaded!.frames).toHaveLength(45);
      expect(loaded!.frames[44].actors[0].taunt).toContain('第 45 轮公开发言');
      db2.close();

      const verify = new DatabaseSync(path.join(dir, 'token-park.db'));
      const row = verify
        .prepare('SELECT replay_json, length(replay_gzip) AS gz_len FROM match_replays WHERE match_id = ?')
        .get(longReplay.matchId) as { replay_json: string; gz_len: number };
      verify.close();
      expect(row.replay_json).toBe('');
      expect(row.gz_len).toBeGreaterThan(0);
      expect(row.gz_len).toBeLessThan(Buffer.byteLength(rawJson, 'utf8') * 0.35);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
