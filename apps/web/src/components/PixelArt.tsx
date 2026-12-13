import React from 'react';
import type { AvatarId } from '@token-park/shared';
import { HD_PIXEL_AVATARS } from './PixelAvatarsData';

interface IconProps {
  size?: number;
  className?: string;
}

export const PixelParkBanner: React.FC<{ backdrop?: boolean }> = ({ backdrop = false }) => (
  <svg
    className="park-banner-svg"
    viewBox="0 0 640 84"
    preserveAspectRatio={backdrop ? 'none' : 'xMidYMid slice'}
    aria-label="TokenPark Pixel Scenery"
  >
    {/* Sky Bands */}
    <rect x="0" y="0" width="640" height="24" fill="#468bd8" />
    <rect x="0" y="24" width="640" height="18" fill="#63a9e8" />
    <rect x="0" y="42" width="640" height="16" fill="#8bc7f2" />

    {/* Pixel Clouds */}
    <g fill="#f7fbff">
      <rect x="172" y="10" width="28" height="6" />
      <rect x="178" y="6" width="16" height="4" />
      <rect x="330" y="8" width="38" height="7" />
      <rect x="338" y="4" width="20" height="4" />
      <rect x="520" y="12" width="30" height="6" />
      <rect x="526" y="8" width="18" height="4" />
    </g>

    {backdrop && <g fill="#f7fbff">
      <path d="M22 20h8v-5h18v5h7v6H22zM572 8h6V4h16v4h8v5h-30z" />
      <path fill="#4e6f8c" d="M22 50L80 10L138 50Z M448 50L500 16L552 50Z" />
      <path d="M54 28L80 10L106 28L94 26L87 30L78 24L70 30L65 26Z M479 30L500 16L521 30L512 28L507 32L500 26L494 31L488 28Z" />
    </g>}
    {/* Snow Mountain */}
    <polygon points="240,56 300,14 360,56" fill="#4e6f8c" />
    <polygon points="274,32 300,14 326,32 316,35 308,29 300,35 290,29 282,35" fill="#f3f8fc" />

    {/* Distant Rolling Hills */}
    <rect x="0" y="48" width="640" height="14" fill="#5e9658" />
    <rect x="120" y="42" width="120" height="12" fill="#4f854d" />
    <rect x="360" y="44" width="140" height="12" fill="#4f854d" />

    {/* Meadow Ground */}
    <rect x="0" y="58" width="640" height="26" fill="#6ca853" />
    <rect x="0" y="68" width="640" height="16" fill="#5b9646" />

    {/* Dirt Path */}
    <polygon points="292,58 312,58 338,84 268,84" fill="#cfa773" />
    <polygon points="296,58 308,58 326,84 280,84" fill="#dfb984" />

    {/* Left Pine Trees */}
    {(backdrop ? [10, 36, 108, 132, 206] : [146, 174, 206, 232]).map((x, idx) => (
      <g key={x} transform={`translate(${x}, ${idx % 2 === 0 ? 34 : 40})`}>
        <rect x="8" y="20" width="6" height="10" fill="#694225" />
        <rect x="2" y="12" width="18" height="10" fill="#2c6334" />
        <rect x="4" y="6" width="14" height="8" fill="#3a7d41" />
        <rect x="7" y="1" width="8" height="6" fill="#4f9952" />
      </g>
    ))}

    {/* Right Pine Trees */}
    {(backdrop ? [492, 508, 610] : [542, 574, 604]).map((x, idx) => (
      <g key={x} transform={`translate(${x}, ${idx % 2 === 0 ? 32 : 38})`}>
        <rect x="8" y="22" width="6" height="10" fill="#694225" />
        <rect x="1" y="13" width="20" height="11" fill="#2c6334" />
        <rect x="4" y="6" width="14" height="9" fill="#3a7d41" />
        <rect x="7" y="1" width="8" height="6" fill="#4f9952" />
      </g>
    ))}

    {/* Red-Roofed Pixel Arena Pavilion (Right-Center) */}
    <g transform={backdrop ? 'translate(528, 27) scale(.78)' : 'translate(420, 22)'}>
      {/* Roof */}
      <rect x="4" y="2" width="88" height="6" fill="#b83b32" />
      <rect x="0" y="8" width="96" height="12" fill="#d64a3e" />
      <rect x="14" y="4" width="68" height="4" fill="#ea6a5c" />
      {/* Roof Emblem */}
      <rect x="40" y="6" width="16" height="10" fill="#f5ce54" />
      <rect x="44" y="8" width="8" height="6" fill="#243628" />
      <rect x="46" y="10" width="4" height="2" fill="#f5ce54" />
      {/* Building Walls */}
      <rect x="6" y="20" width="84" height="28" fill="#f4edd7" />
      <rect x="6" y="20" width="84" height="3" fill="#cfc3a3" />
      <rect x="4" y="46" width="88" height="4" fill="#6c7a70" />
      {/* Windows */}
      <rect x="14" y="27" width="16" height="12" fill="#5da7d6" />
      <rect x="16" y="29" width="4" height="4" fill="#b9e2fa" />
      <rect x="66" y="27" width="16" height="12" fill="#5da7d6" />
      <rect x="68" y="29" width="4" height="4" fill="#b9e2fa" />
      {/* Double Arena Door */}
      <rect x="38" y="28" width="20" height="18" fill="#3f658c" />
      <rect x="47" y="28" width="2" height="18" fill="#243628" />
      {/* Crisp Outline */}
      <rect x="6" y="20" width="2" height="26" fill="#243628" />
      <rect x="88" y="20" width="2" height="26" fill="#243628" />
    </g>

    {/* Foreground Pixel Flowers */}
    {[
      { x: 162, y: 72, c: '#f5ce54' },
      { x: 190, y: 75, c: '#e85d52' },
      { x: 222, y: 71, c: '#ffffff' },
      { x: 374, y: 73, c: '#f5ce54' },
      { x: 404, y: 75, c: '#e85d52' },
      { x: 526, y: 72, c: '#ffffff' },
      { x: 562, y: 76, c: '#f5ce54' },
    ].map((f, i) => (
      <g key={i} transform={`translate(${f.x}, ${f.y})`}>
        <rect x="2" y="3" width="2" height="4" fill="#2c6334" />
        <rect x="0" y="0" width="6" height="4" fill={f.c} />
        <rect x="2" y="1" width="2" height="2" fill="#243628" />
      </g>
    ))}
  </svg>
);

