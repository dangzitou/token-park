import { useEffect, useState } from 'react';

export const ARENA_ORDER = ['gomoku', 'xiangqi', 'kof', 'tank', 'doudizhu', 'werewolf', 'mahjong'] as const;
type ArenaViewId = (typeof ARENA_ORDER)[number];
export type ViewMode = 'lobby' | 'leaderboard' | 'history' | ArenaViewId;

export function isArenaViewId(v: string): v is ArenaViewId {
  return (ARENA_ORDER as readonly string[]).includes(v);
}

function readRoute() {
  const [path, query] = location.hash.slice(2).split('?');
  const [section, id] = path.split('/');
  const params = new URLSearchParams(query);
  const game = params.get('game') ?? '';
  const match = section === 'match' && /^[\w-]+$/.test(id ?? '') ? id : null;
  const view: ViewMode = section === 'arena' && isArenaViewId(id) ? id
    : section === 'leaderboard' ? 'leaderboard' : section === 'history' || match ? 'history' : 'lobby';
  return { view, match, game: isArenaViewId(game) ? game : 'all', page: Math.max(0, Number(params.get('page')) | 0) };
}

export function useParkRoute() {
  const [route, update] = useState(readRoute);
  useEffect(() => {
    const sync = () => update(readRoute());
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [route.view]);
  function setView(view: ViewMode) {
    location.hash = isArenaViewId(view) ? '/arena/' + view : '/' + view;
  }
  function showHistory(match?: string | null, game = 'all', page = 0) {
    const params = new URLSearchParams();
    if (game !== 'all') params.set('game', game);
    if (page) params.set('page', String(page));
    location.hash = (match ? '/match/' + match : '/history') + (params.size ? '?' + params : '');
  }
  return { ...route, setView, showHistory };
}
