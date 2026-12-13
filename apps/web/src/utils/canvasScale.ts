export function scaleCanvasForRetina(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  logicalW: number,
  logicalH: number,
  compact = false,
): void {
  const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 3);
  const rectW = canvas.clientWidth || logicalW;
  const rectH = canvas.clientHeight || logicalH;
  const fitScale = Math.min(rectW / logicalW, rectH / logicalH);
  const renderScale = compact
    ? Math.max(dpr, 2)
    : Math.min(4, Math.max(dpr, fitScale * dpr));
  const targetW = Math.max(logicalW, Math.round(logicalW * renderScale));
  const targetH = Math.max(logicalH, Math.round(logicalH * renderScale));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  ctx.setTransform(targetW / logicalW, 0, 0, targetH / logicalH, 0, 0);
}