export const PixelSignboard: React.FC = () => (
  <svg className="park-sign-overlay" viewBox="0 0 140 76" aria-label="TokenPark">
    {/* Wooden Posts */}
    <rect x="18" y="54" width="8" height="22" fill="#6b4122" />
    <rect x="20" y="54" width="3" height="22" fill="#8f5a32" />
    <rect x="114" y="54" width="8" height="22" fill="#6b4122" />
    <rect x="116" y="54" width="3" height="22" fill="#8f5a32" />
    {/* Outer Frame */}
    <rect x="2" y="2" width="136" height="54" fill="#243628" />
    <rect x="4" y="4" width="132" height="50" fill="#9a6436" />
    <rect x="6" y="6" width="128" height="46" fill="#b9804a" />
    <rect x="9" y="9" width="122" height="40" fill="#f4edd7" />
    {/* Brass Rivets */}
    <rect x="6" y="6" width="3" height="3" fill="#f5ce54" />
    <rect x="131" y="6" width="3" height="3" fill="#f5ce54" />
    <rect x="6" y="49" width="3" height="3" fill="#f5ce54" />
    <rect x="131" y="49" width="3" height="3" fill="#f5ce54" />
    {/* Mini Pixel Crest */}
    <rect x="15" y="17" width="20" height="24" fill="#243628" />
    <rect x="17" y="19" width="16" height="20" fill="#f5ce54" />
    <rect x="19" y="22" width="12" height="3" fill="#243628" />
    <rect x="23" y="25" width="4" height="11" fill="#243628" />
    {/* Title */}
    <text
      x="42"
      y="28"
      fill="#243628"
      fontSize="11.5"
      fontWeight="700"
      fontFamily="'Press Start 2P', monospace"
    >
      TOKEN
    </text>
    <text
      x="42"
      y="43"
      fill="#b83b32"
      fontSize="11.5"
      fontWeight="700"
      fontFamily="'Press Start 2P', monospace"
    >
      PARK
    </text>
  </svg>
);

