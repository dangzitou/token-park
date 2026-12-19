import React, { useEffect, useState } from 'react';
import type { ArenaSnapshot, MatchRecord } from '@token-park/shared';
import { getLocalizedGameName, getLocalizedGameShortName, t, type Lang } from '../utils/i18n';
import { MatchReplayPlayer } from './MatchReplayPlayer';

interface Props {
  live?: ArenaSnapshot;
  liveCanvas?: React.ReactNode;
  total: number;
  lang?: Lang;
  watch: (matchId?: string) => void;
}

export function FeaturedMatch({ live, liveCanvas, total, lang = 'zh', watch }: Props) {
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [index, setIndex] = useState(0);
  const isLive = Boolean(live);
  useEffect(() => {
    if (isLive) return;
    const controller = new AbortController();
    fetch('/api/matches?limit=12', { signal: controller.signal })
      .then(res => res.ok ? res.json() : Promise.reject())
      .then(({ matches }: { matches: MatchRecord[] }) => {
        const playable = matches.filter(m => m.hasReplay && m.turnCount > 0);
        // Show different games before repeating the same arena.
        const games = new Set(playable.map(m => m.gameId));
        const first = Array.from(games, game => playable.find(m => m.gameId === game)!);
        setMatches([...first, ...playable.filter(m => !first.includes(m))]);
        setIndex(0);
      }).catch(() => setMatches([]));
    return () => controller.abort();
  }, [isLive, total]);
  const match = live ? undefined : matches[index];
  const players = live ? (live.slots ? Object.values(live.slots) : [live.red, live.blue, live.green]).map(p => p?.name).filter(Boolean)
    : match?.participants.map(p => p.name) ?? [];
  const open = () => watch(match?.id);
  const gameTitle = live
    ? getLocalizedGameShortName(live.gameId, lang, live.shortName)
    : match
      ? getLocalizedGameName(match.gameId, lang, match.gameName)
      : '';
  const dateLocale = lang === 'en' ? 'en-US' : lang === 'ja' ? 'ja-JP' : 'zh-CN';
  return <div className="spotlight">
    <div className="spot-copy">
      <div className="spot-label">{live ? t(lang, 'spotLive') : match ? t(lang, 'spotReplay') : 'TOKEN PARK'}　{gameTitle}</div>
      <strong>{players.length ? players.join(' vs ') : t(lang, 'spotDefaultTitle')}</strong>
      <div>{live ? t(lang, 'spotLiveMeta', { n: live.turn }) : match ? t(lang, 'spotReplayMeta', { n: match.turnCount, date: new Date(match.finishedAt).toLocaleDateString(dateLocale) }) : t(lang, 'spotDefaultMeta')}</div>
      <div className="spot-actions">
        <button className="px-btn" onClick={open}>{live ? t(lang, 'spotWatchNow') : match ? t(lang, 'spotWatchReplay') : t(lang, 'navHistory')}</button>
        {match && matches.length > 1 && <button className="px-btn subtle" onClick={() => setIndex((index + 1) % matches.length)}>{t(lang, 'spotAnother')}</button>}
      </div>
    </div>
    {(live || match) && <button className="spot-board" aria-label={t(lang, 'spotOpenBoard')} onClick={open}>
      {live ? liveCanvas : match && <MatchReplayPlayer key={match.id} match={match} lang={lang} preview />}
    </button>}
  </div>;
}
