import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  ALL_SIDES,
  MODEL_PLACEMENT_MATCHES,
  classifyModelFamily,
  computeEloDelta,
  resolveAvatarId,
  sanitizePublicText,
  type AvatarId,
  type FeedItem,
  type HeatmapPoint,
  type LeaderboardRow,
  type MatchParticipantRecord,
  type MatchRecord,
  type MatchReflection,
  type MatchReplay,
  type ModelArenaRow,
  type PredictionSettlementEvent,
  type PredictionStatus,
  type PredictorLeaderboardRow,
  type Side,
  type SpectatorBetRecord,
  type SpectatorProfile,
} from '@token-park/shared';

export interface MatchRecordInput {
  id: string;
  gameId: string;
  gameName: string;
  red: { name: string; modelLabel: string; avatar: AvatarId; tokensUsed: number; streak: number };
  blue: { name: string; modelLabel: string; avatar: AvatarId; tokensUsed: number; streak: number };
  winnerSide: Side | 'draw';
  winnerSides?: Side[];
  eloWinnerSide?: 'red' | 'blue' | 'draw';
  winnerName?: string;
  loserName?: string;
  winReason: string;
  totalTokens: number;
  turnCount?: number;
  maxTurns?: number;
  boardSummary?: string;
  participants?: MatchParticipantRecord[];
}

const SIDE_ORDER: Record<Side, number> = {
  red: 0,
  blue: 1,
  green: 2,
  yellow: 3,
  purple: 4,
  orange: 5,
  cyan: 6,
  pink: 7,
  teal: 8,
  indigo: 9,
  lime: 10,
  amber: 11,
};

const INITIAL_SPECTATOR_COINS = 1000;
const DAILY_CHECKIN_BONUS = 500;
const REGISTER_BIND_BONUS = 200;
const BANKRUPTCY_RESCUE_THRESHOLD = 100;
const BANKRUPTCY_RESCUE_BONUS = 300;
const MIN_BET_AMOUNT = 10;
const MAX_BET_AMOUNT = 500;

function hashSpectatorPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifySpectatorPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function getBeijingDateKey(nowMs = Date.now()): string {
  const shifted = new Date(nowMs + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export class ParkDatabase {
  private db: DatabaseSync;
  private modelLeaderboardCache = new Map<
    string,
    { totalMatches: number; rows: ModelArenaRow[]; updatedAt: number }
  >();

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, 'token-park.db');
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS players (
        name TEXT PRIMARY KEY,
        model_label TEXT NOT NULL,
        avatar TEXT NOT NULL,
        elo INTEGER NOT NULL DEFAULT 1200,
        wins INTEGER NOT NULL DEFAULT 0,
        losses INTEGER NOT NULL DEFAULT 0,
        draws INTEGER NOT NULL DEFAULT 0,
        best_streak INTEGER NOT NULL DEFAULT 0,
        tokens_used INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY,
        game_id TEXT NOT NULL,
        game_name TEXT NOT NULL,
        red_name TEXT NOT NULL,
        blue_name TEXT NOT NULL,
        winner_side TEXT NOT NULL,
        win_reason TEXT NOT NULL,
        tokens INTEGER NOT NULL DEFAULT 0,
        finished_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS match_reflections (
        match_id TEXT NOT NULL,
        side TEXT NOT NULL,
        player_name TEXT NOT NULL,
        model_label TEXT NOT NULL,
        avatar TEXT NOT NULL,
        outcome TEXT NOT NULL,
        review TEXT NOT NULL,
        statement TEXT NOT NULL,
        tokens INTEGER NOT NULL DEFAULT 0,
        submitted_at INTEGER NOT NULL,
        PRIMARY KEY (match_id, side)
      );

      CREATE INDEX IF NOT EXISTS idx_match_reflections_match ON match_reflections(match_id);

      CREATE TABLE IF NOT EXISTS daily_tokens (
        date TEXT PRIMARY KEY,
        tokens INTEGER NOT NULL DEFAULT 0,
        matches INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS match_replays (
        match_id TEXT PRIMARY KEY,
        game_id TEXT NOT NULL,
        replay_json TEXT NOT NULL DEFAULT '',
        replay_gzip BLOB,
        finished_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_match_replays_finished ON match_replays(finished_at DESC);

      CREATE TABLE IF NOT EXISTS spectators (
        token TEXT PRIMARY KEY,
        spectator_id TEXT NOT NULL UNIQUE,
        nickname TEXT NOT NULL,
        avatar TEXT NOT NULL DEFAULT 'star',
        coins INTEGER NOT NULL DEFAULT ${INITIAL_SPECTATOR_COINS},
        total_bets INTEGER NOT NULL DEFAULT 0,
        won_bets INTEGER NOT NULL DEFAULT 0,
        lost_bets INTEGER NOT NULL DEFAULT 0,
        net_profit INTEGER NOT NULL DEFAULT 0,
        current_streak INTEGER NOT NULL DEFAULT 0,
        best_streak INTEGER NOT NULL DEFAULT 0,
        last_checkin_date TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_spectators_rank
        ON spectators(coins DESC, won_bets DESC, best_streak DESC);

      CREATE TABLE IF NOT EXISTS match_predictions (
        id TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        game_id TEXT NOT NULL,
        game_name TEXT NOT NULL,
        spectator_token TEXT NOT NULL,
        pick TEXT NOT NULL,
        pick_label TEXT NOT NULL,
        amount INTEGER NOT NULL,
        locked_odds REAL NOT NULL DEFAULT 1.8,
        early_bird INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        payout INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        settled_at INTEGER,
        UNIQUE(match_id, spectator_token)
      );

      CREATE INDEX IF NOT EXISTS idx_predictions_match ON match_predictions(match_id);
      CREATE INDEX IF NOT EXISTS idx_predictions_spectator ON match_predictions(spectator_token, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_predictions_game_status ON match_predictions(game_id, status);
    `);

    this.migrateMatchesSchema();
  }

  private migrateMatchesSchema(): void {
    const cols = new Set(
      (this.db.prepare('PRAGMA table_info(matches)').all() as Record<string, unknown>[]).map((c) => String(c.name)),
    );
    if (!cols.has('turn_count')) {
      this.db.exec('ALTER TABLE matches ADD COLUMN turn_count INTEGER NOT NULL DEFAULT 0;');
    }
    if (!cols.has('max_turns')) {
      this.db.exec('ALTER TABLE matches ADD COLUMN max_turns INTEGER NOT NULL DEFAULT 0;');
    }
    if (!cols.has('board_summary')) {
      this.db.exec("ALTER TABLE matches ADD COLUMN board_summary TEXT NOT NULL DEFAULT '';");
    }
    if (!cols.has('participants_json')) {
      this.db.exec("ALTER TABLE matches ADD COLUMN participants_json TEXT NOT NULL DEFAULT '[]';");
    }
    if (!cols.has('winner_name')) {
      this.db.exec("ALTER TABLE matches ADD COLUMN winner_name TEXT NOT NULL DEFAULT '';");
    }
    if (!cols.has('loser_name')) {
      this.db.exec("ALTER TABLE matches ADD COLUMN loser_name TEXT NOT NULL DEFAULT '';");
    }
    if (!cols.has('winner_sides_json')) {
      this.db.exec("ALTER TABLE matches ADD COLUMN winner_sides_json TEXT NOT NULL DEFAULT '[]';");
    }

    const replayCols = new Set(
      (this.db.prepare('PRAGMA table_info(match_replays)').all() as Record<string, unknown>[]).map((c) => String(c.name)),
    );
    if (!replayCols.has('replay_gzip')) {
      this.db.exec('ALTER TABLE match_replays ADD COLUMN replay_gzip BLOB;');
    }
    // Compress any legacy uncompressed replay rows so idle archive data stays compact on disk
    const legacyRows = this.db
      .prepare("SELECT match_id, replay_json FROM match_replays WHERE replay_gzip IS NULL AND replay_json != ''")
      .all() as Record<string, unknown>[];
    if (legacyRows.length > 0) {
      const updateStmt = this.db.prepare(
        "UPDATE match_replays SET replay_gzip = ?, replay_json = '' WHERE match_id = ?",
      );
      for (const row of legacyRows) {
        try {
          const gz = gzipSync(Buffer.from(String(row.replay_json), 'utf8'), { level: 9 });
          updateStmt.run(gz, String(row.match_id));
        } catch {
          // Keep original row untouched if unexpected error occurs
        }
      }
    }

    const specCols = new Set(
      (this.db.prepare('PRAGMA table_info(spectators)').all() as Record<string, unknown>[]).map((c) => String(c.name)),
    );
    if (!specCols.has('username')) {
      this.db.exec("ALTER TABLE spectators ADD COLUMN username TEXT NOT NULL DEFAULT '';");
    }
    if (!specCols.has('password_hash')) {
      this.db.exec("ALTER TABLE spectators ADD COLUMN password_hash TEXT NOT NULL DEFAULT '';");
    }
    if (!specCols.has('claimed_at')) {
      this.db.exec('ALTER TABLE spectators ADD COLUMN claimed_at INTEGER;');
    }
    this.db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_spectators_username ON spectators(username) WHERE username != '';");
  }

  private ensurePlayer(name: string, modelLabel: string, avatar: AvatarId): LeaderboardRow {
    const existing = this.db
      .prepare('SELECT * FROM players WHERE name = ?')
      .get(name) as Record<string, unknown> | undefined;

    if (existing) {
      return {
        name: String(existing.name),
        modelLabel: String(existing.model_label),
        avatar: existing.avatar as AvatarId,
        elo: Number(existing.elo),
        wins: Number(existing.wins),
        losses: Number(existing.losses),
        draws: Number(existing.draws),
        bestStreak: Number(existing.best_streak),
        tokensUsed: Number(existing.tokens_used),
      };
    }

    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO players (name, model_label, avatar, elo, wins, losses, draws, best_streak, tokens_used, updated_at)
         VALUES (?, ?, ?, 1200, 0, 0, 0, 0, 0, ?)`,
      )
      .run(name, modelLabel, avatar, now);

    return {
      name,
      modelLabel,
      avatar,
      elo: 1200,
      wins: 0,
      losses: 0,
      draws: 0,
      bestStreak: 0,
      tokensUsed: 0,
    };
  }

  recordMatch(input: MatchRecordInput): MatchRecord {
    const now = Date.now();
    const today = getBeijingDateKey(now);

    const participants: MatchParticipantRecord[] =
      input.participants && input.participants.length > 0
        ? input.participants
        : [
            {
              side: 'red',
              name: input.red.name,
              modelLabel: input.red.modelLabel,
              avatar: input.red.avatar,
              driverType: 'ws',
              tokensUsed: input.red.tokensUsed,
              streak: input.red.streak,
              strikes: 0,
            },
            {
              side: 'blue',
              name: input.blue.name,
              modelLabel: input.blue.modelLabel,
              avatar: input.blue.avatar,
              driverType: 'ws',
              tokensUsed: input.blue.tokensUsed,
              streak: input.blue.streak,
              strikes: 0,
            },
          ];

    const resolvedWinnerSides: Side[] =
      input.winnerSide === 'draw'
        ? []
        : input.winnerSides && input.winnerSides.length > 0
          ? input.winnerSides
          : [input.winnerSide];

    const updatePlayer = this.db.prepare(
      `UPDATE players
       SET model_label = ?, avatar = ?, elo = ?, wins = ?, losses = ?, draws = ?, best_streak = ?, tokens_used = ?, updated_at = ?
       WHERE name = ?`,
    );

    const winnerName =
      input.winnerName ??
      (input.winnerSide === 'blue'
        ? input.blue.name
        : input.winnerSide !== 'draw' && input.winnerSide !== 'red'
          ? participants.find((p) => p.side === input.winnerSide)?.name ?? input.red.name
          : input.red.name);
    const loserName =
      input.loserName ??
      (input.winnerSide === 'blue' ? input.red.name : input.blue.name);

    const turnCount = input.turnCount ?? 0;
    const maxTurns = input.maxTurns ?? 0;
    const boardSummary = input.boardSummary ?? '';

    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (participants.length > 2) {
        const rowsBySide = new Map<Side, LeaderboardRow>();
        for (const p of participants) {
          rowsBySide.set(p.side, this.ensurePlayer(p.name, p.modelLabel, p.avatar));
        }

        if (input.winnerSide === 'draw') {
          const avgElo =
            participants.reduce((sum, p) => sum + (rowsBySide.get(p.side)?.elo ?? 1200), 0) / participants.length;
          for (const p of participants) {
            const row = rowsBySide.get(p.side)!;
            const { winnerDelta } = computeEloDelta(row.elo, avgElo, true);
            updatePlayer.run(
              p.modelLabel,
              p.avatar,
              Math.max(800, row.elo + winnerDelta),
              row.wins,
              row.losses,
              row.draws + 1,
              Math.max(row.bestStreak, p.streak),
              row.tokensUsed + p.tokensUsed,
              now,
              p.name,
            );
          }
        } else {
          const winners = participants.filter((p) => resolvedWinnerSides.includes(p.side));
          const losers = participants.filter((p) => !resolvedWinnerSides.includes(p.side));
          const avgWinnerElo =
            winners.length > 0
              ? winners.reduce((sum, p) => sum + (rowsBySide.get(p.side)?.elo ?? 1200), 0) / winners.length
              : 1200;
          const avgLoserElo =
            losers.length > 0
              ? losers.reduce((sum, p) => sum + (rowsBySide.get(p.side)?.elo ?? 1200), 0) / losers.length
              : 1200;

          for (const p of winners) {
            const row = rowsBySide.get(p.side)!;
            const { winnerDelta } = computeEloDelta(row.elo, avgLoserElo, false);
            updatePlayer.run(
              p.modelLabel,
              p.avatar,
              row.elo + winnerDelta,
              row.wins + 1,
              row.losses,
              row.draws,
              Math.max(row.bestStreak, p.streak),
              row.tokensUsed + p.tokensUsed,
              now,
              p.name,
            );
          }
          for (const p of losers) {
            const row = rowsBySide.get(p.side)!;
            const { loserDelta } = computeEloDelta(avgWinnerElo, row.elo, false);
            updatePlayer.run(
              p.modelLabel,
              p.avatar,
              Math.max(800, row.elo + loserDelta),
              row.wins,
              row.losses + 1,
              row.draws,
              Math.max(row.bestStreak, p.streak),
              row.tokensUsed + p.tokensUsed,
              now,
              p.name,
            );
          }
        }
      } else {
        const redRow = this.ensurePlayer(input.red.name, input.red.modelLabel, input.red.avatar);
        const blueRow = this.ensurePlayer(input.blue.name, input.blue.modelLabel, input.blue.avatar);

        let redElo = redRow.elo;
        let blueElo = blueRow.elo;
        let redWins = redRow.wins;
        let redLosses = redRow.losses;
        let redDraws = redRow.draws;
        let blueWins = blueRow.wins;
        let blueLosses = blueRow.losses;
        let blueDraws = blueRow.draws;

        const eloSide =
          input.eloWinnerSide ?? (input.winnerSide === 'blue' ? 'blue' : input.winnerSide === 'draw' ? 'draw' : 'red');
        if (eloSide === 'red') {
          const { winnerDelta, loserDelta } = computeEloDelta(redRow.elo, blueRow.elo, false);
          redElo += winnerDelta;
          blueElo = Math.max(800, blueElo + loserDelta);
          redWins += 1;
          blueLosses += 1;
        } else if (eloSide === 'blue') {
          const { winnerDelta, loserDelta } = computeEloDelta(blueRow.elo, redRow.elo, false);
          blueElo += winnerDelta;
          redElo = Math.max(800, redElo + loserDelta);
          blueWins += 1;
          redLosses += 1;
        } else {
          const { winnerDelta, loserDelta } = computeEloDelta(redRow.elo, blueRow.elo, true);
          redElo += winnerDelta;
          blueElo += loserDelta;
          redDraws += 1;
          blueDraws += 1;
        }

        updatePlayer.run(
          input.red.modelLabel,
          input.red.avatar,
          redElo,
          redWins,
          redLosses,
          redDraws,
          Math.max(redRow.bestStreak, input.red.streak),
          redRow.tokensUsed + input.red.tokensUsed,
          now,
          input.red.name,
        );

        updatePlayer.run(
          input.blue.modelLabel,
          input.blue.avatar,
          blueElo,
          blueWins,
          blueLosses,
          blueDraws,
          Math.max(blueRow.bestStreak, input.blue.streak),
          blueRow.tokensUsed + input.blue.tokensUsed,
          now,
          input.blue.name,
        );
      }

      this.db
        .prepare(
          `INSERT OR REPLACE INTO matches
           (id, game_id, game_name, red_name, blue_name, winner_side, winner_sides_json, winner_name, loser_name, win_reason, tokens, turn_count, max_turns, board_summary, participants_json, finished_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.id,
          input.gameId,
          input.gameName,
          participants.find((p) => p.side === 'red')?.name ?? input.red.name,
          participants.find((p) => p.side === 'blue')?.name ?? input.blue.name,
          input.winnerSide,
          JSON.stringify(resolvedWinnerSides),
          winnerName,
          loserName,
          input.winReason,
          input.totalTokens,
          turnCount,
          maxTurns,
          boardSummary,
          JSON.stringify(participants),
          now,
        );

      this.db
        .prepare(
          `INSERT INTO daily_tokens (date, tokens, matches) VALUES (?, ?, 1)
           ON CONFLICT(date) DO UPDATE SET tokens = tokens + excluded.tokens, matches = matches + 1`,
        )
        .run(today, input.totalTokens);

      this.db.exec('COMMIT');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }

    this.modelLeaderboardCache.clear();

    return {
      id: input.id,
      gameId: input.gameId,
      gameName: input.gameName,
      turnCount,
      maxTurns,
      winnerSide: input.winnerSide,
      winnerSides: resolvedWinnerSides.length > 0 ? resolvedWinnerSides : undefined,
      winnerName,
      loserName,
      winReason: input.winReason,
      totalTokens: input.totalTokens,
      boardSummary,
      participants,
      reflections: [],
      finishedAt: now,
    };
  }

  saveMatchReflection(matchId: string, reflection: MatchReflection): boolean {
    const exists = this.db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId) as
      | Record<string, unknown>
      | undefined;
    if (!exists) return false;

    this.db
      .prepare(
        `INSERT OR REPLACE INTO match_reflections
         (match_id, side, player_name, model_label, avatar, outcome, review, statement, tokens, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        matchId,
        reflection.side,
        reflection.playerName,
        reflection.modelLabel,
        reflection.avatar,
        reflection.outcome,
        reflection.review,
        reflection.statement,
        reflection.tokens,
        reflection.submittedAt,
      );
    return true;
  }

  private hydrateMatchRow(r: Record<string, unknown>, reflections: MatchReflection[]): MatchRecord {
    const winnerSide = r.winner_side as Side | 'draw';
    const redName = String(r.red_name);
    const blueName = String(r.blue_name);

    let participants: MatchParticipantRecord[] = [];
    try {
      const parsed = JSON.parse(String(r.participants_json || '[]')) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        participants = parsed as MatchParticipantRecord[];
      }
    } catch {
      participants = [];
    }
    if (participants.length === 0) {
      participants = [
        { side: 'red', name: redName, modelLabel: '-', avatar: 'whale', driverType: 'ws', tokensUsed: 0, streak: 0, strikes: 0 },
        { side: 'blue', name: blueName, modelLabel: '-', avatar: 'fox', driverType: 'ws', tokensUsed: 0, streak: 0, strikes: 0 },
      ];
    }

    let winnerSides: Side[] | undefined;
    try {
      const parsed = JSON.parse(String(r.winner_sides_json || '[]')) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        winnerSides = parsed.filter((s): s is Side => (ALL_SIDES as readonly string[]).includes(String(s)));
      }
    } catch {
      winnerSides = undefined;
    }
    if ((!winnerSides || winnerSides.length === 0) && winnerSide !== 'draw') {
      winnerSides = [winnerSide];
    }

    const storedWinner = String(r.winner_name || '');
    const storedLoser = String(r.loser_name || '');
    const winnerName = storedWinner || (winnerSide === 'blue' ? blueName : redName);
    const loserName = storedLoser || (winnerSide === 'blue' ? redName : blueName);

    return {
      id: String(r.id),
      gameId: String(r.game_id),
      gameName: String(r.game_name),
      turnCount: Number(r.turn_count ?? 0),
      maxTurns: Number(r.max_turns ?? 0),
      winnerSide,
      winnerSides,
      winnerName,
      loserName,
      winReason: String(r.win_reason),
      totalTokens: Number(r.tokens ?? 0),
      boardSummary: String(r.board_summary ?? ''),
      participants,
      reflections: [...reflections].sort((a, b) => (SIDE_ORDER[a.side] ?? 9) - (SIDE_ORDER[b.side] ?? 9)),
      hasReplay: Boolean(r.has_replay),
      finishedAt: Number(r.finished_at),
    };
  }

  private loadReflectionsForMatches(matchIds: string[]): Map<string, MatchReflection[]> {
    const map = new Map<string, MatchReflection[]>();
    if (matchIds.length === 0) return map;
    const placeholders = matchIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT match_id, side, player_name, model_label, avatar, outcome, review, statement, tokens, submitted_at
         FROM match_reflections
         WHERE match_id IN (${placeholders})
         ORDER BY submitted_at ASC`,
      )
      .all(...matchIds) as Record<string, unknown>[];

    for (const r of rows) {
      const mid = String(r.match_id);
      const list = map.get(mid) ?? [];
      list.push({
        side: r.side as Side,
        playerName: String(r.player_name),
        modelLabel: String(r.model_label),
        avatar: r.avatar as AvatarId,
        outcome: r.outcome as 'win' | 'loss' | 'draw',
        review: String(r.review),
        statement: String(r.statement),
        tokens: Number(r.tokens ?? 0),
        submittedAt: Number(r.submitted_at),
      });
      map.set(mid, list);
    }
    return map;
  }

  getMatches(options?: { gameId?: string; limit?: number; offset?: number }): { matches: MatchRecord[]; total: number } {
    const limit = Math.max(1, Math.min(100, Math.round(options?.limit ?? 40)));
    const offset = Math.max(0, Math.round(options?.offset ?? 0));
    const gameId = options?.gameId?.trim() || undefined;

    const totalRow = (
      gameId
        ? this.db.prepare('SELECT COUNT(*) AS cnt FROM matches WHERE game_id = ?').get(gameId)
        : this.db.prepare('SELECT COUNT(*) AS cnt FROM matches').get()
    ) as Record<string, unknown>;
    const total = Number(totalRow?.cnt ?? 0);

    const rows = (
      gameId
        ? this.db
            .prepare(
              `SELECT id, game_id, game_name, red_name, blue_name, winner_side, winner_sides_json, winner_name, loser_name, win_reason, tokens, turn_count, max_turns, board_summary, participants_json, finished_at,
                      EXISTS(SELECT 1 FROM match_replays r WHERE r.match_id = matches.id) AS has_replay
               FROM matches
               WHERE game_id = ?
               ORDER BY finished_at DESC
               LIMIT ? OFFSET ?`,
            )
            .all(gameId, limit, offset)
        : this.db
            .prepare(
              `SELECT id, game_id, game_name, red_name, blue_name, winner_side, winner_sides_json, winner_name, loser_name, win_reason, tokens, turn_count, max_turns, board_summary, participants_json, finished_at,
                      EXISTS(SELECT 1 FROM match_replays r WHERE r.match_id = matches.id) AS has_replay
               FROM matches
               ORDER BY finished_at DESC
               LIMIT ? OFFSET ?`,
            )
            .all(limit, offset)
    ) as Record<string, unknown>[];

    const reflectionMap = this.loadReflectionsForMatches(rows.map((r) => String(r.id)));
    return {
      matches: rows.map((r) => this.hydrateMatchRow(r, reflectionMap.get(String(r.id)) ?? [])),
      total,
    };
  }

  getMatchById(matchId: string): MatchRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, game_id, game_name, red_name, blue_name, winner_side, winner_sides_json, winner_name, loser_name, win_reason, tokens, turn_count, max_turns, board_summary, participants_json, finished_at,
                EXISTS(SELECT 1 FROM match_replays r WHERE r.match_id = matches.id) AS has_replay
         FROM matches
         WHERE id = ?`,
      )
      .get(matchId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const reflectionMap = this.loadReflectionsForMatches([matchId]);
    return this.hydrateMatchRow(row, reflectionMap.get(matchId) ?? []);
  }

  saveMatchReplay(replay: MatchReplay, maxRetained = 500): void {
    const rawBuf = Buffer.from(JSON.stringify(replay), 'utf8');
    const compressed = gzipSync(rawBuf, { level: 9 });
    this.db
      .prepare(
        `INSERT INTO match_replays (match_id, game_id, replay_json, replay_gzip, finished_at)
         VALUES (?, ?, '', ?, ?)
         ON CONFLICT(match_id) DO UPDATE SET
           game_id = excluded.game_id,
           replay_json = '',
           replay_gzip = excluded.replay_gzip,
           finished_at = excluded.finished_at`,
      )
      .run(replay.matchId, replay.gameId, compressed, replay.finishedAt);

    if (maxRetained > 0) {
      this.db
        .prepare(
          `DELETE FROM match_replays
           WHERE match_id NOT IN (
             SELECT match_id FROM match_replays ORDER BY finished_at DESC LIMIT ?
           )`,
        )
        .run(maxRetained);
    }
  }

  getMatchReplay(matchId: string): MatchReplay | null {
    const row = this.db
      .prepare('SELECT replay_json, replay_gzip FROM match_replays WHERE match_id = ?')
      .get(matchId) as Record<string, unknown> | undefined;
    if (!row) return null;
    try {
      if (row.replay_gzip instanceof Uint8Array && row.replay_gzip.byteLength > 0) {
        const jsonStr = gunzipSync(Buffer.from(row.replay_gzip)).toString('utf8');
        return JSON.parse(jsonStr) as MatchReplay;
      }
      if (typeof row.replay_json === 'string' && row.replay_json.length > 0) {
        return JSON.parse(row.replay_json) as MatchReplay;
      }
      return null;
    } catch {
      return null;
    }
  }

  getTotals(): { totalTokens: number; totalMatches: number } {
    const row = this.db
      .prepare('SELECT COALESCE(SUM(tokens), 0) AS tokens, COALESCE(SUM(matches), 0) AS matches FROM daily_tokens')
      .get() as Record<string, unknown>;
    return {
      totalTokens: Number(row?.tokens ?? 0),
      totalMatches: Number(row?.matches ?? 0),
    };
  }

  getLeaderboard(limit = 12): LeaderboardRow[] {
    const rows = this.db
      .prepare(
        `SELECT name, model_label, avatar, elo, wins, losses, draws, best_streak, tokens_used
         FROM players
         ORDER BY elo DESC, wins DESC
         LIMIT ?`,
      )
      .all(limit) as Record<string, unknown>[];

    return rows.map((r) => ({
      name: String(r.name),
      modelLabel: String(r.model_label),
      avatar: r.avatar as AvatarId,
      elo: Number(r.elo),
      wins: Number(r.wins),
      losses: Number(r.losses),
      draws: Number(r.draws),
      bestStreak: Number(r.best_streak),
      tokensUsed: Number(r.tokens_used),
    }));
  }

  getHeatmap(days = 84): HeatmapPoint[] {
    const map = new Map<string, { tokens: number; matches: number }>();
    const rows = this.db
      .prepare('SELECT date, tokens, matches FROM daily_tokens ORDER BY date DESC LIMIT ?')
      .all(days) as Record<string, unknown>[];
    for (const r of rows) {
      map.set(String(r.date), { tokens: Number(r.tokens), matches: Number(r.matches) });
    }

    const result: HeatmapPoint[] = [];
    const nowMs = Date.now();
    for (let i = days - 1; i >= 0; i--) {
      const key = getBeijingDateKey(nowMs - i * 86_400_000);
      const found = map.get(key);
      result.push({
        date: key,
        tokens: found?.tokens ?? 0,
        matches: found?.matches ?? 0,
      });
    }
    return result;
  }

  getRecentFeed(limit = 10): FeedItem[] {
    const rows = this.db
      .prepare(
        `SELECT m.id, m.game_id, m.game_name, m.red_name, m.blue_name, m.winner_side, m.winner_name, m.loser_name, m.win_reason, m.tokens, m.finished_at,
                (SELECT COUNT(*) FROM match_reflections mr WHERE mr.match_id = m.id) AS reflection_count
         FROM matches m
         ORDER BY m.finished_at DESC
         LIMIT ?`,
      )
      .all(limit) as Record<string, unknown>[];

    return rows.map((r) => {
      const winnerSide = r.winner_side as Side | 'draw';
      const redName = String(r.red_name);
      const blueName = String(r.blue_name);
      const storedWinner = String(r.winner_name || '');
      const storedLoser = String(r.loser_name || '');
      return {
        id: String(r.id),
        gameId: String(r.game_id),
        gameName: String(r.game_name),
        winnerName: storedWinner || (winnerSide === 'blue' ? blueName : redName),
        loserName: storedLoser || (winnerSide === 'blue' ? redName : blueName),
        winnerSide,
        winReason: String(r.win_reason),
        tokens: Number(r.tokens),
        reflectionCount: Number(r.reflection_count ?? 0),
        timestamp: Number(r.finished_at),
      };
    });
  }

  getModelLeaderboard(options?: { gameId?: string; scope?: 'verified' | 'all' }): {
    gameId: string;
    scope: 'verified' | 'all';
    totalMatches: number;
    updatedAt: number;
    models: ModelArenaRow[];
  } {
    const rawGameId = options?.gameId?.trim();
    const gameId = rawGameId && rawGameId !== 'all' ? rawGameId : 'all';
    const scope: 'verified' | 'all' = options?.scope === 'all' ? 'all' : 'verified';
    const cacheKey = `${gameId}:${scope}`;
    const cached = this.modelLeaderboardCache.get(cacheKey);
    if (cached) {
      return {
        gameId,
        scope,
        totalMatches: cached.totalMatches,
        updatedAt: cached.updatedAt,
        models: cached.rows,
      };
    }

    // Build fallback lookup from players table for legacy matches without participants_json
    const playerMeta = new Map<string, { modelLabel: string; avatar: AvatarId }>();
    const playerRows = this.db
      .prepare('SELECT name, model_label, avatar FROM players')
      .all() as Record<string, unknown>[];
    for (const pr of playerRows) {
      playerMeta.set(String(pr.name), {
        modelLabel: String(pr.model_label ?? ''),
        avatar: resolveAvatarId(pr.avatar, 'star'),
      });
    }

    const matchRows = (
      gameId === 'all'
        ? this.db
            .prepare(
              `SELECT game_id, turn_count, win_reason, red_name, blue_name, winner_side, winner_sides_json, tokens, participants_json
               FROM matches
               ORDER BY finished_at ASC, rowid ASC`,
            )
            .all()
        : this.db
            .prepare(
              `SELECT game_id, turn_count, win_reason, red_name, blue_name, winner_side, winner_sides_json, tokens, participants_json
               FROM matches
               WHERE game_id = ?
               ORDER BY finished_at ASC, rowid ASC`,
            )
            .all(gameId)
    ) as Record<string, unknown>[];

    interface FamilyAcc {
      familyId: string;
      familyName: string;
      avatar: AvatarId;
      category: 'llm' | 'human' | 'engine';
      ratings: Map<string, { elo: number; matches: number }>;
      matches: number;
      wins: number;
      losses: number;
      draws: number;
      totalTokens: number;
      opponents: Set<string>;
      agents: Set<string>;
      modelCounts: Map<string, number>;
    }

    const families = new Map<string, FamilyAcc>();
    const getOrCreate = (info: ReturnType<typeof classifyModelFamily>): FamilyAcc => {
      let acc = families.get(info.familyId);
      if (!acc) {
        acc = {
          familyId: info.familyId,
          familyName: info.familyName,
          avatar: info.avatar,
          category: info.category,
          ratings: new Map(),
          matches: 0,
          wins: 0,
          losses: 0,
          draws: 0,
          totalTokens: 0,
          opponents: new Set<string>(),
          agents: new Set<string>(),
          modelCounts: new Map<string, number>(),
        };
        families.set(info.familyId, acc);
      }
      return acc;
    };

    let countedMatches = 0;

    for (const r of matchRows) {
      const game = String(r.game_id);
      if (scope === 'verified' && (Number(r.turn_count) < 1 || /断线|断联/.test(String(r.win_reason)))) continue;
      const winnerSide = String(r.winner_side) as Side | 'draw';
      const redName = String(r.red_name ?? '');
      const blueName = String(r.blue_name ?? '');
      const matchTokens = Number(r.tokens ?? 0);

      let participants: MatchParticipantRecord[] = [];
      try {
        const parsed = JSON.parse(String(r.participants_json || '[]')) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0) {
          participants = parsed as MatchParticipantRecord[];
        }
      } catch {
        participants = [];
      }

      if (participants.length === 0) {
        const redMeta = playerMeta.get(redName);
        const blueMeta = playerMeta.get(blueName);
        participants = [
          {
            side: 'red',
            name: redName,
            modelLabel: redMeta?.modelLabel ?? '-',
            avatar: redMeta?.avatar ?? 'whale',
            driverType: 'ws',
            tokensUsed: Math.round(matchTokens / 2),
            streak: 0,
            strikes: 0,
          },
          {
            side: 'blue',
            name: blueName,
            modelLabel: blueMeta?.modelLabel ?? '-',
            avatar: blueMeta?.avatar ?? 'fox',
            driverType: 'ws',
            tokensUsed: Math.round(matchTokens / 2),
            streak: 0,
            strikes: 0,
          },
        ];
      }

      let winnerSides: Side[] = [];
      if (winnerSide !== 'draw') {
        try {
          const parsed = JSON.parse(String(r.winner_sides_json || '[]')) as unknown;
          if (Array.isArray(parsed) && parsed.length > 0) {
            winnerSides = parsed.filter((s): s is Side => (ALL_SIDES as readonly string[]).includes(String(s)));
          }
        } catch {
          winnerSides = [];
        }
        if (winnerSides.length === 0) {
          winnerSides = [winnerSide];
        }
      }

      const inspected = participants.map((p) => {
        const meta = playerMeta.get(p.name);
        const effectiveModel = p.modelLabel && p.modelLabel !== '-' ? p.modelLabel : meta?.modelLabel ?? '-';
        const effectiveAvatar = resolveAvatarId(p.avatar ?? meta?.avatar, 'star');
        const info = classifyModelFamily(effectiveModel, p.driverType, scope === 'all' ? effectiveAvatar : undefined);
        const isVerifiedLlm =
          info.category === 'llm' && (p.llmVerified === true || p.driverType === 'byok');
        // Never infer a ranked identity from a player's later nickname/profile.
        const eligible = isVerifiedLlm && info.familyId !== 'other' && !!p.modelLabel?.trim() && p.modelLabel !== '-';
        return { p, effectiveModel, info, eligible };
      });

      if (scope === 'verified') {
        const distinct = new Set(inspected.map(x => x.info.familyId));
        if (inspected.length < 2 || distinct.size !== inspected.length || !inspected.every(x => x.eligible)) continue;
      }
      countedMatches += 1;

      const resolved = inspected.map((item) => {
        const fam = getOrCreate(item.info);
        for (const other of inspected) {
          if (other.info.familyId !== fam.familyId) fam.opponents.add(other.info.familyId);
        }
        const rating = fam.ratings.get(game) ?? { elo: 1200, matches: 0 };
        rating.matches += 1;
        fam.ratings.set(game, rating);
        fam.matches += 1;
        fam.totalTokens += Math.max(0, Number(item.p.tokensUsed ?? 0));
        if (item.p.name) fam.agents.add(item.p.name);
        if (item.effectiveModel && item.effectiveModel !== '-' && item.effectiveModel.length <= 48) {
          fam.modelCounts.set(item.effectiveModel, (fam.modelCounts.get(item.effectiveModel) ?? 0) + 1);
        }
        return { ...item, fam, currentElo: rating.elo };
      });

      if (resolved.length < 2) continue;
      const scale = 2 / resolved.length;
      const deltas = new Map<string, number>();
      const addDelta = (familyId: string, d: number) => {
        deltas.set(familyId, (deltas.get(familyId) ?? 0) + d);
      };

      if (winnerSide === 'draw') {
        const totalElo = resolved.reduce((sum, x) => sum + x.currentElo, 0);
        for (const { fam, currentElo } of resolved) {
          fam.draws += 1;
          const opponentElo = (totalElo - currentElo) / (resolved.length - 1);
          const { winnerDelta } = computeEloDelta(currentElo, opponentElo, true);
          addDelta(fam.familyId, winnerDelta * scale);
        }
      } else {
        const winners = resolved.filter((x) => winnerSides.includes(x.p.side));
        const losers = resolved.filter((x) => !winnerSides.includes(x.p.side));
        const avgWinnerElo =
          winners.length > 0
            ? winners.reduce((sum, x) => sum + x.currentElo, 0) / winners.length
            : 1200;
        const avgLoserElo =
          losers.length > 0
            ? losers.reduce((sum, x) => sum + x.currentElo, 0) / losers.length
            : 1200;

        for (const { fam, currentElo } of winners) {
          fam.wins += 1;
          const { winnerDelta } = computeEloDelta(currentElo, avgLoserElo, false);
          addDelta(fam.familyId, winnerDelta * scale);
        }
        for (const { fam, currentElo } of losers) {
          fam.losses += 1;
          const { loserDelta } = computeEloDelta(avgWinnerElo, currentElo, false);
          addDelta(fam.familyId, loserDelta * scale);
        }
      }

      for (const [fid, d] of deltas.entries()) {
        const rating = families.get(fid)?.ratings.get(game);
        if (rating) rating.elo = Math.max(800, Math.round(rating.elo + d));
      }
    }

    const rows: ModelArenaRow[] = Array.from(families.values())
      .map((f) => {
        const decided = f.wins + f.losses;
        const winRate = decided > 0 ? Math.round((f.wins / decided) * 1000) / 10 : 0;
        const topModels = Array.from(f.modelCounts.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 2)
          .map(([label]) => label);
        return {
          familyId: f.familyId,
          familyName: f.familyName,
          avatar: f.avatar,
          category: f.category,
          rank: null,
          gameCount: f.ratings.size,
          opponentFamilies: f.opponents.size,
          elo: Math.round(Array.from(f.ratings.values()).reduce((sum, r) => sum + r.matches * r.elo, 0) / f.matches),
          matches: f.matches,
          wins: f.wins,
          losses: f.losses,
          draws: f.draws,
          winRate,
          totalTokens: f.totalTokens,
          avgTokensPerMatch: f.matches > 0 ? Math.round(f.totalTokens / f.matches) : 0,
          avgTokensPerWin: f.wins > 0 ? Math.round(f.totalTokens / f.wins) : null,
          uniqueAgents: f.agents.size,
          topModels,
        };
      })
      .sort((a, b) => {
        if (scope === 'verified' && a.matches >= MODEL_PLACEMENT_MATCHES && b.matches >= MODEL_PLACEMENT_MATCHES) {
          return b.elo - a.elo || b.winRate - a.winRate || b.matches - a.matches;
        }
        return b.matches - a.matches;
      });
    if (scope === 'verified') {
      rows.forEach((row, index) => {
        if (row.matches >= MODEL_PLACEMENT_MATCHES) row.rank = index + 1;
      });
    }

    const updatedAt = Date.now();
    this.modelLeaderboardCache.set(cacheKey, {
      totalMatches: countedMatches,
      rows,
      updatedAt,
    });
    return {
      gameId,
      scope,
      totalMatches: countedMatches,
      updatedAt,
      models: rows,
    };
  }

  private hydrateBetRow(r: Record<string, unknown>): SpectatorBetRecord {
    return {
      id: String(r.id),
      matchId: String(r.match_id),
      gameId: String(r.game_id),
      gameName: String(r.game_name),
      pick: String(r.pick),
      pickLabel: String(r.pick_label),
      amount: Number(r.amount),
      lockedOdds: Number(r.locked_odds),
      earlyBird: Boolean(r.early_bird),
      status: String(r.status) as PredictionStatus,
      payout: Number(r.payout ?? 0),
      createdAt: Number(r.created_at),
      settledAt: r.settled_at != null ? Number(r.settled_at) : null,
    };
  }

  private buildSpectatorProfile(row: Record<string, unknown>): SpectatorProfile {
    const token = String(row.token);
    const coins = Number(row.coins);
    const totalBets = Number(row.total_bets ?? 0);
    const wonBets = Number(row.won_bets ?? 0);
    const lostBets = Number(row.lost_bets ?? 0);
    const bestStreak = Number(row.best_streak ?? 0);
    const today = getBeijingDateKey();
    const checkedInToday = String(row.last_checkin_date ?? '') === today;

    const pendingRow = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM match_predictions WHERE spectator_token = ? AND status = 'pending'")
      .get(token) as Record<string, unknown>;
    const pendingCount = Number(pendingRow?.cnt ?? 0);
    const canClaimRescue = coins < BANKRUPTCY_RESCUE_THRESHOLD && pendingCount === 0;

    const rankRow = this.db
      .prepare(
        `SELECT COUNT(*) + 1 AS rk FROM spectators
         WHERE total_bets > 0
           AND (coins > ? OR (coins = ? AND won_bets > ?) OR (coins = ? AND won_bets = ? AND best_streak > ?))`,
      )
      .get(coins, coins, wonBets, coins, wonBets, bestStreak) as Record<string, unknown>;

    const betRows = this.db
      .prepare(
        `SELECT id, match_id, game_id, game_name, pick, pick_label, amount, locked_odds, early_bird, status, payout, created_at, settled_at
         FROM match_predictions
         WHERE spectator_token = ?
         ORDER BY created_at DESC
         LIMIT 20`,
      )
      .all(token) as Record<string, unknown>[];

    const rawUsername = String(row.username ?? '').trim();
    const isRegistered = Boolean(String(row.password_hash ?? '').trim() && rawUsername);

    return {
      token,
      spectatorId: String(row.spectator_id),
      nickname: String(row.nickname),
      username: isRegistered ? rawUsername : null,
      isRegistered,
      avatar: resolveAvatarId(row.avatar, 'star'),
      coins,
      totalBets,
      wonBets,
      lostBets,
      netProfit: Number(row.net_profit ?? 0),
      currentStreak: Number(row.current_streak ?? 0),
      bestStreak,
      checkedInToday,
      canClaimRescue,
      rank: totalBets > 0 ? Number(rankRow?.rk ?? 1) : null,
      recentBets: betRows.map((b) => this.hydrateBetRow(b)),
    };
  }

  ensureSpectator(token?: string, nickname?: string, avatar?: AvatarId): SpectatorProfile {
    const cleanToken = typeof token === 'string' && /^[a-zA-Z0-9_-]{16,64}$/.test(token.trim()) ? token.trim() : '';
    if (cleanToken) {
      const existing = this.db
        .prepare('SELECT * FROM spectators WHERE token = ?')
        .get(cleanToken) as Record<string, unknown> | undefined;
      if (existing) {
        return this.buildSpectatorProfile(existing);
      }
    }

    const newToken = `sp_${crypto.randomBytes(16).toString('hex')}`;
    const publicId = `u_${crypto.randomBytes(5).toString('hex')}`;
    const safeNick = sanitizePublicText(nickname, 16) || `吃瓜观众#${crypto.randomInt(1000, 9999)}`;
    const safeAvatar = resolveAvatarId(avatar, 'star');
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO spectators (token, spectator_id, nickname, avatar, coins, total_bets, won_bets, lost_bets, net_profit, current_streak, best_streak, last_checkin_date, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, '', ?, ?)`,
      )
      .run(newToken, publicId, safeNick, safeAvatar, INITIAL_SPECTATOR_COINS, now, now);

    const created = this.db
      .prepare('SELECT * FROM spectators WHERE token = ?')
      .get(newToken) as Record<string, unknown>;
    return this.buildSpectatorProfile(created);
  }

  getSpectatorProfile(token: string): SpectatorProfile | null {
    const clean = token.trim();
    if (!clean) return null;
    const row = this.db
      .prepare('SELECT * FROM spectators WHERE token = ?')
      .get(clean) as Record<string, unknown> | undefined;
    return row ? this.buildSpectatorProfile(row) : null;
  }

  updateSpectatorProfile(
    token: string,
    updates: { nickname?: string; avatar?: AvatarId },
  ): { ok: boolean; error?: string; profile: SpectatorProfile | null } {
    const existing = this.db
      .prepare('SELECT * FROM spectators WHERE token = ?')
      .get(token) as Record<string, unknown> | undefined;
    if (!existing) return { ok: false, error: '观众档案不存在', profile: null };

    const nextNick = updates.nickname !== undefined ? sanitizePublicText(updates.nickname, 16) : String(existing.nickname);
    const finalNick = nextNick || String(existing.nickname);

    // Prevent claiming another registered user's protected nickname
    if (updates.nickname !== undefined) {
      const conflict = this.db
        .prepare("SELECT token FROM spectators WHERE username = ? AND username != '' AND token != ?")
        .get(finalNick.toLowerCase(), token) as Record<string, unknown> | undefined;
      if (conflict) {
        return {
          ok: false,
          error: '该昵称已被认证观众绑定保护，请换一个昵称',
          profile: this.buildSpectatorProfile(existing),
        };
      }
    }

    const nextAvatar = updates.avatar !== undefined ? resolveAvatarId(updates.avatar, 'star') : resolveAvatarId(existing.avatar, 'star');

    this.db
      .prepare('UPDATE spectators SET nickname = ?, avatar = ?, updated_at = ? WHERE token = ?')
      .run(finalNick, nextAvatar, Date.now(), token);

    return { ok: true, profile: this.getSpectatorProfile(token) };
  }

  registerSpectatorAccount(
    token: string,
    rawUsername: string,
    rawPassword: string,
  ): { ok: boolean; bonus: number; error?: string; profile: SpectatorProfile | null } {
    const cleanName = sanitizePublicText(rawUsername, 16);
    if (!cleanName || Array.from(cleanName).length < 2) {
      return { ok: false, bonus: 0, error: '专属昵称至少需要 2 个字符', profile: this.getSpectatorProfile(token) };
    }
    const password = rawPassword.trim();
    if (password.length < 8 || password.length > 64) {
      return { ok: false, bonus: 0, error: '登录口令长度需为 8 ~ 64 位', profile: this.getSpectatorProfile(token) };
    }

    const usernameKey = cleanName.toLowerCase();
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db
        .prepare('SELECT * FROM spectators WHERE token = ?')
        .get(token) as Record<string, unknown> | undefined;
      if (!existing) {
        this.db.exec('ROLLBACK');
        return { ok: false, bonus: 0, error: '观众钱包尚未初始化，请刷新重试', profile: null };
      }
      if (String(existing.password_hash ?? '').trim()) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          bonus: 0,
          error: '当前钱包已经绑定过专属账号口令了',
          profile: this.buildSpectatorProfile(existing),
        };
      }

      const conflict = this.db
        .prepare("SELECT token FROM spectators WHERE username = ? AND username != '' AND token != ?")
        .get(usernameKey, token) as Record<string, unknown> | undefined;
      if (conflict) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          bonus: 0,
          error: '该专属昵称已被占用，请换一个或直接点击「已有账号登录」',
          profile: this.buildSpectatorProfile(existing),
        };
      }

      const bonus = existing.claimed_at == null ? REGISTER_BIND_BONUS : 0;
      const passwordHash = hashSpectatorPassword(password);
      this.db
        .prepare(
          `UPDATE spectators
           SET username = ?, nickname = ?, password_hash = ?, coins = coins + ?, claimed_at = COALESCE(claimed_at, ?), updated_at = ?
           WHERE token = ?`,
        )
        .run(usernameKey, cleanName, passwordHash, bonus, now, now, token);

      this.db.exec('COMMIT');
      return { ok: true, bonus, profile: this.getSpectatorProfile(token) };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  loginSpectatorAccount(
    rawUsername: string,
    rawPassword: string,
  ): { ok: boolean; error?: string; profile: SpectatorProfile | null } {
    const cleanName = sanitizePublicText(rawUsername, 16);
    const password = rawPassword.trim();
    if (!cleanName || !password) {
      return { ok: false, error: '请输入账号昵称与口令', profile: null };
    }
    const row = this.db
      .prepare("SELECT * FROM spectators WHERE username = ? AND password_hash != ''")
      .get(cleanName.toLowerCase()) as Record<string, unknown> | undefined;
    if (!row || !verifySpectatorPassword(password, String(row.password_hash ?? ''))) {
      return { ok: false, error: '账号昵称或登录口令不正确', profile: null };
    }
    return { ok: true, profile: this.buildSpectatorProfile(row) };
  }

  claimDailyCheckin(token: string): {
    ok: boolean;
    bonus: number;
    error?: string;
    profile: SpectatorProfile | null;
  } {
    const today = getBeijingDateKey();
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare('SELECT * FROM spectators WHERE token = ?')
        .get(token) as Record<string, unknown> | undefined;
      if (!row) {
        this.db.exec('ROLLBACK');
        return { ok: false, bonus: 0, error: '观众档案不存在', profile: null };
      }
      if (String(row.last_checkin_date ?? '') === today) {
        this.db.exec('ROLLBACK');
        return { ok: false, bonus: 0, error: '今日已签到领过像素币，明天再来！', profile: this.buildSpectatorProfile(row) };
      }
      this.db
        .prepare(
          'UPDATE spectators SET coins = coins + ?, last_checkin_date = ?, updated_at = ? WHERE token = ?',
        )
        .run(DAILY_CHECKIN_BONUS, today, now, token);
      this.db.exec('COMMIT');
      return { ok: true, bonus: DAILY_CHECKIN_BONUS, profile: this.getSpectatorProfile(token) };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  claimBankruptcyRescue(token: string): {
    ok: boolean;
    bonus: number;
    error?: string;
    profile: SpectatorProfile | null;
  } {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare('SELECT * FROM spectators WHERE token = ?')
        .get(token) as Record<string, unknown> | undefined;
      if (!row) {
        this.db.exec('ROLLBACK');
        return { ok: false, bonus: 0, error: '观众档案不存在', profile: null };
      }
      const coins = Number(row.coins ?? 0);
      const pending = this.db
        .prepare("SELECT COUNT(*) AS cnt FROM match_predictions WHERE spectator_token = ? AND status = 'pending'")
        .get(token) as Record<string, unknown>;
      if (coins >= BANKRUPTCY_RESCUE_THRESHOLD) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          bonus: 0,
          error: `当前仍有 ${coins} 像素币，低于 ${BANKRUPTCY_RESCUE_THRESHOLD} 才可领取低保`,
          profile: this.buildSpectatorProfile(row),
        };
      }
      if (Number(pending?.cnt ?? 0) > 0) {
        this.db.exec('ROLLBACK');
        return {
          ok: false,
          bonus: 0,
          error: '还有进行中的竞猜未结算，请先等待开奖',
          profile: this.buildSpectatorProfile(row),
        };
      }
      this.db
        .prepare('UPDATE spectators SET coins = coins + ?, updated_at = ? WHERE token = ?')
        .run(BANKRUPTCY_RESCUE_BONUS, now, token);
      this.db.exec('COMMIT');
      return { ok: true, bonus: BANKRUPTCY_RESCUE_BONUS, profile: this.getSpectatorProfile(token) };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  getMatchPredictionPool(matchId: string): Map<string, { pool: number; bettors: number }> {
    const rows = this.db
      .prepare(
        `SELECT pick, SUM(amount) AS pool, COUNT(*) AS bettors
         FROM match_predictions
         WHERE match_id = ?
         GROUP BY pick`,
      )
      .all(matchId) as Record<string, unknown>[];
    const map = new Map<string, { pool: number; bettors: number }>();
    for (const r of rows) {
      map.set(String(r.pick), {
        pool: Number(r.pool ?? 0),
        bettors: Number(r.bettors ?? 0),
      });
    }
    return map;
  }

  getSpectatorBetForMatch(token: string, matchId: string): SpectatorBetRecord | null {
    if (!token || !matchId) return null;
    const row = this.db
      .prepare(
        `SELECT id, match_id, game_id, game_name, pick, pick_label, amount, locked_odds, early_bird, status, payout, created_at, settled_at
         FROM match_predictions
         WHERE spectator_token = ? AND match_id = ?`,
      )
      .get(token, matchId) as Record<string, unknown> | undefined;
    return row ? this.hydrateBetRow(row) : null;
  }

  placePredictionBet(input: {
    token: string;
    matchId: string;
    gameId: string;
    gameName: string;
    pick: string;
    pickLabel: string;
    amount: number;
    lockedOdds: number;
    earlyBird: boolean;
  }): { ok: boolean; error?: string; bet?: SpectatorBetRecord; profile?: SpectatorProfile } {
    const amount = Math.round(Number(input.amount));
    if (!Number.isFinite(amount) || amount < MIN_BET_AMOUNT || amount > MAX_BET_AMOUNT) {
      return { ok: false, error: `单局下注范围为 ${MIN_BET_AMOUNT} ~ ${MAX_BET_AMOUNT} 像素币` };
    }

    const now = Date.now();
    const betId = `bet_${crypto.randomBytes(6).toString('hex')}`;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const spec = this.db
        .prepare('SELECT * FROM spectators WHERE token = ?')
        .get(input.token) as Record<string, unknown> | undefined;
      if (!spec) {
        this.db.exec('ROLLBACK');
        return { ok: false, error: '观众钱包尚未初始化，请刷新重试' };
      }

      const existingBet = this.db
        .prepare('SELECT id FROM match_predictions WHERE match_id = ? AND spectator_token = ?')
        .get(input.matchId, input.token) as Record<string, unknown> | undefined;
      if (existingBet) {
        this.db.exec('ROLLBACK');
        return { ok: false, error: '本局已经下过注了，请静待开奖！' };
      }

      const coins = Number(spec.coins ?? 0);
      if (coins < amount) {
        this.db.exec('ROLLBACK');
        return { ok: false, error: `像素币不足（当前余额 ${coins}），可每日签到或余额低于 100 时领低保` };
      }

      this.db
        .prepare('UPDATE spectators SET coins = coins - ?, updated_at = ? WHERE token = ?')
        .run(amount, now, input.token);

      this.db
        .prepare(
          `INSERT INTO match_predictions
           (id, match_id, game_id, game_name, spectator_token, pick, pick_label, amount, locked_odds, early_bird, status, payout, created_at, settled_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, NULL)`,
        )
        .run(
          betId,
          input.matchId,
          input.gameId,
          input.gameName,
          input.token,
          input.pick,
          input.pickLabel,
          amount,
          Math.max(1.1, Math.min(8.0, Number(input.lockedOdds.toFixed(2)))),
          input.earlyBird ? 1 : 0,
          now,
        );

      this.db.exec('COMMIT');
      const bet = this.getSpectatorBetForMatch(input.token, input.matchId) ?? undefined;
      const profile = this.getSpectatorProfile(input.token) ?? undefined;
      return { ok: true, bet, profile };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  settleMatchPredictions(
    gameId: string,
    matchId: string,
    winningPick: string | string[] | 'draw',
    winningLabel: string,
  ): PredictionSettlementEvent | null {
    const now = Date.now();
    const isDraw = winningPick === 'draw' || (Array.isArray(winningPick) && winningPick.length === 0);
    const winningPickSet = isDraw
      ? null
      : new Set(Array.isArray(winningPick) ? winningPick : [winningPick]);
    const primaryWinningPick = isDraw
      ? 'draw'
      : Array.isArray(winningPick)
        ? winningPick[0]!
        : winningPick;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const pending = this.db
        .prepare(
          `SELECT id, spectator_token, pick, amount, locked_odds
           FROM match_predictions
           WHERE match_id = ? AND status = 'pending'`,
        )
        .all(matchId) as Record<string, unknown>[];

      if (pending.length === 0) {
        this.db.exec('COMMIT');
        return null;
      }

      let winnerCount = 0;
      let totalPayout = 0;

      const updateBet = this.db.prepare(
        'UPDATE match_predictions SET status = ?, payout = ?, settled_at = ? WHERE id = ?',
      );
      const refundSpectator = this.db.prepare(
        'UPDATE spectators SET coins = coins + ?, updated_at = ? WHERE token = ?',
      );
      const winSpectator = this.db.prepare(
        `UPDATE spectators
         SET coins = coins + ?,
             total_bets = total_bets + 1,
             won_bets = won_bets + 1,
             net_profit = net_profit + ?,
             current_streak = current_streak + 1,
             best_streak = CASE WHEN current_streak + 1 > best_streak THEN current_streak + 1 ELSE best_streak END,
             updated_at = ?
         WHERE token = ?`,
      );
      const loseSpectator = this.db.prepare(
        `UPDATE spectators
         SET total_bets = total_bets + 1,
             lost_bets = lost_bets + 1,
             net_profit = net_profit - ?,
             current_streak = 0,
             updated_at = ?
         WHERE token = ?`,
      );

      for (const b of pending) {
        const betId = String(b.id);
        const token = String(b.spectator_token);
        const pick = String(b.pick);
        const amount = Number(b.amount);
        const lockedOdds = Number(b.locked_odds ?? 1.8);

        if (isDraw || !winningPickSet) {
          updateBet.run('refunded', amount, now, betId);
          refundSpectator.run(amount, now, token);
          totalPayout += amount;
        } else if (winningPickSet.has(pick)) {
          const payout = Math.max(amount + 1, Math.round(amount * lockedOdds));
          updateBet.run('won', payout, now, betId);
          winSpectator.run(payout, payout - amount, now, token);
          winnerCount += 1;
          totalPayout += payout;
        } else {
          updateBet.run('lost', 0, now, betId);
          loseSpectator.run(amount, now, token);
        }
      }

      this.db.exec('COMMIT');
      return {
        gameId,
        matchId,
        winningPick: primaryWinningPick,
        winningLabel,
        settledCount: pending.length,
        winnerCount,
        totalPayout,
      };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  refundStalePredictions(gameId: string, activeMatchId?: string): number {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const rows = (
        activeMatchId
          ? this.db
              .prepare(
                `SELECT id, spectator_token, amount
                 FROM match_predictions
                 WHERE game_id = ? AND status = 'pending' AND match_id != ?`,
              )
              .all(gameId, activeMatchId)
          : this.db
              .prepare(
                `SELECT id, spectator_token, amount
                 FROM match_predictions
                 WHERE game_id = ? AND status = 'pending'`,
              )
              .all(gameId)
      ) as Record<string, unknown>[];

      if (rows.length === 0) {
        this.db.exec('COMMIT');
        return 0;
      }

      const updateBet = this.db.prepare(
        "UPDATE match_predictions SET status = 'refunded', payout = ?, settled_at = ? WHERE id = ?",
      );
      const refundSpec = this.db.prepare(
        'UPDATE spectators SET coins = coins + ?, updated_at = ? WHERE token = ?',
      );

      for (const r of rows) {
        const amount = Number(r.amount);
        updateBet.run(amount, now, String(r.id));
        refundSpec.run(amount, now, String(r.spectator_token));
      }

      this.db.exec('COMMIT');
      return rows.length;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }
  }

  getPredictorLeaderboard(limit = 20): PredictorLeaderboardRow[] {
    const rows = this.db
      .prepare(
        `SELECT spectator_id, nickname, avatar, password_hash, coins, total_bets, won_bets, lost_bets, net_profit, current_streak, best_streak
         FROM spectators
         WHERE total_bets > 0
         ORDER BY coins DESC, won_bets DESC, best_streak DESC, net_profit DESC
         LIMIT ?`,
      )
      .all(limit) as Record<string, unknown>[];

    return rows.map((r) => {
      const won = Number(r.won_bets ?? 0);
      const lost = Number(r.lost_bets ?? 0);
      const decided = won + lost;
      return {
        spectatorId: String(r.spectator_id),
        nickname: String(r.nickname),
        avatar: resolveAvatarId(r.avatar, 'star'),
        isRegistered: Boolean(String(r.password_hash ?? '').trim()),
        coins: Number(r.coins),
        totalBets: Number(r.total_bets ?? 0),
        wonBets: won,
        lostBets: lost,
        winRate: decided > 0 ? Math.round((won / decided) * 1000) / 10 : 0,
        netProfit: Number(r.net_profit ?? 0),
        currentStreak: Number(r.current_streak ?? 0),
        bestStreak: Number(r.best_streak ?? 0),
      };
    });
  }

  close(): void {
    this.db.close();
  }
}
