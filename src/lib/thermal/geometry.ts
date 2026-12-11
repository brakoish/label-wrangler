import type { LabelFormat } from '../types';

export function thermalRenderGeometry(format: Pick<LabelFormat, 'width' | 'height' | 'dpi' | 'labelsAcross' | 'horizontalGapThermal' | 'sideMarginThermal' | 'linerWidth'>) {
  const dpi = format.dpi || 203;
  const across = Math.max(1, format.labelsAcross || 1);
  const gapIn = format.horizontalGapThermal || 0;
  const sideIn = format.sideMarginThermal || 0;
  const labelWDots = Math.round(format.width * dpi);
  const heightDots = Math.round(format.height * dpi);
  const gapDots = Math.round(gapIn * dpi);
  const sideMDots = Math.round(sideIn * dpi);
  const computedLinerIn = sideIn * 2 + across * format.width + (across - 1) * gapIn;
  const linerIn = format.linerWidth || computedLinerIn;
  const linerDots = format.linerWidth
    ? Math.round(format.linerWidth * dpi)
    : sideMDots * 2 + across * labelWDots + (across - 1) * gapDots;
  const effectiveSideMDots = sideIn > 0
    ? sideMDots
    : Math.max(0, Math.round((linerDots - (across * labelWDots + (across - 1) * gapDots)) / 2));

  return {
    labelWDots,
    heightDots,
    linerDots,
    effectiveSideMDots,
    linerIn,
    heightIn: format.height,
    dpmm: Math.round((format.dpi || 203) / 25.4),
  };
}

/** Largest print move a label size may set, either way, in inches. */
export const PRINT_SHIFT_MAX_IN = 0.2;

/**
 * How far to move the printed artwork on this size, in printer dots
 * (+x right, +y down). Lets one roll be lined up with its die cut without
 * changing any printer setting, so other sizes and printers are untouched.
 */
export function printShiftDots(format: { dpi?: number; printShiftX?: number | null; printShiftY?: number | null }) {
  const dpi = format.dpi || 203;
  const dots = (v: number | null | undefined) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
    const clamped = Math.max(-PRINT_SHIFT_MAX_IN, Math.min(PRINT_SHIFT_MAX_IN, v));
    return Math.round(clamped * dpi) || 0;
  };
  return { dx: dots(format.printShiftX), dy: dots(format.printShiftY) };
}
