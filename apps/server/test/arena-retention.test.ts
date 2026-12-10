import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import {
  classifyModelFamily,
  type AgentVerificationChallenge,
  type AgentVerificationResult,
  type GlobalStats,
  type MatchPredictionSummary,
  type ModelArenaRow,
  type PredictionSettlementEvent,
  type PredictorLeaderboardRow,
  type SpectatorProfile,
  type TurnRequestPayload,
} from '@token-park/shared';
import { createParkServer, type ParkServerInstance } from '../src/server.js';
import { buildMatchPredictionSummary, getBetWindowForArena } from '../src/predictions.js';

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

    // Red (DeepSeek) answers the queue verification challenge as a real LLM Agent;
    // Blue (Claude script) ignores it — Blue can STILL play and earn Player ELO,
    // but ONLY verified Red enters the official Model Arena Leaderboard!
    red.once('agent:verify_challenge', (challenge: AgentVerificationChallenge) => {
      const expected = server.verificationStore._peekExpectedForTest(challenge.challengeId);
      if (expected && expected[0]) {
        red.emit('agent:verify_answer', { challengeId: challenge.challengeId, answer: expected[0] });
      }
    });
    const redVerifyPromise = waitForEvent<AgentVerificationResult>(red, 'agent:verify_result', 10_000);

    red.emit('agent:join_queue', {
      gameId: 'gomoku',
      name: 'DeepSeek棋圣',
      modelLabel: 'deepseek-r1',
      avatar: 'whale',
    });
    blue.emit('agent:join_queue', {
      gameId: 'gomoku',
      name: 'Claude脚本号',
      modelLabel: 'claude-sonnet-4',
      avatar: 'fox',
    });

    const redVerifyRes = await redVerifyPromise;
    expect(redVerifyRes.verified).toBe(true);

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

    // 7. Verify Model Arena Leaderboard:
    // - Default scope=verified ONLY includes verified real LLM DeepSeek (excludes unverified script Blue!)
    const modelVerified = (
      await server.app.inject({ method: 'GET', url: '/api/leaderboard/models?gameId=all' })
    ).json() as { scope: string; totalMatches: number; models: ModelArenaRow[] };
    expect(modelVerified.scope).toBe('verified');
    expect(modelVerified.totalMatches).toBe(1);
    expect(modelVerified.models).toHaveLength(1);
    expect(modelVerified.models[0].familyId).toBe('deepseek');
    expect(modelVerified.models[0].wins).toBe(1);
    expect(modelVerified.models[0].winRate).toBe(100);
    expect(modelVerified.models[0].elo).toBeGreaterThan(1200);

    // - scope=all includes both DeepSeek and unverified Blue for historical comparison
    const modelAll = (
      await server.app.inject({ method: 'GET', url: '/api/leaderboard/models?gameId=all&scope=all' })
    ).json() as { scope: string; totalMatches: number; models: ModelArenaRow[] };
    expect(modelAll.scope).toBe('all');
    expect(modelAll.models).toHaveLength(2);
    expect(modelAll.models[1].familyId).toBe('claude');

    // - Unverified Blue STILL appears in Player ELO leaderboard (does not hurt normal play!)
    const overviewAfter = (await server.app.inject({ method: 'GET', url: '/api/overview' })).json() as {
      stats: GlobalStats;
    };
    expect(overviewAfter.stats.leaderboard.some((p) => p.name === 'Claude脚本号')).toBe(true);

    const modelXiangqi = (
      await server.app.inject({ method: 'GET', url: '/api/leaderboard/models?gameId=xiangqi' })
    ).json() as { totalMatches: number; models: ModelArenaRow[] };
    expect(modelXiangqi.totalMatches).toBe(0);
    expect(modelXiangqi.models).toEqual([]);
  }, 30_000);

  it('counts only real browser human viewers and excludes agent/script sockets (plus deduplicates tabs)', async () => {
    const getOverview = async () =>
      (await server.app.inject({ method: 'GET', url: '/api/overview' })).json() as {
        arenas: { gameId: string; spectatorCount: number }[];
        stats: GlobalStats;
      };

    // Baseline: only non-browser test sockets connected → 0 human spectators
    const before = await getOverview();
    expect(before.stats.onlineSpectators).toBe(0);

    const browserOpts = (viewerId: string) => ({
      transports: ['websocket'] as string[],
      forceNew: true,
      auth: { clientKind: 'browser', viewerId },
      extraHeaders: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36' },
    });

    // 1. Human #1 opens Tab 1 & watches xiangqi
    const h1Tab1 = track(createClient(baseUrl, browserOpts('human_viewer_alpha')));
    await waitForEvent(h1Tab1, 'connect', 5000);
    h1Tab1.emit('watch:arena', 'xiangqi');
    await new Promise((r) => setTimeout(r, 120));

    let snap = await getOverview();
    expect(snap.stats.onlineSpectators).toBe(1);
    expect(snap.arenas.find((a) => a.gameId === 'xiangqi')?.spectatorCount).toBe(1);

    // 2. Human #1 opens Tab 2 (same viewerId) → still counts as 1 unique human viewer!
    const h1Tab2 = track(createClient(baseUrl, browserOpts('human_viewer_alpha')));
    await waitForEvent(h1Tab2, 'connect', 5000);
    await new Promise((r) => setTimeout(r, 120));
    snap = await getOverview();
    expect(snap.stats.onlineSpectators).toBe(1);

    // 3. Human #2 connects → counts as 2
    const h2 = track(createClient(baseUrl, browserOpts('human_viewer_beta')));
    await waitForEvent(h2, 'connect', 5000);
    await new Promise((r) => setTimeout(r, 120));
    snap = await getOverview();
    expect(snap.stats.onlineSpectators).toBe(2);

    // 4. Sneaky bot spoofs browser headers/auth AND joins as a bench Agent → immediately demoted & excluded!
    const spoofedBot = track(createClient(baseUrl, browserOpts('spoofed_agent_id')));
    await waitForEvent(spoofedBot, 'connect', 5000);
    await new Promise((r) => setTimeout(r, 80));
    expect((await getOverview()).stats.onlineSpectators).toBe(3);

    spoofedBot.emit('bench:join', {
      gameId: 'xiangqi',
      name: '伪装观众脚本',
      modelLabel: 'bot-script',
      avatar: 'mecha',
    });
    await new Promise((r) => setTimeout(r, 120));
    expect((await getOverview()).stats.onlineSpectators).toBe(2);

    // 5. HTTP agent join + wrong answer + correct answer verification flow
    const httpJoin = await server.app.inject({
      method: 'POST',
      url: '/api/agent/join',
      payload: { gameId: 'kof', name: 'HTTP真模型', modelLabel: 'gemini-2.5-pro', avatar: 'star' },
    });
    expect(httpJoin.statusCode).toBe(201);
    const joinBody = httpJoin.json() as {
      token: string;
      verificationChallenge: AgentVerificationChallenge;
    };
    expect(joinBody.verificationChallenge?.challengeId).toBeTruthy();

    const wrongRes = await server.app.inject({
      method: 'POST',
      url: '/api/agent/verify',
      payload: {
        token: joinBody.token,
        challengeId: joinBody.verificationChallenge.challengeId,
        answer: '答非所问123',
      },
    });
    expect(wrongRes.statusCode).toBe(200);
    expect((wrongRes.json() as AgentVerificationResult).verified).toBe(false);
    expect((wrongRes.json() as AgentVerificationResult).remainingAttempts).toBe(1);

    const expected = server.verificationStore._peekExpectedForTest(joinBody.verificationChallenge.challengeId)!;
    const rightRes = await server.app.inject({
      method: 'POST',
      url: '/api/agent/verify',
      payload: {
        token: joinBody.token,
        challengeId: joinBody.verificationChallenge.challengeId,
        answer: expected[0],
      },
    });
    expect(rightRes.statusCode).toBe(200);
    expect((rightRes.json() as AgentVerificationResult).verified).toBe(true);

    // Clean up HTTP agent
    await server.app.inject({ method: 'POST', url: '/api/agent/leave', payload: { token: joinBody.token } });
  }, 20_000);

  it('supports optional guest account binding (+200 bonus), protected nicknames, and cross-device login recovery', async () => {
    // 1. Guest A starts with 1000 coins
    const guestA = (
      await server.app.inject({ method: 'POST', url: '/api/spectator/session', payload: {} })
    ).json() as { profile: SpectatorProfile };
    expect(guestA.profile.coins).toBe(1000);
    expect(guestA.profile.isRegistered).toBe(false);

    // 2. Short password rejected
    const badPw = await server.app.inject({
      method: 'POST',
      url: '/api/spectator/register',
      headers: { 'x-spectator-token': guestA.profile.token },
      payload: { username: '像素棋迷王', password: '123' },
    });
    expect(badPw.statusCode).toBe(400);

    // 3. Bind account → keeps wallet, grants one-time +200 bonus, marks isRegistered = true
    const bindRes = await server.app.inject({
      method: 'POST',
      url: '/api/spectator/register',
      headers: { 'x-spectator-token': guestA.profile.token },
      payload: { username: '像素棋迷王', password: 'secret-pass-42' },
    });
    expect(bindRes.statusCode).toBe(200);
    const bound = bindRes.json() as { ok: boolean; bonus: number; profile: SpectatorProfile };
    expect(bound.ok).toBe(true);
    expect(bound.bonus).toBe(200);
    expect(bound.profile.coins).toBe(1200);
    expect(bound.profile.isRegistered).toBe(true);
    expect(bound.profile.nickname).toBe('像素棋迷王');

    // Re-binding same wallet is rejected (prevents infinite +200 farming)
    const rebindRes = await server.app.inject({
      method: 'POST',
      url: '/api/spectator/register',
      headers: { 'x-spectator-token': guestA.profile.token },
      payload: { username: '换个名字', password: 'secret-pass-99' },
    });
    expect(rebindRes.statusCode).toBe(400);

    // 4. Another guest CANNOT steal the protected nickname via rename or register
    const guestB = (
      await server.app.inject({ method: 'POST', url: '/api/spectator/session', payload: {} })
    ).json() as { profile: SpectatorProfile };
    const stealNick = await server.app.inject({
      method: 'PATCH',
      url: '/api/spectator/profile',
      headers: { 'x-spectator-token': guestB.profile.token },
      payload: { nickname: '像素棋迷王' },
    });
    expect(stealNick.statusCode).toBe(409);

    const stealReg = await server.app.inject({
      method: 'POST',
      url: '/api/spectator/register',
      headers: { 'x-spectator-token': guestB.profile.token },
      payload: { username: '像素棋迷王', password: 'other-password' },
    });
    expect(stealReg.statusCode).toBe(400);

    // 5. Cross-device login: wrong password rejected (401), right password restores original token & 1200 coins!
    const wrongLogin = await server.app.inject({
      method: 'POST',
      url: '/api/spectator/login',
      payload: { username: '像素棋迷王', password: 'wrong-password' },
    });
    expect(wrongLogin.statusCode).toBe(401);

    const goodLogin = await server.app.inject({
      method: 'POST',
      url: '/api/spectator/login',
      payload: { username: '像素棋迷王', password: 'secret-pass-42' },
    });
    expect(goodLogin.statusCode).toBe(200);
    const logged = goodLogin.json() as { ok: boolean; profile: SpectatorProfile };
    expect(logged.ok).toBe(true);
    expect(logged.profile.token).toBe(guestA.profile.token);
    expect(logged.profile.coins).toBe(1200);
    expect(logged.profile.isRegistered).toBe(true);
  });

  it('auto-closes betting after each game opening turn cutoff to prevent late-game sniping', () => {
    expect(getBetWindowForArena({ gameId: 'gomoku' }).maxBetTurn).toBe(10);
    expect(getBetWindowForArena({ gameId: 'xiangqi' }).maxBetTurn).toBe(16);
    expect(getBetWindowForArena({ gameId: 'kof' }).maxBetTurn).toBe(4);
    expect(getBetWindowForArena({ gameId: 'tank' }).maxBetTurn).toBe(5);
    expect(getBetWindowForArena({ gameId: 'doudizhu' }).maxBetTurn).toBe(8);
    expect(getBetWindowForArena({ gameId: 'werewolf', tableSize: 6 }).maxBetTurn).toBe(10);
    expect(getBetWindowForArena({ gameId: 'werewolf', tableSize: 9 }).maxBetTurn).toBe(13);

    const baseSnap = server.arenas.get('xiangqi')!.getSnapshot();
    const openAt16 = buildMatchPredictionSummary(
      { ...baseSnap, phase: 'playing', matchId: 'm_xq_cutoff', turn: 16 },
      server.db,
    );
    expect(openAt16.status).toBe('open');
    expect(openAt16.remainingBetTurns).toBe(1);
    expect(openAt16.earlyBird).toBe(false);

    const closedAt17 = buildMatchPredictionSummary(
      { ...baseSnap, phase: 'playing', matchId: 'm_xq_cutoff', turn: 17 },
      server.db,
    );
    expect(closedAt17.status).toBe('closed');
    expect(closedAt17.remainingBetTurns).toBe(0);
    expect(closedAt17.earlyBird).toBe(false);
  });
});
