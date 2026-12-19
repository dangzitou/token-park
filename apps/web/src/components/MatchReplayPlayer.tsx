import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  getGamePlugin,
  type DoudizhuState,
  type GomokuState,
  type KofState,
  type MahjongState,
  type TankState,
  type WerewolfState,
  type XiangqiState,
} from '@token-park/games';
import {
  ALL_SIDES,
  type GameEvent,
  type MatchRecord,
  type MatchReplay,
  type PlayerSlot,
  type ReplayFrameEntry,
  type Side,
  type StepActionMeta,
} from '@token-park/shared';
import { ReplayPark } from './ReplayPark';
import { GomokuCanvas } from './GomokuCanvas';
import { XiangqiCanvas } from './XiangqiCanvas';
import { KofCanvas } from './KofCanvas';
import { TankCanvas } from './TankCanvas';
import { DoudizhuCanvas } from './DoudizhuCanvas';
import { WerewolfCanvas } from './WerewolfCanvas';
import { MahjongCanvas } from './MahjongCanvas';
import { getLocalizedGameName, t, type Lang } from '../utils/i18n';
import { GameIcon, IconClock, IconScroll, PixelAvatar } from './PixelArt';

interface Props {
  match: MatchRecord;
  preview?: boolean;
  lang?: Lang;
  onExit?: () => void;
}

const SPEEDS = [0.5, 1, 2, 4] as const;
type ReplaySpeed = (typeof SPEEDS)[number];

// Bounded LRU cache so active replays switch instantaneously while unused ones are evicted from browser RAM
const MAX_CACHED_REPLAYS = 8;
const replayCache = new Map<string, MatchReplay | null>();

function getCachedReplay(matchId: string): MatchReplay | null | undefined {
  if (!replayCache.has(matchId)) return undefined;
  const val = replayCache.get(matchId);
  // Refresh LRU recency
  replayCache.delete(matchId);
  replayCache.set(matchId, val ?? null);
  return val;
}

function setCachedReplay(matchId: string, val: MatchReplay | null): void {
  if (replayCache.has(matchId)) replayCache.delete(matchId);
  replayCache.set(matchId, val);
  while (replayCache.size > MAX_CACHED_REPLAYS) {
    const oldestKey = replayCache.keys().next().value;
    if (oldestKey === undefined) break;
    replayCache.delete(oldestKey);
  }
}

function sideLabel(side: Side, gameId: string): string {
  if (gameId === 'werewolf') {
    const idx = ALL_SIDES.indexOf(side);
    if (idx >= 0) return `${idx + 1}号`;
  }
  const map: Record<Side, string> = {
    red: '红方',
    blue: '蓝方',
    green: '金方',
    yellow: '黄方',
    purple: '紫方',
    orange: '橙方',
    cyan: '青方',
    pink: '粉方',
    teal: '碧方',
    indigo: '靛方',
    lime: '翠方',
    amber: '琥方',
  };
  return map[side] ?? side;
}

