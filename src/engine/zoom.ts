export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export const DEFAULT_ZOOM = 1;

export type Zoom = (typeof ZOOM_STEPS)[number];

export function clampZoom(value: number): Zoom {
  if (!Number.isFinite(value)) return DEFAULT_ZOOM;
  let closest: Zoom = ZOOM_STEPS[0];
  let distance = Math.abs(value - closest);
  for (const step of ZOOM_STEPS) {
    const candidate = Math.abs(value - step);
    if (candidate < distance) {
      closest = step;
      distance = candidate;
    }
  }
  return closest;
}

export function stepZoom(current: Zoom, direction: -1 | 1): Zoom {
  const index = ZOOM_STEPS.indexOf(current);
  const safeIndex = index === -1 ? ZOOM_STEPS.indexOf(DEFAULT_ZOOM) : index;
  const next = Math.min(ZOOM_STEPS.length - 1, Math.max(0, safeIndex + direction));
  return ZOOM_STEPS[next];
}

export function formatZoom(value: Zoom): string {
  return `${Math.round(value * 100)} %`;
}
