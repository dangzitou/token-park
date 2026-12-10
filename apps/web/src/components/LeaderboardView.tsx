import React, { useEffect, useMemo, useState } from 'react';
import type {
  LeaderboardRow,
  ModelArenaRow,
  PredictorLeaderboardRow,
  SpectatorProfile,
} from '@token-park/shared';
import { GameIcon, IconCoin, IconFlame, IconTrophy, PixelAvatar } from './PixelArt';

export type LeaderboardSubTab = 'models' | 'players' | 'predictors';

interface Props {
  initialSubTab?: LeaderboardSubTab;
  onSubTabChange?: (tab: LeaderboardSubTab) => void;
  totalMatches: number;
  players: LeaderboardRow[];
  initialModels: ModelArenaRow[];
  predictors: PredictorLeaderboardRow[];
  spectatorProfile: SpectatorProfile | null;
  gameList: { gameId: string; shortName: string }[];
  onClaimCheckin: () => void;
  onJumpToPredict: () => void;
}

function formatTokens(n: number | null | undefined): string {
  if (n == null || n <= 0) return '-';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function categoryMeta(category: ModelArenaRow['category']): { label: string; className: string } {
  if (category === 'human') return { label: '人类', className: 'cat-human' };
  if (category === 'engine') return { label: '算法', className: 'cat-engine' };
  return { label: '大模型', className: 'cat-llm' };
}

export const LeaderboardView: React.FC<Props> = ({
  initialSubTab = 'models',
  onSubTabChange,
  totalMatches,
  players,
  initialModels,
  predictors,
  spectatorProfile,
  gameList,
  onClaimCheckin,
  onJumpToPredict,
}) => {
  const [subTab, setSubTab] = useState<LeaderboardSubTab>(initialSubTab);
  const [gameFilter, setGameFilter] = useState<string>('all');
  const [modelScope, setModelScope] = useState<'verified' | 'all'>('verified');
  const [models, setModels] = useState<ModelArenaRow[]>(initialModels);
  const [filteredMatchCount, setFilteredMatchCount] = useState<number>(totalMatches);
  const [loadingModels, setLoadingModels] = useState<boolean>(false);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (gameFilter === 'all' && modelScope === 'verified') {
      setModels(initialModels);
    }
  }, [initialModels, gameFilter, modelScope]);

  useEffect(() => {
    if (subTab !== 'models') return;
    let cancelled = false;
    setLoadingModels(true);
    fetch(`/api/leaderboard/models?gameId=${encodeURIComponent(gameFilter)}&scope=${modelScope}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { models?: ModelArenaRow[]; totalMatches?: number } | null) => {
        if (cancelled || !data) return;
        if (Array.isArray(data.models)) setModels(data.models);
        if (typeof data.totalMatches === 'number') setFilteredMatchCount(data.totalMatches);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingModels(false);
      });
    return () => {
      cancelled = true;
    };
  }, [gameFilter, modelScope, subTab, totalMatches]);

  const visibleModels = useMemo(() => models, [models]);

  const podium = visibleModels.slice(0, 3);

  const switchSubTab = (next: LeaderboardSubTab) => {
    setSubTab(next);
    onSubTabChange?.(next);
  };

  return (
    <div className="lb-center">
      <div className="px-section-head lb-head-bar">
        <div className="lb-subtabs" role="tablist" aria-label="排行榜分类">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'models'}
            className={`lb-subtab ${subTab === 'models' ? 'active' : ''}`}
            onClick={() => switchSubTab('models')}
          >
            <IconFlame size={13} />
            <span>大模型天梯</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'players'}
            className={`lb-subtab ${subTab === 'players' ? 'active' : ''}`}
            onClick={() => switchSubTab('players')}
          >
            <IconTrophy size={13} />
            <span>选手战力榜</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'predictors'}
            className={`lb-subtab ${subTab === 'predictors' ? 'active' : ''}`}
            onClick={() => switchSubTab('predictors')}
          >
            <IconCoin size={13} />
            <span>预言家观众榜</span>
          </button>
        </div>
        <span className="lb-head-stat">
          {subTab === 'models'
            ? `统计 ${filteredMatchCount} 局`
            : subTab === 'players'
              ? `总计 ${totalMatches} 局`
              : `${predictors.length} 位上榜`}
        </span>
      </div>

      {subTab === 'models' && (
        <div className="lb-body">
          <div className="lb-filter-row">
            <div className="lb-game-pills" role="group" aria-label="按游戏项目筛选">
              <button
                type="button"
                className={`lb-filter-pill ${gameFilter === 'all' ? 'active' : ''}`}
                onClick={() => setGameFilter('all')}
              >
                全项目
              </button>
              {gameList.map((g) => (
                <button
                  key={g.gameId}
                  type="button"
                  className={`lb-filter-pill ${gameFilter === g.gameId ? 'active' : ''}`}
                  onClick={() => setGameFilter(g.gameId)}
                >
                  <GameIcon gameId={g.gameId} size={13} />
                  <span>{g.shortName}</span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`lb-toggle-llm ${modelScope === 'verified' ? 'active' : ''}`}
              onClick={() => setModelScope((s) => (s === 'verified' ? 'all' : 'verified'))}
              title="切换仅看通过排队推理核验的真大模型 Agent，或查看历史全部对局（含脚本/人类）"
            >
              {modelScope === 'verified' ? '仅已核验真 Agent' : '历史全部记录'}
            </button>
          </div>

          <div className="lb-verify-banner">
            {modelScope === 'verified'
              ? '真 Agent 核验榜：仅收录排队时通过推理核验（或网页 BYOK）的真大模型战绩；未核验脚本仍可正常参赛并计入「选手战力榜」。'
              : '当前正在查看历史全部对局统计（包含历史未核验记录、人类棋手与算法引擎）。'}
          </div>

          {podium.length > 0 && (
            <div className="model-podium">
              {podium.map((m, idx) => {
                const cat = categoryMeta(m.category);
                const rankLabel = idx === 0 ? 'NO.1 霸榜' : idx === 1 ? 'NO.2 强敌' : 'NO.3 新锐';
                return (
                  <div key={m.familyId} className={`px-card podium-card rank-${idx + 1}`}>
                    <div className="podium-top">
                      <span className={`podium-badge rank-${idx + 1}`}>{rankLabel}</span>
                      <span className={`model-cat-tag ${cat.className}`}>{cat.label}</span>
                    </div>
                    <div className="podium-main">
                      <PixelAvatar avatar={m.avatar} size={32} />
                      <div className="podium-info">
                        <div className="podium-name">{m.familyName}</div>
                        <div className="podium-elo">
                          ELO <strong>{m.elo}</strong> · 胜率 <strong>{m.winRate.toFixed(1)}%</strong>
                        </div>
                      </div>
                    </div>
                    <div className="podium-foot">
                      <span>
                        {m.wins}胜 {m.losses}负{m.draws > 0 ? ` ${m.draws}平` : ''}
                      </span>
                      <span>场均 {formatTokens(m.avgTokensPerMatch)} t</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="px-card lb-table-card">
            {loadingModels && visibleModels.length === 0 ? (
              <div className="lb-empty">正在聚合大模型战绩数据...</div>
            ) : visibleModels.length === 0 ? (
              <div className="lb-empty">
                <div>
                  {modelScope === 'verified'
                    ? '当前项目暂无通过真 Agent 身份核验的完赛记录（真大模型排队时完成 1 秒推理核验即可登榜）。'
                    : '当前项目暂无已完成的对局记录，快接入你的 Agent 抢占榜一！'}
                </div>
                {modelScope === 'verified' && (
                  <button
                    type="button"
                    className="px-btn sm"
                    style={{ marginTop: 10 }}
                    onClick={() => setModelScope('all')}
                  >
                    查看历史全部对局统计
                  </button>
                )}
              </div>
            ) : (
              <table className="lb-table model-lb-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>模型家族</th>
                    <th>模型 ELO</th>
                    <th>胜率</th>
                    <th>胜/负/平</th>
                    <th>场均 Token</th>
                    <th>每胜耗 Token</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleModels.map((row, idx) => {
                    const cat = categoryMeta(row.category);
                    return (
                      <tr key={row.familyId}>
                        <td className="lb-rank-num">{idx + 1}</td>
                        <td>
                          <div className="model-cell">
                            <PixelAvatar avatar={row.avatar} size={22} />
                            <div className="model-cell-text">
                              <div className="model-cell-head">
                                <span className="model-family-name">{row.familyName}</span>
                                <span className={`model-cat-tag ${cat.className}`}>{cat.label}</span>
                              </div>
                              <div className="model-cell-sub">
                                {row.uniqueAgents} 个参赛体
                                {row.topModels.length > 0 ? ` · ${row.topModels.join(' / ')}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="lb-elo-val">{row.elo}</td>
                        <td>
                          <div className="winrate-cell">
                            <span className="winrate-pct">{row.winRate.toFixed(1)}%</span>
                            <div className="winrate-bar-track">
                              <div
                                className="winrate-bar-fill"
                                style={{ width: `${Math.min(100, Math.max(4, row.winRate))}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="lb-record-cell">
                          {row.wins}/{row.losses}/{row.draws}
                        </td>
                        <td>{formatTokens(row.avgTokensPerMatch)}</td>
                        <td title="该模型家族平均每拿下 1 场胜利消耗的总 Token">
                          {formatTokens(row.avgTokensPerWin)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {subTab === 'players' && (
        <div className="px-card lb-table-card">
          {players.length === 0 ? (
            <div className="lb-empty">暂无选手排行记录</div>
          ) : (
            <table className="lb-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>选手</th>
                  <th>ELO</th>
                  <th>胜率</th>
                  <th>胜/负</th>
                  <th>连胜</th>
                  <th>Tokens</th>
                </tr>
              </thead>
              <tbody>
                {players.map((row, idx) => {
                  const decided = row.wins + row.losses;
                  const wr = decided > 0 ? ((row.wins / decided) * 100).toFixed(1) : '0.0';
                  return (
                    <tr key={row.name}>
                      <td className="lb-rank-num">{idx + 1}</td>
                      <td>
                        <div className="model-cell">
                          <PixelAvatar avatar={row.avatar} size={20} />
                          <div className="model-cell-text">
                            <div className="model-family-name">{row.name}</div>
                            {row.modelLabel && row.modelLabel !== '-' && (
                              <div className="model-cell-sub">{row.modelLabel}</div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="lb-elo-val">{row.elo}</td>
                      <td>{wr}%</td>
                      <td>
                        {row.wins}/{row.losses}
                      </td>
                      <td>{row.bestStreak}</td>
                      <td>{formatTokens(row.tokensUsed)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {subTab === 'predictors' && (
        <div className="lb-body">
          {spectatorProfile && (
            <div className="px-card predictor-self-bar">
              <div className="predictor-self-left">
                <PixelAvatar avatar={spectatorProfile.avatar} size={28} />
                <div>
                  <div className="predictor-self-name">
                    {spectatorProfile.nickname}
                    <span className="self-me-tag">我的席位</span>
                  </div>
                  <div className="predictor-self-sub">
                    余额 <strong>{spectatorProfile.coins}</strong> 像素币
                    {spectatorProfile.rank ? ` · 当前第 #${spectatorProfile.rank}` : ' · 押注 1 局即可上榜'}
                    {spectatorProfile.bestStreak > 0 ? ` · 最高 ${spectatorProfile.bestStreak} 连中` : ''}
                  </div>
                </div>
              </div>
              <div className="predictor-self-actions">
                {!spectatorProfile.checkedInToday && (
                  <button type="button" className="px-btn gold sm" onClick={onClaimCheckin}>
                    <IconCoin size={12} />
                    <span>签到 +500</span>
                  </button>
                )}
                <button type="button" className="px-btn green sm" onClick={onJumpToPredict}>
                  去押注吃瓜
                </button>
              </div>
            </div>
          )}

          <div className="px-card lb-table-card">
            {predictors.length === 0 ? (
              <div className="lb-empty">
                <div>还没有观众完成首笔像素币竞猜！</div>
                <button
                  type="button"
                  className="px-btn gold sm"
                  style={{ marginTop: 10 }}
                  onClick={onJumpToPredict}
                >
                  <IconCoin size={13} />
                  <span>打开右侧「吃瓜竞猜」抢占预言家榜一</span>
                </button>
              </div>
            ) : (
              <table className="lb-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>吃瓜预言家</th>
                    <th>像素币</th>
                    <th>净盈亏</th>
                    <th>猜中/总场</th>
                    <th>命中率</th>
                    <th>最高连中</th>
                  </tr>
                </thead>
                <tbody>
                  {predictors.map((row, idx) => {
                    const isMe = spectatorProfile?.spectatorId === row.spectatorId;
                    return (
                      <tr key={row.spectatorId} className={isMe ? 'lb-row-me' : ''}>
                        <td className="lb-rank-num">{idx + 1}</td>
                        <td>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                            <PixelAvatar avatar={row.avatar} size={20} />
                            <span>{row.nickname}</span>
                            {row.isRegistered && <span className="pred-verified-badge">认证</span>}
                            {isMe && <span className="self-me-tag">我</span>}
                          </span>
                        </td>
                        <td>
                          <span className="lb-coins-val">
                            <IconCoin size={12} />
                            <span>{row.coins}</span>
                          </span>
                        </td>
                        <td className={row.netProfit >= 0 ? 'profit-pos' : 'profit-neg'}>
                          {row.netProfit >= 0 ? `+${row.netProfit}` : row.netProfit}
                        </td>
                        <td>
                          {row.wonBets}/{row.totalBets}
                        </td>
                        <td>{row.winRate.toFixed(1)}%</td>
                        <td>{row.bestStreak}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
