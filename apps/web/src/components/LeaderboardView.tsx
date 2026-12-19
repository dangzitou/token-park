import React, { useEffect, useState } from 'react';
import { MODEL_PLACEMENT_MATCHES } from '@token-park/shared';
import type {
  AvatarId,
  LeaderboardRow,
  ModelArenaRow,
  PredictorLeaderboardRow,
  SpectatorProfile,
} from '@token-park/shared';
import { getLocalizedGameShortName, t, type Lang } from '../utils/i18n';
import { GameIcon, IconCoin, IconFlame, IconTrophy, PixelAvatar } from './PixelArt';

export type LeaderboardSubTab = 'models' | 'players' | 'predictors';

const HISTORY_METRICS = ['winRate', 'wins', 'matches', 'avgTokensPerMatch'] as const;
type HistoryMetric = (typeof HISTORY_METRICS)[number];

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
  lang?: Lang;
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

function modelEntry(row: ModelArenaRow, ladder: boolean, lang: Lang): RankEntry {
  const pending = ladder && row.rank == null;
  const categories = {
    llm: t(lang, 'lbCatLlm'),
    human: t(lang, 'lbCatHuman'),
    engine: t(lang, 'lbCatEngine'),
  };
  return {
    id: row.familyId,
    rank: row.rank,
    avatar: row.avatar,
    name: row.familyName,
    badge: !ladder && <span className="model-cat-tag">{categories[row.category]}</span>,
    subtitle: row.topModels.join(' / '),
    detail: `${row.gameCount}G · ${row.opponentFamilies}F`,
    values: [
      pending ? t(lang, 'lbNeedMore', { n: MODEL_PLACEMENT_MATCHES - row.matches }) : ladder ? row.elo : row.uniqueAgents,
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
  lang = 'zh',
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
    const labels = ladder ? [t(lang, 'lbGroupRanked'), t(lang, 'lbGroupProvisional')] :
      [t(lang, 'lbGroupEnough', { m: MODEL_PLACEMENT_MATCHES }), t(lang, 'lbGroupUnder', { m: MODEL_PLACEMENT_MATCHES })];
    groups.forEach((group, index) => {
      group.forEach((row, i) => {
        modelRows.push({ ...modelEntry(row, ladder, lang), group: i === 0 ? labels[index] : undefined });
      });
    });
  }

  const metricLabel = (metric: HistoryMetric) => {
    if (metric === 'winRate') return t(lang, 'lbMetricWinRate');
    if (metric === 'wins') return t(lang, 'lbMetricWins');
    if (metric === 'matches') return t(lang, 'lbMetricMatches');
    return t(lang, 'lbMetricTokens');
  };

  const switchSubTab = (next: LeaderboardSubTab) => {
    setSubTab(next);
    onSubTabChange?.(next);
  };

  return (
    <div className="lb-center">
      <div className="px-section-head lb-head-bar">
        <div className="lb-subtabs" role="tablist" aria-label={t(lang, 'lbTabsAria')}>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'models'}
            className={`lb-subtab ${subTab === 'models' ? 'active' : ''}`}
            onClick={() => switchSubTab('models')}
          >
            <IconFlame size={13} />
            <span>{t(lang, 'lbModels')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'players'}
            className={`lb-subtab ${subTab === 'players' ? 'active' : ''}`}
            onClick={() => switchSubTab('players')}
          >
            <IconTrophy size={13} />
            <span>{t(lang, 'lbPlayers')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'predictors'}
            className={`lb-subtab ${subTab === 'predictors' ? 'active' : ''}`}
            onClick={() => switchSubTab('predictors')}
          >
            <IconCoin size={13} />
            <span>{t(lang, 'lbPredictors')}</span>
          </button>
        </div>
        <span className="lb-head-stat">
          {subTab === 'models'
            ? (loadingModels || failed ? '' : t(lang, ladder ? 'lbValidMatches' : 'lbHistoryMatches', { n: filteredMatchCount }))
            : subTab === 'players'
              ? t(lang, 'lbTotalMatches', { n: totalMatches })
              : t(lang, 'lbPredictorCount', { n: predictors.length })}
        </span>
      </div>

      {subTab === 'models' && (
        <div className="lb-body">
          <div className="lb-filter-row">
            <div className="lb-game-pills" role="group" aria-label={t(lang, 'lbTabsAria')}>
              <button
                type="button"
                className={`lb-filter-pill ${gameFilter === 'all' ? 'active' : ''}`}
                onClick={() => setGameFilter('all')}
              >
                {t(lang, 'lbAllGames')}
              </button>
              {gameList.map((g) => (
                <button
                  key={g.gameId}
                  type="button"
                  className={`lb-filter-pill ${gameFilter === g.gameId ? 'active' : ''}`}
                  onClick={() => setGameFilter(g.gameId)}
                >
                  <GameIcon gameId={g.gameId} size={13} />
                  <span>{getLocalizedGameShortName(g.gameId, lang, g.shortName)}</span>
                </button>
              ))}
            </div>
            <button type="button" className="lb-filter-pill" onClick={() => setModelScope(ladder ? 'all' : 'verified')}>
              {ladder ? t(lang, 'lbViewAllHistory') : t(lang, 'lbBackToLadder')}
            </button>
          </div>
          {!ladder && (
            <div className="history-order" role="group" aria-label={t(lang, 'lbViewAllHistory')}>
              {HISTORY_METRICS.map((metric) => {
                const active = order.metric === metric;
                return (
                  <button key={metric} type="button" aria-pressed={active}
                    className={`lb-filter-pill ${active ? 'active' : ''}`}
                    onClick={() => setOrder({ metric, ascending: active && !order.ascending })}>
                    {metricLabel(metric)}{active && (order.ascending ? ' ↑' : ' ↓')}
                  </button>
                );
              })}
            </div>
          )}
          {ladder ? (
            <details className="lb-rules">
              <summary>{t(lang, 'lbRulesSummary', { m: MODEL_PLACEMENT_MATCHES, r: ranked.length, p: provisional.length })}</summary>
              <p>{t(lang, 'lbRulesP1')}</p>
              <p>{t(lang, 'lbRulesP2')}</p>
            </details>
          ) : <div className="lb-head-stat">{t(lang, 'lbHistoryNote')}</div>}
          <RankTable
            key={ladder ? gameFilter : `${gameFilter}-${order.metric}-${order.ascending}`}
            columns={[t(lang, 'lbColFamily'), ladder ? 'ELO' : t(lang, 'lbColEntries'), t(lang, 'lbColWinRate'), t(lang, 'lbColRecord'), t(lang, ladder ? 'lbColMatches' : 'lbColAppears'), t(lang, 'lbColAvgTok')]}
            rows={modelRows}
            empty={loadingModels ? t(lang, 'lbLoading') : failed ? (
              <div role="alert">{t(lang, 'lbFailed')}　<button className="px-btn sm" onClick={() => setRetry(n => n + 1)}>{t(lang, 'lbRetry')}</button></div>
            ) : t(lang, ladder ? 'lbEmptyLadder' : 'lbEmptyGame')}
          />
        </div>
      )}

      {subTab === 'players' && (
        <RankTable
          columns={[t(lang, 'lbColPlayer'), 'ELO', t(lang, 'lbColWinRate'), t(lang, 'lbColWL'), t(lang, 'lbColStreak'), 'Tokens']}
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
          empty={t(lang, 'lbEmptyPlayers')}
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
                    <span className="self-me-tag">{t(lang, 'lbMySeat')}</span>
                  </div>
                  <div className="predictor-self-sub">
                    <strong>{spectatorProfile.coins}</strong> {t(lang, 'lbColCoins')}
                    {spectatorProfile.rank ? ` · #${spectatorProfile.rank}` : ''}
                    {spectatorProfile.bestStreak > 0 ? ` · ${t(lang, 'lbColBestStreak')} ${spectatorProfile.bestStreak}` : ''}
                  </div>
                </div>
              </div>
              <div className="predictor-self-actions">
                {!spectatorProfile.checkedInToday && (
                  <button type="button" className="px-btn gold sm" onClick={onClaimCheckin}>
                    <IconCoin size={12} />
                    <span>{t(lang, 'lbCheckinBtn')}</span>
                  </button>
                )}
                <button type="button" className="px-btn green sm" onClick={onJumpToPredict}>
                  {t(lang, 'lbGoBet')}
                </button>
              </div>
            </div>
          )}

          <RankTable
            columns={[t(lang, 'lbColPredictor'), t(lang, 'lbColCoins'), t(lang, 'lbColProfit'), t(lang, 'lbColHits'), t(lang, 'lbColHitRate'), t(lang, 'lbColBestStreak')]}
            rows={predictors.map((row, idx) => {
              const isMe = spectatorProfile?.spectatorId === row.spectatorId;
              return {
                id: row.spectatorId,
                rank: idx + 1,
                avatar: row.avatar,
                name: row.nickname,
                highlight: isMe,
                badge: <>
                  {row.isRegistered && <span className="pred-verified-badge">{t(lang, 'lbVerified')}</span>}
                  {isMe && <span className="self-me-tag">{t(lang, 'lbMe')}</span>}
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
              <div>{t(lang, 'lbEmptyPredictors')}</div>
              <button type="button" className="px-btn gold sm" style={{ marginTop: 10 }} onClick={onJumpToPredict}>
                <IconCoin size={13} />{t(lang, 'lbOpenPredict')}
              </button>
            </>}
          />
        </div>
      )}
    </div>
  );
};