export const PixelMeadowFooter: React.FC = () => (
  <svg viewBox="0 0 640 24" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect x="0" y="0" width="640" height="10" fill="#4f8846" />
    <rect x="0" y="10" width="640" height="14" fill="#3b6e3a" />
    {/* Pixel Pond in Center-Right */}
    <rect x="360" y="8" width="180" height="16" fill="#3a7ab8" />
    <rect x="372" y="10" width="156" height="12" fill="#559cd6" />
    <rect x="396" y="13" width="26" height="2" fill="#9cd3f7" />
    <rect x="466" y="16" width="34" height="2" fill="#9cd3f7" />
    {/* Grass Tufts & Flowers */}
    {[24, 62, 108, 152, 206, 260, 314, 566, 608].map((x, idx) => (
      <g key={x} transform={`translate(${x}, 5)`}>
        <rect x="0" y="4" width="10" height="4" fill="#2c582b" />
        <rect x="2" y="1" width="6" height="4" fill={idx % 3 === 0 ? '#f5ce54' : idx % 3 === 1 ? '#e85d52' : '#ffffff'} />
        <rect x="4" y="2" width="2" height="2" fill="#243628" />
      </g>
    ))}
  </svg>
);

const AVATAR_ARIA: Record<AvatarId, string> = {
  whale: 'DeepSeek',
  fox: 'Claude',
  bot: 'OpenAI',
  star: 'Gemini',
  bean: 'Doubao',
  slime: 'Kimi',
  glm: 'Zhipu GLM',
  grok: 'Grok',
  minimax: 'MiniMax',
  qwen: 'Qwen',
  mistral: 'Mistral',
  yuanbao: 'Yuanbao',
  meta: 'Meta Llama',
  perplexity: 'Perplexity',
  cat: 'Orange Cat',
  mecha: 'Pixel Mecha',
  knight: 'Pixel Knight',
  wizard: 'Star Wizard',
  dragon: 'Emerald Dragon',
  ghost: 'Neon Ghost',
};

export const PixelAvatar: React.FC<{ avatar: AvatarId; size?: number }> = ({ avatar, size = 32 }) => {
  if (avatar === 'star') {
    // Gemini: high-precision 32x32 4-point blue-violet diamond star
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" aria-label="Gemini">
        <rect x="0" y="0" width="32" height="32" fill="#ffffff" />
        {/* Top/Bottom curved tips */}
        <rect x="15" y="2" width="2" height="4" fill="#4285f4" />
        <rect x="14" y="6" width="4" height="3" fill="#4f80f5" />
        <rect x="13" y="9" width="6" height="2" fill="#5e78f6" />
        <rect x="13" y="21" width="6" height="2" fill="#8b62f7" />
        <rect x="14" y="23" width="4" height="3" fill="#9a5cf7" />
        <rect x="15" y="26" width="2" height="4" fill="#a855f7" />
        {/* Left/Right curved tips */}
        <rect x="2" y="15" width="4" height="2" fill="#4285f4" />
        <rect x="6" y="14" width="3" height="4" fill="#527cf6" />
        <rect x="9" y="13" width="2" height="6" fill="#6374f6" />
        <rect x="21" y="13" width="2" height="6" fill="#8963f7" />
        <rect x="23" y="14" width="3" height="4" fill="#995cf7" />
        <rect x="26" y="15" width="4" height="2" fill="#a855f7" />
        {/* Inner diamond core */}
        <rect x="11" y="11" width="10" height="10" fill="#736cf7" />
        <rect x="11" y="11" width="5" height="5" fill="#4f82f6" />
        <rect x="16" y="16" width="5" height="5" fill="#9b5cf7" />
        <rect x="13" y="13" width="6" height="6" fill="#bfd4ff" />
        <rect x="14" y="14" width="4" height="4" fill="#ffffff" />
        {/* Companion mini sparkle */}
        <rect x="25" y="5" width="2" height="4" fill="#4285f4" />
        <rect x="24" y="6" width="4" height="2" fill="#4285f4" />
      </svg>
    );
  }

  const sprite = HD_PIXEL_AVATARS[avatar as keyof typeof HD_PIXEL_AVATARS] ?? HD_PIXEL_AVATARS.slime;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-label={AVATAR_ARIA[avatar] ?? 'AI'}>
      <rect x="0" y="0" width="32" height="32" fill={sprite.bg} />
      {sprite.rects.map(([x, y, w, c], idx) => (
        <rect key={idx} x={x} y={y} width={w} height={1} fill={sprite.palette[c]} />
      ))}
    </svg>
  );
};

