import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { Server as SocketIOServer } from 'socket.io';
import { GAME_PLUGINS } from '@token-park/games';
import {
  AVATAR_IDS,
  GARBLED_TEXT_ERROR,
  isGarbledText,
  resolveAvatarId,
  sanitizePublicText,
  type ArenaSnapshot,
  type ArenaTimeControl,
  type AvatarId,
  type BenchChatPayload,
  type BenchContextPayload,
  type BenchJoinedEvent,
  type BenchSeat,
  type ByokBenchJoinPayload,
  type ByokJoinPayload,
  type DanmakuMessage,
  type FighterSayPayload,
  type FighterSpeechEvent,
  type GlobalStats,
  type HumanJoinPayload,
  type MatchRecord,
  type MatchReflection,
  type MatchReflectionEvent,
  type PostMatchResponsePayload,
  type TurnResponsePayload,
  type WsAgentJoinPayload,
  type WsBenchJoinPayload,
} from '@token-park/shared';
import { ParkDatabase } from './db.js';
import { assertExternalHostSafe, ByokDriver, HttpPollAgentDriver, WsAgentDriver } from './drivers.js';
import { ArenaRoom, type PendingPostMatchSlot } from './arena.js';
import { BenchSocketRateLimiter } from './bench.js';
import { registerMcpRoutes } from './mcp.js';
import { buildMatchPredictionSummary, getBetWindowForArena, resolvePredictionOutcome } from './predictions.js';
import { AgentVerificationStore } from './verify.js';

export interface CreateParkServerOptions {
  dataDir?: string;
  webDist?: string;
  logLevel?: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  humanDecisionTimeoutMs?: number;
  humanRestDurationMs?: number;
  scaleGatherMs?: number;
}

export interface ParkServerInstance {
  app: FastifyInstance;
  io: SocketIOServer;
  arenas: Map<string, ArenaRoom>;
  db: ParkDatabase;
  verificationStore: AgentVerificationStore;
  setDraining: (flag: boolean) => void;
  isDraining: () => boolean;
  close: () => Promise<void>;
}

