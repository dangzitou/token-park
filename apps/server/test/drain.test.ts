import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import type { ArenaSnapshot, MatchRecord, TurnRequestPayload } from '@token-park/shared';
import { createParkServer, type ParkServerInstance } from '../src/server.js';

function waitForEvent<T>(socket: Socket, event: string, timeoutMs = 20_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for "${event}"`));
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

describe('Graceful Drain Mode (Zero-Disruption Deploy)', () => {
  let server: ParkServerInstance;
  let baseUrl: string;
  let tmpDir: string;
  const openSockets: Socket[] = [];

  const track = (s: Socket) => {
    openSockets.push(s);
    return s;
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-drain-test-'));
    server = await createParkServer({
      dataDir: tmpDir,
      webDist: path.join(tmpDir, 'no-web'),
      logLevel: 'silent',
    });
    await server.app.listen({ port: 0, host: '127.0.0.1' });
    const addr = server.app.server.address();
    if (!addr || typeof addr === 'string') throw new Error('Failed to bind port');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    for (const s of openSockets) {
      if (s.connected) s.disconnect();
    }
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('lets active matches finish naturally while blocking new starts until drain is cleared', async () => {
    const h0 = (await server.app.inject({ method: 'GET', url: '/api/health' })).json() as {
      ok: boolean;
      draining: boolean;
      activeMatches: number;
      busyArenas: string[];
    };
    expect(h0.ok).toBe(true);
    expect(h0.draining).toBe(false);
    expect(h0.activeMatches).toBe(0);
    expect(h0.busyArenas).toEqual([]);

    const spectator = track(await connectSocket(baseUrl));
    spectator.emit('watch:arena', 'gomoku');

    const red = track(await connectSocket(baseUrl));
    const blue = track(await connectSocket(baseUrl));
    const challenger = track(await connectSocket(baseUrl));
    const second = track(await connectSocket(baseUrl));

    const redMoves = ['H8', 'I8', 'J8', 'K8', 'L8'];
    const blueMoves = ['H9', 'I9', 'J9', 'K9'];
    let rIdx = 0;
    let bIdx = 0;

    let enteredDrain = false;
    red.on('agent:turn_request', (req: TurnRequestPayload) => {
      // Trigger graceful drain right in the middle of the match (Turn 3)
      if (rIdx === 1 && !enteredDrain) {
        enteredDrain = true;
        server.setDraining(true);
      }
      const action = redMoves[rIdx++] ?? req.legalActions[0];
      red.emit('agent:turn_response', {
        matchId: req.matchId,
        turn: req.turn,
        action,
        thought: '推进五连',
        taunt: '继续！',
      });
    });

    blue.on('agent:turn_request', (req: TurnRequestPayload) => {
      const action = blueMoves[bIdx++] ?? req.legalActions[0];
      blue.emit('agent:turn_response', {
        matchId: req.matchId,
        turn: req.turn,
        action,
        thought: '应招',
        taunt: '接招！',
      });
    });

    for (const sock of [red, blue]) {
      sock.on('agent:post_match_request', (req: { matchId: string }) => {
        sock.emit('agent:post_match_response', {
          matchId: req.matchId,
          review: '排水测试赛后复盘。',
          statement: '等待平滑更新！',
        });
      });
    }

    const recordedP = waitForEvent<MatchRecord>(spectator, 'match:recorded', 25_000);
    red.emit('agent:join_queue', { gameId: 'gomoku', name: 'DrainRed', modelLabel: 'm1', avatar: 'whale' });
    blue.emit('agent:join_queue', { gameId: 'gomoku', name: 'DrainBlue', modelLabel: 'm2', avatar: 'fox' });
    challenger.emit('agent:join_queue', { gameId: 'gomoku', name: 'DrainWaiter', modelLabel: 'm3', avatar: 'star' });

    second.emit('agent:join_queue', { gameId: 'gomoku', name: 'NextWaiter', modelLabel: 'm4', avatar: 'fox' });
    const recorded = await recordedP;
    expect(recorded.gameId).toBe('gomoku');
    expect(recorded.winnerSide).toBe('red');
    expect(enteredDrain).toBe(true);

    // Wait for settle to complete; arena must enter waiting and NOT start a new match with the two queued challengers!
    let healthAfterDrain = { draining: true, activeMatches: 1, busyArenas: ['gomoku'] as string[] };
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      healthAfterDrain = (await server.app.inject({ method: 'GET', url: '/api/health' })).json() as typeof healthAfterDrain;
      if (healthAfterDrain.activeMatches === 0) break;
    }
    expect(healthAfterDrain.draining).toBe(true);
    expect(healthAfterDrain.activeMatches).toBe(0);
    expect(healthAfterDrain.busyArenas).toEqual([]);

    const snapDraining = (await server.app.inject({ method: 'GET', url: '/api/arenas/gomoku' })).json() as ArenaSnapshot;
    expect(snapDraining.phase).toBe('waiting');
    expect(snapDraining.draining).toBe(true);

    expect(snapDraining.red?.name).toBe('DrainWaiter');
    expect(snapDraining.blue?.name).toBe('NextWaiter');

    // Confirm cancelling drain immediately resumes match starting!
    const nextTurnP = waitForEvent<TurnRequestPayload>(challenger, 'agent:turn_request', 8000);
    server.setDraining(false);
    const nextTurn = await nextTurnP;
    expect(nextTurn.gameId).toBe('gomoku');
  }, 45_000);
});
