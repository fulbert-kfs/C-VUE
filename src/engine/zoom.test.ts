import { describe, expect, it } from 'vitest';
import { DEFAULT_ZOOM, clampZoom, formatZoom, stepZoom, ZOOM_STEPS } from './zoom';

describe('zoom', () => {
  it('avance et recule d un palier sans dépasser les limites', () => {
    expect(stepZoom(1, 1)).toBe(1.25);
    expect(stepZoom(1, -1)).toBe(0.75);
    expect(stepZoom(ZOOM_STEPS[0], -1)).toBe(ZOOM_STEPS[0]);
    expect(stepZoom(ZOOM_STEPS[ZOOM_STEPS.length - 1], 1)).toBe(ZOOM_STEPS[ZOOM_STEPS.length - 1]);
  });

  it('ramène une valeur invalide ou hors palette au palier le plus proche', () => {
    expect(clampZoom(Number.NaN)).toBe(DEFAULT_ZOOM);
    expect(clampZoom(0.1)).toBe(0.5);
    expect(clampZoom(1.37)).toBe(1.25);
    expect(clampZoom(4)).toBe(2);
  });

  it('formate le pourcentage en français', () => {
    expect(formatZoom(1)).toBe('100 %');
    expect(formatZoom(0.75)).toBe('75 %');
    expect(formatZoom(1.5)).toBe('150 %');
  });
});