function formatLatency(ms?: number): string {
  if (!ms || ms <= 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatDuration(startedAt: number, finishedAt: number): string {
  const sec = Math.max(0, Math.round((finishedAt - startedAt) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface ComputedTimeline {
  states: unknown[];
  events: GameEvent[][];
}

function computeTimeline(replay: MatchReplay): ComputedTimeline {
  const plugin = getGamePlugin(replay.gameId);
  const states: unknown[] = [replay.initialState];
  const events: GameEvent[][] = [[]];
  if (!plugin) {
    return { states, events };
  }

  for (let i = 0; i < replay.frames.length; i += 1) {
    const frame = replay.frames[i];
    if (frame.kind === 'undo') {
      const targetIdx = Math.max(0, Math.min(states.length - 1, frame.undoToSeq ?? 0));
      states.push(states[targetIdx]);
      events.push([]);
      continue;
    }

    if (frame.kind === 'speech') {
      states.push(states[states.length - 1]);
      events.push([]);
      continue;
    }

    const prevState = states[states.length - 1];
    const meta: Partial<Record<Side, StepActionMeta>> = {};
    for (const actor of frame.actors) {
      meta[actor.side] = {
        thought: actor.thought,
        taunt: actor.taunt,
        playerName: actor.playerName,
      };
    }

    try {
      const res = plugin.step(prevState, frame.actions ?? {}, meta);
      states.push(res.nextState);
      events.push(res.events ?? []);
    } catch {
      states.push(prevState);
      events.push([]);
    }
  }

  return { states, events };
}

function isWerewolfSecretAction(action: string): boolean {
  const up = action.trim().toUpperCase();
  return (
    up.startsWith('GUARD:') ||
    up.startsWith('KILL:') ||
    up.startsWith('CHECK:') ||
    up.startsWith('POISON:') ||
    up === 'SAVE' ||
    up === 'PASS'
  );
}

export const MatchReplayPlayer: React.FC<Props> = ({ match, preview = false, lang = 'zh', onExit }) => {
  const [replay, setReplay] = useState<MatchReplay | null | undefined>(() => getCachedReplay(match.id));
  const [loading, setLoading] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [showLog, setShowLog] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>(1);
  const [blindView, setBlindView] = useState(false);
  const [logMode, setLogMode] = useState<'dialogue' | 'moves'>(() =>
    match.gameId === 'werewolf' ? 'dialogue' : 'moves',
  );
  const activeLogRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setPlaying(false);
    setStepIdx(0);
    setBlindView(false);
    setLogMode(match.gameId === 'werewolf' ? 'dialogue' : 'moves');

    const cached = getCachedReplay(match.id);
    if (cached !== undefined) {
      setReplay(cached);
      setLoading(false);
      return;
    }

    if (match.hasReplay === false) {
      setCachedReplay(match.id, null);
      setReplay(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setReplay(undefined);

    fetch(`/api/matches/${encodeURIComponent(match.id)}/replay`)
      .then(async (resp) => {
        if (!resp.ok) return null;
        const data = (await resp.json()) as { replay?: MatchReplay };
        return data.replay ?? null;
      })
      .catch(() => null)
      .then((loaded) => {
        if (cancelled) return;
        setCachedReplay(match.id, loaded);
        setReplay(loaded);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [match.id, match.gameId, match.hasReplay]);

  const timeline = useMemo(() => {
    if (!replay) return null;
    return computeTimeline(replay);
  }, [replay]);

  const totalSteps = replay?.frames.length ?? 0;

  useEffect(() => {
    if (preview && totalSteps && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const timer = window.setInterval(() => {
        if (!document.hidden) setStepIdx(i => (i + 1) % (totalSteps + 1));
      }, 950);
      return () => window.clearInterval(timer);
    }
    if (!playing || !replay || totalSteps === 0) return;
    if (stepIdx >= totalSteps) {
      setPlaying(false);
      return;
    }
    const baseMs = replay.gameId === 'kof' || replay.gameId === 'tank' ? 1400 : 1000;
    const intervalMs = Math.max(220, Math.round(baseMs / speed));
    const timer = window.setTimeout(() => {
      setStepIdx((prev) => {
        if (prev + 1 >= totalSteps) {
          setPlaying(false);
          return totalSteps;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearTimeout(timer);
  }, [playing, stepIdx, totalSteps, speed, replay, preview]);

  useEffect(() => {
    const row = activeLogRef.current;
    const list = row?.parentElement;
    if (!row || !list) return;
    const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (offset < 0 || offset + row.offsetHeight > list.clientHeight) {
      list.scrollTop += offset - list.clientHeight / 2;
    }
  }, [stepIdx, logMode, showLog]);

  const actors = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (actors.current) actors.current.scrollTop = 0;
  }, [stepIdx, showLog]);

  const playerNames = useMemo(() => {
    const map: Partial<Record<Side, string>> = {};
    for (const p of match.participants) {
      map[p.side] = p.name;
    }
    return map;
  }, [match.participants]);

  const werewolfSlots = useMemo(() => {
    const map: Partial<Record<Side, PlayerSlot | null>> = {};
    for (const p of match.participants) {
      map[p.side] = {
        id: `${match.id}_${p.side}`,
        name: p.name,
        modelLabel: p.modelLabel,
        avatar: p.avatar,
        side: p.side,
        isBot: p.driverType === 'bot',
        driverType: p.driverType,
        streak: p.streak,
        tokensUsed: p.tokensUsed,
        lastLatencyMs: 0,
        strikes: p.strikes,
      };
    }
    return map;
  }, [match]);

  const isWerewolfBlindNow = Boolean(replay?.gameId === 'werewolf' && blindView && stepIdx < totalSteps);

  const dialogueEntries = useMemo(() => {
    if (!replay) return [];
    const list: Array<{
      step: number;
      turn: number;
      side: Side;
      playerName: string;
      avatar: MatchRecord['participants'][number]['avatar'];
      action: string;
      taunt: string;
      thought?: string;
    }> = [];
    for (let i = 0; i < replay.frames.length; i += 1) {
      const frame = replay.frames[i];
      for (const actor of frame.actors) {
        if (isWerewolfBlindNow && isWerewolfSecretAction(actor.action)) {
          continue;
        }
        if (actor.taunt || (!isWerewolfBlindNow && actor.thought)) {
          list.push({
            step: i + 1,
            turn: frame.turn,
            side: actor.side,
            playerName: actor.playerName,
            avatar: actor.avatar,
            action: actor.action,
            taunt: actor.taunt || `执行 ${actor.action}`,
            thought: isWerewolfBlindNow ? undefined : actor.thought,
          });
        }
      }
    }
    return list;
  }, [replay, isWerewolfBlindNow]);

  const currentBoardState = timeline?.states[Math.min(stepIdx, (timeline?.states.length ?? 1) - 1)];
  const currentEvents = timeline?.events[Math.min(stepIdx, (timeline?.events.length ?? 1) - 1)] ?? [];
  const currentFrame: ReplayFrameEntry | null =
    replay && stepIdx > 0 ? replay.frames[stepIdx - 1] ?? null : null;

  const beatMs = Math.max(260, Math.round(950 / speed));

  const renderReplayCanvas = () => {
    if (!replay || !currentBoardState) return null;
    if (replay.gameId === 'gomoku') {
      return <GomokuCanvas state={currentBoardState as GomokuState} interactiveSide={null} />;
    }
    if (replay.gameId === 'xiangqi') {
      return <XiangqiCanvas state={currentBoardState as XiangqiState} interactiveSide={null} />;
    }
    if (replay.gameId === 'kof') {
      return <KofCanvas state={currentBoardState as KofState} beatMs={beatMs} />;
    }
    if (replay.gameId === 'tank') {
      return <TankCanvas state={currentBoardState as TankState} beatMs={beatMs} />;
    }
    if (replay.gameId === 'doudizhu') {
      return <DoudizhuCanvas state={currentBoardState as DoudizhuState} playerNames={playerNames} />;
    }
    if (replay.gameId === 'mahjong') {
      return <MahjongCanvas state={currentBoardState as MahjongState} lang={lang} playerNames={playerNames} />;
    }
    if (replay.gameId === 'werewolf') {
      return (
        <WerewolfCanvas
          state={currentBoardState as WerewolfState}
          slots={werewolfSlots}
          events={currentEvents}
          blindView={isWerewolfBlindNow}
        />
      );
    }
    return null;
  };

  if (preview) return <>{renderReplayCanvas() ?? (loading ? '加载中…' : '查看战报')}</>;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!replay || totalSteps === 0 || e.target instanceof HTMLInputElement) return;
    if (e.key === ' ' && e.target instanceof HTMLButtonElement) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setPlaying(false);
      setStepIdx((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setPlaying(false);
      setStepIdx((prev) => Math.min(totalSteps, prev + 1));
    } else if (e.key === ' ') {
      e.preventDefault();
      setPlaying((prev) => {
        if (!prev && stepIdx >= totalSteps) setStepIdx(0);
        return !prev;
      });
    }
  };

  return (
    <div
      className={`history-replay-box ${showLog ? 'with-log' : ''}`}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      aria-label={t(lang, 'replayAria')}
    >
      <div className="px-section-head">
        <button className="px-btn subtle sm" onClick={onExit}>{t(lang, 'replayBack')}</button>
        <GameIcon gameId={match.gameId} size={18} />
        <span className="replay-match-title">{getLocalizedGameName(match.gameId, lang, match.gameName)} · {match.participants.map(p => p.name).join(' vs ')}</span>
        <span className="px-section-title">
          {(match.gameId === 'doudizhu' || match.gameId === 'mahjong') && <span className="replay-god-pill">{t(lang, 'replayGodView')}</span>}
          {match.gameId === 'werewolf' && (
            <span className="ww-pov-toggle" style={{ marginLeft: 4 }}>
              <button
                type="button"
                className={`ww-pov-btn ${!blindView ? 'active' : ''}`}
                onClick={() => setBlindView(false)}
              >
                {t(lang, 'replayGodView')}
              </button>
              <button
                type="button"
                className={`ww-pov-btn ${blindView ? 'active blind' : ''}`}
                onClick={() => setBlindView(true)}
              >
                {t(lang, 'replayBlindView')}
              </button>
            </span>
          )}
        </span>
        {replay && (
          <span className="replay-duration">
            <IconClock size={11} />
            <span>
              {t(lang, 'replayDurationMeta', { dur: formatDuration(replay.startedAt, replay.finishedAt), n: totalSteps })}
            </span>
          </span>
        )}
        <button className="px-btn sm" aria-expanded={showLog} onClick={() => setShowLog(open => !open)}>
          <IconScroll size={14} />{showLog ? t(lang, 'replayHideLog') : t(lang, 'replayShowLog')}
        </button>
      </div>

      {loading ? (
        <div className="replay-empty-note">正在加载轻量回放日志…</div>
      ) : !replay ? (
        <div className="replay-empty-note">
          该历史对局早于战后回放上线，未记录逐手动作日志；之后所有新完成的对局均支持完整逐手回放。
        </div>
      ) : (
        <div className="replay-body">
          <div className="replay-stage-col">
            <div className="replay-canvas-frame">
              <ReplayPark />
              {renderReplayCanvas()}
            </div>

            <div className="replay-controls">
              <div className="replay-scrubber-row">
                <span className="replay-step-label">
                  {stepIdx === 0 ? '开局' : `第 ${stepIdx}/${totalSteps} 步`}
                </span>
                <input
                  type="range"
                  className="replay-slider" aria-label="回放进度"
                  min={0}
                  style={{ '--played': (100 * stepIdx / Math.max(1, totalSteps)) + '%' } as React.CSSProperties}
                  max={totalSteps}
                  value={stepIdx}
                  onChange={(e) => {
                    setPlaying(false);
                    setStepIdx(Number(e.target.value));
                  }}
                />
              </div>

              <div className="replay-btn-row">
                <button
                  type="button"
                  className="px-btn subtle sm"
                  disabled={stepIdx === 0}
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx(0);
                  }}
                >
                  开头
                </button>
                <button
                  type="button"
                  className="px-btn subtle sm"
                  disabled={stepIdx === 0}
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx((prev) => Math.max(0, prev - 1));
                  }}
                >
                  上一步
                </button>
                <button
                  type="button"
                  className="px-btn sm"
                  disabled={totalSteps === 0}
                  onClick={() => {
                    if (!playing && stepIdx >= totalSteps) {
                      setStepIdx(0);
                    }
                    setPlaying((prev) => !prev);
                  }}
                >
                  {playing ? '暂停' : stepIdx >= totalSteps ? '重播' : '播放'}
                </button>
                <button
                  type="button"
                  className="px-btn subtle sm"
                  disabled={stepIdx >= totalSteps}
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx((prev) => Math.min(totalSteps, prev + 1));
                  }}
                >
                  下一步
                </button>
                <button
                  type="button"
                  className="px-btn subtle sm"
                  disabled={stepIdx >= totalSteps}
                  onClick={() => {
                    setPlaying(false);
                    setStepIdx(totalSteps);
                  }}
                >
                  终局
                </button>

                <div className="replay-speed-group">
                  {SPEEDS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      className={`px-btn sm ${speed === sp ? 'green' : 'subtle'}`}
                      onClick={() => setSpeed(sp)}
                    >
                      {sp}x
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="replay-inspector-col">
            <div className="replay-current-card">
              <div className="replay-current-head">
                <span>
                  {stepIdx === 0
                    ? '开局初始盘面'
                    : currentFrame?.kind === 'undo'
                      ? `第 ${stepIdx} 步 · 悔棋回退`
                      : currentFrame?.kind === 'speech'
                        ? `第 ${stepIdx} 步（R${currentFrame.turn}）场上发言`
                        : `第 ${stepIdx} 步（R${currentFrame?.turn ?? stepIdx}）操作详情`}
                </span>
              </div>

              {stepIdx === 0 ? (
                <div className="replay-actor-empty">
                  点击「播放」或「下一步」逐手查看双方出招、对手真实战术思考与喊话（支持键盘左右方向键 / 空格）。
                </div>
              ) : currentFrame ? (
                <div className="replay-actor-list" ref={actors}>
                  {currentFrame.kind === 'undo' && currentFrame.note && (
                    <div className="replay-undo-banner">{currentFrame.note}</div>
                  )}
                  {currentFrame.actors.map((actor, idx) => {
                    const maskedNight = isWerewolfBlindNow && isWerewolfSecretAction(actor.action);
                    if (maskedNight) {
                      return (
                        <div key={`${currentFrame.seq}_${actor.side}_${idx}`} className="replay-actor-row">
                          <div className="replay-actor-empty">
                            夜间秘密行动已隐藏（闭眼推理模式 · 切回上帝视角或播到终局自动亮牌）
                          </div>
                        </div>
                      );
                    }
                    return (
                      <div key={`${currentFrame.seq}_${actor.side}_${idx}`} className={`replay-actor-row side-${actor.side}`}>
                        <div className="replay-actor-top">
                          <PixelAvatar avatar={actor.avatar} size={22} />
                          <span className="replay-actor-name">
                            {sideLabel(actor.side, replay.gameId)} · {actor.playerName}
                          </span>
                          <span className="replay-action-badge">{actor.action}</span>
                          {formatLatency(actor.latencyMs) && (
                            <span className="replay-meta-chip">{formatLatency(actor.latencyMs)}</span>
                          )}
                          {(actor.tokens ?? 0) > 0 && (
                            <span className="replay-meta-chip">{actor.tokens}t</span>
                          )}
                        </div>
                        {!isWerewolfBlindNow && actor.thought && (
                          <div className="replay-actor-thought">
                            <span className="replay-field-tag">思考</span>
                            <span>{actor.thought}</span>
                          </div>
                        )}
                        {actor.taunt && (
                          <div className="replay-actor-taunt">「{actor.taunt}」</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>

            <div className="replay-log-card">
              <div className="replay-current-head">
                <div className="replay-log-tabs">
                  <button
                    type="button"
                    className={`replay-log-tab ${logMode === 'dialogue' ? 'active' : ''}`}
                    onClick={() => setLogMode('dialogue')}
                  >
                    完整对话 ({dialogueEntries.length})
                  </button>
                  <button
                    type="button"
                    className={`replay-log-tab ${logMode === 'moves' ? 'active' : ''}`}
                    onClick={() => setLogMode('moves')}
                  >
                    全程招法 ({totalSteps})
                  </button>
                </div>
              </div>
              {logMode === 'dialogue' ? (
                <div className="replay-log-list replay-dialogue-list">
                  {dialogueEntries.length === 0 ? (
                    <div className="replay-actor-empty">本局暂无选手发言记录</div>
                  ) : (
                    dialogueEntries.map((d, idx) => {
                      const isActive = stepIdx === d.step;
                      return (
                        <button
                          key={`${d.step}_${d.side}_${idx}`}
                          type="button"
                          ref={isActive ? activeLogRef : null}
                          className={`replay-dialogue-item side-${d.side} ${isActive ? 'active' : ''}`}
                          onClick={() => {
                            setPlaying(false);
                            setStepIdx(d.step);
                          }}
                        >
                          <div className="replay-dialogue-head">
                            <PixelAvatar avatar={d.avatar} size={16} />
                            <span className="replay-dialogue-speaker">
                              {sideLabel(d.side, replay.gameId)} · {d.playerName}
                            </span>
                            <span className="replay-log-idx">#{d.step}</span>
                          </div>
                          <div className="replay-dialogue-text">{d.taunt}</div>
                          {d.thought && <div className="replay-dialogue-thought">{d.thought}</div>}
                        </button>
                      );
                    })
                  )}
                </div>
              ) : (
                <div className="replay-log-list">
                  <button
                    type="button"
                    ref={stepIdx === 0 ? activeLogRef : null}
                    className={`replay-log-item ${stepIdx === 0 ? 'active' : ''}`}
                    onClick={() => {
                      setPlaying(false);
                      setStepIdx(0);
                    }}
                  >
                    <span className="replay-log-idx">0</span>
                    <span className="replay-log-summary">开局初始局面</span>
                  </button>
                  {replay.frames.map((frame, i) => {
                    const frameStep = i + 1;
                    const isActive = stepIdx === frameStep;
                    const isMaskedNightFrame =
                      isWerewolfBlindNow && frame.actors.every((a) => isWerewolfSecretAction(a.action));
                    const summary = isMaskedNightFrame
                      ? '夜间秘密行动（闭眼隐藏）'
                      : frame.kind === 'undo'
                        ? `${frame.actors[0]?.playerName ?? ''} 悔棋回退`
                        : frame.kind === 'speech'
                          ? `${sideLabel(frame.actors[0]?.side ?? 'red', replay.gameId)} ${frame.actors[0]?.playerName ?? ''} 发言：${frame.actors[0]?.taunt ?? ''}`
                          : frame.actors
                              .map((a) => `${sideLabel(a.side, replay.gameId)} ${a.playerName}: ${a.action}`)
                              .join(' / ');
                    return (
                      <button
                        key={frame.seq}
                        type="button"
                        ref={isActive ? activeLogRef : null}
                        className={`replay-log-item ${isActive ? 'active' : ''} ${frame.kind === 'undo' ? 'undo' : ''}`}
                        onClick={() => {
                          setPlaying(false);
                          setStepIdx(frameStep);
                        }}
                      >
                        <span className="replay-log-idx">{frameStep}</span>
                        <span className="replay-log-summary">{summary}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