export const IconLobby: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="6" width="12" height="8" fill="#f4edd7" stroke="#243628" strokeWidth="1.5" />
    <polygon points="1,7 8,1 15,7" fill="#c9473d" stroke="#243628" strokeWidth="1.5" />
    <rect x="6" y="9" width="4" height="5" fill="#7c4e29" />
  </svg>
);

export const IconGomoku: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="1" y="1" width="14" height="14" fill="#dfb97a" stroke="#243628" strokeWidth="1.5" />
    <rect x="5" y="2" width="1" height="12" fill="#8f6534" />
    <rect x="10" y="2" width="1" height="12" fill="#8f6534" />
    <rect x="2" y="5" width="12" height="1" fill="#8f6534" />
    <rect x="2" y="10" width="12" height="1" fill="#8f6534" />
    <rect x="3" y="3" width="4" height="4" fill="#c9473d" />
    <rect x="9" y="9" width="4" height="4" fill="#3875b5" />
  </svg>
);

export const IconXiangqi: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="2" width="12" height="12" fill="#f4e0b6" stroke="#243628" strokeWidth="1.5" />
    <rect x="4" y="4" width="8" height="8" fill="none" stroke="#c9473d" strokeWidth="1.2" />
    <rect x="7" y="5" width="2" height="6" fill="#c9473d" />
    <rect x="5" y="7" width="6" height="2" fill="#c9473d" />
  </svg>
);

export const IconKof: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="5" width="9" height="8" fill="#c9473d" stroke="#243628" strokeWidth="1.5" />
    <rect x="10" y="6" width="4" height="4" fill="#f5ce54" stroke="#243628" strokeWidth="1.5" />
    <rect x="4" y="7" width="4" height="2" fill="#fff5e4" />
  </svg>
);

export const IconTank: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="7" y="1" width="2" height="6" fill="#243628" />
    <rect x="2" y="5" width="3" height="10" fill="#243628" />
    <rect x="11" y="5" width="3" height="10" fill="#243628" />
    <rect x="4" y="6" width="8" height="8" fill="#d4a72c" stroke="#243628" strokeWidth="1.2" />
    <rect x="6" y="8" width="4" height="4" fill="#ffe680" />
  </svg>
);

export const IconDoudizhu: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    {/* Back card */}
    <rect x="1" y="3" width="8" height="11" fill="#e8ddbe" stroke="#243628" strokeWidth="1.3" />
    {/* Front card */}
    <rect x="5" y="2" width="10" height="12" fill="#fffdf4" stroke="#243628" strokeWidth="1.4" />
    {/* Red pixel diamond pip */}
    <rect x="9" y="5" width="2" height="6" fill="#c9473d" />
    <rect x="8" y="6" width="4" height="4" fill="#c9473d" />
    <rect x="7" y="7" width="6" height="2" fill="#c9473d" />
    {/* Tiny gold crown corner */}
    <rect x="6" y="3" width="2" height="2" fill="#d19b28" />
  </svg>
);

export const IconWerewolf: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    {/* Night indigo backdrop */}
    <rect x="1" y="1" width="14" height="14" fill="#1e2749" stroke="#243628" strokeWidth="1.4" />
    {/* Pixel crescent moon */}
    <rect x="10" y="2" width="3" height="3" fill="#f5ce54" />
    <rect x="11" y="2" width="2" height="2" fill="#1e2749" />
    {/* Wolf ears */}
    <rect x="3" y="4" width="2" height="3" fill="#7c879e" />
    <rect x="9" y="4" width="2" height="3" fill="#7c879e" />
    {/* Wolf head */}
    <rect x="3" y="6" width="8" height="6" fill="#5e687f" />
    <rect x="5" y="10" width="4" height="3" fill="#9aa5bc" />
    {/* Glowing crimson eyes */}
    <rect x="4" y="8" width="2" height="1.5" fill="#e84a3d" />
    <rect x="8" y="8" width="2" height="1.5" fill="#e84a3d" />
    {/* Fangs */}
    <rect x="5" y="12" width="1" height="1.5" fill="#fffdf4" />
    <rect x="8" y="12" width="1" height="1.5" fill="#fffdf4" />
  </svg>
);

export const IconTrophy: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="4" y="2" width="8" height="6" fill="#f5ce54" stroke="#243628" strokeWidth="1.5" />
    <rect x="2" y="3" width="2" height="3" fill="#d19b28" />
    <rect x="12" y="3" width="2" height="3" fill="#d19b28" />
    <rect x="7" y="8" width="2" height="3" fill="#d19b28" />
    <rect x="4" y="11" width="8" height="3" fill="#8c5a32" stroke="#243628" strokeWidth="1.2" />
  </svg>
);

