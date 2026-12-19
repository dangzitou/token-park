import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import type { ArenaSnapshot, TurnRequestPayload } from '@token-park/shared';
import { mahjongPlugin, type MahjongState } from '@token-park/games';
import { ParkDatabase } from '../src/db.js';
import { resolvePredictionOutcome } from '../src/predictions.js';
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

describe('Mahjong Full-Stack 4-Player & Regional Rules E2E Integration', () => {
  let server: ParkServerInstance;
  let baseUrl: string;
  let tmpDir: string;
  const openSockets: Socket[] = [];

  const track = (s: Socket) => {
    openSockets.push(s);
    return s;
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-mj-test-'));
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

  it('switches regional rules via POST /api/arenas/mahjong/rules and runs 4-player WS match with strict hand isolation', async () => {
    // 1. Switch to Hangzhou first, then Sichuan while waiting
    const hzRes = await fetch(`${baseUrl}/api/arenas/mahjong/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ region: 'hangzhou' }),
    });
    expect(hzRes.status).toBe(200);
    const hzBody = (await hzRes.json()) as { ok: boolean; applied: string; gameConfig: { region: string; baibanWildcard: boolean } };
    expect(hzBody.ok).toBe(true);
    expect(hzBody.applied).toBe('immediate');
    expect(hzBody.gameConfig.region).toBe('hangzhou');
    expect(hzBody.gameConfig.baibanWildcard).toBe(true);

    const scRes = await fetch(`${baseUrl}/api/arenas/mahjong/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ region: 'sichuan' }),
    });
    expect(scRes.status).toBe(200);
    const scBody = (await scRes.json()) as { ok: boolean; applied: string; gameConfig: { region: string; dingQue: boolean } };
    expect(scBody.ok).toBe(true);
    expect(scBody.applied).toBe('immediate');
    expect(scBody.gameConfig.region).toBe('sichuan');
    expect(scBody.gameConfig.dingQue).toBe(true);

    const arenaRes = await fetch(`${baseUrl}/api/arenas/mahjong`);
    const arenaSnap = (await arenaRes.json()) as ArenaSnapshot;
    const initBoard = arenaSnap.boardState as MahjongState;
    expect(initBoard.rules.region).toBe('sichuan');
    expect(initBoard.phase).toBe('dingque');

    // 2. Connect spectator to observe live arena snapshots (dingque -> playing)
    const spectator = track(await connectSocket(baseUrl));
    spectator.emit('watch:arena', 'mahjong');

    let playingReached = false;
    const playingPromise = new Promise<ArenaSnapshot>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for mahjong turn >= 6')), 25_000);
      spectator.on('arena:snapshot', (snap: ArenaSnapshot) => {
        if (snap.gameId !== 'mahjong' || playingReached) return;
        const st = snap.boardState as MahjongState;
        if (snap.phase === 'playing' && st.phase === 'playing' && st.turn >= 6) {
          playingReached = true;
          clearTimeout(timer);
          resolve(snap);
        }
      });
    });

    // 3. Connect 4 WS agents
    let turnRequestsSeen = 0;
    const leakedHands: string[] = [];
    await Promise.all(
      ['EastBot', 'SouthBot', 'WestBot', 'NorthBot'].map(async (name, i) => {
        const socket = track(await connectSocket(baseUrl));
        socket.on('agent:turn_request', (req: TurnRequestPayload) => {
          if (req.gameId !== 'mahjong') return;
          const st = req.state as MahjongState;
          if (st.wall.length > 0) {
            leakedHands.push(`Turn ${req.turn} side=${req.side} saw wall`);
          }
          for (const s of st.activeSides) {
            if (s !== req.side && (st.hands[s]?.length ?? 0) > 0) {
              leakedHands.push(`Turn ${req.turn} side=${req.side} saw ${s}'s hand`);
            }
          }
          turnRequestsSeen += 1;
          const decision = mahjongPlugin.chooseDemoAction(st, req.side);
          socket.emit('agent:turn_response', {
            matchId: req.matchId,
            turn: req.turn,
            action: decision.action,
            thought: decision.thought,
            taunt: decision.taunt,
            usage: { promptTokens: 100, completionTokens: 20 },
          });
        });

        socket.emit('agent:join_queue', {
          gameId: 'mahjong',
          name,
          modelLabel: `MJ-Bot-${i + 1}`,
          avatar: 'bot',
        });
      }),
    );

    const snap = await playingPromise;
    const finalBoard = snap.boardState as MahjongState;
    expect(leakedHands).toEqual([]);
    expect(turnRequestsSeen).toBeGreaterThanOrEqual(6);
    expect(finalBoard.rules.region).toBe('sichuan');
    for (const s of finalBoard.activeSides) {
      expect(finalBoard.missingSuit[s]).toBeTruthy();
    }
  }, 35_000);

  it('settles Mahjong Blood Battle predictions for every winning side in winnerSides', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-mj-pred-'));
    const db = new ParkDatabase(tmp);
    try {
      const sA = db.ensureSpectator(undefined, 'BetRed');
      const sB = db.ensureSpectator(undefined, 'BetBlue');
      const sC = db.ensureSpectator(undefined, 'BetGreen');
      db.placePredictionBet({
        token: sA.token,
        matchId: 'mj_blood_1',
        gameId: 'mahjong',
        gameName: '像素麻将',
        pick: 'red',
        pickLabel: 'East',
        amount: 100,
        lockedOdds: 2.0,
        earlyBird: false,
      });
      db.placePredictionBet({
        token: sB.token,
        matchId: 'mj_blood_1',
        gameId: 'mahjong',
        gameName: '像素麻将',
        pick: 'blue',
        pickLabel: 'South',
        amount: 100,
        lockedOdds: 2.0,
        earlyBird: false,
      });
      db.placePredictionBet({
        token: sC.token,
        matchId: 'mj_blood_1',
        gameId: 'mahjong',
        gameName: '像素麻将',
        pick: 'green',
        pickLabel: 'West',
        amount: 100,
        lockedOdds: 2.0,
        earlyBird: false,
      });

      const snap = {
        gameId: 'mahjong',
        winner: 'red',
        winnerSides: ['red', 'blue'],
        slots: {
          red: { side: 'red', name: 'East', modelLabel: 'm1', avatar: 'bot' },
          blue: { side: 'blue', name: 'South', modelLabel: 'm2', avatar: 'fox' },
          green: { side: 'green', name: 'West', modelLabel: 'm3', avatar: 'star' },
          yellow: { side: 'yellow', name: 'North', modelLabel: 'm4', avatar: 'whale' },
        },
      } as unknown as ArenaSnapshot;

      const outcome = resolvePredictionOutcome(snap);
      expect(outcome.winningPicks).toEqual(['red', 'blue']);
      const settled = db.settleMatchPredictions('mahjong', 'mj_blood_1', outcome.winningPicks!, outcome.winningLabel);
      expect(settled?.winnerCount).toBe(2);
      expect(db.getSpectatorProfile(sA.token)?.wonBets).toBe(1);
      expect(db.getSpectatorProfile(sB.token)?.wonBets).toBe(1);
      expect(db.getSpectatorProfile(sC.token)?.lostBets).toBe(1);
    } finally {
      db.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
