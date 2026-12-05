/**
 * Hammer Price 3D scene (lazy chunk: three, fiber and drei load only for this theme).
 * HAMMER_3D.md sections 4, 6 and 9. All text stays in the DOM; this canvas never carries
 * information that is not also in the DOM.
 *
 * Frame loop: always `demand`. One driver (`useFrame` in <Rig>) samples every timeline from refs
 * and calls `invalidate()` only while something moves; the idle camera drift is re-rendered at
 * ~15fps (sub-pixel motion), and nothing renders while paused, hidden or under reduced motion.
 */
import React, { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, Lightformer, useTexture } from '@react-three/drei';
import type { Team } from '@/types/database.types';
import {
  GavelDirector,
  POSE,
  T,
  ease,
  impactAt,
  lastKey,
  sample,
  sampleN,
  shakeAt,
  squashAt,
  tapTime,
  type Key,
  type KeyN,
} from '../choreo';
import { FOV, RIG, SHOTS, BLOCK, BALL_R, CARD, GAVEL, cardRect, cardX, viewWidth, type Shot } from '../rig';
import { HM_BG } from '../shared';
import { PositionProps, propKindOf } from './props';
import { PERF_GUARD, hammerBus } from '../bus';
import {
  blockGeometry,
  brassRoughnessTexture,
  curtainGeometry,
  dotTexture,
  drawPaddleFace,
  paddleHandleGeometry,
  gavelHandleGeometry,
  gavelHeadGeometry,
} from './geo';
import { isStageFrozen, stageNow, stagePerfNow, subscribeStageTime } from '../../../live/stageClock';

export type SceneCueKind = 'bid' | 'burst' | 'sold' | 'unsold' | 'nominated';
export interface SceneCue {
  id: string;
  kind: SceneCueKind;
  /** Event start, stageNow() ms. */
  t0: number;
  /** `?hmt=` fixed time inside the sold timeline. */
  frozen: number | null;
}

export interface SceneProps {
  variant: 'full' | 'mini';
  cue: SceneCue | null;
  /** Ring empty. */
  idle: boolean;
  paused: boolean;
  reduced: boolean;
  leader: Team | null;
  player: { id: string; photo: string | null } | null;
  /** Player position (GK / DEF / MID / FWD / ALL_ROUNDER): picks the prop on the rostrum. */
  position?: string | null;
  timerEndsAt: number | null;
  onReady: () => void;
  /** WebGL context lost (or the scene failed to build): the Stage remounts the canvas. */
  onFail: () => void;
}

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
const ASSET = (p: string) => `${BASE}assets/3d/hammer/${p}`;
const TEX = {
  wDiff: ASSET('wood/dark_wood_diff_1k.webp'),
  wNor: ASSET('wood/dark_wood_nor_gl_1k.webp'),
  wArm: ASSET('wood/dark_wood_arm_1k.webp'),
  vDiff: ASSET('velvet/velour_velvet_diff_1k.webp'),
  vNor: ASSET('velvet/velour_velvet_nor_gl_1k.webp'),
};
const HDR = ASSET('env/theater_01_1k.hdr');

const D2R = Math.PI / 180;
const BRASS = '#D4A94E';
const BLOCK_TOP = BLOCK.h;
/** Pivot height: the head's face rests flat on the block when the angle is 0. */
const PIVOT_Y = BLOCK_TOP + GAVEL.headLen / 2;
/** Pivot (butt) height when the gavel lies on the table: the butt's radius. */
const REST_PIVOT_Y = 0.026;
const pivotY = (lift: number) => REST_PIVOT_Y + (PIVOT_Y - REST_PIVOT_Y) * lift;
/** The gavel's handle points back-right (away from the lens), clear of the position prop. */
const GAVEL_YAW = 20 * D2R;
/* Bid paddle poses: [lift (m), tilt back/forward about x (rad), sway about z (rad)]. */
const PADDLE_R = 0.095;
const PADDLE_HEAD_Y = 0.215 + PADDLE_R;
const PP = {
  down: [0.017, 90 * D2R, 0],
  lean: [0, -14 * D2R, 4 * D2R],
  raised: [0.13, -6 * D2R, 0],
  over: [0.16, -3 * D2R, -8 * D2R],
  dip: [0, 24 * D2R, 0],
} as const;
type PaddleMove = 'same' | 'burst' | 'change' | 'first' | 'blank';
/** Paddle timelines (ms). `swap` = when the face shows the new club (at the low point). */
function paddleKeys(kind: PaddleMove, from: readonly number[]): { keys: KeyN[]; swap: number } {
  switch (kind) {
    case 'same':
      return { swap: 0, keys: [[0, from], [70, PP.over, ease.out], [110, PP.raised, ease.inOut], [420, PP.raised], [720, PP.lean, ease.inOut]] };
    case 'burst':
      return { swap: 0, keys: [[0, from], [45, PP.over, ease.out], [70, PP.raised, ease.inOut], [260, PP.raised], [520, PP.lean, ease.inOut]] };
    case 'change':
      return { swap: 70, keys: [[0, from], [70, PP.dip, ease.in], [130, PP.over, ease.out], [165, PP.raised, ease.inOut], [450, PP.raised], [750, PP.lean, ease.inOut]] };
    case 'first':
      return { swap: 0, keys: [[0, from], [110, PP.over, ease.out], [160, PP.raised, ease.inOut], [450, PP.raised], [750, PP.lean, ease.inOut]] };
    case 'blank':
      return { swap: 320, keys: [[0, from], [320, PP.down, ease.inOut]] };
  }
}

/* ------------------------------------------------------------------------------------------
   Materials
   ------------------------------------------------------------------------------------------ */

function prep(t: THREE.Texture, srgb: boolean, repeat: [number, number] = [1, 1], rotate = 0) {
  const c = t.clone();
  c.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  c.wrapS = c.wrapT = THREE.RepeatWrapping;
  c.repeat.set(repeat[0], repeat[1]);
  c.center.set(0.5, 0.5);
  c.rotation = rotate;
  c.anisotropy = 4;
  c.needsUpdate = true;
  return c;
}

