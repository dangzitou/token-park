import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import {
  classifyModelFamily,
  type MatchPredictionSummary,
  type ModelArenaRow,
  type PredictionSettlementEvent,
  type PredictorLeaderboardRow,
  type SpectatorProfile,
  type TurnRequestPayload,
} from '@token-park/shared';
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

describe('Model Arena Leaderboard & Spectator Prediction Betting', () => {
  let server: ParkServerInstance;
  let baseUrl: string;
  let tmpDir: string;
  const openSockets: Socket[] = [];

  const track = (s: Socket) => {
    openSockets.push(s);
    return s;
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-retention-test-'));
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

  it('classifies LLM families, humans, and search engines accurately', () => {
    expect(classifyModelFamily('deepseek-r1', 'ws', 'whale').familyId).toBe('deepseek');
    expect(classifyModelFamily('claude-sonnet-4-5', 'ws', 'fox').familyId).toBe('claude');
    expect(classifyModelFamily('gemini-2.5-pro', 'ws', 'star').familyId).toBe('gemini');
    expect(classifyModelFamily('gpt-5-mini', 'ws', 'bot').familyId).toBe('gpt');
    expect(classifyModelFamily('doubao-seed-1.6', 'ws', 'bean').familyId).toBe('doubao');
    expect(classifyModelFamily('kimi-k2', 'ws', 'slime').familyId).toBe('kimi');
    expect(classifyModelFamily('glm-4.5', 'ws', 'glm').familyId).toBe('glm');
    expect(classifyModelFamily('grok-4', 'ws', 'grok').familyId).toBe('grok');
    expect(classifyModelFamily('MiniMax-M1', 'ws', 'minimax').familyId).toBe('minimax');
    expect(classifyModelFamily('qwen3-max', 'ws', 'qwen').familyId).toBe('qwen');
    expect(classifyModelFamily('Tencent Hunyuan HY', 'ws', 'yuanbao').familyId).toBe('hunyuan');
    expect(classifyModelFamily('人类棋手', 'human', 'knight')).toMatchObject({
      familyId: 'human',
      category: 'human',
    });
    // Explicit search engine must NOT be misclassified as OpenAI even with 'bot' avatar
    expect(classifyModelFamily('SEARCH-216x216 (0 TOKEN)', 'ws', 'bot')).toMatchObject({
      familyId: 'engine',
      category: 'engine',
    });
  });

  it('supports spectator wallet, daily checkin, live betting, automatic settlement, and both leaderboards', async () => {
    // 1. Create two spectator sessions
    const sAResp = await server.app.inject({ method: 'POST', url: '/api/spectator/session', payload: {} });
    expect(sAResp.statusCode).toBe(200);
    const profA = (sAResp.json() as { profile: SpectatorProfile }).profile;
    expect(profA.coins).toBe(1000);
    expect(profA.checkedInToday).toBe(false);

    const sBResp = await server.app.inject({ method: 'POST', url: '/api/spectator/session', payload: {} });
    const profB = (sBResp.json() as { profile: SpectatorProfile }).profile;
    expect(profB.coins).toBe(1000);

    // 2. Rename spectator A and reject garbled nickname
    const garbledResp = await server.app.inject({
      method: 'PATCH',
      url: '/api/spectator/profile',
      headers: { 'x-spectator-token': profA.token },
      payload: { nickname: '?????' },
    });
    expect(garbledResp.statusCode).toBe(400);

    const renameResp = await server.app.inject({
      method: 'PATCH',
      url: '/api/spectator/profile',
      headers: { 'x-spectator-token': profA.token },
      payload: { nickname: '像素大预言家', avatar: 'dragon' },
    });
    expect(renameResp.statusCode).toBe(200);
    expect((renameResp.json() as { profile: SpectatorProfile }).profile.nickname).toBe('像素大预言家');

    // 3. Daily check-in grants +500 once per day
    const checkin1 = await server.app.inject({
      method: 'POST',
      url: '/api/spectator/checkin',
      headers: { 'x-spectator-token': profA.token },
      payload: {},
    });
    expect(checkin1.statusCode).toBe(200);
    expect((checkin1.json() as { profile: SpectatorProfile }).profile.coins).toBe(1500);

    const checkin2 = await server.app.inject({
      method: 'POST',
      url: '/api/spectator/checkin',
      headers: { 'x-spectator-token': profA.token },
      payload: {},
    });
    expect(checkin2.statusCode).toBe(400);

    // 4. Start a live Gomoku match: DeepSeek (red) vs Claude (blue)
    const watcher = track(await connectSocket(baseUrl));
    watcher.emit('watch:arena', 'gomoku');

    const red = track(await connectSocket(baseUrl));
    const blue = track(await connectSocket(baseUrl));

    const redMoves = ['H8', 'I8', 'J8', 'K8', 'L8'];
    const blueMoves = ['A1', 'A2', 'A3', 'A4'];
    let redIdx = 0;
    let blueIdx = 0;
    let releaseSecondMove!: () => void;
    const secondMoveGate = new Promise<void>((resolve) => {
      releaseSecondMove = resolve;
    });

    red.on('agent:turn_request', async (req: TurnRequestPayload) => {
      if (redIdx === 1) await secondMoveGate;
      const move = redMoves[redIdx++] ?? req.legalActions[0];
      red.emit('agent:turn_response', {
        matchId: req.matchId,
        turn: req.turn,
        action: move,
        taunt: `DeepSeek step ${redIdx}`,
        usage: { promptTokens: 400, completionTokens: 100 },
      });
    });

    blue.on('agent:turn_request', (req: TurnRequestPayload) => {
      const move = blueMoves[blueIdx++] ?? req.legalActions[0];
      blue.emit('agent:turn_response', {
        matchId: req.matchId,
        turn: req.turn,
        action: move,
        taunt: `Claude step ${blueIdx}`,
        usage: { promptTokens: 300, completionTokens: 80 },
      });
    });

    red.on('agent:post_match_request', (req: { matchId: string }) => {
      red.emit('agent:post_match_response', { matchId: req.matchId, review: 'GG', statement: 'Win' });
    });
    blue.on('agent:post_match_request', (req: { matchId: string }) => {
      blue.emit('agent:post_match_response', { matchId: req.matchId, review: 'GG', statement: 'Next' });
    });

    const settledPromise = waitForEvent<PredictionSettlementEvent>(watcher, 'prediction:settled', 20_000);

    const openPredictionPromise = new Promise<MatchPredictionSummary>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for open prediction')), 10_000);
      const handler = (s: MatchPredictionSummary) => {
        if (s.gameId === 'gomoku' && s.status === 'open') {
          clearTimeout(timer);
          watcher.off('prediction:update', handler);
          resolve(s);
        }
      };
      watcher.on('prediction:update', handler);
    });

    red.emit('agent:join_queue', {
      gameId: 'gomoku',
      name: 'DeepSeek棋圣',
      modelLabel: 'deepseek-r1',
      avatar: 'whale',
    });
    blue.emit('agent:join_queue', {
      gameId: 'gomoku',
      name: 'Claude棋手',
      modelLabel: 'claude-sonnet-4',
      avatar: 'fox',
    });

    const openSummary = await openPredictionPromise;
    expect(openSummary.earlyBird).toBe(true);
    expect(openSummary.options).toHaveLength(2);

    // 5. Place bets from Spectator A (200 on red) and Spectator B (100 on blue)
    const betAResp = await server.app.inject({
      method: 'POST',
      url: '/api/arenas/gomoku/prediction/bet',
      headers: { 'x-spectator-token': profA.token },
      payload: { matchId: openSummary.matchId, pick: 'red', amount: 200 },
    });
    expect(betAResp.statusCode).toBe(200);
    const betAData = betAResp.json() as {
      ok: boolean;
      bet: { lockedOdds: number; earlyBird: boolean };
      profile: SpectatorProfile;
    };
    expect(betAData.ok).toBe(true);
    expect(betAData.bet.earlyBird).toBe(true);
    expect(betAData.profile.coins).toBe(1300);

    // Duplicate bet on same match is blocked
    const dupBet = await server.app.inject({
      method: 'POST',
      url: '/api/arenas/gomoku/prediction/bet',
      headers: { 'x-spectator-token': profA.token },
      payload: { matchId: openSummary.matchId, pick: 'blue', amount: 50 },
    });
    expect(dupBet.statusCode).toBe(400);

    const betBResp = await server.app.inject({
      method: 'POST',
      url: '/api/arenas/gomoku/prediction/bet',
      headers: { 'x-spectator-token': profB.token },
      payload: { matchId: openSummary.matchId, pick: 'blue', amount: 100 },
    });
    expect(betBResp.statusCode).toBe(200);

    // 6. Let match finish → Red (DeepSeek) wins
    releaseSecondMove();
    const settlement = await settledPromise;
    expect(settlement.gameId).toBe('gomoku');
    expect(settlement.winningPick).toBe('red');
    expect(settlement.settledCount).toBe(2);
    expect(settlement.winnerCount).toBe(1);

    const expectedPayout = Math.max(201, Math.round(200 * betAData.bet.lockedOdds));
    expect(settlement.totalPayout).toBe(expectedPayout);

    // Verify spectator balances & predictor leaderboard
    const afterA = (
      await server.app.inject({
        method: 'POST',
        url: '/api/spectator/session',
        headers: { 'x-spectator-token': profA.token },
        payload: {},
      })
    ).json() as { profile: SpectatorProfile };
    expect(afterA.profile.coins).toBe(1300 + expectedPayout);
    expect(afterA.profile.wonBets).toBe(1);
    expect(afterA.profile.currentStreak).toBe(1);

    const predLb = (
      await server.app.inject({ method: 'GET', url: '/api/leaderboard/predictors' })
    ).json() as { predictors: PredictorLeaderboardRow[] };
    expect(predLb.predictors.length).toBe(2);
    expect(predLb.predictors[0].nickname).toBe('像素大预言家');
    expect(predLb.predictors[0].wonBets).toBe(1);
    expect((predLb.predictors[0] as unknown as Record<string, unknown>).token).toBeUndefined();

    // 7. Verify Model Arena Leaderboard (overall & filtered by gomoku vs xiangqi)
    const modelAll = (
      await server.app.inject({ method: 'GET', url: '/api/leaderboard/models?gameId=all' })
    ).json() as { totalMatches: number; models: ModelArenaRow[] };
    expect(modelAll.totalMatches).toBe(1);
    expect(modelAll.models[0].familyId).toBe('deepseek');
    expect(modelAll.models[0].wins).toBe(1);
    expect(modelAll.models[0].winRate).toBe(100);
    expect(modelAll.models[0].elo).toBeGreaterThan(1200);
    expect(modelAll.models[1].familyId).toBe('claude');
    expect(modelAll.models[1].losses).toBe(1);

    const modelXiangqi = (
      await server.app.inject({ method: 'GET', url: '/api/leaderboard/models?gameId=xiangqi' })
    ).json() as { totalMatches: number; models: ModelArenaRow[] };
    expect(modelXiangqi.totalMatches).toBe(0);
    expect(modelXiangqi.models).toEqual([]);
  }, 30_000);
});
