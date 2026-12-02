/**
 * Camera shots and the layout-driven rig (HAMMER_3D.md section 4), in plain maths so the DOM
 * (fallback photo rect, name under the card) and the lazy 3D scene agree on where things are.
 * No three.js here.
 */

export type V3 = readonly [number, number, number];
/** [px, py, pz, tx, ty, tz] */
export type Shot = readonly [number, number, number, number, number, number];

export const FOV = 33;
const TAN = Math.tan((FOV / 2) * (Math.PI / 180));

export const SHOTS = {
  rest: [0, 0.62, 2.9, 0, 0.2, 0],
  tension: [0, 0.58, 2.74, 0, 0.2, 0.05],
  // Pulled back from the spec's (-0.55, 0.30, 1.35) so the 78 degree wind-up stays in frame.
  strike: [-0.7, 0.38, 1.75, 0.14, 0.3, 0.15],
  reveal: [0.1, 0.5, 2.35, 0.12, 0.26, 0],
} as const satisfies Record<string, Shot>;

/** Player card: 3:4, standing on the rostrum (bottom at y = 0), 0.2m behind the origin. */
export const CARD = { w: 0.69, h: 0.92, y: 0.46, z: -0.2 } as const;
/** Screen x (fraction of width) the card is centred on: the right column's centre. */
export const CARD_SCREEN_X = 0.835;

/** Sound block centre and gavel geometry. */
export const BLOCK = { x: 0, z: 0.2, r: 0.16, h: 0.05 } as const;
export const GAVEL = { len: 0.46, headLen: 0.22, headR: 0.062 } as const;

const sub = (a: V3, b: V3): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): [number, number, number] => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function basis(shot: Shot) {
  const pos: V3 = [shot[0], shot[1], shot[2]];
  const f = norm(sub([shot[3], shot[4], shot[5]], pos));
  const r = norm(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  return { pos, f, r, u };
}

/** Project a world point to screen fractions (0..1, y down) for a shot and aspect (w / h). */
export function project(shot: Shot, aspect: number, p: V3): [number, number] {
  const { pos, f, r, u } = basis(shot);
  const d = sub(p, pos);
  const zc = dot(d, f);
  const ndcX = dot(d, r) / (zc * TAN * aspect);
  const ndcY = dot(d, u) / (zc * TAN);
  return [(ndcX + 1) / 2, (1 - ndcY) / 2];
}

/** Visible width (m) at the origin for the rest shot (drei's viewport.width at [0, 0, 0]). */
export function viewWidth(aspect: number, shot: Shot = SHOTS.rest): number {
  const dist = Math.hypot(shot[0], shot[1], shot[2]);
  return 2 * dist * TAN * aspect;
}

/** Card centre x (world) so it projects onto CARD_SCREEN_X in the rest shot. */
export function cardX(aspect: number): number {
  const { pos, f } = basis(SHOTS.rest);
  const zc = dot(sub([0, CARD.y, CARD.z], pos), f);
  return (2 * CARD_SCREEN_X - 1) * zc * TAN * aspect;
}

/** Screen rect (fractions) of the card for a shot. */
export function cardRect(shot: Shot, aspect: number, x = cardX(aspect)): { x: number; y: number; w: number; h: number } {
  const hw = CARD.w / 2;
  const pts: V3[] = [
    [x - hw, CARD.y + CARD.h / 2, CARD.z],
    [x + hw, CARD.y + CARD.h / 2, CARD.z],
    [x - hw, CARD.y - CARD.h / 2, CARD.z],
    [x + hw, CARD.y - CARD.h / 2, CARD.z],
  ];
  const s = pts.map(p => project(shot, aspect, p));
  const xs = s.map(q => q[0]);
  const ys = s.map(q => q[1]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
}

/** Layout x positions (fractions of the visible width W) for the props. */
/** `badge` is the bid paddle's grip (it replaced the enamel badge). */
export const RIG = { badge: -0.14, ball: 0.19 } as const;
export const BALL_R = 0.085;
