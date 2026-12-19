import { describe, expect, it } from 'vitest';
import {
  GAME_NAMES_I18N,
  MAHJONG_REGION_I18N,
  getHtmlLang,
  getLocalizedGameName,
  getLocalizedGameShortName,
  normalizeLang,
  t,
} from './i18n';

describe('i18n (zh / en / ja)', () => {
  it('normalizes supported languages and falls back to zh', () => {
    expect(normalizeLang('zh')).toBe('zh');
    expect(normalizeLang('en')).toBe('en');
    expect(normalizeLang('ja')).toBe('ja');
    expect(normalizeLang('fr')).toBe('zh');
    expect(normalizeLang(null)).toBe('zh');
  });

  it('provides localized game names and Mahjong regional presets for zh, en, and ja', () => {
    const games = ['gomoku', 'xiangqi', 'kof', 'tank', 'doudizhu', 'werewolf', 'mahjong'] as const;
    for (const g of games) {
      expect(GAME_NAMES_I18N[g]).toBeDefined();
      for (const lang of ['zh', 'en', 'ja'] as const) {
        expect(getLocalizedGameName(g, lang).length).toBeGreaterThan(0);
        expect(getLocalizedGameShortName(g, lang).length).toBeGreaterThan(0);
      }
    }

    expect(getLocalizedGameName('mahjong', 'en')).toBe('Mahjong');
    expect(getLocalizedGameName('mahjong', 'ja')).toBe('ピクセル麻雀');

    for (const region of ['guobiao', 'sichuan', 'guangdong', 'hangzhou'] as const) {
      for (const lang of ['zh', 'en', 'ja'] as const) {
        expect(MAHJONG_REGION_I18N[region][lang].name.length).toBeGreaterThan(0);
        expect(MAHJONG_REGION_I18N[region][lang].description.length).toBeGreaterThan(0);
      }
    }
  });

  it('formats interpolated translation strings across all 3 languages', () => {
    expect(t('zh', 'mjWallRemain', { n: 42 })).toBe('余 42 张');
    expect(t('en', 'mjWallRemain', { n: 42 })).toBe('42 left');
    expect(t('ja', 'mjWallRemain', { n: 42 })).toBe('残り 42 枚');

    expect(t('en', 'navLobby')).toBe('Lobby');
    expect(t('ja', 'navLobby')).toBe('ロビー');
    expect(t('en', 'replayGodView')).toBe('God View');
    expect(t('ja', 'histLaunchReplay', { n: 12 })).toContain('12');
    expect(getHtmlLang('zh')).toBe('zh-CN');
    expect(getHtmlLang('en')).toBe('en');
    expect(getHtmlLang('ja')).toBe('ja');
  });
});