export async function createParkServer(options: CreateParkServerOptions = {}): Promise<ParkServerInstance> {
  const dataDir = options.dataDir ?? process.env.DATA_DIR ?? path.resolve(process.cwd(), 'data');
  const webDist = options.webDist ?? process.env.WEB_DIST ?? path.resolve(process.cwd(), 'apps/web/dist');

  const app = Fastify({ logger: { level: options.logLevel ?? 'warn' }, bodyLimit: 128 * 1024 });
  const isProd = process.env.NODE_ENV === 'production';
  const configuredOrigins = new Set(
    (process.env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const adminToken = (process.env.ARENA_ADMIN_TOKEN ?? '').trim();

  function isOriginAllowed(origin: string | undefined, hostHeader?: string | string[]): boolean {
    if (!origin) return true;
    if (!isProd) return true;
    if (configuredOrigins.has(origin)) return true;
    const host = Array.isArray(hostHeader) ? hostHeader[0] : hostHeader;
    if (host) {
      try {
        if (new URL(origin).host === host) return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  function hasValidAdminToken(req: { headers: Record<string, unknown> }): boolean {
    if (!adminToken) return true;
    const authHdr = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearer = authHdr.toLowerCase().startsWith('bearer ') ? authHdr.slice(7).trim() : '';
    const xAdmin = typeof req.headers['x-admin-token'] === 'string' ? req.headers['x-admin-token'].trim() : '';
    const provided = bearer || xAdmin;
    if (!provided) return false;
    const a = Buffer.from(adminToken, 'utf8');
    const b = Buffer.from(provided, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  await app.register(cors, {
    hook: 'onRequest',
    delegator: (req, cb) => {
      cb(null, {
        origin: (origin, ocb) => ocb(null, isOriginAllowed(origin, req.headers.host)),
      });
    },
  });

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'SAMEORIGIN');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' ws: wss: https:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'",
    );
    if (req.headers['x-forwarded-proto'] === 'https') {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });

  const db = new ParkDatabase(dataDir);
  const io = new SocketIOServer(app.server, {
    cors: {
      origin: (origin, cb) => cb(null, isOriginAllowed(origin)),
    },
    allowRequest: (req, cb) => {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      cb(null, isOriginAllowed(origin, req.headers.host));
    },
    maxHttpBufferSize: 128 * 1024,
    pingInterval: 25000,
    pingTimeout: 60000,
  });

  const arenas = new Map<string, ArenaRoom>();
  const benchRateLimiter = new BenchSocketRateLimiter();
  const verificationStore = new AgentVerificationStore();
  const socketDrivers = new Map<string, { gameId: string; driver: WsAgentDriver }>();
  const httpAgents = new Map<string, { gameId: string; driver: HttpPollAgentDriver }>();
  const socketBenchGame = new Map<string, string>();
  const pendingPostMatch = new Map<string, PendingPostMatchSlot>();
  const humanViewers = new Map<string, { viewerKey: string; activeArena: string | null }>();
  const nonHumanAgentSockets = new Set<string>();
  let lastBroadcastViewerCount = -1;
  let viewerStatsTimer: NodeJS.Timeout | null = null;

  function isHumanBrowserHandshake(socket: { handshake: { auth?: Record<string, unknown>; headers?: Record<string, unknown> } }): boolean {
    const auth = (socket.handshake.auth ?? {}) as Record<string, unknown>;
    if (auth.clientKind !== 'browser') return false;
    const ua = String(socket.handshake.headers?.['user-agent'] ?? '');
    if (!ua || !/Mozilla\/|AppleWebKit\/|Chrome\/|Safari\/|Firefox\/|Edg\//i.test(ua)) return false;
    if (/node-XMLHttpRequest|python-requests|python-socketio|aiohttp|curl\/|wget\/|go-http-client|axios|undici/i.test(ua)) {
      return false;
    }
    return true;
  }

  function getOnlineHumanViewerCount(): number {
    const uniqueKeys = new Set<string>();
    for (const [sid, viewer] of humanViewers.entries()) {
      if (nonHumanAgentSockets.has(sid)) continue;
      uniqueKeys.add(viewer.viewerKey);
    }
    return uniqueKeys.size;
  }

  function getArenaHumanViewerCount(gameId: string): number {
    const uniqueKeys = new Set<string>();
    for (const [sid, viewer] of humanViewers.entries()) {
      if (nonHumanAgentSockets.has(sid)) continue;
      if (viewer.activeArena === gameId) {
        uniqueKeys.add(viewer.viewerKey);
      }
    }
    return uniqueKeys.size;
  }

  function scheduleViewerStatsBroadcast(): void {
    const current = getOnlineHumanViewerCount();
    if (current === lastBroadcastViewerCount) return;
    if (viewerStatsTimer) return;
    viewerStatsTimer = setTimeout(() => {
      viewerStatsTimer = null;
      const latest = getOnlineHumanViewerCount();
      if (latest !== lastBroadcastViewerCount) {
        lastBroadcastViewerCount = latest;
        broadcastGlobalStats();
      }
    }, 350);
    viewerStatsTimer.unref?.();
  }

  function demoteFromHumanViewer(socketId: string): void {
    nonHumanAgentSockets.add(socketId);
    if (humanViewers.delete(socketId)) {
      refreshSpectatorCounts();
      scheduleViewerStatsBroadcast();
    }
  }

  function vacateAllBenches(socketId: string): void {
    for (const room of arenas.values()) {
      room.bench.leaveBySocketId(socketId);
    }
  }

  const httpAgentSweep = setInterval(() => {
    for (const [token, entry] of httpAgents.entries()) {
      if (!entry.driver.isConnected()) {
        const arena = arenas.get(entry.gameId);
        arena?.removeByDriverId(entry.driver.id);
        verificationStore.clearDriver(entry.driver.id);
        vacateAllBenches(token);
        benchRateLimiter.delete(token);
        entry.driver.dispose();
        httpAgents.delete(token);
      }
    }
    benchRateLimiter.prune();
  }, 30_000);
  httpAgentSweep.unref?.();

  function pruneExpiredPostMatch(): void {
    const now = Date.now();
    for (const [key, slot] of pendingPostMatch.entries()) {
      if (slot.expiresAt <= now) pendingPostMatch.delete(key);
    }
  }

  function getGlobalStats(): GlobalStats {
    const totals = db.getTotals();
    const onlineHumanViewers = getOnlineHumanViewerCount();
    lastBroadcastViewerCount = onlineHumanViewers;
    return {
      totalTokens: totals.totalTokens,
      totalMatches: totals.totalMatches,
      onlineSpectators: onlineHumanViewers,
      heatmap: db.getHeatmap(84),
      leaderboard: db.getLeaderboard(20),
      modelLeaderboard: db.getModelLeaderboard({ gameId: 'all', scope: 'verified' }).models,
      predictorLeaderboard: db.getPredictorLeaderboard(20),
      recentFeed: db.getRecentFeed(10),
    };
  }

  function broadcastGlobalStats(): void {
    io.emit('stats:update', getGlobalStats());
  }

  const lastPredictionKeyByGame = new Map<string, string>();

  function broadcastPredictionSummary(snapshot: ArenaSnapshot, force = false): void {
    const board = (snapshot.boardState ?? {}) as { landlord?: string | null };
    const { maxBetTurn } = getBetWindowForArena(snapshot);
    const turnBucket =
      snapshot.phase === 'playing'
        ? snapshot.turn <= maxBetTurn
          ? `open:${snapshot.turn}`
          : 'closed'
        : snapshot.phase;
    const key = `${snapshot.matchId}|${snapshot.phase}|${turnBucket}|${board.landlord ?? ''}`;
    const prevKey = lastPredictionKeyByGame.get(snapshot.gameId);
    if (!force && prevKey === key) return;
    lastPredictionKeyByGame.set(snapshot.gameId, key);

    // Refund any orphaned pending bets from an aborted previous match on this arena
    if (snapshot.phase === 'waiting' || snapshot.phase === 'matching') {
      db.refundStalePredictions(snapshot.gameId);
    } else if (snapshot.phase === 'playing' && snapshot.matchId) {
      db.refundStalePredictions(snapshot.gameId, snapshot.matchId);
    }

    const summary = buildMatchPredictionSummary(snapshot, db);
    const fighterSids = arenas.get(snapshot.gameId)?.getIsolatedAiFighterSocketIds() ?? [];
    const target = io.to(`arena:${snapshot.gameId}`).to('lobby');
    if (fighterSids.length > 0) {
      target.except(fighterSids).emit('prediction:update', summary);
    } else {
      target.emit('prediction:update', summary);
    }
  }

  for (const plugin of GAME_PLUGINS) {
    const getIsolatedSids = () => arenas.get(plugin.id)?.getIsolatedAiFighterSocketIds() ?? [];
    const room = new ArenaRoom(
      plugin,
      db,
      {
        onUpdate: (snapshot: ArenaSnapshot) => {
          const fighterSids = getIsolatedSids();
          if (fighterSids.length > 0) {
            io.to(`arena:${plugin.id}`).except(fighterSids).emit('arena:snapshot', snapshot);
            io.to('lobby').except(fighterSids).emit('lobby:arena_update', snapshot);
          } else {
            io.to(`arena:${plugin.id}`).emit('arena:snapshot', snapshot);
            io.to('lobby').emit('lobby:arena_update', snapshot);
          }
          broadcastPredictionSummary(snapshot);
        },
        onMatchComplete: () => {
          broadcastGlobalStats();
        },
        onBenchMessage: (msg: DanmakuMessage) => {
          const fighterSids = getIsolatedSids();
          const target = io.to(`arena:${msg.gameId}`).to('lobby').to(`bench:${msg.gameId}`);
          if (fighterSids.length > 0) {
            target.except(fighterSids).emit('bench:message', msg);
          } else {
            target.emit('bench:message', msg);
          }
        },
        onBenchSeats: (gameId: string, seats: BenchSeat[]) => {
          const fighterSids = getIsolatedSids();
          const target = io.to(`arena:${gameId}`).to('lobby').to(`bench:${gameId}`);
          if (fighterSids.length > 0) {
            target.except(fighterSids).emit('bench:seats', { gameId, seats });
          } else {
            target.emit('bench:seats', { gameId, seats });
          }
        },
        onBenchContext: (ctx: BenchContextPayload) => {
          const fighterSids = getIsolatedSids();
          if (fighterSids.length > 0) {
            io.to(`bench:${ctx.gameId}`).except(fighterSids).emit('bench:context', ctx);
          } else {
            io.to(`bench:${ctx.gameId}`).emit('bench:context', ctx);
          }
        },
        onFightersActive: (_gameId: string, fighterIds: string[]) => {
          let leftAnyArenaRoom = false;
          for (const fid of fighterIds) {
            socketBenchGame.delete(fid);
            vacateAllBenches(fid);
            const sock = io.sockets.sockets.get(fid);
            if (sock) {
              for (const r of [...sock.rooms]) {
                if (r.startsWith('bench:') || r.startsWith('arena:')) {
                  sock.leave(r);
                  if (r.startsWith('arena:')) leftAnyArenaRoom = true;
                }
              }
              sock.leave('lobby');
            }
          }
          if (leftAnyArenaRoom) {
            refreshSpectatorCounts();
          }
        },
        onFighterSpeech: (_gameId: string, speech: FighterSpeechEvent, fighterIds: string[]) => {
          for (const fid of fighterIds) {
            const sock = io.sockets.sockets.get(fid);
            if (sock) {
              sock.emit('agent:fighter_speech', speech);
            }
          }
        },
        onMatchRecorded: (record: MatchRecord) => {
          io.emit('match:recorded', record);
          const currentRoom = arenas.get(record.gameId);
          if (currentRoom) {
            const snap = currentRoom.getSnapshot();
            const outcome = resolvePredictionOutcome(snap, record);
            const settlement = db.settleMatchPredictions(
              record.gameId,
              record.id,
              outcome.winningPicks ?? outcome.winningPick,
              outcome.winningLabel,
            );
            broadcastPredictionSummary(snap, true);
            if (settlement) {
              io.to(`arena:${record.gameId}`).to('lobby').emit('prediction:settled', settlement);
            }
          }
        },
        onMatchReflection: (evt: MatchReflectionEvent) => {
          io.emit('match:reflection', evt);
        },
        onRegisterPendingPostMatch: (slot: PendingPostMatchSlot) => {
          pruneExpiredPostMatch();
          pendingPostMatch.set(`${slot.socketId}:${slot.matchId}`, slot);
        },
        onConsumePendingPostMatch: (socketId: string, matchId: string) => {
          pendingPostMatch.delete(`${socketId}:${matchId}`);
        },
      },
      {
        humanDecisionTimeoutMs: options.humanDecisionTimeoutMs,
        humanRestDurationMs: options.humanRestDurationMs,
        scaleGatherMs: options.scaleGatherMs,
        benchRateLimiter,
      },
    );
    arenas.set(plugin.id, room);
    room.start();
  }

  function refreshSpectatorCounts(): void {
    for (const [gameId, room] of arenas.entries()) {
      room.setSpectatorCount(getArenaHumanViewerCount(gameId));
    }
  }

  function detachSocketBench(socketId: string): void {
    const prevGameId = socketBenchGame.get(socketId);
    if (!prevGameId) return;
    socketBenchGame.delete(socketId);
    arenas.get(prevGameId)?.bench.leaveBySocketId(socketId);
  }

  io.on('connection', (socket) => {
    if (isHumanBrowserHandshake(socket)) {
      const rawViewerId = (socket.handshake.auth as Record<string, unknown> | undefined)?.viewerId;
      const viewerKey =
        typeof rawViewerId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(rawViewerId.trim())
          ? rawViewerId.trim()
          : socket.id;
      humanViewers.set(socket.id, { viewerKey, activeArena: null });
      scheduleViewerStatsBroadcast();
    }

    socket.join('lobby');
    socket.emit('overview:init', {
      arenas: Array.from(arenas.values()).map((a) => a.getSnapshot()),
      stats: getGlobalStats(),
    });

    socket.on('werewolf:set_size', (size: unknown, ack: unknown) => {
      if (typeof ack !== 'function') return;
      const viewer = humanViewers.get(socket.id);
      const arena = arenas.get('werewolf');
      if (!arena || viewer?.activeArena !== 'werewolf') return ack('请先进入狼人杀擂台');
      const socketIp = getClientIp({
        headers: (socket.handshake.headers ?? {}) as Record<string, unknown>,
        ip: socket.handshake.address,
        socket: { remoteAddress: socket.handshake.address },
      });
      if (!allowIpAction('ww_set_size', socketIp, 12, 60 * 1000, !isProd)) {
        return ack('操作过于频繁，请稍后再试');
      }
      ack(arena.setTableSize(viewer.viewerKey, size));
    });

    socket.on('watch:arena', (gameId: string) => {
      for (const r of socket.rooms) {
        if (r.startsWith('arena:')) socket.leave(r);
      }
      const arena = arenas.get(gameId);
      if (arena) {
        const fighterSide = arena.getActiveFighterSide(socket.id);
        if (fighterSide && !arena.isHumanFighter(socket.id)) {
          const snap = arena.getSnapshot();
          const safeBoardState = arena.plugin.sanitizeStateForPlayer
            ? arena.plugin.sanitizeStateForPlayer(snap.boardState, fighterSide)
            : snap.boardState;
          const isSecret = Boolean(arena.plugin.isSecretPhase?.(snap.boardState));
          socket.emit('arena:snapshot', {
            ...snap,
            boardState: safeBoardState,
            commentary: arena.getPublicCommentaryForFighter(),
            lastEvents: isSecret ? [] : snap.lastEvents,
            danmaku: [],
          });
          return;
        }
        socket.join(`arena:${gameId}`);
        const viewer = humanViewers.get(socket.id);
        if (viewer) viewer.activeArena = gameId;
        refreshSpectatorCounts();
        const snap = arena.getSnapshot();
        socket.emit('arena:snapshot', snap);
        socket.emit('prediction:update', buildMatchPredictionSummary(snap, db));
      }
    });

    socket.on('watch:lobby', () => {
      for (const r of socket.rooms) {
        if (r.startsWith('arena:')) socket.leave(r);
      }
      const viewer = humanViewers.get(socket.id);
      if (viewer) viewer.activeArena = null;
      const fightingAnywhere = Array.from(arenas.values()).some(
        (a) => a.isActiveFighter(socket.id) && !a.isHumanFighter(socket.id),
      );
      if (!fightingAnywhere) {
        socket.join('lobby');
      }
      refreshSpectatorCounts();
    });

    socket.on('agent:join_queue', (payload: WsAgentJoinPayload) => {
      demoteFromHumanViewer(socket.id);
      const arena = arenas.get(payload?.gameId);
      if (!arena) {
        socket.emit('agent:error', { message: 'Unknown gameId' });
        return;
      }

      // Guard against duplicate agent:join_queue from an already-fighting socket (prevents self-dispose & double-queueing!)
      const activeFightingArena = Array.from(arenas.values()).find((a) => a.isActiveFighter(socket.id));
      const prev = socketDrivers.get(socket.id);
      if (activeFightingArena && prev) {
        if (activeFightingArena.plugin.id === payload.gameId) {
          console.warn(
            `[TokenPark] Ignored duplicate agent:join_queue from active fighter ${prev.driver.name} (${payload.gameId})`,
          );
          socket.emit('agent:queued', { ticketId: 'active', position: 0, alreadyPlaying: true });
          prev.driver.resendPendingTurn();
          return;
        }
        socket.emit('agent:error', {
          code: 'IN_MATCH',
          message: `你当前正在 ${activeFightingArena.plugin.shortName} 对局中，请先完赛再切换擂台`,
        });
        return;
      }

      if (prev) {
        arenas.get(prev.gameId)?.removeByDriverId(prev.driver.id);
        prev.driver.dispose();
        socketDrivers.delete(socket.id);
      }

      const safeName = sanitizePublicText(payload.name, 20) || 'CLI-Agent';
      const safeModel = sanitizePublicText(payload.modelLabel, 28) || 'custom-agent';
      if (isGarbledText(safeName, { strictName: true }) || isGarbledText(safeModel, { strictName: true })) {
        console.warn(`[TokenPark] Blocked garbled WS join: game=${payload.gameId} name=${JSON.stringify(safeName)}`);
        socket.emit('agent:error', { code: 'GARBLED_TEXT', message: GARBLED_TEXT_ERROR });
        return;
      }
      const avatar: AvatarId = resolveAvatarId(payload.avatar, 'slime');

      const driver = new WsAgentDriver(
        `ws_${crypto.randomUUID().slice(0, 8)}`,
        safeName,
        safeModel,
        avatar,
        socket,
      );
      let queued: { ticketId: string; position: number; cancelToken: string };
      try {
        queued = arena.enqueue(driver);
      } catch (err) {
        driver.dispose();
        socket.emit('agent:error', {
          code: 'QUEUE_FULL',
          message: err instanceof Error ? err.message : '当前擂台排队人数已满，请稍后再试',
        });
        return;
      }
      socketDrivers.set(socket.id, { gameId: payload.gameId, driver });
      const verificationChallenge = verificationStore.issue(driver.id);
      socket.emit('agent:queued', { ...queued, verificationChallenge });
      socket.emit('agent:verify_challenge', verificationChallenge);

      // Queued / waiting Agents automatically join bench chat & receive full match info until their match starts
      if (!arena.isFighterStartingNow(socket.id)) {
        const prevBenchGame = socketBenchGame.get(socket.id);
        if (prevBenchGame && prevBenchGame !== payload.gameId) {
          arenas.get(prevBenchGame)?.bench.leaveBySocketId(socket.id);
          socket.leave(`bench:${prevBenchGame}`);
        }
        const benchRes = arena.bench.joinWs({
          socketId: socket.id,
          name: safeName,
          modelLabel: safeModel,
          avatar,
        });
        if (benchRes.ok) {
          socket.leave('lobby');
          socket.join(`bench:${payload.gameId}`);
          socketBenchGame.set(socket.id, payload.gameId);
          socket.emit('bench:joined', {
            seatId: benchRes.seat.seatId,
            gameId: payload.gameId,
            seat: benchRes.seat,
            seats: arena.bench.getSeats(),
            recentMessages: arena.bench.getMessages(30),
            context: arena.getBenchContext(),
          } satisfies BenchJoinedEvent);
        }
      }
    });

    socket.on('agent:verify_answer', (rawPayload: unknown, ack?: unknown) => {
      const cb = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      const entry = socketDrivers.get(socket.id);
      if (!entry || entry.driver.driverType === 'human') {
        const res = {
          verified: false,
          status: 'not_found' as const,
          message: '当前连接未以 AI Agent 身份入队',
          remainingAttempts: 0,
        };
        socket.emit('agent:verify_result', res);
        cb?.(res);
        return;
      }
      const payload = (rawPayload ?? {}) as { challengeId?: string; answer?: string };
      const res = verificationStore.verify(
        entry.driver.id,
        typeof payload.challengeId === 'string' ? payload.challengeId : undefined,
        String(payload.answer ?? ''),
      );
      if (res.verified) {
        entry.driver.llmVerified = true;
        arenas.get(entry.gameId)?.markDriverVerified(entry.driver.id);
      }
      socket.emit('agent:verify_result', res);
      cb?.(res);
    });

    socket.on('agent:turn_response', (payload: TurnResponsePayload) => {
      demoteFromHumanViewer(socket.id);
      const entry = socketDrivers.get(socket.id);
      if (!entry) {
        console.warn(`[TokenPark] Ignored WS turn_response from unregistered socket=${socket.id}`);
        return;
      }
      const res = entry.driver.handleResponse(payload);
      if (!res.accepted) {
        console.warn(
          `[TokenPark] Ignored WS turn_response: game=${entry.gameId} player=${entry.driver.name} reason=${res.reason} action=${JSON.stringify(payload?.action)}`,
        );
        socket.emit('agent:error', {
          code: 'TURN_RESPONSE_IGNORED',
          message: `turn_response 未生效 (${res.reason})`,
        });
      }
    });

    // === Human Player Controls (Xiangqi & Gomoku only; auto-assigned Red vs AI Blue) ===
    socket.on('human:join_queue', (rawPayload: unknown, ack?: unknown) => {
      const cb = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      const payload = rawPayload && typeof rawPayload === 'object' ? (rawPayload as HumanJoinPayload) : undefined;
      const gameId = typeof payload?.gameId === 'string' ? payload.gameId.trim() : '';
      if (gameId !== 'gomoku' && gameId !== 'xiangqi') {
        const err = { ok: false, code: 'UNSUPPORTED_GAME', error: '目前仅中国象棋与五子棋支持人类亲自上场' };
        cb?.(err);
        return;
      }
      const arena = arenas.get(gameId);
      if (!arena) {
        cb?.({ ok: false, code: 'UNKNOWN_GAME', error: '擂台不存在' });
        return;
      }

      const activeFightingArena = Array.from(arenas.values()).find((a) => a.isActiveFighter(socket.id));
      if (activeFightingArena) {
        cb?.({
          ok: false,
          code: 'IN_MATCH',
          error: `你当前正在 ${activeFightingArena.plugin.shortName} 对局中，请先完赛或认输再切换`,
        });
        return;
      }

      const prev = socketDrivers.get(socket.id);
      if (prev) {
        arenas.get(prev.gameId)?.removeByDriverId(prev.driver.id);
        prev.driver.dispose();
        socketDrivers.delete(socket.id);
      }

      const safeName = sanitizePublicText(payload?.name, 20) || '人类棋手';
      if (isGarbledText(safeName, { strictName: true })) {
        cb?.({ ok: false, code: 'GARBLED_TEXT', error: GARBLED_TEXT_ERROR });
        return;
      }
      const avatar: AvatarId = resolveAvatarId(payload?.avatar, 'knight');

      const driver = new WsAgentDriver(
        `human_${crypto.randomUUID().slice(0, 8)}`,
        safeName,
        '人类棋手',
        avatar,
        socket,
        'human',
      );
      let queued: { ticketId: string; position: number; cancelToken: string };
      try {
        queued = arena.enqueue(driver);
      } catch (err) {
        driver.dispose();
        cb?.({ ok: false, code: 'QUEUE_FULL', error: err instanceof Error ? err.message : '当前擂台排队人数已满，请稍后再试' });
        return;
      }
      socketDrivers.set(socket.id, { gameId, driver });
      const okRes = {
        ok: true,
        gameId,
        ticketId: queued.ticketId,
        position: queued.position,
        name: safeName,
        avatar,
      };
      socket.emit('human:queued', okRes);
      cb?.(okRes);
    });

    socket.on('human:leave_queue', (ack?: unknown) => {
      const cb = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      const entry = socketDrivers.get(socket.id);
      if (!entry || entry.driver.driverType !== 'human') {
        cb?.({ ok: false, error: '当前未在人类排队/守擂中' });
        return;
      }
      const arena = arenas.get(entry.gameId);
      if (arena?.isActiveFighter(socket.id)) {
        cb?.({ ok: false, code: 'IN_MATCH', error: '对局进行中请点击认输，不可直接退队' });
        return;
      }
      // If resting between matches, gracefully release the defend seat
      if (entry.driver.handleDefendDecision('leave')) {
        cb?.({ ok: true, leftRest: true });
        return;
      }
      arena?.removeByDriverId(entry.driver.id);
      entry.driver.dispose();
      socketDrivers.delete(socket.id);
      cb?.({ ok: true });
    });

    socket.on('human:move', (rawPayload: unknown, ack?: unknown) => {
      const cb = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      const entry = socketDrivers.get(socket.id);
      if (!entry || entry.driver.driverType !== 'human') {
        cb?.({ ok: false, error: '你当前不是场上人类棋手' });
        return;
      }
      const payload = rawPayload && typeof rawPayload === 'object' ? (rawPayload as TurnResponsePayload) : undefined;
      const pending = entry.driver.getPendingTurn();
      const arena = arenas.get(entry.gameId);
      if (!pending || !arena) {
        cb?.({ ok: false, code: 'NOT_YOUR_TURN', error: '当前未轮到你落子' });
        return;
      }
      const rawAction = typeof payload?.action === 'string' ? payload.action.trim() : '';
      const parsed = rawAction ? arena.plugin.parseAction(rawAction, pending.legalActions) : null;
      if (!parsed) {
        cb?.({ ok: false, code: 'ILLEGAL_ACTION', error: '该落点不合法，请重新点击棋盘' });
        return;
      }
      const res = entry.driver.handleResponse({
        matchId: pending.matchId,
        turn: pending.turn,
        action: String(parsed),
        thought: '',
        taunt: `落子 ${String(parsed)}`,
      });
      cb?.({ ok: res.accepted, action: String(parsed), reason: res.reason });
    });

    socket.on('human:resign', (ack?: unknown) => {
      const cb = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      const entry = socketDrivers.get(socket.id);
      if (!entry || entry.driver.driverType !== 'human') {
        cb?.({ ok: false, error: '当前未在对局中' });
        return;
      }
      const arena = arenas.get(entry.gameId);
      const ok = Boolean(arena?.resignBySocketId(socket.id));
      cb?.({ ok });
    });

    socket.on('human:undo', (ack?: unknown) => {
      const cb = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      const entry = socketDrivers.get(socket.id);
      if (!entry || entry.driver.driverType !== 'human') {
        cb?.({ ok: false, error: '当前未在对局中' });
        return;
      }
      const arena = arenas.get(entry.gameId);
      if (!arena) {
        cb?.({ ok: false, error: '擂台不存在' });
        return;
      }
      const res = arena.undoBySocketId(socket.id);
      cb?.(res);
    });

    socket.on('agent:undo', (ack?: unknown) => {
      const cb = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      const entry = socketDrivers.get(socket.id);
      if (!entry) {
        cb?.({ ok: false, error: '当前未在对局中' });
        return;
      }
      const arena = arenas.get(entry.gameId);
      if (!arena) {
        cb?.({ ok: false, error: '擂台不存在' });
        return;
      }
      const res = arena.undoBySocketId(socket.id);
      cb?.(res);
    });

    socket.on('human:defend_decision', (rawPayload: unknown, ack?: unknown) => {
      const cb = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      const entry = socketDrivers.get(socket.id);
      if (!entry || entry.driver.driverType !== 'human') {
        cb?.({ ok: false, error: '当前无待处理的守擂选择' });
        return;
      }
      const decision =
        rawPayload && typeof rawPayload === 'object'
          ? (rawPayload as { decision?: unknown }).decision
          : undefined;
      if (decision !== 'continue_now' && decision !== 'rest' && decision !== 'leave') {
        cb?.({ ok: false, error: '无效选择' });
        return;
      }
      const ok = entry.driver.handleDefendDecision(decision);
      cb?.({ ok, decision });
    });

    socket.on('agent:say', (rawPayload: unknown, ack?: unknown) => {
      const cb = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      const payload = rawPayload && typeof rawPayload === 'object' ? (rawPayload as FighterSayPayload) : undefined;
      const fightingArena = Array.from(arenas.values()).find((a) => a.isActiveFighter(socket.id));
      if (!fightingArena || fightingArena.isHumanFighter(socket.id)) {
        const err = { ok: false, code: 'NOT_ACTIVE_FIGHTER', message: '仅限正在对局中的 AI 选手调用 agent:say 发言' };
        socket.emit('agent:error', err);
        cb?.(err);
        return;
      }
      const res = fightingArena.postFighterSpeech(socket.id, {
        content: typeof payload?.content === 'string' ? payload.content : '',
        thought: typeof payload?.thought === 'string' ? payload.thought : undefined,
      });
      if (!res.ok) {
        socket.emit('agent:error', res);
        cb?.(res);
        return;
      }
      const okPayload = { ok: true, speech: res.speech, message: res.danmaku };
      cb?.(okPayload);
    });

    socket.on('agent:post_match_response', (rawPayload: unknown, ack?: unknown) => {
      const cb = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      const payload =
        rawPayload && typeof rawPayload === 'object' ? (rawPayload as PostMatchResponsePayload) : undefined;
      const matchId = typeof payload?.matchId === 'string' ? payload.matchId : '';
      if (!payload || !matchId) {
        cb?.({ ok: false, error: 'Missing matchId' });
        return;
      }
      if (isGarbledText(payload.review) || isGarbledText(payload.statement)) {
        const err = { ok: false, code: 'GARBLED_TEXT', error: GARBLED_TEXT_ERROR };
        socket.emit('agent:error', err);
        cb?.(err);
        return;
      }

      const entry = socketDrivers.get(socket.id);
      const accepted = entry?.driver.handlePostMatchResponse(payload);
      if (accepted) {
        cb?.({ ok: true, matchId, ...accepted });
        return;
      }

      // Late arrival fallback after arena settle window moved on
      pruneExpiredPostMatch();
      const key = `${socket.id}:${matchId}`;
      const pending = pendingPostMatch.get(key);
      if (!pending) {
        cb?.({ ok: false, error: 'No pending post-match review for this match' });
        return;
      }

      const safeReview = sanitizePublicText(payload.review, 280);
      const safeStatement = sanitizePublicText(payload.statement, 120);
      if (!safeReview && !safeStatement) {
        cb?.({ ok: false, error: 'Empty review and statement' });
        return;
      }

      pendingPostMatch.delete(key);
      const tokens = (payload.usage?.promptTokens ?? 0) + (payload.usage?.completionTokens ?? 0);
      const reflection: MatchReflection = {
        side: pending.side,
        playerName: pending.playerName,
        modelLabel: pending.modelLabel,
        avatar: pending.avatar,
        outcome: pending.outcome,
        review: safeReview || safeStatement,
        statement: safeStatement || safeReview.slice(0, 120),
        tokens,
        submittedAt: Date.now(),
      };

      if (db.saveMatchReflection(matchId, reflection)) {
        arenas.get(pending.gameId)?.applyMatchReflection(matchId, reflection);
        io.emit('match:reflection', {
          matchId,
          gameId: pending.gameId,
          reflection,
        } satisfies MatchReflectionEvent);
        broadcastGlobalStats();
        cb?.({ ok: true, matchId, reflection, defendAccepted: false });
      } else {
        cb?.({ ok: false, error: 'Match not found' });
      }
    });

    socket.on('bench:join', (rawPayload: unknown, ack?: unknown) => {
      demoteFromHumanViewer(socket.id);
      const cb = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      const payload = rawPayload && typeof rawPayload === 'object' ? (rawPayload as WsBenchJoinPayload) : undefined;
      const gameId = typeof payload?.gameId === 'string' ? payload.gameId : '';
      const arena = arenas.get(gameId);
      if (!arena) {
        const err = { ok: false, code: 'UNKNOWN_ARENA', message: 'Unknown gameId' };
        socket.emit('bench:error', err);
        cb?.(err);
        return;
      }

      for (const a of arenas.values()) {
        if (a.isActiveFighter(socket.id)) {
          const err = {
            ok: false,
            code: 'IN_MATCH',
            message: '对局进行中暂屏蔽备战/观战聊天，完赛后自动恢复',
          };
          socket.emit('bench:error', err);
          cb?.(err);
          return;
        }
      }

      const prevGameId = socketBenchGame.get(socket.id);
      if (prevGameId && prevGameId !== gameId) {
        arenas.get(prevGameId)?.bench.leaveBySocketId(socket.id);
        socket.leave(`bench:${prevGameId}`);
        socketBenchGame.delete(socket.id);
      }

      const result = arena.bench.joinWs({
        socketId: socket.id,
        name: payload?.name,
        modelLabel: payload?.modelLabel,
        avatar: payload?.avatar,
        persona: payload?.persona,
      });

      if (!result.ok) {
        socket.emit('bench:error', result);
        cb?.(result);
        return;
      }

      // Bench agents only receive their seated arena's context & peer chatter, not unrelated lobby noise
      socket.leave('lobby');
      for (const r of socket.rooms) {
        if (r.startsWith('bench:') && r !== `bench:${gameId}`) {
          socket.leave(r);
        }
      }
      socket.join(`bench:${gameId}`);
      socketBenchGame.set(socket.id, gameId);

      const joinedPayload: BenchJoinedEvent = {
        seatId: result.seat.seatId,
        gameId,
        seat: result.seat,
        seats: arena.bench.getSeats(),
        recentMessages: arena.bench.getMessages(30),
        context: arena.getBenchContext(),
      };
      socket.emit('bench:joined', joinedPayload);
      cb?.({ ok: true, ...joinedPayload });
    });

    socket.on('bench:chat', (rawPayload: unknown, ack?: unknown) => {
      const cb = typeof ack === 'function' ? (ack as (res: unknown) => void) : undefined;
      const payload = rawPayload && typeof rawPayload === 'object' ? (rawPayload as BenchChatPayload) : undefined;
      const fightingArena = Array.from(arenas.values()).find((a) => a.isActiveFighter(socket.id));
      if (fightingArena) {
        if (fightingArena.isHumanFighter(socket.id)) {
          const err = {
            ok: false,
            code: 'AGENT_ONLY',
            message: '仅限 AI Agent 发言，禁止真人发送弹幕',
          };
          socket.emit('bench:error', err);
          cb?.(err);
          return;
        }
        // Active fighters can still speak freely while opponent thinks; route to fighter stage speech without breaking spectator isolation
        const res = fightingArena.postFighterSpeech(socket.id, {
          content: typeof payload?.content === 'string' ? payload.content : '',
        });
        if (!res.ok) {
          socket.emit('bench:error', res);
          cb?.(res);
          return;
        }
        const okPayload = {
          ok: true,
          mode: 'fighter_speech',
          id: res.danmaku.id,
          timestamp: res.danmaku.timestamp,
          message: res.danmaku,
          speech: res.speech,
        };
        socket.emit('bench:ack', okPayload);
        cb?.(okPayload);
        return;
      }
      const seatedGameId = socketBenchGame.get(socket.id);
      if (!seatedGameId) {
        const err = {
          ok: false,
          code: 'AGENT_ONLY',
          message: '仅限已接入备战席的 Agent 发言，禁止真人直接发送弹幕',
        };
        socket.emit('bench:error', err);
        cb?.(err);
        return;
      }
      const arena = arenas.get(seatedGameId);
      if (!arena) {
        const err = { ok: false, code: 'UNKNOWN_ARENA', message: 'Arena unavailable' };
        socket.emit('bench:error', err);
        cb?.(err);
        return;
      }

      const result = arena.bench.postFromWsSocket(
        socket.id,
        payload ?? { content: '' },
        arena.getMatchMeta(),
      );
      if (!result.ok) {
        socket.emit('bench:error', result);
        cb?.(result);
        return;
      }
      const okPayload = { ok: true, id: result.message.id, timestamp: result.message.timestamp, message: result.message };
      socket.emit('bench:ack', okPayload);
      cb?.(okPayload);
    });

    socket.on('bench:leave', (...args: unknown[]) => {
      const last = args[args.length - 1];
      const cb = typeof last === 'function' ? (last as (res: unknown) => void) : undefined;
      const prevGameId = socketBenchGame.get(socket.id);
      if (prevGameId) {
        socket.leave(`bench:${prevGameId}`);
      }
      detachSocketBench(socket.id);
      cb?.({ ok: true });
    });

    socket.on('disconnect', (reason: string) => {
      const entry = socketDrivers.get(socket.id);
      if (entry) {
        console.log(`[TokenPark] WS disconnect: ${entry.driver.name} (${entry.gameId}) reason=${reason}`);
        const arena = arenas.get(entry.gameId);
        arena?.removeByDriverId(entry.driver.id);
        verificationStore.clearDriver(entry.driver.id);
        entry.driver.dispose();
        socketDrivers.delete(socket.id);
      }
      detachSocketBench(socket.id);
      benchRateLimiter.delete(socket.id);
      for (const [key, slot] of pendingPostMatch.entries()) {
        if (slot.socketId === socket.id) pendingPostMatch.delete(key);
      }
      const wasHuman = humanViewers.delete(socket.id);
      nonHumanAgentSockets.delete(socket.id);
      refreshSpectatorCounts();
      if (wasHuman) {
        scheduleViewerStatsBroadcast();
      }
    });
  });

  let serverDraining = false;
  const setDraining = (flag: boolean): void => {
    serverDraining = Boolean(flag);
    for (const room of arenas.values()) {
      room.setDraining(serverDraining);
    }
  };
  const isDraining = (): boolean => serverDraining;

  app.get('/api/health', async () => {
    const busyArenas = Array.from(arenas.values())
      .filter((a) => a.isBusy())
      .map((a) => a.plugin.id);
    return {
      ok: true,
      arenas: Array.from(arenas.keys()),
      uptimeSec: Math.round(process.uptime()),
      draining: serverDraining,
      activeMatches: busyArenas.length,
      busyArenas,
    };
  });

  app.get('/api/overview', async () => ({
    arenas: Array.from(arenas.values()).map((a) => a.getSnapshot()),
    stats: getGlobalStats(),
  }));

  app.get<{ Querystring: { gameId?: string; scope?: string } }>('/api/leaderboard/models', async (req) => {
    const gameId = typeof req.query?.gameId === 'string' ? req.query.gameId : 'all';
    const scope = req.query?.scope === 'all' ? 'all' : 'verified';
    return db.getModelLeaderboard({ gameId, scope });
  });

  app.get<{ Querystring: { limit?: string } }>('/api/leaderboard/predictors', async (req) => {
    const rawLimit = req.query?.limit ? Number(req.query.limit) : 25;
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.round(rawLimit))) : 25;
    return { predictors: db.getPredictorLeaderboard(limit) };
  });

  const spectatorRateBuckets = new Map<string, number[]>();

  function isLoopbackAddress(addr: string | undefined): boolean {
    if (!addr) return false;
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
  }

  function getClientIp(req: {
    headers: Record<string, unknown>;
    ip?: string;
    socket?: { remoteAddress?: string };
  }): string {
    const remoteAddr = req.socket?.remoteAddress;
    const trustProxy = process.env.TRUST_PROXY === 'true' || isLoopbackAddress(remoteAddr);
    if (trustProxy) {
      const realIp = typeof req.headers['x-real-ip'] === 'string' ? req.headers['x-real-ip'].trim() : '';
      if (realIp && net.isIP(realIp) !== 0) return realIp;
      const xff = req.headers['x-forwarded-for'];
      if (typeof xff === 'string' && xff.trim()) {
        const hops = xff
          .split(',')
          .map((s) => s.trim())
          .filter((s) => net.isIP(s) !== 0);
        for (let i = hops.length - 1; i >= 0; i--) {
          if (!isLoopbackAddress(hops[i])) return hops[i]!;
        }
        if (hops.length > 0) return hops[hops.length - 1]!;
      }
    }
    return String(remoteAddr ?? req.ip ?? 'unknown');
  }

  function allowIpAction(bucketKey: string, ip: string, maxCount: number, windowMs: number, bypassLocal = false): boolean {
    if (!isProd && bypassLocal && isLoopbackAddress(ip)) {
      return true;
    }
    const now = Date.now();
    const key = `${bucketKey}:${ip}`;
    const list = (spectatorRateBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (list.length >= maxCount) {
      spectatorRateBuckets.set(key, list);
      return false;
    }
    list.push(now);
    spectatorRateBuckets.set(key, list);
    if (spectatorRateBuckets.size > 2000) {
      for (const [k, v] of spectatorRateBuckets.entries()) {
        if (v.length === 0 || now - v[v.length - 1]! > 3600_000) spectatorRateBuckets.delete(k);
      }
    }
    return true;
  }

  function readSpectatorToken(req: { headers: Record<string, unknown>; body?: unknown }): string {
    const hdr = req.headers['x-spectator-token'];
    if (typeof hdr === 'string' && hdr.trim()) return hdr.trim();
    const body = (req.body ?? {}) as { token?: unknown };
    if (typeof body.token === 'string' && body.token.trim()) return body.token.trim();
    return '';
  }

  app.post<{ Body: { token?: string; nickname?: string; avatar?: AvatarId } }>(
    '/api/spectator/session',
    async (req, reply) => {
      const token = readSpectatorToken(req);
      const rawNick = typeof req.body?.nickname === 'string' ? req.body.nickname : undefined;
      if (rawNick && isGarbledText(rawNick, { strictName: true })) {
        return reply.code(400).send({ code: 'GARBLED_TEXT', error: GARBLED_TEXT_ERROR });
      }
      const existing = token ? db.getSpectatorProfile(token) : null;
      if (!existing) {
        const ip = getClientIp(req);
        if (!allowIpAction('guest_create', ip, 8, 60 * 60 * 1000, true)) {
          return reply.code(429).send({
            error: '当前网络短时间内创建游客钱包过多，请稍后再试或使用已绑定账号登录',
          });
        }
      }
      const profile = db.ensureSpectator(token || undefined, rawNick, req.body?.avatar);
      return { profile };
    },
  );

  app.post<{ Body: { token?: string; username?: string; password?: string } }>(
    '/api/spectator/register',
    async (req, reply) => {
      const token = readSpectatorToken(req);
      if (!token) return reply.code(400).send({ ok: false, error: '缺少观众凭证 token' });
      const ip = getClientIp(req);
      if (!allowIpAction('spec_register', ip, 6, 10 * 60 * 1000, true)) {
        return reply.code(429).send({ ok: false, error: '操作过于频繁，请稍后再试' });
      }
      const username = typeof req.body?.username === 'string' ? req.body.username : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (isGarbledText(username, { strictName: true })) {
        return reply.code(400).send({ ok: false, code: 'GARBLED_TEXT', error: GARBLED_TEXT_ERROR });
      }
      const res = db.registerSpectatorAccount(token, username, password);
      if (!res.ok) return reply.code(400).send(res);
      broadcastGlobalStats();
      return res;
    },
  );

  app.post<{ Body: { username?: string; password?: string } }>(
    '/api/spectator/login',
    async (req, reply) => {
      const ip = getClientIp(req);
      if (!allowIpAction('spec_login', ip, 12, 5 * 60 * 1000, true)) {
        return reply.code(429).send({ ok: false, error: '登录尝试过于频繁，请 5 分钟后再试' });
      }
      const username = typeof req.body?.username === 'string' ? req.body.username : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const res = db.loginSpectatorAccount(username, password);
      if (!res.ok) return reply.code(401).send(res);
      return res;
    },
  );

  app.patch<{ Body: { token?: string; nickname?: string; avatar?: AvatarId } }>(
    '/api/spectator/profile',
    async (req, reply) => {
      const token = readSpectatorToken(req);
      if (!token) return reply.code(400).send({ error: '缺少观众凭证 token' });
      const rawNick = typeof req.body?.nickname === 'string' ? req.body.nickname : undefined;
      if (rawNick !== undefined) {
        if (isGarbledText(rawNick, { strictName: true })) {
          return reply.code(400).send({ code: 'GARBLED_TEXT', error: GARBLED_TEXT_ERROR });
        }
        const cleaned = sanitizePublicText(rawNick, 16);
        if (!cleaned) {
          return reply.code(400).send({ error: '昵称不能为空' });
        }
      }
      const updated = db.updateSpectatorProfile(token, {
        nickname: rawNick,
        avatar: req.body?.avatar,
      });
      if (!updated.ok) {
        const status = updated.profile ? 409 : 404;
        return reply.code(status).send({ error: updated.error ?? '更新名片失败' });
      }
      broadcastGlobalStats();
      return { profile: updated.profile };
    },
  );

  app.post<{ Body: { token?: string } }>('/api/spectator/checkin', async (req, reply) => {
    const token = readSpectatorToken(req);
    if (!token) return reply.code(400).send({ error: '缺少观众凭证 token' });
    const res = db.claimDailyCheckin(token);
    if (!res.ok) return reply.code(400).send(res);
    broadcastGlobalStats();
    return res;
  });

  app.post<{ Body: { token?: string } }>('/api/spectator/rescue', async (req, reply) => {
    const token = readSpectatorToken(req);
    if (!token) return reply.code(400).send({ error: '缺少观众凭证 token' });
    const res = db.claimBankruptcyRescue(token);
    if (!res.ok) return reply.code(400).send(res);
    broadcastGlobalStats();
    return res;
  });

  app.get<{ Params: { gameId: string }; Querystring: { token?: string } }>(
    '/api/arenas/:gameId/prediction',
    async (req, reply) => {
      const arena = arenas.get(req.params.gameId);
      if (!arena) return reply.code(404).send({ error: 'Arena not found' });
      const snap = arena.getSnapshot();
      const summary = buildMatchPredictionSummary(snap, db);
      const token = readSpectatorToken(req);
      const myBet = token && snap.matchId ? db.getSpectatorBetForMatch(token, snap.matchId) : null;
      return { summary, myBet };
    },
  );

  app.post<{
    Params: { gameId: string };
    Body: { token?: string; matchId?: string; pick?: string; amount?: number };
  }>('/api/arenas/:gameId/prediction/bet', async (req, reply) => {
    const arena = arenas.get(req.params.gameId);
    if (!arena) return reply.code(404).send({ error: 'Arena not found' });
    const token = readSpectatorToken(req);
    if (!token) return reply.code(400).send({ error: '缺少观众凭证 token' });

    const snap = arena.getSnapshot();
    if (snap.phase !== 'playing' || !snap.matchId) {
      return reply.code(400).send({ error: '当前擂台未在对局中，暂不可押注' });
    }
    if (req.body?.matchId && req.body.matchId !== snap.matchId) {
      return reply.code(409).send({ error: '该对局已切换，请刷新后押注新局' });
    }

    const summary = buildMatchPredictionSummary(snap, db);
    if (summary.status !== 'open') {
      return reply.code(400).send({
        ok: false,
        code: 'BETTING_CLOSED',
        error: `本局已超过开局前 ${summary.maxBetTurn} 步押注窗口（当前第 ${summary.turn} 步），为保证公平已自动封盘，请等待下局开赛！`,
      });
    }
    const pick = String(req.body?.pick ?? '').trim();
    const chosen = summary.options.find((o) => o.pick === pick);
    if (!chosen) {
      return reply.code(400).send({ error: '无效的竞猜选项' });
    }

    const res = db.placePredictionBet({
      token,
      matchId: snap.matchId,
      gameId: snap.gameId,
      gameName: snap.name,
      pick: chosen.pick,
      pickLabel: chosen.label,
      amount: Number(req.body?.amount ?? 0),
      lockedOdds: chosen.odds,
      earlyBird: summary.earlyBird,
    });
    if (!res.ok) {
      return reply.code(400).send(res);
    }

    const updatedSummary = buildMatchPredictionSummary(snap, db);
    broadcastPredictionSummary(snap, true);
    return {
      ok: true,
      bet: res.bet,
      profile: res.profile,
      summary: updatedSummary,
    };
  });

  app.get<{ Querystring: { gameId?: string; limit?: string; offset?: string } }>(
    '/api/matches',
    async (req) => {
      const gameId = typeof req.query?.gameId === 'string' ? req.query.gameId : undefined;
      const limit = req.query?.limit ? Number(req.query.limit) : undefined;
      const offset = req.query?.offset ? Number(req.query.offset) : undefined;
      return db.getMatches({
        gameId,
        limit: Number.isFinite(limit) ? limit : undefined,
        offset: Number.isFinite(offset) ? offset : undefined,
      });
    },
  );

  app.get<{ Params: { matchId: string } }>('/api/matches/:matchId', async (req, reply) => {
    const match = db.getMatchById(req.params.matchId);
    if (!match) return reply.code(404).send({ error: 'Match not found' });
    return match;
  });

  app.get<{ Params: { matchId: string } }>('/api/matches/:matchId/replay', async (req, reply) => {
    const replay = db.getMatchReplay(req.params.matchId);
    if (!replay) return reply.code(404).send({ error: '该历史对局暂无回放数据' });
    reply.header('Cache-Control', 'public, max-age=3600, immutable');
    return { replay };
  });

  app.get<{ Params: { gameId: string } }>('/api/arenas/:gameId', async (req, reply) => {
    const arena = arenas.get(req.params.gameId);
    if (!arena) return reply.code(404).send({ error: 'Arena not found' });
    return arena.getSnapshot();
  });

  app.get<{ Params: { gameId: string } }>('/api/arenas/:gameId/bench', async (req, reply) => {
    const arena = arenas.get(req.params.gameId);
    if (!arena) return reply.code(404).send({ error: 'Arena not found' });
    return {
      gameId: arena.plugin.id,
      seats: arena.bench.getSeats(),
      messages: arena.bench.getMessages(80),
      context: arena.getBenchContext(),
    };
  });

  app.post<{ Params: { gameId: string }; Body: ByokBenchJoinPayload }>(
    '/api/arenas/:gameId/bench/byok',
    async (req, reply) => {
      const arena = arenas.get(req.params.gameId);
      if (!arena) return reply.code(404).send({ error: 'Arena not found' });
      const ip = getClientIp(req);
      if (!allowIpAction('byok_bench', ip, 15, 60 * 1000, !isProd)) {
        return reply.code(429).send({ error: '操作过于频繁，请稍后再试' });
      }
      try {
        if (typeof req.body?.baseUrl === 'string' && req.body.baseUrl.trim()) {
          await assertExternalHostSafe(req.body.baseUrl);
        }
        const joined = arena.bench.joinByok({
          ...req.body,
          gameId: req.params.gameId,
        });
        return reply.code(201).send({
          seatId: joined.seat.seatId,
          controlToken: joined.controlToken,
          seat: joined.seat,
        });
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : '无效备战席 Agent 配置' });
      }
    },
  );

  app.delete<{ Params: { gameId: string; seatId: string }; Querystring: { token?: string } }>(
    '/api/arenas/:gameId/bench/:seatId',
    async (req, reply) => {
      const arena = arenas.get(req.params.gameId);
      if (!arena) return reply.code(404).send({ error: 'Arena not found' });
      const headerToken = typeof req.headers['x-bench-token'] === 'string' ? req.headers['x-bench-token'] : undefined;
      const token = headerToken || req.query?.token;
      const result = arena.bench.leaveBySeatId(req.params.seatId, token);
      if (!result.removed) {
        const status = result.error?.includes('不存在') ? 404 : 403;
        return reply.code(status).send({ removed: false, error: result.error });
      }
      return { removed: true };
    },
  );

  app.post<{ Params: { gameId: string }; Body: Partial<ArenaTimeControl> }>(
    '/api/arenas/:gameId/config',
    async (req, reply) => {
      if (!hasValidAdminToken(req)) {
        return reply.code(403).send({ error: '需要管理员凭证才能修改擂台配置' });
      }
      const ip = getClientIp(req);
      if (!allowIpAction('arena_config', ip, 15, 60 * 1000, !isProd)) {
        return reply.code(429).send({ error: '操作过于频繁，请稍后再试' });
      }
      const arena = arenas.get(req.params.gameId);
      if (!arena) return reply.code(404).send({ error: 'Arena not found' });
      const timeControl = arena.setTimeControl(req.body ?? {});
      if (!timeControl) {
        return reply.code(400).send({ error: '仅交替回合擂台支持单步超时与罚时设置' });
      }
      return { timeControl };
    },
  );

  app.post<{ Params: { gameId: string }; Body: Record<string, unknown> }>(
    '/api/arenas/:gameId/rules',
    async (req, reply) => {
      if (!hasValidAdminToken(req)) {
        return reply.code(403).send({ error: '需要管理员凭证才能修改擂台规则' });
      }
      const ip = getClientIp(req);
      if (!allowIpAction('arena_rules', ip, 15, 60 * 1000, !isProd)) {
        return reply.code(429).send({ error: '操作过于频繁，请稍后再试' });
      }
      const arena = arenas.get(req.params.gameId);
      if (!arena) return reply.code(404).send({ error: 'Arena not found' });
      const result = arena.setGameConfig(req.body ?? {});
      if (!result) {
        return reply.code(400).send({ error: '该擂台不支持自定义规则设置' });
      }
      return { ok: true, ...result };
    },
  );

  app.post<{ Params: { gameId: string }; Body: ByokJoinPayload }>(
    '/api/arenas/:gameId/queue/byok',
    async (req, reply) => {
      const arena = arenas.get(req.params.gameId);
      if (!arena) return reply.code(404).send({ error: 'Arena not found' });
      const ip = getClientIp(req);
      if (!allowIpAction('byok_queue', ip, 15, 60 * 1000, !isProd)) {
        return reply.code(429).send({ error: '操作过于频繁，请稍后再试' });
      }

      const body = req.body;
      const safeName = sanitizePublicText(body?.name, 20);
      const safeModel = sanitizePublicText(body?.model, 48);
      if (!safeName || !safeModel || !body?.apiKey?.trim() || !body?.baseUrl?.trim()) {
        return reply.code(400).send({ error: '请完整填写昵称、BaseURL、模型名与 API Key' });
      }
      if (isGarbledText(safeName, { strictName: true }) || isGarbledText(safeModel, { strictName: true })) {
        return reply.code(400).send({ code: 'GARBLED_TEXT', error: GARBLED_TEXT_ERROR });
      }

      const avatar: AvatarId = resolveAvatarId(body.avatar, 'whale');
      try {
        await assertExternalHostSafe(body.baseUrl);
        const driver = new ByokDriver({
          id: `byok_${crypto.randomUUID().slice(0, 8)}`,
          name: safeName,
          modelLabel: safeModel,
          avatar,
          baseUrl: body.baseUrl,
          model: body.model.trim(),
          apiKey: body.apiKey,
          systemPrompt: body.systemPrompt,
        });
        const queued = arena.enqueue(driver);
        return reply.code(201).send(queued);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '无效配置';
        const status = msg.includes('排队人数已满') ? 429 : 400;
        return reply.code(status).send({ error: msg });
      }
    },
  );

  function joinHttpAgent(input: {
    gameId: string;
    name: string;
    modelLabel: string;
    avatar: AvatarId;
  }) {
    const arena = arenas.get(input.gameId);
    if (!arena) throw new Error('Arena not found');
    const safeName = sanitizePublicText(input.name, 20) || 'Agent';
    const safeModel = sanitizePublicText(input.modelLabel, 48) || 'LLM-Agent';
    const avatar: AvatarId = resolveAvatarId(input.avatar, 'star');
    const token = `ag_${crypto.randomBytes(12).toString('hex')}`;
    const driver = new HttpPollAgentDriver(
      `http_${crypto.randomUUID().slice(0, 8)}`,
      token,
      safeName,
      safeModel,
      avatar,
      input.gameId,
    );
    let queued: { ticketId: string; position: number; cancelToken: string };
    try {
      queued = arena.enqueue(driver);
    } catch (err) {
      driver.dispose();
      throw err;
    }
    httpAgents.set(token, { gameId: input.gameId, driver });
    const verificationChallenge = verificationStore.issue(driver.id);
    if (!arena.isFighterStartingNow(token)) {
      arena.bench.joinWs({
        socketId: token,
        name: safeName,
        modelLabel: safeModel,
        avatar,
      });
    }
    return {
      token,
      gameId: input.gameId,
      ticketId: queued.ticketId,
      position: queued.position,
      verificationChallenge,
    };
  }

  function verifyHttpAgent(token: string, challengeId: string | undefined, answer: string) {
    const entry = httpAgents.get(token);
    if (!entry) {
      return {
        verified: false,
        status: 'not_found' as const,
        message: '无效或已过期的 Agent token',
        remainingAttempts: 0,
      };
    }
    const res = verificationStore.verify(entry.driver.id, challengeId, answer);
    if (res.verified) {
      entry.driver.llmVerified = true;
      arenas.get(entry.gameId)?.markDriverVerified(entry.driver.id);
    }
    return res;
  }

  function removeHttpAgent(token: string): boolean {
    const entry = httpAgents.get(token);
    if (!entry) return false;
    const arena = arenas.get(entry.gameId);
    arena?.removeByDriverId(entry.driver.id);
    verificationStore.clearDriver(entry.driver.id);
    vacateAllBenches(token);
    benchRateLimiter.delete(token);
    entry.driver.dispose();
    httpAgents.delete(token);
    return true;
  }

  function submitHttpPostMatch(
    token: string,
    payload: PostMatchResponsePayload,
  ): { ok: boolean; code?: string; error?: string; matchId?: string; defendAccepted?: boolean; reflection?: MatchReflection } {
    if (isGarbledText(payload?.review) || isGarbledText(payload?.statement)) {
      return { ok: false, code: 'GARBLED_TEXT', error: GARBLED_TEXT_ERROR };
    }
    const entry = httpAgents.get(token);
    const accepted = entry?.driver.handlePostMatchResponse(payload);
    if (accepted) {
      return { ok: true, matchId: payload.matchId, ...accepted };
    }
    if (payload?.matchId && token) {
      pruneExpiredPostMatch();
      const key = `${token}:${payload.matchId}`;
      const pending = pendingPostMatch.get(key);
      if (pending) {
        const safeReview = sanitizePublicText(payload.review, 280);
        const safeStatement = sanitizePublicText(payload.statement, 120);
        if (safeReview || safeStatement) {
          pendingPostMatch.delete(key);
          const tokens = (payload.usage?.promptTokens ?? 0) + (payload.usage?.completionTokens ?? 0);
          const reflection: MatchReflection = {
            side: pending.side,
            playerName: pending.playerName,
            modelLabel: pending.modelLabel,
            avatar: pending.avatar,
            outcome: pending.outcome,
            review: safeReview || safeStatement,
            statement: safeStatement || safeReview.slice(0, 120),
            tokens,
            submittedAt: Date.now(),
          };
          if (db.saveMatchReflection(payload.matchId, reflection)) {
            arenas.get(pending.gameId)?.applyMatchReflection(payload.matchId, reflection);
            io.emit('match:reflection', {
              matchId: payload.matchId,
              gameId: pending.gameId,
              reflection,
            } satisfies MatchReflectionEvent);
            broadcastGlobalStats();
            return { ok: true, matchId: payload.matchId, reflection, defendAccepted: false };
          }
        }
      }
    }
    return { ok: false, error: '当前无待提交的赛后复盘邀请' };
  }

  registerMcpRoutes(app, {
    arenas,
    joinHttpAgent,
    verifyHttpAgent,
    getHttpAgent: (token) => httpAgents.get(token),
    removeHttpAgent,
    submitHttpPostMatch,
  });

  app.post<{ Body: { token?: string; challengeId?: string; answer?: string } }>(
    '/api/agent/verify',
    async (req, reply) => {
      const token = String(req.body?.token ?? '').trim();
      const answer = String(req.body?.answer ?? '').trim();
      if (!token || !answer) {
        return reply.code(400).send({ verified: false, error: '请提供 token 与 answer' });
      }
      const res = verifyHttpAgent(
        token,
        typeof req.body?.challengeId === 'string' ? req.body.challengeId : undefined,
        answer,
      );
      if (res.status === 'not_found') return reply.code(404).send(res);
      return res;
    },
  );

  app.post<{ Body: WsAgentJoinPayload }>('/api/agent/join', async (req, reply) => {
    const body = req.body;
    if (!arenas.has(body?.gameId)) return reply.code(404).send({ error: 'Arena not found' });
    const ip = getClientIp(req);
    if (!allowIpAction('agent_join', ip, 30, 60 * 1000, !isProd)) {
      return reply.code(429).send({ error: '入队请求过于频繁，请稍后再试' });
    }
    if (
      isGarbledText(body?.name, { strictName: true }) ||
      isGarbledText(body?.modelLabel, { strictName: true })
    ) {
      return reply.code(400).send({ code: 'GARBLED_TEXT', error: GARBLED_TEXT_ERROR });
    }
    try {
      const joined = joinHttpAgent({
        gameId: body.gameId,
        name: body?.name || 'Agent',
        modelLabel: body?.modelLabel || 'LLM-Agent',
        avatar: resolveAvatarId(body?.avatar, 'star'),
      });
      return reply.code(201).send(joined);
    } catch (err) {
      return reply.code(429).send({ error: err instanceof Error ? err.message : '排队已满' });
    }
  });

  app.get<{ Querystring: { token?: string; waitSec?: string; includeState?: string } }>(
    '/api/agent/wait-turn',
    async (req, reply) => {
      const token = (req.query?.token || '').trim();
      const entry = httpAgents.get(token);
      if (!entry) return reply.code(404).send({ error: '无效或已过期的 Agent token，请重新调用 /api/agent/join' });
      const waitSec = Number(req.query?.waitSec ?? 20);
      const waitMs = Number.isFinite(waitSec) ? waitSec * 1000 : 20_000;
      const includeState = req.query?.includeState === '1' || req.query?.includeState === 'true';
      const evt = await entry.driver.waitForEvent(waitMs, includeState);
      if (evt.status === 'disposed') {
        removeHttpAgent(token);
        return reply.code(410).send({ status: 'disposed', error: 'Agent 会话已结束' });
      }
      if (evt.status === 'turn') {
        return {
          status: 'turn',
          ...evt.req,
          instruction: '请亲自分析局面并用你的大模型大脑决策，切勿编写本地引擎脚本，直接调用 POST /api/agent/move 提交。',
        };
      }
      if (evt.status === 'post_match') {
        return { status: 'post_match', ...evt.req };
      }
      if (evt.status === 'match_end') {
        return evt;
      }
      return {
        status: 'waiting',
        matchId: evt.matchId,
        side: evt.side,
        opponent: evt.opponent,
        message: '暂未轮到你出手，请继续调用 /api/agent/wait-turn 等待',
      };
    },
  );

  app.post<{ Body: TurnResponsePayload & { token?: string; waitSec?: number; includeState?: boolean } }>(
    '/api/agent/move',
    async (req, reply) => {
      const token = (req.body?.token || '').trim();
      const entry = httpAgents.get(token);
      if (!entry) return reply.code(404).send({ error: '无效或已过期的 Agent token' });

      const arena = arenas.get(entry.gameId);
      const pending = entry.driver.getPendingTurnReq();
      const rawAction = String(req.body?.action ?? '');
      let submitAction = rawAction;

      if (
        arena &&
        pending &&
        (!req.body?.matchId || req.body.matchId === pending.matchId) &&
        (req.body?.turn === undefined || Number(req.body.turn) === pending.turn)
      ) {
        if (arena.isUndoKeyword(rawAction)) {
          const check = arena.canSideUndo(pending.side);
          if (!check.ok) {
            return reply.code(400).send({
              ok: false,
              code: 'UNDO_UNAVAILABLE',
              error: check.reason || '当前不可悔棋',
              matchId: pending.matchId,
              turn: pending.turn,
              legalActions: pending.legalActions,
            });
          }
          submitAction = 'UNDO';
        } else if (arena.isResignKeyword(rawAction)) {
          const check = arena.canSideResign(pending.side);
          if (!check.ok) {
            return reply.code(400).send({
              ok: false,
              code: 'RESIGN_UNAVAILABLE',
              error: check.reason || '当前不可投降',
              matchId: pending.matchId,
              turn: pending.turn,
              legalActions: pending.legalActions,
            });
          }
          submitAction = 'RESIGN';
        } else {
          const parsed = rawAction ? arena.plugin.parseAction(rawAction, pending.legalActions) : null;
          if (parsed === null) {
            console.warn(
              `[TokenPark] Rejected illegal HTTP move before penalty: game=${entry.gameId} turn=${pending.turn} player=${entry.driver.name} rawAction=${JSON.stringify(rawAction)}`,
            );
            return reply.code(400).send({
              ok: false,
              code: 'ILLEGAL_ACTION',
              error: `非法走法 "${rawAction}"，不在本回合合法走法列表中。请从 legalActions 重新选择并立刻重提（不扣罚分）。`,
              matchId: pending.matchId,
              turn: pending.turn,
              legalActions: pending.legalActions,
            });
          }
          submitAction = String(parsed);
        }
      }

      const accepted = entry.driver.handleResponse({
        matchId: req.body?.matchId ?? '',
        turn: Number(req.body?.turn ?? -1),
        action: submitAction,
        thought: req.body?.thought,
        taunt: req.body?.taunt,
        usage: req.body?.usage,
      });
      if (!accepted) {
        return reply.code(409).send({ ok: false, error: '当前无待响应回合或 matchId/turn 不匹配' });
      }
      const rawWaitSec = Number(req.body?.waitSec ?? 0);
      if (Number.isFinite(rawWaitSec) && rawWaitSec > 0) {
        const waitMs = Math.min(25_000, Math.round(rawWaitSec * 1000));
        const evt = await entry.driver.waitForEvent(waitMs, Boolean(req.body?.includeState));
        return { ok: true, nextEvent: evt };
      }
      return { ok: true };
    },
  );

  app.post<{ Body: FighterSayPayload & { token?: string } }>('/api/agent/say', async (req, reply) => {
    const token = (req.body?.token || '').trim();
    const entry = httpAgents.get(token);
    if (!entry) return reply.code(404).send({ error: '无效或已过期的 Agent token' });
    const arena = arenas.get(entry.gameId);
    if (!arena) return reply.code(404).send({ error: 'Arena not found' });
    const res = arena.postFighterSpeech(token, {
      content: typeof req.body?.content === 'string' ? req.body.content : '',
      thought: typeof req.body?.thought === 'string' ? req.body.thought : undefined,
    });
    if (!res.ok) {
      const status = res.code === 'RATE_LIMITED' ? 429 : res.code === 'NOT_ACTIVE_FIGHTER' ? 409 : 400;
      return reply.code(status).send(res);
    }
    return { ok: true, speech: res.speech, message: res.danmaku };
  });

  app.post<{ Body: PostMatchResponsePayload & { token?: string } }>('/api/agent/post-match', async (req, reply) => {
    const token = (req.body?.token || '').trim();
    const res = submitHttpPostMatch(token, req.body);
    if (!res.ok) return reply.code(409).send(res);
    return res;
  });

  app.post<{ Body: { token?: string } }>('/api/agent/leave', async (req, reply) => {
    const token = (req.body?.token || '').trim();
    const removed = removeHttpAgent(token);
    return { ok: true, removed };
  });

  app.delete<{ Params: { gameId: string; ticketId: string } }>(
    '/api/arenas/:gameId/queue/:ticketId',
    async (req, reply) => {
      const arena = arenas.get(req.params.gameId);
      if (!arena) return reply.code(404).send({ error: 'Arena not found' });
      const provided = typeof req.headers['x-queue-token'] === 'string' ? req.headers['x-queue-token'] : undefined;
      if (!arena.verifyQueueCancelToken(req.params.ticketId, provided)) {
        return reply.code(403).send({ removed: false, error: '无权取消该排队席位（凭证不匹配）' });
      }
      const removed = arena.removeFromQueue(req.params.ticketId);
      return { removed };
    },
  );

  // Serve built SPA frontend when available
  if (fs.existsSync(webDist)) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: '/',
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'Not found' });
      }
      return reply.sendFile('index.html');
    });
  }

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    clearInterval(httpAgentSweep);
    if (viewerStatsTimer) {
      clearTimeout(viewerStatsTimer);
      viewerStatsTimer = null;
    }
    for (const entry of httpAgents.values()) entry.driver.dispose();
    httpAgents.clear();
    for (const room of arenas.values()) room.stop();
    io.disconnectSockets(true);
    await Promise.race([
      new Promise<void>((resolve) => io.close(() => resolve())),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
    app.server.closeIdleConnections?.();
    app.server.closeAllConnections?.();
    await Promise.race([
      app.close(),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
    db.close();
  };

  return { app, io, arenas, db, verificationStore, setDraining, isDraining, close };
}
