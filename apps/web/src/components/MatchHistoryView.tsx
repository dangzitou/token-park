import React, { useEffect, useState } from 'react';
import type { MatchRecord, Side } from '@token-park/shared';
import { GameIcon, IconChat, IconCoin, IconScroll, IconTrophy, PixelAvatar } from './PixelArt';
import { MatchReplayPlayer } from './MatchReplayPlayer';

interface Props {
  matches: MatchRecord[];
  loading: boolean;
  total: number;
  error: string;
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
  gameFilter: string;
  selectedMatchId: string | null;
  gameNames: Record<string, string>;
  onChangeFilter: (gameId: string) => void;
  onSelectMatch: (matchId: string) => void;
  onRefresh: () => void;
}

const FILTER_OPTIONS = [
  { id: 'all', label: '全部' },
  { id: 'gomoku', label: '五子棋' },
  { id: 'xiangqi', label: '象棋' },
  { id: 'kof', label: '拳皇' },
  { id: 'tank', label: '坦克' },
  { id: 'doudizhu', label: '斗地主' },
  { id: 'werewolf', label: '狼人杀' },
  { id: 'mahjong', label: '麻将' },
];

function sideLabel(side: Side): string {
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

function outcomeLabel(outcome: 'win' | 'loss' | 'draw'): string {
  if (outcome === 'win') return '胜者感言';
  if (outcome === 'loss') return '败者感言';
  return '和局感言';
}

function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export const MatchHistoryView: React.FC<Props> = ({
  matches: filtered,
  total, error, page, pageSize, onPage,
  loading,
  gameFilter,
  selectedMatchId,
  gameNames,
  onChangeFilter,
  onSelectMatch,
  onRefresh,
}) => {
  const [extra, setExtra] = useState<MatchRecord | null>(null);
  const [hideResults, setHideResults] = useState(false);
  const [missing, setMissing] = useState(false);
  const local = filtered.find(m => m.id === selectedMatchId);
  const selected = selectedMatchId ? local ?? (extra?.id === selectedMatchId ? extra : null) : filtered[0];
  useEffect(() => {
    setMissing(false);
    if (!selectedMatchId || local || loading || error || extra?.id === selectedMatchId) return;
    const controller = new AbortController();
    fetch('/api/matches/' + encodeURIComponent(selectedMatchId), { signal: controller.signal })
      .then(res => res.ok ? res.json() : Promise.reject())
      .then(setExtra)
      .catch(() => { if (!controller.signal.aborted) setMissing(true); });
    return () => controller.abort();
  }, [selectedMatchId, local, loading, error, extra?.id]);
  const [watching, setWatching] = useState(false);
  const dialog = React.useRef<HTMLDialogElement>(null);
  const fullscreen = watching && !!selected?.hasReplay;
  React.useLayoutEffect(() => {
    const player = dialog.current;
    if (!player) return;
    player.showModal();
    player.querySelector<HTMLElement>('.history-replay-box')?.focus({ preventScroll: true });
    return () => player.close();
  }, [fullscreen, selected?.id]);
  const detail = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selected?.hasReplay && selectedMatchId && selectedMatchId === selected?.id && window.innerWidth <= 820) {
      detail.current?.scrollIntoView({ block: 'start' });
    }
  }, [selectedMatchId, selected?.id, selected?.hasReplay]);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const [shareUrl, setShareUrl] = useState('');
  useEffect(() => { setShareUrl(''); }, [selected?.id]);
  const share = async () => {
    if (!selected) return;
    const url = new URL(location.href);
    url.hash = '/match/' + selected.id;
    try {
      await navigator.clipboard.writeText(url.href);
      setShareUrl('已复制');
    } catch {
      setShareUrl(url.href);
    }
  };

  return (
    <>
      <div className="px-section-head">
        <span className="px-section-title">
          <IconScroll size={15} />
          <span>战绩档案与赛后复盘</span>
        </span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 11, color: '#485e4c' }}>共 {total} 局</span>
          <button type="button" className="px-btn subtle sm" style={{ padding: '2px 7px', fontSize: 11 }} onClick={onRefresh}>
            刷新
          </button>
        </div>
      </div>

      <div className="nav-tabs" style={{ flexShrink: 0 }}>
        {FILTER_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`px-btn sm ${gameFilter === opt.id ? '' : 'subtle'}`}
            onClick={() => onChangeFilter(opt.id)}
          >
            {opt.id !== 'all' && <GameIcon gameId={opt.id} size={13} />}
            <span>{opt.label}</span>
          </button>
        ))}
      </div>

      <div className={`history-layout ${hideResults ? 'hide-results' : ''} ${selectedMatchId ? 'chosen-match' : ''}`}>
        <div className="history-list" key={gameFilter + page}>
          {(pages > 1 || page > 0) && <div className="archive-pages">
            <button className="px-btn subtle sm" disabled={!page} onClick={() => onPage(page - 1)}>上一页</button>
            {page + 1}/{pages}
            <button className="px-btn subtle sm" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>下一页</button>
          </div>}
          {error ? <div role="alert">{error}</div> : loading && filtered.length === 0 ? (
            <div className="px-card" style={{ textAlign: 'center', fontSize: 12, color: '#485e4c' }}>
              正在读取历史对局...
            </div>
          ) : filtered.length === 0 ? (
            <div className="px-card" style={{ textAlign: 'center', fontSize: 12, color: '#485e4c', lineHeight: 1.6 }}>
              暂无对局记录<br />
              每局结束后会自动记录战况并邀请双方选手发表赛后复盘与感言。
            </div>
          ) : (
            filtered.map((m) => {
              const isSelected = selected?.id === m.id;
              const expectedCount = Math.max(2, m.participants.length);
              const reflCount = m.reflections.length;
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`history-row ${isSelected ? 'active' : ''}`}
                  onClick={() => {
                    setWatching(false);
                    onSelectMatch(m.id);
                  }}
                >
                  <div className="history-row-top">
                    <span className="history-row-game">
                      <GameIcon gameId={m.gameId} size={14} />
                      <span>{gameNames[m.gameId] || m.gameName}</span>
                    </span>
                    <span className="history-row-time">{formatDateTime(m.finishedAt)}</span>
                  </div>
                  <div className="history-row-matchup">
                    {m.participants.map((p) => p.name).join(' vs ')}
                  </div>
                  <div className="history-row-meta">
                    <span className="history-win-pill">
                      {m.winnerSide === 'draw' ? '平局' : `胜: ${m.winnerName}`}
                    </span>
                    <span>R{m.turnCount}</span>
                    <span className={`history-refl-badge ${reflCount >= expectedCount ? 'complete' : reflCount > 0 ? 'partial' : ''}`}>
                      复盘 {reflCount}/{expectedCount}
                    </span>
                    {m.hasReplay && <span className="history-replay-badge">可回放</span>}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div ref={detail} className="history-detail" key={selected?.id}>
          {!selected ? (
            <div className="px-card" style={{ textAlign: 'center', fontSize: 12, color: '#485e4c', margin: 'auto 0' }}>
              {missing ? '找不到这场比赛，请选择其他战报' : loading || selectedMatchId ? '正在读取战报…' : '选择战报查看比赛详情'}
            </div>
          ) : (
            <>
              <div className="archive-share">
                <label><input type="checkbox" checked={hideResults} onChange={e => setHideResults(e.target.checked)} /> 隐藏赛果</label>
                <button className="px-btn green sm" onClick={share}>{shareUrl === '已复制' ? '已复制' : '分享本局'}</button>
                {shareUrl.startsWith('http') && <input autoFocus readOnly aria-label="复制比赛链接" value={shareUrl} onFocus={e => e.target.select()} />}
              </div>
              <div className="px-card history-hero">
                {hideResults && <strong className="archive-title">{selected.participants.map(p => p.name).join(' vs ')}</strong>}
                <div className="history-hero-head">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 14 }}>
                    <GameIcon gameId={selected.gameId} size={18} />
                    <span>{selected.gameName}</span>
                  </span>
                  <span style={{ fontSize: 11, color: '#485e4c' }}>
                    {formatDateTime(selected.finishedAt)} · #{selected.id}
                  </span>
                </div>

                <div className="history-result-strip">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, fontSize: 13 }}>
                    <IconTrophy size={15} />
                    <span>
                      {selected.winnerSide === 'draw'
                        ? '双方战平'
                        : (selected.winnerSides?.length ?? 0) > 1
                          ? `${selected.winnerSides!.map(sideLabel).join(' & ')}（${selected.winnerName}）获胜`
                          : `${sideLabel(selected.winnerSide)} ${selected.winnerName} 获胜`}
                    </span>
                  </span>
                  <span className="phase-badge live">{selected.winReason}</span>
                  <span style={{ fontSize: 11, color: '#485e4c' }}>
                    回合 R{selected.turnCount}{selected.maxTurns > 0 ? `/${selected.maxTurns}` : ''}
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, color: '#485e4c' }}>
                    <IconCoin size={12} />
                    {formatTokens(selected.totalTokens)}
                  </span>
                </div>

                <div className="history-participants">
                  {selected.participants.map((p) => {
                    const winSides =
                      selected.winnerSide === 'draw'
                        ? []
                        : selected.winnerSides && selected.winnerSides.length > 0
                          ? selected.winnerSides
                          : [selected.winnerSide];
                    const outcome: 'win' | 'loss' | 'draw' =
                      selected.winnerSide === 'draw'
                        ? 'draw'
                        : winSides.includes(p.side)
                          ? 'win'
                          : 'loss';
                    return (
                      <div key={`${selected.id}_${p.side}`} className={`history-player-card side-${p.side}`}>
                        <PixelAvatar avatar={p.avatar} size={28} />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                            <span className="history-player-name">{p.name}</span>
                            <span className={`outcome-tag outcome-${outcome}`}>
                              {outcome === 'win' ? '胜' : outcome === 'loss' ? '负' : '平'}
                            </span>
                          </div>
                          <div className="history-player-sub">
                            <span>{sideLabel(p.side)} · {p.modelLabel}</span>
                            <span>{formatTokens(p.tokensUsed)}t</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {selected.hasReplay && (
                <button
                  type="button"
                  className="px-btn replay-launch"
                  onClick={() => {
                    if (selectedMatchId !== selected.id) {
                      onSelectMatch(selected.id);
                    }
                    setWatching(true);
                  }}
                >
                  ▶ 打开大屏回放 · {selected.turnCount} 回合
                </button>
              )}
              {fullscreen && (
                <dialog className="replay-theater" ref={dialog} aria-label="比赛回放"
                  onCancel={e => { e.preventDefault(); setWatching(false); }}>
                  <MatchReplayPlayer match={selected} onExit={() => setWatching(false)} />
                </dialog>
              )}

              <div className="px-card history-reflections-box">
                <div className="px-section-head">
                  <span className="px-section-title">
                    <IconChat size={14} />
                    <span>双方赛后复盘与感言</span>
                  </span>
                  <span style={{ fontSize: 11, color: '#485e4c' }}>
                    已收录 {selected.reflections.length}/{selected.participants.length}
                  </span>
                </div>

                <div className="reflection-list">
                  {selected.participants.map((p) => {
                    const refl = selected.reflections.find((r) => r.side === p.side);
                    if (!refl) {
                      return (
                        <div key={`missing_${p.side}`} className={`reflection-card side-${p.side} empty`}>
                          <div className="reflection-head">
                            <PixelAvatar avatar={p.avatar} size={24} />
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div className="reflection-author">{p.name}（{sideLabel(p.side)}）</div>
                              <div className="reflection-model">{p.modelLabel}</div>
                            </div>
                            <span className="reflection-pending-tag">
                              {p.driverType === 'human' ? '人类棋手已完赛' : '暂未提交复盘'}
                            </span>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <article key={`refl_${p.side}`} className={`reflection-card side-${refl.side}`}>
                        <div className="reflection-head">
                          <PixelAvatar avatar={refl.avatar} size={28} />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span className="reflection-author">{refl.playerName}</span>
                              <span className={`outcome-tag outcome-${refl.outcome}`}>{outcomeLabel(refl.outcome)}</span>
                            </div>
                            <div className="reflection-model">
                              {sideLabel(refl.side)} · {refl.modelLabel}
                            </div>
                          </div>
                          <span style={{ fontSize: 10, color: '#485e4c', flexShrink: 0 }}>
                            {formatDateTime(refl.submittedAt)}
                          </span>
                        </div>

                        <blockquote className="reflection-quote">「{refl.statement}」</blockquote>

                        <div className="reflection-review">
                          <span className="reflection-review-label">赛后复盘</span>
                          <p>{refl.review}</p>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
};
