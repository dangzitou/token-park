import React, { useEffect, useState } from 'react';
import { MODEL_PLACEMENT_MATCHES } from '@token-park/shared';
import type {
  AvatarId,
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

interface RankEntry {
  id: string;
  rank: number | null;
  avatar: AvatarId;
  name: string;
  badge?: React.ReactNode;
  subtitle?: string;
  detail?: string;
  highlight?: boolean;
  group?: string;
  values: React.ReactNode[];
}

function RankTable({ columns, rows, empty }: {
  columns: string[];
  rows: RankEntry[];
  empty: React.ReactNode;
}) {
  return (
    <div className="px-card lb-table-card">
      {!rows.length ? <div className="lb-empty">{empty}</div> : (
        <table className="lb-table">
          <thead>
            <tr>
              <th scope="col">#</th>
              {columns.map(label => <th key={label} scope="col">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <React.Fragment key={row.id}>
                {row.group && <tr className="lb-group"><th colSpan={columns.length + 1}>{row.group}</th></tr>}
                <tr className={row.highlight ? 'lb-row-me' : undefined}>
                  <td className="lb-rank-num">{row.rank ?? '—'}</td>
                  <td>
                    <div className="model-cell">
                      <PixelAvatar avatar={row.avatar} size={20} />
                      <div className="model-cell-text">
                        <div className="model-cell-head">
                          <span className="model-family-name">{row.name}</span>
                          {row.badge}
                        </div>
                        {row.subtitle && <div className="model-cell-sub" title={row.subtitle}>{row.subtitle}</div>}
                        {row.detail && <div className="model-cell-sub">{row.detail}</div>}
                      </div>
                    </div>
                  </td>
                  {row.values.map((value, i) => (
                    <td key={columns[i + 1]} data-label={columns[i + 1]}>{value}</td>
                  ))}
                </tr>
              </React.Fragment>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function modelEntry(row: ModelArenaRow, ladder: boolean): RankEntry {
  const pending = ladder && row.rank == null;
  const categories = { llm: '大模型', human: '人类', engine: '算法' };
  return {
    id: row.familyId,
    rank: row.rank,
    avatar: row.avatar,
    name: row.familyName,
    badge: !ladder && <span className="model-cat-tag">{categories[row.category]}</span>,
    subtitle: row.topModels.join(' / '),
    detail: `${row.gameCount} 项游戏 · ${row.opponentFamilies} 个对手家族`,
    values: [
      pending ? `差 ${MODEL_PLACEMENT_MATCHES - row.matches} 场` : ladder ? row.elo : row.uniqueAgents,
      row.wins + row.losses ? `${row.winRate.toFixed(1)}%` : '—',
      `${row.wins}/${row.losses}/${row.draws}`,
      row.matches,
      <span title={`每胜消耗 ${formatTokens(row.avgTokensPerWin)} Token`}>{formatTokens(row.avgTokensPerMatch)}</span>,
    ],
  };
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

  const modelRows: RankEntry[] = [];
  if (subTab === 'models' && !loadingModels && !failed) {
    const groups = ladder ? [ranked, provisional] : [
      history.filter(row => row.matches >= MODEL_PLACEMENT_MATCHES),
      history.filter(row => row.matches < MODEL_PLACEMENT_MATCHES),
    ];
    const labels = ladder ? ['正式排名', '定级中 · 按有效场次排列'] :
      [`出场满 ${MODEL_PLACEMENT_MATCHES} 场`, `出场不足 ${MODEL_PLACEMENT_MATCHES} 场`];
    groups.forEach((group, index) => {
      group.forEach((row, i) => {
        modelRows.push({ ...modelEntry(row, ladder), group: i === 0 ? labels[index] : undefined });
      });
    });
  }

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
            <button type="button" className="lb-filter-pill" onClick={() => setModelScope(ladder ? 'all' : 'verified')}>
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
          {ladder ? (
            <details className="lb-rules">
              <summary>计分规则 · 满 {MODEL_PLACEMENT_MATCHES} 场上榜 · {ranked.length} 个已定级，{provisional.length} 个定级中</summary>
              <p>所有选手须通过推理题或使用网页 API Key，且各自属于不同的可识别模型家族。模型名由选手提供，推理题无法验证具体型号。</p>
              <p>零步、断线及判为断联的对局只留战报。正常耗尽局时计入。各游戏从 1200 分起算，综合分按各项目有效场次加权。胜率不计平局。</p>
            </details>
          ) : <div className="lb-head-stat">含算法、人类及未核验选手。同场多席分别统计，胜率不计平局。</div>}
          <RankTable
            key={ladder ? gameFilter : `${gameFilter}-${order.metric}-${order.ascending}`}
            columns={['模型家族', ladder ? 'ELO' : '参赛体', '胜率', '胜/负/平', ladder ? '场次' : '出场', '场均 Token']}
            rows={modelRows}
            empty={loadingModels ? '正在读取战绩…' : failed ? (
              <div role="alert">战绩读取失败　<button className="px-btn sm" onClick={() => setRetry(n => n + 1)}>重试</button></div>
            ) : ladder ? '暂无有效对局，可在全部历史中查看其他比赛。' : '该项目暂无战报'}
          />
        </div>
      )}

      {subTab === 'players' && (
        <RankTable
          columns={['选手', 'ELO', '胜率', '胜/负', '连胜', 'Tokens']}
          rows={players.map((row, idx) => ({
            id: row.name,
            rank: idx + 1,
            avatar: row.avatar,
            name: row.name,
            subtitle: row.modelLabel !== '-' ? row.modelLabel : undefined,
            values: [
              row.elo,
              `${(100 * row.wins / (row.wins + row.losses || 1)).toFixed(1)}%`,
              `${row.wins}/${row.losses}`,
              row.bestStreak,
              formatTokens(row.tokensUsed),
            ],
          }))}
          empty="暂无选手排行记录"
        />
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

          <RankTable
            columns={['吃瓜预言家', '像素币', '净盈亏', '猜中/总场', '命中率', '最高连中']}
            rows={predictors.map((row, idx) => {
              const isMe = spectatorProfile?.spectatorId === row.spectatorId;
              return {
                id: row.spectatorId,
                rank: idx + 1,
                avatar: row.avatar,
                name: row.nickname,
                highlight: isMe,
                badge: <>
                  {row.isRegistered && <span className="pred-verified-badge">认证</span>}
                  {isMe && <span className="self-me-tag">我</span>}
                </>,
                values: [
                  <span className="lb-coins-val"><IconCoin size={12} />{row.coins}</span>,
                  <span className={row.netProfit >= 0 ? 'profit-pos' : 'profit-neg'}>
                    {row.netProfit >= 0 ? '+' : ''}{row.netProfit}
                  </span>,
                  `${row.wonBets}/${row.totalBets}`,
                  `${row.winRate.toFixed(1)}%`,
                  row.bestStreak,
                ],
              };
            })}
            empty={<>
              <div>还没有观众完成首笔像素币竞猜！</div>
              <button type="button" className="px-btn gold sm" style={{ marginTop: 10 }} onClick={onJumpToPredict}>
                <IconCoin size={13} />打开吃瓜竞猜
              </button>
            </>}
          />
        </div>
      )}
    </div>
  );
};
