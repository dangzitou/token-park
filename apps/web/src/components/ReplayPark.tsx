import React from 'react';
import { PixelParkBanner } from './PixelArt';

// This layer stays still as the match advances.
export const ReplayPark = React.memo(function ReplayPark() {
  return (
    <div className="replay-park" aria-hidden="true">
      <PixelParkBanner backdrop />
      <svg className="replay-meadow" viewBox="0 0 640 240" preserveAspectRatio="none" shapeRendering="crispEdges">
        <defs>
          <pattern id="park-grass" width="89" height="61" patternUnits="userSpaceOnUse">
            <path fill="#739e58" d="M8 11h3v3h3v-5h3v5h3v-2h2v5H8zM49 40h3v3h4v-5h3v8H49z" />
            <path fill="#a3c177" d="M38 21h6v2h-6zM71 10h4v2h-4zM18 51h6v2h-6zM77 55h7v2h-7z" />
          </pattern>
          <pattern id="park-rail" width="32" height="20" patternUnits="userSpaceOnUse">
            <path fill="#795534" d="M0 5h32v5H0zM0 13h32v4H0zM11 2h9v18h-9z" />
            <path fill="#dab176" d="M0 5h32v3H0zM0 13h32v2H0zM12 1h6v18h-6z" />
            <path fill="#f2d398" d="M12 1h6v3h-6z" />
          </pattern>
        </defs>
        <path fill="#6ca853" d="M0 0h640v240H0z" />
        <path fill="#87b466" d="M0 30h640v210H0z" />
        <path fill="url(#park-grass)" d="M0 0h640v240H0z" />
        <path fill="url(#park-rail)" d="M0 20h640v20H0z" />
        <path fill="#57934d" d="M0 207h640v33H0z" />
        {[0, 1].map(side => (
          <g key={side} transform={side ? 'translate(640 0) scale(-1 1)' : undefined}>
            {[[-8, 153], [26, 174], [74, 188], [118, 181], [161, 190]].map(([x, y]) => (
              <g key={x} transform={`translate(${x} ${y})`}>
                <path fill="#467e44" d="M0 44h42v5H0z" />
                <path fill="#754731" d="M16 27h9v18h-9z" />
                <path fill="#2c6334" d="M3 19h35v17H3z" />
                <path fill="#3a7d41" d="M8 9h25v17H8z" />
                <path fill="#4f9952" d="M14 0h13v13H14z" />
              </g>
            ))}
            {[[18,75],[29,82],[122,114],[90,171],[56,133],[45,142],[12,225],[58,216]].map(([x,y],i) => (
              <g key={x} transform={`translate(${x} ${y})`}>
                <path fill="#447743" d="M3 4h2v5H3zM0 6h3v2H0z" />
                <path fill={['#fff5d8','#f6d461','#e85d52'][i%3]} d="M1 1h6v4H1zM3 0h2v6H3z" />
              </g>
            ))}
          </g>
        ))}
      </svg>
    </div>
  );
});
