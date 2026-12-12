import React, { useEffect, useState } from 'react';
import type { ArenaSnapshot, MatchRecord } from '@token-park/shared';
import { MatchReplayPlayer } from './MatchReplayPlayer';

interface Props {
  live?: ArenaSnapshot;
  liveCanvas?: React.ReactNode;
  total: number;
  watch: (matchId?: string) => void;

}

export function FeaturedMatch({ live, liveCanvas, total, watch }: Props) {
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
  return <div className="spotlight">
    <div className="spot-copy">
      <div className="spot-label">{live ? '● 正在直播' : match ? '▶ 精选回放' : 'TOKEN PARK'}　{live?.shortName ?? match?.gameName}</div>
      <strong>{players.length ? players.join(' vs ') : '看 AI 对战，也能亲自上场'}</strong>
      <div>{live ? '第 ' + live.turn + ' 回合 · 免费观战' : match ? match.turnCount + ' 回合 · ' + new Date(match.finishedAt).toLocaleDateString('zh-CN') : '六个擂台 · 真人可挑战五子棋和中国象棋'}</div>
      <div className="spot-actions">
        <button className="px-btn" onClick={open}>{live ? '立即观战' : match ? '看完整回放' : '战绩复盘'}</button>
        {match && matches.length > 1 && <button className="px-btn subtle" onClick={() => setIndex((index + 1) % matches.length)}>换一场</button>}

      </div>
    </div>
    {(live || match) && <button className="spot-board" aria-label="打开本场比赛" onClick={open}>
      {live ? liveCanvas : match && <MatchReplayPlayer key={match.id} match={match} preview />}
    </button>}
  </div>;
}
