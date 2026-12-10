import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  ALL_SIDES,
  computeEloDelta,
  type AvatarId,
  type FeedItem,
  type HeatmapPoint,
  type LeaderboardRow,
  type MatchParticipantRecord,
  type MatchRecord,
  type MatchReflection,
  type MatchReplay,
  type Side,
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

export class ParkDatabase {
  private db: DatabaseSync;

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
    const today = new Date(now).toISOString().slice(0, 10);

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
    const now = new Date();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setUTCDate(now.getUTCDate() - i);
      const key = d.toISOString().slice(0, 10);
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

  close(): void {
    this.db.close();
  }
}
