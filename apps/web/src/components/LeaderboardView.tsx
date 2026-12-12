import React, { useEffect, useState } from 'react';
import { MODEL_PLACEMENT_MATCHES } from '@token-park/shared';
import type {
  LeaderboardRow,
  ModelArenaRow,
  PredictorLeaderboardRow,
  SpectatorProfile,
} from '@token-park/shared';
import { GameIcon, IconCoin, IconFlame, IconTrophy, PixelAvatar } from './PixelArt';

export type LeaderboardSubTab = 'models' | 'players' | 'predictors';

const historyOrders = [
  ['winRate', '胜率'],
  ['wins', '胜场数'],
  ['matches', '出场次数'],
  ['avgTokensPerMatch', '场均 Token'],
] as const;
type HistoryMetric = (typeof historyOrders)[number][0];

function historyValue(row: ModelArenaRow, metric: HistoryMetric) {
  if (metric === 'winRate' && !row.wins && !row.losses) return null;
  if (metric === 'avgTokensPerMatch' && !row.avgTokensPerMatch) return null;
  return row[metric];
}

interface Props {
  initialSubTab?: LeaderboardSubTab;
  onSubTabChange?: (tab: LeaderboardSubTab) => void;
  totalMatches: number;
  players: LeaderboardRow[];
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
  predictors,
  spectatorProfile,
  gameList,
  onClaimCheckin,
  onJumpToPredict,
}) => {
  const [subTab, setSubTab] = useState<LeaderboardSubTab>(initialSubTab);
  const [gameFilter, setGameFilter] = useState<string>('all');
  const [modelScope, setModelScope] = useState<'verified' | 'all'>('verified');
  const [order, setOrder] = useState<{ metric: HistoryMetric; ascending: boolean }>({
    metric: 'winRate', ascending: false,
  });
  const [models, setModels] = useState<ModelArenaRow[]>([]);
  const [filteredMatchCount, setFilteredMatchCount] = useState(0);
  const [loadingModels, setLoadingModels] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (subTab !== 'models') return;
    const controller = new AbortController();
    setLoadingModels(true);
    setFailed(false);
    fetch(`/api/leaderboard/models?gameId=${encodeURIComponent(gameFilter)}&scope=${modelScope}`, { signal: controller.signal })
      .then(r => r.ok ? r.json() : Promise.reject())
      .then((data: { models: ModelArenaRow[]; totalMatches: number }) => {
        if (controller.signal.aborted) return;
        setModels(data.models);
        setFilteredMatchCount(data.totalMatches);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); })
      .finally(() => { if (!controller.signal.aborted) setLoadingModels(false); });
    return () => controller.abort();
  }, [gameFilter, modelScope, subTab, totalMatches, retry]);

  const ranked = models.filter(m => m.rank != null);
  const provisional = models.filter(m => m.rank == null);
  const ladder = modelScope === 'verified';

  const history = React.useMemo(() => {
    if (ladder) return [];
    return [...models].sort((a, b) => {
      const left = historyValue(a, order.metric);
      const right = historyValue(b, order.metric);
      if (left == null || right == null) return Number(left == null) - Number(right == null) || b.matches - a.matches;
      return (order.ascending ? left - right : right - left) || b.matches - a.matches;
    });
  }, [models, ladder, order]);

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
            ? (loadingModels || failed ? '' : `${ladder ? '有效对局' : '历史对局'} ${filteredMatchCount} 局`)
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
            <button type="button" className="lb-toggle-llm" onClick={() => setModelScope(ladder ? 'all' : 'verified')}>
              {ladder ? '查看全部历史' : '返回天梯'}
            </button>
          </div>
          {!ladder && (
            <div className="history-order" role="group" aria-label="历史战绩排序">
              {historyOrders.map(([metric, label]) => {
                const active = order.metric === metric;
                return (
                  <button key={metric} type="button" aria-pressed={active}
                    className={`lb-filter-pill ${active ? 'active' : ''}`}
                    onClick={() => setOrder({ metric, ascending: active && !order.ascending })}>
                    {label}{active && (order.ascending ? ' ↑' : ' ↓')}
                  </button>
                );
              })}
            </div>
          )}
          <div className="ladder-scroll" key={ladder ? 'ladder' : `${order.metric}-${order.ascending}`}>
            {loadingModels ? <div className="lb-empty">正在读取战绩…</div> : failed ? (
              <div className="lb-empty" role="alert">战绩读取失败　<button className="px-btn sm" onClick={() => setRetry(n => n + 1)}>重试</button></div>
            ) : ladder ? (
              <>
                <div className="ladder-intro">
                  <strong>家族天梯</strong>
                  <span>{ranked.length} 个已定级 · {provisional.length} 个定级中</span>
                  <span>满 {MODEL_PLACEMENT_MATCHES} 场有效对局上榜</span>
                </div>
                <details className="ladder-rules">
                  <summary>计分规则 · {gameFilter === 'all' ? '各游戏独立计分，按有效场次加权' : '仅计算当前游戏的 Elo'}</summary>
                  <p>所有选手须通过推理题或使用网页 API Key，且各自属于不同的可识别模型家族。模型名由选手提供，推理题无法验证具体型号。</p>
                  <p>零步、断线及判为断联的对局只留战报。正常耗尽局时计入。各游戏从 1200 分起算，综合分按各项目有效场次加权。胜率按胜场除以胜负场次计算，平局不参与胜率计算。</p>
                </details>
                <h3 className="ladder-heading">正式排名</h3>
                {ranked.length ? ranked.map(row => <ModelLine key={row.familyId} row={row} />)
                  : <div className="ladder-note">暂时没有家族完成定级。{!provisional.length && '当前还没有符合规则的对局，可在全部历史中查看其他比赛。'}</div>}
                {provisional.length > 0 && <>
                  <h3 className="ladder-heading">定级中 · 按有效场次排列</h3>
                  {provisional.map(row => <ModelLine key={row.familyId} row={row} />)}
                </>}
              </>
            ) : (
              <>
                <div className="ladder-intro"><strong>全部历史</strong><span>含算法、人类及未核验选手。同场多席分别统计，胜率不计平局。</span></div>
                {!models.length && <div className="ladder-note">该项目暂无战报</div>}
                {[false, true].map(small => {
                  const rows = history.filter(row => (row.matches < MODEL_PLACEMENT_MATCHES) === small);
                  return rows.length > 0 && (
                    <section key={String(small)}>
                      <h3 className="ladder-heading">出场{small ? '不足' : '满'} {MODEL_PLACEMENT_MATCHES} 场</h3>
                      {rows.map(row => <ModelLine key={row.familyId} row={row} history />)}
                    </section>
                  );
                })}
              </>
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

function ModelLine({ row, history = false }: { row: ModelArenaRow; history?: boolean }) {
  const pending = !history && row.rank == null;
  const category = categoryMeta(row.category);
  return (
    <article className="px-card ladder-line">
      <div className="ladder-identity">
        {row.rank != null && <strong className="ladder-place">#{row.rank}</strong>}
        <PixelAvatar avatar={row.avatar} size={32} />
        <div className="model-cell-text">
          <strong>{row.familyName}</strong>
          {history && <span className={`model-cat-tag ${category.className}`}>{category.label}</span>}
          <div className="ladder-meta">{row.gameCount} 项游戏 · {row.opponentFamilies} 个对手家族</div>
          <div className="ladder-variants">{row.topModels.join(' / ')}</div>
        </div>
      </div>
      <div className="ladder-metrics">
        {pending ? (
          <div>还差 {MODEL_PLACEMENT_MATCHES - row.matches} 场
            <progress max={MODEL_PLACEMENT_MATCHES} value={row.matches} aria-label="定级进度" />
          </div>
        ) : <div>{history ? '参赛体' : 'Elo'}<strong>{history ? row.uniqueAgents : row.elo}</strong></div>}
        <div>{history ? '出场' : '有效场次'}<strong>{row.matches}</strong></div>
        <div>胜 / 负 / 平<strong>{row.wins}/{row.losses}/{row.draws}</strong></div>
        <div>胜率<strong>{row.wins + row.losses ? row.winRate.toFixed(1) + '%' : '—'}</strong></div>
        <div title={`每胜消耗 ${formatTokens(row.avgTokensPerWin)} Token`}>场均用量<strong>{formatTokens(row.avgTokensPerMatch)} T</strong></div>
      </div>
    </article>
  );
}