export const IconClock: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="2" width="12" height="12" fill="#f4edd7" stroke="#243628" strokeWidth="1.6" />
    <rect x="7" y="4" width="2" height="5" fill="#243628" />
    <rect x="7" y="7" width="5" height="2" fill="#c9473d" />
  </svg>
);

export const IconSword: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="10" y="2" width="4" height="4" fill="#dce7f2" />
    <rect x="8" y="4" width="4" height="4" fill="#b7cadb" />
    <rect x="6" y="6" width="4" height="4" fill="#dce7f2" />
    <rect x="3" y="8" width="5" height="2" fill="#f5ce54" />
    <rect x="2" y="11" width="3" height="3" fill="#7c4e29" />
  </svg>
);

export const IconCoin: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="4" y="2" width="8" height="12" fill="#f5ce54" />
    <rect x="2" y="4" width="12" height="8" fill="#f5ce54" />
    <rect x="4" y="4" width="8" height="8" fill="#ffe688" />
    <rect x="7" y="5" width="2" height="6" fill="#c78b1e" />
  </svg>
);

export const IconFlame: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="6" y="2" width="4" height="4" fill="#e65539" />
    <rect x="4" y="5" width="8" height="7" fill="#e65539" />
    <rect x="6" y="7" width="4" height="5" fill="#f5ce54" />
    <rect x="7" y="9" width="2" height="3" fill="#fff7cc" />
  </svg>
);

export const IconEye: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="5" width="12" height="6" fill="#f4edd7" />
    <rect x="4" y="4" width="8" height="8" fill="#f4edd7" />
    <rect x="6" y="6" width="4" height="4" fill="#243628" />
    <rect x="7" y="7" width="1" height="1" fill="#ffffff" />
  </svg>
);

export const IconQueue: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="3" width="3" height="3" fill="#243628" />
    <rect x="6" y="4" width="8" height="2" fill="#243628" />
    <rect x="2" y="7" width="3" height="3" fill="#243628" />
    <rect x="6" y="8" width="8" height="2" fill="#243628" />
    <rect x="2" y="11" width="3" height="3" fill="#243628" />
    <rect x="6" y="12" width="8" height="2" fill="#243628" />
  </svg>
);

export const IconSoundOn: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="6" width="3" height="4" fill="#f4edd7" />
    <rect x="5" y="4" width="2" height="8" fill="#f4edd7" />
    <rect x="7" y="3" width="2" height="10" fill="#f5ce54" />
    <rect x="11" y="5" width="2" height="6" fill="#f5ce54" />
    <rect x="14" y="3" width="1" height="10" fill="#ffe688" />
  </svg>
);

export const IconSoundOff: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="6" width="3" height="4" fill="#b4c4b7" />
    <rect x="5" y="4" width="2" height="8" fill="#b4c4b7" />
    <rect x="7" y="3" width="2" height="10" fill="#b4c4b7" />
    <rect x="11" y="5" width="2" height="2" fill="#e0564b" />
    <rect x="13" y="7" width="2" height="2" fill="#e0564b" />
    <rect x="11" y="9" width="2" height="2" fill="#e0564b" />
    <rect x="13" y="5" width="2" height="2" fill="#e0564b" />
    <rect x="11" y="7" width="2" height="2" fill="#e0564b" />
    <rect x="13" y="9" width="2" height="2" fill="#e0564b" />
  </svg>
);

export const IconDanmakuOn: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="3" width="12" height="9" fill="#f4edd7" stroke="#243628" strokeWidth="1.4" />
    <rect x="4" y="12" width="3" height="2" fill="#f4edd7" />
    <rect x="4" y="5" width="7" height="2" fill="#d19b28" />
    <rect x="6" y="8" width="6" height="2" fill="#3875b5" />
  </svg>
);

export const IconDanmakuOff: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="3" width="12" height="9" fill="#b4c4b7" stroke="#243628" strokeWidth="1.4" />
    <rect x="4" y="6" width="8" height="2" fill="#5e6e62" />
    <rect x="3" y="3" width="2" height="2" fill="#e0564b" />
    <rect x="5" y="5" width="2" height="2" fill="#e0564b" />
    <rect x="7" y="7" width="2" height="2" fill="#e0564b" />
    <rect x="9" y="9" width="2" height="2" fill="#e0564b" />
    <rect x="11" y="11" width="2" height="2" fill="#e0564b" />
  </svg>
);