function useWood(): { top: THREE.MeshStandardMaterial; lacquer: THREE.MeshPhysicalMaterial; block: THREE.MeshPhysicalMaterial; fascia: THREE.MeshStandardMaterial } {
  const [diff, nor, arm] = useTexture([TEX.wDiff, TEX.wNor, TEX.wArm]);
  return useMemo(() => {
    const top = new THREE.MeshStandardMaterial({
      map: prep(diff, true, [3, 1]),
      normalMap: prep(nor, false, [3, 1]),
      roughnessMap: prep(arm, false, [3, 1]),
      aoMap: prep(arm, false, [3, 1]),
      roughness: 0.85,
      envMapIntensity: 0.5,
      color: new THREE.Color('#c9a99a'),
    });
    const fascia = top.clone();
    fascia.map = prep(diff, true, [3, 0.75]);
    fascia.color = new THREE.Color('#7d6359');
    // Grain along the handle / barrel axis (the image grain is horizontal; lathe v runs along the axis).
    const lacquer = new THREE.MeshPhysicalMaterial({
      map: prep(diff, true, [2, 1], Math.PI / 2),
      normalMap: prep(nor, false, [2, 1], Math.PI / 2),
      roughnessMap: prep(arm, false, [2, 1], Math.PI / 2),
      roughness: 0.7,
      clearcoat: 0.5,
      clearcoatRoughness: 0.25,
      envMapIntensity: 0.8,
      color: new THREE.Color('#e0c2b4'),
    });
    const block = new THREE.MeshPhysicalMaterial({
      map: prep(diff, true, [1, 1]),
      normalMap: prep(nor, false, [1, 1]),
      roughnessMap: prep(arm, false, [1, 1]),
      roughness: 0.75,
      clearcoat: 0.4,
      clearcoatRoughness: 0.3,
      envMapIntensity: 0.7,
      color: new THREE.Color('#b99486'),
    });
    return { top, lacquer, block, fascia };
  }, [diff, nor, arm]);
}

function useBrass(): THREE.MeshStandardMaterial {
  return useMemo(() => {
    const rough = brassRoughnessTexture();
    rough.repeat.set(2, 2);
    return new THREE.MeshStandardMaterial({ color: BRASS, metalness: 1, roughness: 0.26, roughnessMap: rough, envMapIntensity: 1.6 });
  }, []);
}

/* ------------------------------------------------------------------------------------------
   Photo texture (cover-cropped by UV, top anchored so the eyes stay in the upper third)
   ------------------------------------------------------------------------------------------ */

function usePhoto(player: SceneProps['player'], onLoad: (id: string, t: THREE.Texture | null) => void) {
  const cb = useRef(onLoad);
  cb.current = onLoad;
  const id = player?.id ?? null;
  const url = player?.photo ?? null;
  const loaded = useRef<string | null>(null);
  useEffect(() => {
    // A transient null (or the same player again) must not reload and reset the card's timelines.
    if (!id || loaded.current === `${id}|${url}`) return;
    if (!url) {
      cb.current(id, null);
      hammerBus.set({ photoFailed: id });
      return;
    }
    let alive = true;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(
      url,
      tex => {
        if (!alive) {
          tex.dispose();
          return;
        }
        loaded.current = `${id}|${url}`;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        const img = tex.image as { width: number; height: number };
        const ia = img.width / img.height;
        const ca = CARD.w / CARD.h;
        if (ia > ca) {
          tex.repeat.set(ca / ia, 1);
          tex.offset.set((1 - ca / ia) / 2, 0);
        } else {
          tex.repeat.set(1, ia / ca);
          tex.offset.set(0, 1 - ia / ca);
        }
        cb.current(id, tex);
      },
      undefined,
      () => {
        if (!alive) return;
        hammerBus.set({ photoFailed: id });
        cb.current(id, null);
      }
    );
    return () => {
      alive = false;
    };
  }, [id, url]);
}

/* ------------------------------------------------------------------------------------------
   Dust (96 burst points + 24 slow motes), deterministic in t so `?hmt=` frames are stable
   ------------------------------------------------------------------------------------------ */

const N_BURST = 96;
const N_MOTE = 24;
const N_DUST = N_BURST + N_MOTE;

