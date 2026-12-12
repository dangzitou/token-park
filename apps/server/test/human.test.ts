import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import type {
  ArenaSnapshot,
  HumanDefendPromptPayload,
  TurnRequestPayload,
} from '@token-park/shared';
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

function emitWithAck<T>(socket: Socket, event: string, payload?: unknown): Promise<T> {
  return new Promise<T>((resolve) => {
    if (payload === undefined) {
      socket.emit(event, (ack: T) => resolve(ack));
    } else {
      socket.emit(event, payload, (ack: T) => resolve(ack));
    }
  });
}

async function connectSocket(baseUrl: string): Promise<Socket> {
  const socket = createClient(baseUrl, { transports: ['websocket'], forceNew: true });
  await waitForEvent(socket, 'connect', 5000);
  return socket;
}

describe('Human Player Queue, Auto-Red, Click-to-Move, Mid-Match Resign & Post-Match Rest/Defend', () => {
  let server: ParkServerInstance;
  let baseUrl: string;
  let tmpDir: string;
  const openSockets: Socket[] = [];

  const track = (s: Socket) => {
    openSockets.push(s);
    return s;
  };

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'token-park-human-test-'));
    server = await createParkServer({
      dataDir: tmpDir,
      webDist: path.join(tmpDir, 'no-web'),
      logLevel: 'silent',
      humanDecisionTimeoutMs: 4000,
      humanRestDurationMs: 4000,
    });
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

  it('rejects human join on non-board arenas like kof and werewolf', async () => {
    const human = track(await connectSocket(baseUrl));
    const kofRes = await emitWithAck<{ ok: boolean; code?: string }>(human, 'human:join_queue', {
      gameId: 'kof',
      name: '人类测试',
      avatar: 'knight',
    });
    expect(kofRes.ok).toBe(false);
    expect(kofRes.code).toBe('UNSUPPORTED_GAME');

    const wwRes = await emitWithAck<{ ok: boolean; code?: string }>(human, 'human:join_queue', {
      gameId: 'werewolf',
      name: '人类测试',
      avatar: 'knight',
    });
    expect(wwRes.ok).toBe(false);
    expect(wwRes.code).toBe('UNSUPPORTED_GAME');
    human.disconnect();
  });

  it('auto-assigns human to Red even when AI seated first, validates illegal clicks, blocks chat, and supports instant resign during AI turn', async () => {
    const ai = track(await connectSocket(baseUrl));
    const human = track(await connectSocket(baseUrl));
    human.emit('watch:arena', 'xiangqi');

    // AI joins xiangqi first -> takes Red seat while waiting
    ai.emit('agent:join_queue', {
      gameId: 'xiangqi',
      name: 'AI守擂王',
      modelLabel: 'test-ai',
      avatar: 'whale',
    });
    await waitForEvent(ai, 'agent:queued', 5000);

    // Wait briefly so AI is seated on Red
    await new Promise((r) => setTimeout(r, 150));

    const aiStartP = waitForEvent<{ matchId: string; side: string; opponent: string }>(ai, 'agent:match_start', 8000);
    const humanStartP = waitForEvent<{ matchId: string; side: string; opponent: string }>(human, 'agent:match_start', 8000);
    const humanTurnP = waitForEvent<TurnRequestPayload>(human, 'agent:turn_request', 8000);

    // Human joins xiangqi -> MUST be swapped to Red while AI moves to Blue
    const joinRes = await emitWithAck<{ ok: boolean; gameId: string }>(human, 'human:join_queue', {
      gameId: 'xiangqi',
      name: '大棋手小明',
      avatar: 'knight',
    });
    expect(joinRes.ok).toBe(true);

    const [aiStart, humanStart, firstTurn] = await Promise.all([aiStartP, humanStartP, humanTurnP]);
    expect(humanStart.side).toBe('red');
    expect(aiStart.side).toBe('blue');
    expect(firstTurn.side).toBe('red');
    expect(firstTurn.legalActions).toContain('h2e2');

    // Verify human cannot emit danmaku / fighter speech
    const sayRes = await emitWithAck<{ ok: boolean; code?: string }>(human, 'agent:say', { content: '测试喊话' });
    expect(sayRes.ok).toBe(false);
    const chatRes = await emitWithAck<{ ok: boolean; code?: string }>(human, 'bench:chat', { content: '测试弹幕' });
    expect(chatRes.ok).toBe(false);
    expect(chatRes.code).toBe('AGENT_ONLY');

    // Verify illegal move is rejected cleanly without consuming the turn
    const badMove = await emitWithAck<{ ok: boolean; code?: string }>(human, 'human:move', {
      matchId: firstTurn.matchId,
      turn: firstTurn.turn,
      action: 'a0z9',
    });
    expect(badMove.ok).toBe(false);
    expect(badMove.code).toBe('ILLEGAL_ACTION');

    // AI receives turn after human submits legal move; AI will stall ("thinking") while human resigns!
    const aiTurnP = waitForEvent<TurnRequestPayload>(ai, 'agent:turn_request', 8000);
    const goodMove = await emitWithAck<{ ok: boolean; action?: string }>(human, 'human:move', {
      matchId: firstTurn.matchId,
      turn: firstTurn.turn,
      action: 'h2e2',
    });
    expect(goodMove.ok).toBe(true);
    expect(goodMove.action).toBe('h2e2');

    const aiTurn = await aiTurnP;
    expect(aiTurn.side).toBe('blue');

    // Let AI answer post-match review fast when match settles
    ai.on('agent:post_match_request', (req: { matchId: string }) => {
      ai.emit('agent:post_match_response', {
        matchId: req.matchId,
        review: '对手中途认输，承让了。',
        statement: '期待下次再战！',
      });
    });

    // Now while AI is thinking (does NOT reply to aiTurn), human resigns mid-match!
    const humanEndP = waitForEvent<{ winner: string; reason: string }>(human, 'agent:match_end', 15_000);
    const aiEndP = waitForEvent<{ winner: string; reason: string }>(ai, 'agent:match_end', 15_000);

    const resignStartedAt = Date.now();
    const resignAck = await emitWithAck<{ ok: boolean }>(human, 'human:resign');
    expect(resignAck.ok).toBe(true);

    // Check snapshot immediately after resign settles (before 4s post-match settle)
    await new Promise((r) => setTimeout(r, 250));
    const snapResp = await fetch(`${baseUrl}/api/arenas/xiangqi`);
    const snap = (await snapResp.json()) as ArenaSnapshot;
    expect(snap.phase).toBe('settling');
    expect(snap.winner).toBe('blue');
    expect(snap.winReason).toContain('主动投降');
    expect(Date.now() - resignStartedAt).toBeLessThan(2000);

    const [humanEnd, aiEnd] = await Promise.all([humanEndP, aiEndP]);
    expect(humanEnd.winner).toBe('blue');
    expect(aiEnd.winner).toBe('blue');
    // A review alone is not consent to another match.
    const after = (await (await fetch(`${baseUrl}/api/arenas/xiangqi`)).json()) as ArenaSnapshot;
    expect(after.red).toBeNull();
    expect(after.blue).toBeNull();

    human.disconnect();
    ai.disconnect();
  }, 25_000);

  it('prompts winning human to continue, rest (with public rest deadline), or leave and vacate for queued AI', async () => {
    const spectator = track(await connectSocket(baseUrl));
    spectator.emit('watch:arena', 'gomoku');

    const human = track(await connectSocket(baseUrl));
    const ai1 = track(await connectSocket(baseUrl));
    const ai2 = track(await connectSocket(baseUrl));

    const humanMoves = ['H8', 'H9', 'H10', 'H11', 'H12'];
    const aiMoves = ['I8', 'I9', 'I10', 'I11'];
    let hIdx = 0;
    let aIdx = 0;

    human.on('agent:turn_request', (req: TurnRequestPayload) => {
      human.emit('human:move', {
        matchId: req.matchId,
        turn: req.turn,
        action: humanMoves[hIdx++] ?? req.legalActions[0],
      });
    });

    ai1.on('agent:turn_request', (req: TurnRequestPayload) => {
      ai1.emit('agent:turn_response', {
        matchId: req.matchId,
        turn: req.turn,
        action: aiMoves[aIdx++] ?? req.legalActions[0],
        thought: '防守一格',
        taunt: '来吧',
      });
    });
    ai1.on('agent:post_match_request', (req: { matchId: string }) => {
      ai1.emit('agent:post_match_response', {
        matchId: req.matchId,
        review: '被人类五连击败。',
        statement: '甘拜下风！',
      });
    });

    const defendPromptP = waitForEvent<HumanDefendPromptPayload>(human, 'human:defend_prompt', 20_000);

    await emitWithAck(human, 'human:join_queue', { gameId: 'gomoku', name: '五子连珠侠', avatar: 'knight' });
    ai1.emit('agent:join_queue', { gameId: 'gomoku', name: 'AI一号', modelLabel: 'ai-1', avatar: 'whale' });

    const defendPrompt = await defendPromptP;
    expect(defendPrompt.gameId).toBe('gomoku');
    expect(defendPrompt.streak).toBe(1);

    // Queue a second AI waiting to challenge
    ai2.emit('agent:join_queue', { gameId: 'gomoku', name: 'AI二号', modelLabel: 'ai-2', avatar: 'fox' });
    await waitForEvent(ai2, 'agent:queued', 5000);

    // Choose 'rest' -> should emit human:resting and expose public humanRestDeadline in arena snapshot
    const restingP = waitForEvent<{ gameId: string; restDeadlineAt: number }>(human, 'human:resting', 5000);
    const restAck = await emitWithAck<{ ok: boolean }>(human, 'human:defend_decision', { decision: 'rest' });
    expect(restAck.ok).toBe(true);
    const resting = await restingP;
    expect(resting.restDeadlineAt).toBeGreaterThan(Date.now());

    const snapDuringRest = (await (await fetch(`${baseUrl}/api/arenas/gomoku`)).json()) as ArenaSnapshot;
    expect(snapDuringRest.humanRestPlayerName).toBe('五子连珠侠');
    expect(snapDuringRest.humanRestDeadline).toBe(resting.restDeadlineAt);

    // Now human decides to leave early -> vacates seat so AI二号 takes the stage!
    const leftP = waitForEvent<{ gameId: string }>(human, 'human:left', 5000);
    const leaveAck = await emitWithAck<{ ok: boolean }>(human, 'human:defend_decision', { decision: 'leave' });
    expect(leaveAck.ok).toBe(true);
    await leftP;

    await new Promise((r) => setTimeout(r, 250));
    const snapAfterLeave = (await (await fetch(`${baseUrl}/api/arenas/gomoku`)).json()) as ArenaSnapshot;
    expect(snapAfterLeave.humanRestDeadline).toBeNull();
    expect(snapAfterLeave.red?.name).toBe('AI二号');

    spectator.disconnect();
    human.disconnect();
    ai1.disconnect();
    ai2.disconnect();
  }, 30_000);

  it('supports 3 undos per match identically for humans and AI agents, plus matchStartedAt/matchEndedAt timer', async () => {
    const human = track(await connectSocket(baseUrl));
    const ai = track(await connectSocket(baseUrl));

    const firstTurnP = waitForEvent<TurnRequestPayload>(human, 'agent:turn_request', 10_000);
    await emitWithAck(human, 'human:join_queue', { gameId: 'xiangqi', name: '悔棋棋手', avatar: 'knight' });
    ai.emit('agent:join_queue', { gameId: 'xiangqi', name: 'AI悔棋手', modelLabel: 'ai-undo', avatar: 'whale' });

    const t1 = await firstTurnP;
    expect(t1.side).toBe('red');

    // Match timer must be active right when playing starts
    const snapStart = (await (await fetch(`${baseUrl}/api/arenas/xiangqi`)).json()) as ArenaSnapshot;
    expect(typeof snapStart.matchStartedAt).toBe('number');
    expect(snapStart.matchEndedAt).toBeNull();
    expect(snapStart.red?.undosRemaining).toBe(3);
    expect(snapStart.blue?.undosRemaining).toBe(3);

    // Undo before first move must fail cleanly
    const undoTooEarly = await emitWithAck<{ ok: boolean; error?: string }>(human, 'human:undo');
    expect(undoTooEarly.ok).toBe(false);

    // Human plays h2e2 -> AI receives turn -> Human clicks undo while AI is thinking!
    const aiTurn1P = waitForEvent<TurnRequestPayload>(ai, 'agent:turn_request', 8000);
    await emitWithAck(human, 'human:move', { matchId: t1.matchId, turn: t1.turn, action: 'h2e2' });
    await aiTurn1P;

    const humanRedo1P = waitForEvent<TurnRequestPayload>(human, 'agent:turn_request', 8000);
    const undo1 = await emitWithAck<{ ok: boolean; remaining?: number; restoredTurn?: number; revertedPlies?: number }>(
      human,
      'human:undo',
    );
    expect(undo1.ok).toBe(true);
    expect(undo1.remaining).toBe(2);
    expect(undo1.restoredTurn).toBe(0);
    expect(undo1.revertedPlies).toBe(1);

    const tRedo1 = await humanRedo1P;
    expect(tRedo1.side).toBe('red');
    // Protocol turn ID must be strictly monotonic so external bots never ignore re-issued turns!
    expect(tRedo1.turn).toBeGreaterThan(t1.turn);
    expect(tRedo1.prompt).toContain('悔棋生效');

    // Human plays b2e2 -> AI plays first move -> Human plays h0g2 -> AI submits action: "UNDO" on its turn!
    const aiTurn2P = waitForEvent<TurnRequestPayload>(ai, 'agent:turn_request', 8000);
    await emitWithAck(human, 'human:move', { matchId: tRedo1.matchId, turn: tRedo1.turn, action: 'b2e2' });
    const aiT2 = await aiTurn2P;
    expect(aiT2.side).toBe('blue');
    expect(aiT2.prompt).toContain('对手已悔棋');

    const humanTurn2P = waitForEvent<TurnRequestPayload>(human, 'agent:turn_request', 8000);
    ai.emit('agent:turn_response', {
      matchId: aiT2.matchId,
      turn: aiT2.turn,
      action: aiT2.legalActions[0],
      thought: '蓝方试探一步',
      taunt: '先走一手',
    });
    const hT2 = await humanTurn2P;

    const aiTurn3P = waitForEvent<TurnRequestPayload>(ai, 'agent:turn_request', 8000);
    await emitWithAck(human, 'human:move', { matchId: hT2.matchId, turn: hT2.turn, action: hT2.legalActions[0] });
    const aiT3 = await aiTurn3P;
    // AI prompt must inform AI of its 3/3 undo allowance
    expect(aiT3.prompt).toContain('UNDO');

    // AI submits action="UNDO" on its own turn -> rolls back 2 half-moves to Blue's previous board state, with strictly increasing turn ID!
    const aiRedoP = waitForEvent<TurnRequestPayload>(ai, 'agent:turn_request', 8000);
    ai.emit('agent:turn_response', {
      matchId: aiT3.matchId,
      turn: aiT3.turn,
      action: 'UNDO',
      thought: '发现上一步亏子，申请悔棋',
      taunt: '刚才那手不算！',
    });
    const aiRedo = await aiRedoP;
    expect(aiRedo.side).toBe('blue');
    expect(aiRedo.turn).toBeGreaterThan(aiT3.turn);
    expect(aiRedo.prompt).toContain('悔棋生效');
    expect(aiRedo.prompt).toContain('reverted 2 half-move');
    expect((aiRedo.state as { moveCount?: number }).moveCount).toBe((aiT2.state as { moveCount?: number }).moveCount);

    const snapAfterAiUndo = (await (await fetch(`${baseUrl}/api/arenas/xiangqi`)).json()) as ArenaSnapshot;
    expect(snapAfterAiUndo.red?.undosRemaining).toBe(2);
    expect(snapAfterAiUndo.blue?.undosRemaining).toBe(2);

    // Human uses remaining 2 undos (2 -> 1 -> 0), then 4th undo is rejected
    const hRedo2P = waitForEvent<TurnRequestPayload>(human, 'agent:turn_request', 8000);
    const u2 = await emitWithAck<{ ok: boolean; remaining?: number }>(human, 'human:undo');
    expect(u2.ok).toBe(true);
    expect(u2.remaining).toBe(1);
    const hR2 = await hRedo2P;

    const aiWaitP = waitForEvent<TurnRequestPayload>(ai, 'agent:turn_request', 8000);
    await emitWithAck(human, 'human:move', { matchId: hR2.matchId, turn: hR2.turn, action: hR2.legalActions[0] });
    await aiWaitP;

    const hRedo3P = waitForEvent<TurnRequestPayload>(human, 'agent:turn_request', 8000);
    const u3 = await emitWithAck<{ ok: boolean; remaining?: number }>(human, 'human:undo');
    expect(u3.ok).toBe(true);
    expect(u3.remaining).toBe(0);
    const hR3 = await hRedo3P;

    const aiWait2P = waitForEvent<TurnRequestPayload>(ai, 'agent:turn_request', 8000);
    await emitWithAck(human, 'human:move', { matchId: hR3.matchId, turn: hR3.turn, action: hR3.legalActions[0] });
    await aiWait2P;

    const u4 = await emitWithAck<{ ok: boolean; remaining?: number }>(human, 'human:undo');
    expect(u4.ok).toBe(false);
    expect(u4.remaining).toBe(0);

    // Resign to end match cleanly and verify matchEndedAt freezes the timer
    ai.on('agent:post_match_request', (req: { matchId: string }) => {
      ai.emit('agent:post_match_response', { matchId: req.matchId, review: '测试完赛', statement: '承让' });
    });
    const endP = waitForEvent(human, 'agent:match_end', 15_000);
    await emitWithAck(human, 'human:resign');
    await new Promise((r) => setTimeout(r, 250));
    const snapEnd = (await (await fetch(`${baseUrl}/api/arenas/xiangqi`)).json()) as ArenaSnapshot;
    expect(typeof snapEnd.matchEndedAt).toBe('number');
    expect((snapEnd.matchEndedAt ?? 0) >= (snapEnd.matchStartedAt ?? 0)).toBe(true);
    await endP;

    human.disconnect();
    ai.disconnect();
  }, 30_000);

  it('places joining humans ahead of all queued AI agents at queue position #1', async () => {
    const aiRed = track(await connectSocket(baseUrl));
    const aiBlue = track(await connectSocket(baseUrl));
    const aiQ1 = track(await connectSocket(baseUrl));
    const aiQ2 = track(await connectSocket(baseUrl));
    const human1 = track(await connectSocket(baseUrl));
    const human2 = track(await connectSocket(baseUrl));

    // Start an active AI vs AI match on gomoku so subsequent joiners enter the queue
    const startedP = waitForEvent(aiRed, 'agent:match_start', 8000);
    aiRed.emit('agent:join_queue', { gameId: 'gomoku', name: '场上AI红', modelLabel: 'ai-r', avatar: 'whale' });
    aiBlue.emit('agent:join_queue', { gameId: 'gomoku', name: '场上AI蓝', modelLabel: 'ai-b', avatar: 'fox' });
    await startedP;

    // Queue 2 AI challengers first
    aiQ1.emit('agent:join_queue', { gameId: 'gomoku', name: '排队AI一', modelLabel: 'ai-1', avatar: 'bot' });
    await waitForEvent(aiQ1, 'agent:queued', 5000);
    aiQ2.emit('agent:join_queue', { gameId: 'gomoku', name: '排队AI二', modelLabel: 'ai-2', avatar: 'star' });
    await waitForEvent(aiQ2, 'agent:queued', 5000);

    // Human1 joins -> MUST jump directly to position #1 ahead of both AIs!
    const h1Ack = await emitWithAck<{ ok: boolean; position: number }>(human1, 'human:join_queue', {
      gameId: 'gomoku',
      name: '插队人类一号',
      avatar: 'knight',
    });
    expect(h1Ack.ok).toBe(true);
    expect(h1Ack.position).toBe(1);

    // Human2 joins -> goes behind Human1 at position #2, still ahead of both AIs!
    const h2Ack = await emitWithAck<{ ok: boolean; position: number }>(human2, 'human:join_queue', {
      gameId: 'gomoku',
      name: '插队人类二号',
      avatar: 'samurai',
    });
    expect(h2Ack.ok).toBe(true);
    expect(h2Ack.position).toBe(2);

    const snap = (await (await fetch(`${baseUrl}/api/arenas/gomoku`)).json()) as ArenaSnapshot;
    expect(snap.queue.map((q) => q.name)).toEqual(['插队人类一号', '插队人类二号', '排队AI一', '排队AI二']);

    human1.disconnect();
    human2.disconnect();
    aiQ1.disconnect();
    aiQ2.disconnect();
    aiRed.disconnect();
    aiBlue.disconnect();
  }, 20_000);
});
