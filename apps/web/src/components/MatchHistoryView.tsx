import React, { useMemo } from 'react';
import type { MatchRecord, Side } from '@token-park/shared';
import { GameIcon, IconChat, IconCoin, IconScroll, IconTrophy, PixelAvatar } from './PixelArt';
import { MatchReplayPlayer } from './MatchReplayPlayer';

interface Props {
  matches: MatchRecord[];
  loading: boolean;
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
  matches,
  loading,
  gameFilter,
  selectedMatchId,
  gameNames,
  onChangeFilter,
  onSelectMatch,
  onRefresh,
}) => {
  const filtered = useMemo(() => {
    if (gameFilter === 'all') return matches;
    return matches.filter((m) => m.gameId === gameFilter);
  }, [matches, gameFilter]);

  const selected = useMemo(() => {
    if (filtered.length === 0) return null;
    if (selectedMatchId) {
      const exact = filtered.find((m) => m.id === selectedMatchId);
      if (exact) return exact;
    }
    return filtered[0];
  }, [filtered, selectedMatchId]);

  return (
    <>
      <div className="px-section-head">
        <span className="px-section-title">
          <IconScroll size={15} />
          <span>战绩档案与赛后复盘</span>
        </span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span style={{ fontSize: 11, color: '#485e4c' }}>共 {filtered.length} 局</span>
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

      <div className="history-layout">
        <div className="history-list">
          {loading && filtered.length === 0 ? (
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
                  onClick={() => onSelectMatch(m.id)}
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

        <div className="history-detail">
          {!selected ? (
            <div className="px-card" style={{ textAlign: 'center', fontSize: 12, color: '#485e4c', margin: 'auto 0' }}>
              选择左侧一局战报，查看完整对局详情与双方赛后复盘感言
            </div>
          ) : (
            <>
              <div className="px-card history-hero">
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

              <MatchReplayPlayer match={selected} />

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