function makeDust() {
  let seed = 339;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const seeds = new Float32Array(N_DUST * 6);
  for (let i = 0; i < N_DUST; i++) {
    for (let j = 0; j < 6; j++) seeds[i * 6 + j] = rnd();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N_DUST * 3), 3));
  geo.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(N_DUST), 1));
  geo.setAttribute('size', new THREE.BufferAttribute(new Float32Array(N_DUST), 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uMap: { value: dotTexture() }, uColor: { value: new THREE.Color('#E8D9BC') }, uScale: { value: 600 } },
    vertexShader: `
      attribute float alpha; attribute float size; varying float vA; uniform float uScale;
      void main() { vA = alpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * uScale / -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `
      uniform sampler2D uMap; uniform vec3 uColor; varying float vA;
      void main() { float a = texture2D(uMap, gl_PointCoord).a * vA; if (a < 0.003) discard; gl_FragColor = vec4(uColor * a, a); }`,
  });
  return { geo, mat, seeds };
}

/** Writes dust positions for time t (ms after the sold event). Returns true while any is visible. */
function updateDust(geo: THREE.BufferGeometry, seeds: Float32Array, t: number): boolean {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const al = geo.attributes.alpha as THREE.BufferAttribute;
  const sz = geo.attributes.size as THREE.BufferAttribute;
  // Particles appear on contact and are frozen through the hit-stop.
  const live = t >= T.soldImpact;
  const tm = Math.max(0, t - T.soldStopEnd) / 1000;
  let any = false;
  for (let i = 0; i < N_DUST; i++) {
    const s = seeds.subarray(i * 6, i * 6 + 6);
    if (!live) {
      al.setX(i, 0);
      continue;
    }
    if (i < N_BURST) {
      const life = 0.6 + 0.3 * s[0];
      const k = tm / life;
      if (k >= 1) {
        al.setX(i, 0);
        continue;
      }
      const ang = s[1] * Math.PI * 2;
      const r0 = 0.06 + 0.1 * s[2];
      const vOut = 0.25 + 0.55 * s[3];
      const vUp = 0.25 + 0.75 * s[4];
      const drag = 1 - Math.exp(-3 * tm);
      const r = r0 + (vOut / 3) * drag;
      const y = BLOCK_TOP + 0.005 + vUp * tm - 1.6 * tm * tm;
      pos.setXYZ(i, BLOCK.x + Math.cos(ang) * r, Math.max(0.004, y), BLOCK.z + Math.sin(ang) * r * 0.8);
      al.setX(i, 0.45 * (1 - k) * (1 - k) * (0.5 + 0.5 * s[5]));
      sz.setX(i, 0.006 + 0.008 * s[5]);
      any = true;
    } else {
      // Motes hang in the key beam for ~2s.
      const k = tm / 2.2;
      if (k >= 1) {
        al.setX(i, 0);
        continue;
      }
      const x = -0.35 + 0.7 * s[0] - 0.05 * tm;
      const y = 0.08 + 0.5 * s[1] + 0.03 * tm;
      const z = BLOCK.z - 0.2 + 0.4 * s[2] + 0.02 * Math.sin(tm * 2 + s[3] * 6);
      pos.setXYZ(i, x, y, z);
      al.setX(i, 0.3 * Math.sin(Math.PI * Math.min(1, k * 1.15)) * (0.4 + 0.6 * s[4]));
      sz.setX(i, 0.004 + 0.004 * s[5]);
      any = true;
    }
  }
  pos.needsUpdate = true;
  al.needsUpdate = true;
  sz.needsUpdate = true;
  return any;
}

/* ------------------------------------------------------------------------------------------
   Shot helpers
   ------------------------------------------------------------------------------------------ */

const shotArr = (s: Shot) => [s[0], s[1], s[2], s[3], s[4], s[5]];
const lerpShot = (a: readonly number[], b: readonly number[], k: number) => a.map((v, i) => v + (b[i] - v) * k);
const approach = (cur: number, target: number, dt: number, tau: number) => target + (cur - target) * Math.exp(-dt / tau);

interface Clip<KT> {
  keys: KT;
  t0: number;
  frozen: number | null;
}
const localT = (c: { t0: number; frozen: number | null }, now: number) => (c.frozen != null ? c.frozen : now - c.t0);

/* ------------------------------------------------------------------------------------------
   The full rostrum scene
   ------------------------------------------------------------------------------------------ */

const FullWorld: React.FC<SceneProps & { degrade: (level: number) => void; level: number }> = props => {
  const { cue, idle, paused, reduced, leader, player, timerEndsAt, onReady, degrade, level } = props;
  const wood = useWood();
  const brass = useBrass();
  const [vDiff, vNor] = useTexture([TEX.vDiff, TEX.vNor]);
  const { invalidate, size, gl } = useThree();
  const aspect = size.width / Math.max(1, size.height);
  const W = viewWidth(aspect);
  const cx = cardX(aspect);

  // Publish the card rects so DOM text sits under the card at rest and in the SOLD reveal.
  useEffect(() => {
    const r = cardRect(SHOTS.rest, aspect, cx);
    const v = cardRect(SHOTS.reveal, aspect, cx);
    const px = (q: { x: number; y: number; w: number; h: number }) => ({ x: q.x * size.width, y: q.y * size.height, w: q.w * size.width, h: q.h * size.height });
    hammerBus.set({ card: px(r), revealCard: px(v) });
  }, [aspect, cx, size.width, size.height]);

  /* ---------- static geometry / materials ---------- */
  const geo = useMemo(
    () => ({
      head: gavelHeadGeometry(),
      handle: gavelHandleGeometry(),
      band: new THREE.CylinderGeometry(GAVEL.headR + 0.0015, GAVEL.headR + 0.0015, 0.014, 48, 1, true),
      block: blockGeometry(),
      paddleHandle: paddleHandleGeometry(),
      paddleFace: new THREE.CircleGeometry(PADDLE_R - 0.001, 48),
      paddleRim: new THREE.CylinderGeometry(PADDLE_R, PADDLE_R, 0.012, 48, 1, true).rotateX(Math.PI / 2),
      curtain: curtainGeometry(),
      ring: new THREE.RingGeometry(0.17, 0.19, 64),
    }),
    []
  );
  const mats = useMemo(() => {
    const baizeNor = prep(vNor, false, [6, 2]);
    const baize = new THREE.MeshPhysicalMaterial({
      color: '#1F5A3F',
      roughness: 0.95,
      sheen: 0.4,
      sheenColor: new THREE.Color('#3E8C66'),
      sheenRoughness: 0.8,
      normalMap: baizeNor,
      normalScale: new THREE.Vector2(0.35, 0.35),
      envMapIntensity: 0.4,
    });
    const curtain = new THREE.MeshPhysicalMaterial({
      map: prep(vDiff, true, [5, 2]),
      normalMap: prep(vNor, false, [5, 2]),
      color: '#4A1424',
      roughness: 0.9,
      sheen: 0.5,
      sheenColor: new THREE.Color('#5A1428'),
      envMapIntensity: 0.06,
    });
    // Bid paddle face: the leading club's crest, printed (emissive keeps the team colour true).
    const paddleCanvas = document.createElement('canvas');
    paddleCanvas.width = paddleCanvas.height = 256;
    const paddleTex = new THREE.CanvasTexture(paddleCanvas);
    paddleTex.colorSpace = THREE.SRGBColorSpace;
    paddleTex.anisotropy = 4;
    const paddleFace = new THREE.MeshPhysicalMaterial({
      map: paddleTex,
      color: '#8a8a8a',
      emissive: '#ffffff',
      emissiveMap: paddleTex,
      emissiveIntensity: 0.55,
      roughness: 0.4,
      clearcoat: 0.6,
      clearcoatRoughness: 0.12,
      envMapIntensity: 0.5,
    });
    const card = new THREE.MeshStandardMaterial({ color: '#262626', roughness: 0.6, emissive: '#ffffff', emissiveIntensity: 0.85, toneMapped: false });
    const ring = new THREE.MeshBasicMaterial({ color: '#E8D9BC', transparent: true, opacity: 0, depthWrite: false });
    return { baize, curtain, paddleCanvas, paddleTex, paddleFace, card, ring };
  }, [vDiff, vNor]);
  // Paint the paddle face; a club badge still loading repaints it once ready (if still that club).
  const paintPaddle = (team: Team | null) => {
    const id = team?.id ?? '';
    mats.paddleCanvas.dataset.team = id;
    drawPaddleFace(mats.paddleCanvas, team, () => {
      if (mats.paddleCanvas.dataset.team !== id) return;
      drawPaddleFace(mats.paddleCanvas, team);
      mats.paddleTex.needsUpdate = true;
      invalidate();
    });
  };
  const dust = useMemo(makeDust, []);

  /* ---------- object refs ---------- */
  const pivot = useRef<THREE.Group>(null);
  const block = useRef<THREE.Mesh>(null);
  const paddle = useRef<THREE.Group>(null);
  const card = useRef<THREE.Group>(null);
  const cardMesh = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  const dustPts = useRef<THREE.Points>(null);
  const key = useRef<THREE.SpotLight>(null);
  const fill = useRef<THREE.SpotLight>(null);
  const wash = useRef<THREE.SpotLight>(null);
  const strike = useRef<THREE.PointLight>(null);
  const rostrum = useRef<THREE.Group>(null);

  /* ---------- the director (all mutable timeline state) ---------- */
  const S = useRef({
    gavel: new GavelDirector(),
    cue: null as SceneCue | null,
    cam: shotArr(SHOTS.rest),
    camClip: null as Clip<KeyN[]> | null,
    light: { env: 0.35, angle: 0.42, key: 1 },
    lightClip: null as Clip<{ env: Key[]; angle: Key[] }> | null,
    tk: 0,
    driftK: 1,
    paddle: {
      /** Club the paddle is (or is about to be) raised for. */
      target: undefined as Team | null | undefined,
      clip: null as { keys: KeyN[]; t0: number; swap: number; team: Team | null; swapped: boolean } | null,
      pose: [...PP.down] as number[],
      lastRaise: 0,
    },
    cardId: null as string | null,
    cardTex: null as THREE.Texture | null,
    pendingTex: null as { id: string; tex: THREE.Texture | null } | null,
    cardIn: -1e12,
    cardOut: null as number | null,
    cardDim: null as number | null,
    last: 0,
    perf: { t: 0, n: 0, prev: 0 },
    readyAt: 0,
    ready: false,
    props,
  });
  S.current.props = props;
  const st = S.current;
  st.gavel.reduced = reduced;

  usePhoto(player, (id, tex) => {
    st.pendingTex = { id, tex };
    invalidate();
  });

  // Cue changes: start timelines from the current values.
  useEffect(() => {
    const prev = st.cue;
    st.cue = cue;
    const now = stageNow();
    if (!cue) {
      if (prev && (prev.kind === 'sold' || prev.kind === 'unsold')) {
        // Skip or end: back to rest within 300ms.
        st.gavel.start('settle', now);
        st.camClip = { keys: [[0, st.cam], [T.settle, shotArr(SHOTS.rest), ease.out]], t0: now, frozen: null };
        st.lightClip = null;
        st.driftK = 0;
      }
      invalidate();
      return;
    }
    if (cue.id === prev?.id) return;
    if (reduced) {
      invalidate();
      return;
    }
    switch (cue.kind) {
      case 'bid':
      case 'burst':
        // The gavel never moves for a bid: the paddle does. A lead change already started its
        // dip-and-raise from the leader effect; a re-bid by the leading club raises it again.
        if (stageNow() - st.paddle.lastRaise > 200 && st.paddle.target) {
          startPaddle(cue.kind === 'burst' ? 'burst' : 'same', cue.t0, st.paddle.target);
          st.paddle.lastRaise = stageNow();
        }
        break;
      case 'sold': {
        st.gavel.start('sold', now, cue.t0, cue.frozen);
        st.camClip = {
          keys: [
            [0, st.cam],
            [T.soldWind, shotArr(SHOTS.strike), ease.inOut],
            [T.soldReveal, shotArr(SHOTS.strike)],
            [T.soldReveal + 550, shotArr(SHOTS.reveal), ease.inOut],
            [T.soldOut, shotArr(SHOTS.reveal)],
            [T.soldDone, shotArr(SHOTS.rest), ease.inOut],
          ],
          t0: cue.t0,
          frozen: cue.frozen,
        };
        st.lightClip = {
          keys: {
            env: [[0, st.light.env], [T.soldWind, 0.12, ease.inOut], [T.soldOut, 0.12], [T.soldDone, 0.35, ease.inOut]],
            angle: [[0, st.light.angle], [T.soldWind, 0.26, ease.inOut], [T.soldOut, 0.26], [T.soldDone, 0.42, ease.inOut]],
          },
          t0: cue.t0,
          frozen: cue.frozen,
        };
        st.driftK = 0;
        break;
      }
      case 'unsold':
        st.gavel.start('unsold', now, cue.t0);
        st.cardDim = cue.t0;
        st.cardOut = cue.t0 + T.unsoldSlide;
        break;
      case 'nominated':
        break;
    }
    invalidate();
  }, [cue?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bid paddle: on a lead change it dips, the crest swaps at the low point, and it rises again
  // for the new club; the first bid flips it up from face-down; no leader puts it face-down.
  const startPaddle = (kind: PaddleMove, t0: number, team: Team | null) => {
    const pd = st.paddle;
    if (reduced) {
      paintPaddle(team);
      mats.paddleTex.needsUpdate = true;
      pd.clip = null;
      pd.pose = [...(team ? PP.lean : PP.down)];
      return;
    }
    const { keys, swap } = paddleKeys(kind, pd.pose);
    pd.clip = { keys, t0, swap, team, swapped: false };
  };
  useEffect(() => {
    const pd = st.paddle;
    const now = stageNow();
    if (pd.target === undefined) {
      // First mount: show the current leader resting (no animation).
      pd.target = leader;
      paintPaddle(leader);
      mats.paddleTex.needsUpdate = true;
      pd.pose = [...(leader ? PP.lean : PP.down)];
      invalidate();
      return;
    }
    if ((pd.target?.id ?? null) === (leader?.id ?? null)) return;
    startPaddle(!leader ? 'blank' : !pd.target ? 'first' : 'change', now, leader);
    pd.target = leader;
    pd.lastRaise = now;
    invalidate();
  }, [leader?.id, leader?.primary_color, reduced]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ring empty → the card leaves.
  useEffect(() => {
    const now = stageNow();
    if (idle && st.cardId && st.cardOut == null) st.cardOut = now;
    invalidate();
  }, [idle]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    invalidate();
  }, [paused, reduced, timerEndsAt, invalidate]);
  // The replay resuming (stage time runs again): carry on drawing from the held frame.
  useEffect(() => subscribeStageTime(() => invalidate()), [invalidate]);

  // Idle drift: sub-pixel motion, re-rendered at ~15fps; nothing while paused / hidden / reduced.
  useEffect(() => {
    if (paused || reduced) return;
    const id = window.setInterval(() => {
      if (!document.hidden && !isStageFrozen()) invalidate();
    }, 66);
    return () => window.clearInterval(id);
  }, [paused, reduced, invalidate]);

  // Ready after the first frame with everything loaded.
  useEffect(() => {
    let r1 = 0;
    let r2 = 0;
    invalidate();
    r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(() => {
        st.ready = true;
        onReady();
      });
    });
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (key.current) key.current.target.position.set(BLOCK.x, BLOCK_TOP, BLOCK.z);
    if (wash.current) wash.current.target.position.set(1.9, 1.1, -2.4);
  }, []);

  useEffect(
    () => () => {
      st.cardTex?.dispose();
      Object.values(geo).forEach(g => g.dispose());
      mats.paddleTex.dispose();
      dust.geo.dispose();
    },
    [] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const tmpV = useMemo(() => new THREE.Vector3(), []);
  const camArr = useMemo(() => [] as number[], []);

  useFrame(({ camera, scene }) => {
    const now = stageNow();
    const pnow = stagePerfNow();
    const dt = Math.min(100, st.last ? pnow - st.last : 16);
    st.last = pnow;
    const p = st.props;
    const c = st.cue;
    const tC = c ? localT(c, now) : 0;
    let moving = false;

    /* ---- tension (last 5s) ---- */
    const left = p.timerEndsAt != null ? (p.timerEndsAt - now) / 1000 : null;
    const ceremony = c && (c.kind === 'sold' || c.kind === 'unsold') && tC < (c.kind === 'sold' ? T.soldDone : T.unsoldDone);
    const tension = !p.paused && !p.idle && !!p.player && left != null && left <= 5 && !ceremony;
    st.gavel.setTension(tension, now);
    const tkTarget = tension && !p.reduced ? Math.min(1, (5 - Math.max(0, left!)) / 5) : 0;
    const tkPrev = st.tk;
    st.tk = p.reduced ? tkTarget : approach(st.tk, tkTarget, dt, tension ? 250 : 130);
    if (Math.abs(st.tk - tkPrev) > 1e-4) moving = true;

    /* ---- gavel ---- */
    const a = st.gavel.angle(now);
    if (pivot.current) {
      pivot.current.rotation.z = -a * D2R;
      pivot.current.position.y = pivotY(st.gavel.lift(now)) + 0.001;
    }
    if (st.gavel.moving(now)) moving = true;

    /* ---- block squash + strike light ---- */
    let squash = 1;
    let strikeI = 0;
    if (c && !p.reduced && c.kind === 'sold') {
      squash = squashAt(tC, T.soldImpact, 0.94, T.soldStopEnd - T.soldImpact);
      strikeI = 3.2 * impactAt(tC, 180);
    }
    if (block.current) block.current.scale.y = squash;
    if (strike.current) strike.current.intensity = strikeI;

    /* ---- camera ---- */
    const base = lerpShot(shotArr(SHOTS.rest), shotArr(SHOTS.tension), ease.inOut(st.tk));
    const driftOn = !p.paused && !p.reduced;
    st.driftK = driftOn ? Math.min(1, st.driftK + dt / 2500) : st.driftK;
    if (driftOn) base[0] += 0.02 * Math.sin((now / 16000) * Math.PI * 2) * st.driftK;
    let pose = base;
    if (st.camClip && !p.reduced) {
      const t = localT(st.camClip, now);
      if (t <= lastKey(st.camClip.keys)) {
        pose = sampleN(st.camClip.keys, t, camArr).slice();
        if (st.camClip.frozen == null) moving = true;
      } else {
        st.camClip = null;
      }
    }
    if (c && c.kind === 'sold' && !p.reduced) {
      const [sx, sy] = shakeAt(tC);
      pose[0] += sx;
      pose[1] += sy;
      pose[3] += sx * 0.5;
      pose[4] += sy * 0.5;
    }
    if (p.reduced) pose = shotArr(SHOTS.rest);
    st.cam = pose;
    camera.position.set(pose[0], pose[1], pose[2]);
    camera.lookAt(tmpV.set(pose[3], pose[4], pose[5]));

    /* ---- lights ---- */
    const envBase = p.paused ? 0.12 : 0.35 + (0.2 - 0.35) * st.tk;
    const angBase = 0.42 + (0.3 - 0.42) * st.tk;
    const keyBase = p.paused ? 0.35 : 1;
    let env = envBase;
    let ang = angBase;
    if (st.lightClip && !p.reduced) {
      const t = localT(st.lightClip, now);
      if (t <= T.soldDone) {
        env = sample(st.lightClip.keys.env, t);
        ang = sample(st.lightClip.keys.angle, t);
        st.light.env = env;
        st.light.angle = ang;
      } else st.lightClip = null;
    }
    if (!st.lightClip) {
      const tau = p.reduced ? 0.001 : 150;
      st.light.env = approach(st.light.env, envBase, dt, tau);
      st.light.angle = approach(st.light.angle, angBase, dt, tau);
      env = st.light.env;
      ang = st.light.angle;
      if (Math.abs(env - envBase) > 0.002 || Math.abs(ang - angBase) > 0.002) moving = true;
    }
    st.light.key = approach(st.light.key, keyBase, dt, p.reduced ? 0.001 : 150);
    if (Math.abs(st.light.key - keyBase) > 0.003) moving = true;
    scene.environmentIntensity = env;
    if (key.current) {
      key.current.angle = ang;
      key.current.intensity = 60 * st.light.key;
    }
    if (fill.current) fill.current.intensity = 12 * (p.paused ? 0.5 : 1);
    if (wash.current) wash.current.intensity = level >= 2 ? 0 : 5 * (p.paused ? 0.5 : 1);

    /* ---- bid paddle ---- */
    if (paddle.current) {
      const pd = st.paddle;
      if (pd.clip) {
        // `window.__hmPaddleT` (capture scripts only) freezes the paddle move at that time.
        const fz = (window as unknown as { __hmPaddleT?: unknown }).__hmPaddleT;
        const frozenP = typeof fz === 'number' ? fz : null;
        const t = frozenP ?? now - pd.clip.t0;
        if (!pd.clip.swapped && t >= pd.clip.swap) {
          paintPaddle(pd.clip.team);
          mats.paddleTex.needsUpdate = true;
          pd.clip.swapped = true;
        }
        pd.pose = sampleN(pd.clip.keys, Math.max(0, t), pd.pose).slice();
        if (frozenP == null && t > lastKey(pd.clip.keys)) pd.clip = null;
        if (frozenP == null) moving = true;
      }
      paddle.current.position.set(RIG.badge * W, pd.pose[0], 0.12);
      paddle.current.rotation.set(pd.pose[1], 0, pd.pose[2]);
    }

    /* ---- card ---- */
    if (st.pendingTex) {
      const { id, tex } = st.pendingTex;
      st.pendingTex = null;
      if (id === p.player?.id && id === st.cardId && st.cardTex) {
        // Same player, fresh texture: swap it in without touching the card's timelines.
        st.cardTex.dispose();
        st.cardTex = tex;
        mats.card.map = tex;
        mats.card.emissiveMap = tex;
        mats.card.needsUpdate = true;
      } else if (id === p.player?.id) {
        st.cardTex?.dispose();
        st.cardTex = tex;
        mats.card.map = tex;
        mats.card.emissiveMap = tex;
        mats.card.needsUpdate = true;
        const nom = c && c.kind === 'nominated' && now - c.t0 < 2000;
        st.cardId = id;
        st.cardIn = nom && !p.reduced ? Math.max(c!.t0, now - 60) : -1e12;
        st.cardOut = null;
        st.cardDim = null;
      } else tex?.dispose();
    }
    if (p.player && st.cardId && p.player.id !== st.cardId && st.cardOut == null) {
      // A new player arrives before its texture: the old card leaves.
      st.cardOut = now;
    }
    if (card.current && cardMesh.current) {
      const off = W * 0.75;
      let x = 0;
      let rz = 0;
      if (st.cardOut != null) {
        const t = now - st.cardOut;
        x = p.reduced ? off : sample([[0, 0], [400, off, ease.in]], t);
        if (t < 420 && t > -50 && !p.reduced) moving = true;
        else if (t < 0) moving = true;
      } else {
        const t = now - st.cardIn;
        if (t < T.nomDone + 100) {
          x = sample([[0, off], [T.nomSlide, 0, ease.snap]], t);
          rz = sample([[T.nomSlide, 0], [T.nomSlide + 90, 4 * D2R, ease.out], [T.nomSlide + 280, 0, ease.inOut]], t);
          moving = true;
        }
      }
      card.current.position.x = cx + x;
      card.current.rotation.z = rz;
      card.current.visible = !!st.cardTex && x < off - 0.001;
      const dimK = st.cardDim != null ? (p.reduced ? 1 : Math.min(1, Math.max(0, (now - st.cardDim) / T.unsoldLower))) : 0;
      mats.card.emissiveIntensity = 0.85 - 0.5 * dimK;
      if (dimK > 0 && dimK < 1) moving = true;
    }

    /* ---- impact ring + dust ---- */
    if (ring.current && dustPts.current) {
      let ringOn = false;
      let dustOn = false;
      if (c && c.kind === 'sold' && !p.reduced) {
        const t = tC;
        if (t >= T.soldImpact && t < T.soldStopEnd + 330) {
          const k = Math.max(0, t - T.soldStopEnd) / 330;
          ring.current.scale.setScalar(1 + 2.2 * ease.out(k));
          mats.ring.opacity = 0.5 * (1 - k);
          ringOn = true;
        }
        dustOn = updateDust(dust.geo, dust.seeds, t);
        if ((ringOn || dustOn) && c.frozen == null) moving = true;
      }
      ring.current.visible = ringOn;
      dustPts.current.visible = dustOn;
    }

    /* ---- rostrum width follows the visible width ---- */
    if (rostrum.current) rostrum.current.scale.x = Math.max(1, (W + 1.2) / 3.6);

    /* ---- frame-rate guard ----
       Only lowers quality (DPR 1, then no shadows); it never leaves 3D. Measured only while
       animating continuously in a visible tab, never in the first 5s after the scene is ready;
       gaps of 100ms or more (rAF paused, tab hidden, a busy machine stalling) are not counted. */
    // The frame-rate guard measures real frames (performance.now()), not stage time.
    const realNow = performance.now();
    if (!st.readyAt && st.ready) st.readyAt = realNow;
    const warm = st.readyAt > 0 && realNow - st.readyAt > 5000;
    if (moving && PERF_GUARD && warm && level < 2 && !document.hidden && !(c && c.frozen != null)) {
      const pf = st.perf;
      const dtp = pf.prev ? realNow - pf.prev : Infinity;
      if (dtp < 100) {
        pf.t += dtp;
        pf.n += 1;
        if (pf.t > 2000) {
          const fps = (pf.n * 1000) / pf.t;
          pf.t = 0;
          pf.n = 0;
          if (fps < 45) {
            console.info(`[hammer] ${fps.toFixed(0)}fps while animating: ${level === 0 ? 'DPR → 1' : 'shadows off'} (3D stays on)`);
            degrade(level + 1);
          }
        }
      }
      pf.prev = realNow;
    } else st.perf.prev = 0;

    // Stage time frozen (the replay paused): hold the frame; the stage-time listener redraws on play.
    if (moving && !document.hidden && !isStageFrozen()) invalidate();
  });

  const shadowsOn = level < 2;
  useEffect(() => {
    if (key.current) key.current.castShadow = shadowsOn;
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [shadowsOn, gl, invalidate]);

  return (
    <>
      <Environment files={HDR} background={false} environmentIntensity={0.35} environmentRotation={[0, -0.9, 0]} />

      {/* Lights */}
      <spotLight
        ref={key}
        color="#FFD9A0"
        position={[-1.7, 2.3, 2.2]}
        angle={0.42}
        penumbra={0.8}
        intensity={60}
        decay={2}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-bias={-0.0004}
        shadow-radius={5}
        shadow-normalBias={0.01}
        shadow-camera-near={1}
        shadow-camera-far={7}
      />
      <spotLight ref={fill} color="#FFF1DC" position={[cx, 1.6, 2.0]} angle={0.26} penumbra={1} intensity={12} decay={2}>
        <object3D attach="target" position={[cx, CARD.y, CARD.z]} />
      </spotLight>
      <directionalLight color="#9FC7B4" position={[1.5, 1.2, -2]} intensity={0.6} />
      <spotLight ref={wash} color="#B22450" position={[2.8, -0.4, -0.4]} angle={0.55} penumbra={1} intensity={8} decay={1.4} />
      <pointLight ref={strike} color="#FFE2B0" position={[0.0, 0.2, 0.38]} intensity={0} distance={0.6} decay={2} />

      {/* Curtain */}
      <mesh geometry={geo.curtain} material={mats.curtain} position={[0, 1.2, -2.4]} />

      {/* Rostrum */}
      <group ref={rostrum}>
        <mesh material={wood.top} position={[0, -0.06, 0]} receiveShadow>
          <boxGeometry args={[3.6, 0.12, 1.2]} />
        </mesh>
        <mesh material={wood.fascia} position={[0, -0.57, 0.57]} receiveShadow>
          <boxGeometry args={[3.6, 0.9, 0.06]} />
        </mesh>
        <mesh material={brass} position={[0, -0.004, 0.604]}>
          <boxGeometry args={[3.6, 0.012, 0.012]} />
        </mesh>
        <mesh material={mats.baize} position={[0, 0.001, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[3.3, 0.95]} />
        </mesh>
      </group>

      {/* Sound block */}
      <mesh ref={block} geometry={geo.block} material={wood.block} position={[BLOCK.x, 0.001, BLOCK.z]} castShadow receiveShadow />

      {/* Gavel: pivot at the butt; the head's face rests on the block at angle 0 */}
      <group position={[BLOCK.x, 0, BLOCK.z]} rotation={[0, GAVEL_YAW, 0]}>
      <group ref={pivot} position={[GAVEL.len, REST_PIVOT_Y + 0.001, 0]} rotation={[0, 0, -POSE.rest * D2R]}>
        <mesh geometry={geo.handle} material={wood.lacquer} castShadow />
        <group position={[-GAVEL.len, 0, 0]}>
          <mesh geometry={geo.head} material={wood.lacquer} castShadow />
          <mesh geometry={geo.band} material={brass} position={[0, GAVEL.headLen / 2 - 0.021, 0]} />
          <mesh geometry={geo.band} material={brass} position={[0, -GAVEL.headLen / 2 + 0.021, 0]} />
        </group>
      </group>
      </group>

      {/* Bid paddle: pivots at the grip; the leading club's crest is printed on the head */}
      <group ref={paddle} position={[RIG.badge * W, PP.down[0], 0.12]} rotation={[PP.down[1], 0, 0]}>
        <mesh geometry={geo.paddleHandle} material={wood.lacquer} castShadow />
        <group position={[0, PADDLE_HEAD_Y, 0]}>
          <mesh geometry={geo.paddleRim} material={wood.lacquer} castShadow />
          <mesh geometry={geo.paddleFace} material={mats.paddleFace} position={[0, 0, 0.0062]} />
          <mesh geometry={geo.paddleFace} material={wood.lacquer} position={[0, 0, -0.0062]} rotation={[0, Math.PI, 0]} />
        </group>
      </group>

      {/* Position prop (gloves / shin pads / ball / boot / boot + ball) where the ball used to sit */}
      <PositionProps kind={idle ? 'mid' : propKindOf(props.position)} x={Math.max(0.64, 0.205 * W)} reduced={reduced} paused={paused} />

      {/* Player card: photo (unlit-ish, honest colour), brass edge and foot */}
      <group ref={card} position={[cx, 0, CARD.z]} rotation={[0, -5 * D2R, 0]} visible={false}>
        <mesh ref={cardMesh} material={mats.card} position={[0, CARD.y, 0.004]} castShadow>
          <planeGeometry args={[CARD.w, CARD.h]} />
        </mesh>
        <mesh material={brass} position={[0, CARD.y, -0.002]}>
          <boxGeometry args={[CARD.w + 0.012, CARD.h + 0.012, 0.006]} />
        </mesh>
        <mesh material={brass} position={[0, 0.006, 0.03]}>
          <boxGeometry args={[0.32, 0.012, 0.07]} />
        </mesh>
      </group>

      {/* Impact FX */}
      <mesh ref={ring} geometry={geo.ring} material={mats.ring} position={[BLOCK.x, 0.003, BLOCK.z]} rotation={[-Math.PI / 2, 0, 0]} visible={false} />
      <points ref={dustPts} geometry={dust.geo} material={dust.mat} frustumCulled={false} visible={false} />
    </>
  );
};

/* ------------------------------------------------------------------------------------------
   Phone mini scene: gavel and block only, static camera, no shadows, no HDRI download
   ------------------------------------------------------------------------------------------ */

const MiniWorld: React.FC<SceneProps> = props => {
  const { cue, reduced, timerEndsAt, idle, paused, player, onReady } = props;
  const wood = useWood();
  const brass = useBrass();
  const { invalidate, size, camera } = useThree();
  const geo = useMemo(
    () => ({
      head: gavelHeadGeometry(),
      handle: gavelHandleGeometry(),
      band: new THREE.CylinderGeometry(GAVEL.headR + 0.0015, GAVEL.headR + 0.0015, 0.014, 48, 1, true),
      block: blockGeometry(),
    }),
    []
  );
  const pivot = useRef<THREE.Group>(null);
  const block = useRef<THREE.Mesh>(null);
  const S = useRef({ gavel: new GavelDirector(), cue: null as SceneCue | null, props });
  S.current.props = props;
  const st = S.current;
  st.gavel.reduced = reduced;

  useLayoutEffect(() => {
    // Static camera framing the block at ~74% of the width (the plaque covers the left), close
    // enough that the gavel reads at phone size.
    const aspect = size.width / Math.max(1, size.height);
    const dist = Math.hypot(0, 0.12, 0.95);
    const w = 2 * dist * Math.tan((FOV / 2) * D2R) * aspect;
    const x = -0.24 * w + 0.12;
    camera.position.set(x + 0.02, 0.27, 1.15);
    camera.lookAt(x, 0.15, BLOCK.z);
    invalidate();
  }, [size.width, size.height, camera, invalidate]);

  useEffect(() => {
    const prev = st.cue;
    st.cue = cue;
    const now = stageNow();
    if (!cue) {
      if (prev && (prev.kind === 'sold' || prev.kind === 'unsold')) st.gavel.start('settle', now);
    } else if (cue.id !== prev?.id && !reduced) {
      if (cue.kind === 'sold' || cue.kind === 'unsold') st.gavel.start(cue.kind, now, cue.t0, cue.kind === 'sold' ? cue.frozen : null);
    }
    invalidate();
  }, [cue?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    invalidate();
  }, [timerEndsAt, idle, paused, reduced, invalidate]);
  useEffect(() => subscribeStageTime(() => invalidate()), [invalidate]);

  useEffect(() => {
    const r = requestAnimationFrame(() => requestAnimationFrame(onReady));
    return () => cancelAnimationFrame(r);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame(() => {
    const now = stageNow();
    const p = st.props;
    const c = st.cue;
    const left = p.timerEndsAt != null ? (p.timerEndsAt - now) / 1000 : null;
    const tC = c ? localT(c, now) : 0;
    const ceremony = c && (c.kind === 'sold' || c.kind === 'unsold') && tC < T.soldDone;
    st.gavel.setTension(!p.paused && !p.idle && !!p.player && left != null && left <= 5 && !ceremony, now);
    const a = st.gavel.angle(now);
    if (pivot.current) {
      pivot.current.rotation.z = -a * D2R;
      pivot.current.position.y = pivotY(st.gavel.lift(now)) + 0.001;
    }
    let sq = 1;
    if (c && !p.reduced && c.kind === 'sold') sq = squashAt(tC, T.soldImpact, 0.94, 50);
    if (block.current) block.current.scale.y = sq;
    const busy = st.gavel.moving(now) || (c != null && c.frozen == null && c.kind === 'sold' && tC < 1000);
    if (busy && !document.hidden && !isStageFrozen()) invalidate();
  });
  void player;

  return (
    <>
      <Environment resolution={64} environmentIntensity={0.6}>
        <Lightformer form="rect" intensity={2.2} color="#FFE3B8" position={[-2, 2.5, 2]} scale={[3, 0.6, 1]} target={[0, 0, 0]} />
        <Lightformer form="rect" intensity={0.8} color="#9FC7B4" position={[2, 1.2, -2]} scale={[2, 0.4, 1]} target={[0, 0, 0]} />
        <Lightformer form="rect" intensity={0.5} color="#FFF1DC" position={[0, 3, 0]} scale={[4, 4, 1]} rotation-x={Math.PI / 2} />
      </Environment>
      <directionalLight color="#FFD9A0" position={[-1.7, 2.3, 2.2]} intensity={2.4} />
      <directionalLight color="#9FC7B4" position={[1.5, 1.2, -2]} intensity={0.5} />
      <mesh material={wood.top} position={[0, -0.06, 0]}>
        <boxGeometry args={[3.6, 0.12, 1.2]} />
      </mesh>
      <mesh position={[0, 0.001, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[3.3, 0.95]} />
        <meshStandardMaterial color="#1F5A3F" roughness={0.95} envMapIntensity={0.3} />
      </mesh>
      <mesh material={brass} position={[0, -0.004, 0.604]}>
        <boxGeometry args={[3.6, 0.012, 0.012]} />
      </mesh>
      <mesh ref={block} geometry={geo.block} material={wood.block} position={[BLOCK.x, 0.001, BLOCK.z]} />
      <group position={[BLOCK.x, 0, BLOCK.z]} rotation={[0, GAVEL_YAW, 0]}>
      <group ref={pivot} position={[GAVEL.len, REST_PIVOT_Y + 0.001, 0]} rotation={[0, 0, -POSE.rest * D2R]}>
        <mesh geometry={geo.handle} material={wood.lacquer} />
        <group position={[-GAVEL.len, 0, 0]}>
          <mesh geometry={geo.head} material={wood.lacquer} />
          <mesh geometry={geo.band} material={brass} position={[0, GAVEL.headLen / 2 - 0.021, 0]} />
          <mesh geometry={geo.band} material={brass} position={[0, -GAVEL.headLen / 2 + 0.021, 0]} />
        </group>
      </group>
      </group>
    </>
  );
};

/* ------------------------------------------------------------------------------------------
   Canvas
   ------------------------------------------------------------------------------------------ */

/** Degrade levels: 0 full, 1 DPR 1, 2 no shadows / curtain wash, 3 fallback for the session. */
const DprControl: React.FC<{ level: number; mini: boolean }> = ({ level, mini }) => {
  const setDpr = useThree(s => s.setDpr);
  useEffect(() => {
    setDpr(mini || level >= 1 ? 1 : Math.min(1.5, window.devicePixelRatio || 1));
  }, [level, mini, setDpr]);
  return null;
};

export default function Scene(props: SceneProps) {
  const mini = props.variant === 'mini';
  const [level, setLevel] = React.useState(0);
  const failRef = useRef(props.onFail);
  failRef.current = props.onFail;
  // Quality steps only (max level 2); the scene never switches itself to 2D.
  const degrade = React.useCallback((n: number) => {
    setLevel(l => Math.min(2, Math.max(l, n)));
  }, []);

  return (
    <Canvas
      frameloop="demand"
      dpr={mini ? 1 : [1, 1.5]}
      shadows={mini ? false : { type: THREE.PCFShadowMap }}
      gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
      camera={{ fov: FOV, near: 0.1, far: 20, position: [0, 0.62, 2.9] }}
      style={{ pointerEvents: 'none' }}
      onCreated={({ gl, camera }) => {
        gl.toneMapping = THREE.ACESFilmicToneMapping;
        camera.lookAt(0, 0.2, 0);
        // Chrome drops contexts when many WebGL tabs are open: keep the page, let the Stage
        // rebuild the canvas (on restore, or after a short delay).
        gl.domElement.addEventListener(
          'webglcontextlost',
          e => {
            e.preventDefault();
            console.info('[hammer] WebGL context lost: rebuilding the 3D scene');
            failRef.current();
          },
          { once: true }
        );
      }}
    >
      <color attach="background" args={[HM_BG]} />
      {!mini && <fog attach="fog" args={[HM_BG, 4, 9]} />}
      <DprControl level={level} mini={mini} />
      <Suspense fallback={null}>{mini ? <MiniWorld {...props} /> : <FullWorld {...props} degrade={degrade} level={level} />}</Suspense>
    </Canvas>
  );
}