export const IconDanmakuSettings: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="1" y="2" width="14" height="2" fill="#243628" />
    <rect x="3" y="1" width="5" height="4" fill="#243628" />
    <rect x="4" y="2" width="3" height="2" fill="#f5ce54" />
    <rect x="1" y="7" width="14" height="2" fill="#243628" />
    <rect x="8" y="6" width="5" height="4" fill="#243628" />
    <rect x="9" y="7" width="3" height="2" fill="#f4edd7" />
    <rect x="1" y="12" width="14" height="2" fill="#243628" />
    <rect x="3" y="11" width="5" height="4" fill="#243628" />
    <rect x="4" y="12" width="3" height="2" fill="#f5ce54" />
  </svg>
);

export const IconBench: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="4" width="12" height="3" fill="#c8945c" stroke="#243628" strokeWidth="1.2" />
    <rect x="1" y="8" width="14" height="3" fill="#8c5a32" stroke="#243628" strokeWidth="1.2" />
    <rect x="3" y="11" width="2" height="4" fill="#5e3b22" />
    <rect x="11" y="11" width="2" height="4" fill="#5e3b22" />
  </svg>
);

export const IconChat: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="2" width="11" height="8" fill="#f4edd7" stroke="#243628" strokeWidth="1.4" />
    <rect x="4" y="10" width="3" height="3" fill="#f4edd7" stroke="#243628" strokeWidth="1.2" />
    <rect x="4" y="4" width="7" height="1.6" fill="#243628" />
    <rect x="4" y="7" width="5" height="1.6" fill="#485e4c" />
  </svg>
);

export const IconLock: React.FC<IconProps> = ({ size = 13 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="5" y="2" width="6" height="5" fill="none" stroke="#243628" strokeWidth="2" />
    <rect x="3" y="6" width="10" height="8" fill="#f5ce54" stroke="#243628" strokeWidth="1.5" />
    <rect x="7" y="9" width="2" height="3" fill="#243628" />
  </svg>
);

export const IconScroll: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="3" y="2" width="10" height="12" fill="#f4edd7" stroke="#243628" strokeWidth="1.5" />
    <rect x="2" y="2" width="12" height="2.5" fill="#c8945c" stroke="#243628" strokeWidth="1.2" />
    <rect x="2" y="11.5" width="12" height="2.5" fill="#c8945c" stroke="#243628" strokeWidth="1.2" />
    <rect x="5" y="6" width="6" height="1.5" fill="#243628" />
    <rect x="5" y="8.5" width="4" height="1.5" fill="#5e3b22" />
  </svg>
);

export const IconGitHub: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <path
      fill="currentColor"
      d="M5 1h6v1h2v1h1v2h1v5h-1v2h-1v1h-2v1h-1v-3h-1v-1h1V9h1V7h-1V6h-1v1H6V6H5v1H4v2h1v1h1v1H4v-1H3v1h1v1h2v2H5v-1H3v-1H2v-2H1V5h1V3h1V2h2V1z"
    />
  </svg>
);

export const IconMahjong: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="1" width="12" height="14" rx="1.5" fill="#f8f5e9" stroke="#243628" strokeWidth="1.2" />
    <rect x="2" y="13" width="12" height="2" fill="#3b8c66" />
    <rect x="7" y="3" width="2" height="8" fill="#b91c1c" />
    <rect x="4" y="5" width="8" height="4" fill="none" stroke="#b91c1c" strokeWidth="1.4" />
  </svg>
);

export const GameIcon: React.FC<{ gameId: string; size?: number }> = ({ gameId, size = 16 }) => {
  if (gameId === 'gomoku') return <IconGomoku size={size} />;
  if (gameId === 'xiangqi') return <IconXiangqi size={size} />;
  if (gameId === 'kof') return <IconKof size={size} />;
  if (gameId === 'tank') return <IconTank size={size} />;
  if (gameId === 'doudizhu') return <IconDoudizhu size={size} />;
  if (gameId === 'werewolf') return <IconWerewolf size={size} />;
  if (gameId === 'mahjong') return <IconMahjong size={size} />;
  return <IconSword size={size} />;
};
