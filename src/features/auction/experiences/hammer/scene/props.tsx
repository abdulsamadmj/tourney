/**
 * Position props on the rostrum (where the football used to sit): GK = goalkeeper gloves,
 * DEF = shin pads, MID = football, FWD = football boot, ALL_ROUNDER = boot and ball.
 * All procedural (no CC0 model of a keeper glove, shin pad or boot matched this scene's look;
 * see public/assets/3d/CREDITS.md). On a new lot the old prop tips out and the new one drops in
 * with a small bounce. Gentle idle sway rides the scene's slow drift re-render.
 */
import React, { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { ease, sample } from '../choreo';
import { BALL_R } from '../rig';
import { footballMaterial } from './geo';

export type PropKind = 'gk' | 'def' | 'mid' | 'fwd' | 'all';

export function propKindOf(position: string | null | undefined): PropKind {
  switch ((position ?? '').toUpperCase()) {
    case 'GK':
      return 'gk';
    case 'DEF':
      return 'def';
    case 'FWD':
      return 'fwd';
    case 'ALL_ROUNDER':
      return 'all';
    default:
      return 'mid';
  }
}

const D2R = Math.PI / 180;

/* ------------------------------------------------------------------------------------------
   Materials (shared, team-agnostic: ivory, charcoal, a dim crimson accent like the curtain)
   ------------------------------------------------------------------------------------------ */

function useMaterials() {
  return useMemo(() => {
    const ivory = new THREE.MeshPhysicalMaterial({ color: '#E9E2D2', roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.4 });
    const latex = new THREE.MeshStandardMaterial({ color: '#2A2E2C', roughness: 0.85 });
    const accent = new THREE.MeshStandardMaterial({ color: '#9E2246', roughness: 0.6 });
    const shell = new THREE.MeshPhysicalMaterial({ color: '#ECE6D9', roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.15, side: THREE.DoubleSide });
    const strap = new THREE.MeshStandardMaterial({ color: '#232725', roughness: 0.9, side: THREE.DoubleSide });
    const leather = new THREE.MeshPhysicalMaterial({ color: '#161817', roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3 });
    const sole = new THREE.MeshStandardMaterial({ color: '#E4DCCB', roughness: 0.6 });
    const stud = new THREE.MeshStandardMaterial({ color: '#C9A44E', metalness: 1, roughness: 0.3 });
    return { ivory, latex, accent, shell, strap, leather, sole, stud, ball: footballMaterial() };
  }, []);
}

type Mats = ReturnType<typeof useMaterials>;

/* ------------------------------------------------------------------------------------------
   Goalkeeper glove (built upright: fingers +y, backhand +z), a mirrored pair
   ------------------------------------------------------------------------------------------ */

function buildGlove(m: Mats, mirror: boolean): THREE.Group {
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, p: [number, number, number], rz = 0) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(...p);
    mesh.rotation.z = rz;
    mesh.castShadow = true;
    g.add(mesh);
    return mesh;
  };
  // Palm (latex) with a raised ivory backhand pad.
  add(new RoundedBoxGeometry(0.086, 0.1, 0.034, 3, 0.013), m.latex, [0, 0.05, 0]);
  add(new RoundedBoxGeometry(0.078, 0.085, 0.012, 3, 0.005), m.ivory, [0, 0.055, 0.014]);
  // Fingers: padded, slightly splayed, ivory backs over latex.
  const fingers: [number, number, number][] = [
    [-0.031, 0.05, 9],
    [-0.0105, 0.062, 3],
    [0.0105, 0.059, -2],
    [0.031, 0.047, -8],
  ];
  fingers.forEach(([x, len, a]) => {
    const f = add(new THREE.CapsuleGeometry(0.0118, len, 4, 12), m.ivory, [0, 0, 0], a * D2R);
    f.position.set(x + Math.sin(-a * D2R) * len * 0.5, 0.1 + Math.cos(a * D2R) * len * 0.5, 0.002);
  });
  // Thumb.
  const th = add(new THREE.CapsuleGeometry(0.0135, 0.042, 4, 12), m.ivory, [0, 0, 0], 48 * D2R);
  th.position.set(0.052, 0.045, -0.004);
  // Wide wrist cuff with a crimson strap.
  add(new RoundedBoxGeometry(0.09, 0.052, 0.04, 3, 0.012), m.latex, [0, -0.024, 0]);
  add(new RoundedBoxGeometry(0.094, 0.02, 0.043, 2, 0.006), m.accent, [0, -0.018, 0]);
  if (mirror) g.scale.x = -1;
  return g;
}

/* ------------------------------------------------------------------------------------------
   Shin pad: a curved shell whose angular width follows a rounded-rectangle outline,
   with thickness (outer + inner surface + stitched rim) and an elastic strap
   ------------------------------------------------------------------------------------------ */

function shellGeometry(H: number, R: number, t: number, span: (v: number) => number, v0 = 0, v1 = 1, NU = 24, NV = 32): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const P = (u: number, v: number, r: number) => {
    const vv = v0 + (v1 - v0) * v;
    const phi = u * span(vv);
    return [r * Math.sin(phi), vv * H, r * Math.cos(phi) - R];
  };
  const grid = (r: number) => {
    const base = pos.length / 3;
    for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) pos.push(...P(-1 + (2 * i) / NU, j / NV, r));
    return base;
  };
  const outer = grid(R);
  const inner = grid(R - t);
  const at = (b: number, i: number, j: number) => b + j * (NU + 1) + i;
  for (let j = 0; j < NV; j++)
    for (let i = 0; i < NU; i++) {
      idx.push(at(outer, i, j), at(outer, i + 1, j), at(outer, i + 1, j + 1), at(outer, i, j), at(outer, i + 1, j + 1), at(outer, i, j + 1));
      idx.push(at(inner, i, j), at(inner, i + 1, j + 1), at(inner, i + 1, j), at(inner, i, j), at(inner, i, j + 1), at(inner, i + 1, j + 1));
    }
  // Rim: stitch the boundary loop of both grids.
  const loop: [number, number][] = [];
  for (let i = 0; i <= NU; i++) loop.push([i, 0]);
  for (let j = 1; j <= NV; j++) loop.push([NU, j]);
  for (let i = NU - 1; i >= 0; i--) loop.push([i, NV]);
  for (let j = NV - 1; j >= 1; j--) loop.push([0, j]);
  for (let k = 0; k < loop.length; k++) {
    const [i0, j0] = loop[k];
    const [i1, j1] = loop[(k + 1) % loop.length];
    idx.push(at(outer, i0, j0), at(inner, i0, j0), at(inner, i1, j1), at(outer, i0, j0), at(inner, i1, j1), at(outer, i1, j1));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function buildShinPad(m: Mats): THREE.Group {
  const H = 0.17;
  const R = 0.058;
  // Rounded-rectangle outline: wide at the top (knee), tapering to the ankle.
  const span = (v: number) => (0.62 + 0.3 * v) * Math.pow(1 - Math.pow(Math.abs(2 * v - 1), 7), 1 / 7);
  const g = new THREE.Group();
  const shell = new THREE.Mesh(shellGeometry(H, R, 0.006, span), m.shell);
  shell.castShadow = true;
  g.add(shell);
  // Elastic strap wrapping around the back near the top.
  const strap = new THREE.Mesh(shellGeometry(H, R + 0.003, 0.004, v => span(v) * 1.35 + 0.35, 0.7, 0.8, 24, 2), m.strap);
  strap.castShadow = true;
  g.add(strap);
  // A thin charcoal ankle pad at the bottom edge.
  const ankle = new THREE.Mesh(shellGeometry(H, R - 0.002, 0.008, v => span(v) * 1.02, 0.0, 0.14, 20, 6), m.strap);
  g.add(ankle);
  return g;
}

/* ------------------------------------------------------------------------------------------
   Football boot: lofted leather upper (a shaped sphere), sole, brass studs, laces, collar
   Built with the heel at -x, toe at +x, sole at y = 0.
   ------------------------------------------------------------------------------------------ */

const smooth = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

function bootUpperGeometry(L: number): { geo: THREE.BufferGeometry; h: (t: number) => number; w: (t: number) => number } {
  const h = (t: number) => 0.088 - 0.058 * smooth(0.18, 0.97, t);
  const w = (t: number) => 0.029 + 0.013 * Math.sin(Math.PI * Math.min(1, t * 1.05));
  const geo = new THREE.SphereGeometry(1, 56, 28);
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const nx = p.getX(i);
    const ny = p.getY(i);
    const nz = p.getZ(i);
    const t = (nx + 1) / 2;
    let y = ny >= 0 ? Math.pow(ny, 0.5) * h(t) : ny * 0.006;
    // Ankle opening: the top behind the instep dips into a collar.
    if (t < 0.34 && ny > 0.55) y = Math.min(y, h(t) * (0.8 + 0.2 * (1 - ny)));
    const narrow = ny > 0 ? 1 - 0.3 * ny * ny : 1;
    const toeRound = t > 0.85 ? 1 - 0.35 * smooth(0.85, 1, t) : 1;
    p.setXYZ(i, nx * (L / 2), y + 0.012, nz * w(t) * narrow * toeRound);
  }
  geo.computeVertexNormals();
  return { geo, h, w };
}

function buildBoot(m: Mats): THREE.Group {
  const L = 0.25;
  const g = new THREE.Group();
  const { geo, h, w } = bootUpperGeometry(L);
  const upper = new THREE.Mesh(geo, m.leather);
  upper.castShadow = true;
  g.add(upper);
  // Sole: extruded footprint.
  const s = new THREE.Shape();
  const pts = 28;
  for (let k = 0; k <= pts; k++) {
    const a = (k / pts) * Math.PI * 2;
    const x = Math.cos(a) * (L / 2 + 0.004);
    const t = (x / (L / 2) + 1) / 2;
    const z = Math.sin(a) * (w(Math.min(1, Math.max(0, t))) + 0.004);
    if (k === 0) s.moveTo(x, z);
    else s.lineTo(x, z);
  }
  const soleGeo = new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2 });
  soleGeo.rotateX(Math.PI / 2);
  soleGeo.translate(0, 0.012 + 0.002, 0);
  const sole = new THREE.Mesh(soleGeo, m.sole);
  sole.castShadow = true;
  g.add(sole);
  // Studs (4 forefoot, 2 heel).
  const studGeo = new THREE.CylinderGeometry(0.0055, 0.0068, 0.012, 14);
  const studs: [number, number][] = [
    [0.07, 0.022],
    [0.07, -0.022],
    [0.025, 0.026],
    [0.025, -0.026],
    [-0.085, 0.018],
    [-0.085, -0.018],
  ];
  studs.forEach(([x, z]) => {
    const st = new THREE.Mesh(studGeo, m.stud);
    st.position.set(x, -0.004, z);
    st.castShadow = true;
    g.add(st);
  });
  // Laces across the instep.
  const laceGeo = new RoundedBoxGeometry(0.008, 0.004, 0.034, 1, 0.0015);
  for (let k = 0; k < 5; k++) {
    const t = 0.4 + k * 0.075;
    const x = (t * 2 - 1) * (L / 2);
    const lace = new THREE.Mesh(laceGeo, m.ivory);
    lace.position.set(x, 0.012 + h(t) - 0.002, 0);
    lace.rotation.z = -0.25;
    g.add(lace);
  }
  // Collar around the ankle opening.
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.005, 8, 28), m.accent);
  collar.rotation.x = Math.PI / 2;
  collar.scale.set(1.45, 1, 1);
  collar.position.set(-0.078, 0.012 + h(0.17) * 0.8 - 0.004, 0);
  g.add(collar);
  return g;
}

/* ------------------------------------------------------------------------------------------
   Component
   ------------------------------------------------------------------------------------------ */

export const PositionProps: React.FC<{ kind: PropKind; x: number; reduced: boolean; paused: boolean }> = ({ kind, x, reduced, paused }) => {
  const m = useMaterials();
  const { invalidate } = useThree();
  const sets = useMemo(() => {
    const gloves = new THREE.Group();
    const l = buildGlove(m, false);
    l.position.set(-0.052, 0, 0);
    l.rotation.set(-12 * D2R, 14 * D2R, 6 * D2R);
    const r = buildGlove(m, true);
    r.position.set(0.056, 0, -0.02);
    r.rotation.set(-14 * D2R, -12 * D2R, -7 * D2R);
    gloves.add(l, r);
    gloves.position.y = 0.024;

    const pads = new THREE.Group();
    const p1 = buildShinPad(m);
    p1.position.set(-0.05, 0, 0.01);
    p1.rotation.set(-10 * D2R, 16 * D2R, 3 * D2R);
    const p2 = buildShinPad(m);
    p2.position.set(0.055, 0, -0.025);
    p2.rotation.set(-10 * D2R, -12 * D2R, -3 * D2R);
    pads.add(p1, p2);

    const ballGeo = new THREE.SphereGeometry(BALL_R, 64, 32);
    const mkBall = (scale = 1) => {
      const b = new THREE.Mesh(ballGeo, m.ball);
      b.castShadow = true;
      b.scale.setScalar(scale);
      b.position.y = BALL_R * scale;
      return b;
    };
    const ball = new THREE.Group();
    ball.add(mkBall());

    const boot = new THREE.Group();
    const b1 = buildBoot(m);
    b1.rotation.y = -24 * D2R;
    b1.position.y = 0.01;
    boot.add(b1);

    const all = new THREE.Group();
    const b2 = buildBoot(m);
    b2.rotation.y = -18 * D2R;
    b2.position.set(-0.03, 0.01, -0.02);
    const bb = mkBall(0.78);
    bb.position.set(0.1, BALL_R * 0.78, 0.05);
    all.add(b2, bb);

    const byKind: Record<PropKind, THREE.Group> = { gk: gloves, def: pads, mid: ball, fwd: boot, all };
    Object.values(byKind).forEach(gr => {
      gr.visible = false;
      gr.traverse(o => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true;
      });
    });
    return byKind;
  }, [m]);

  const root = useRef<THREE.Group>(null);
  const S = useRef({ shown: kind, out: null as PropKind | null, t0: -1e12 });
  useEffect(() => {
    const st = S.current;
    if (st.shown === kind) return;
    st.out = reduced ? null : st.shown;
    st.shown = kind;
    st.t0 = reduced ? -1e12 : Date.now();
    invalidate();
  }, [kind, reduced, invalidate]);

  useEffect(() => {
    const st = S.current;
    Object.entries(sets).forEach(([k, gr]) => (gr.visible = k === st.shown));
    invalidate();
    return () => {
      Object.values(sets).forEach(gr =>
        gr.traverse(o => {
          const mesh = o as THREE.Mesh;
          if (mesh.isMesh) mesh.geometry.dispose();
        })
      );
    };
  }, [sets, invalidate]);

  useFrame(() => {
    const st = S.current;
    const now = Date.now();
    const t = now - st.t0;
    let moving = false;
    const sway = reduced || paused ? 0 : 0.07 * Math.sin((now / 7000) * Math.PI * 2);
    (Object.keys(sets) as PropKind[]).forEach(k => {
      const gr = sets[k];
      if (k === st.shown) {
        gr.visible = true;
        // Drop in from above with a small bounce, after the old prop has tipped out.
        const y = sample(
          [
            [180, 0.42],
            [480, 0, ease.in],
            [560, 0.035, ease.out],
            [640, 0, ease.in],
            [690, 0.008, ease.out],
            [740, 0, ease.in],
          ],
          t
        );
        gr.position.set(0, y, 0);
        gr.rotation.set(0, sway, t < 740 ? 0.08 * Math.sin(t / 60) * (1 - t / 740) : 0);
        if (t < 760) moving = true;
      } else if (k === st.out && t < 380) {
        gr.visible = true;
        // Tip over and roll out to the right, dropping off the rostrum.
        const k2 = ease.in(Math.min(1, t / 380));
        gr.position.set(0.32 * k2, -0.12 * k2 * k2, 0.05 * k2);
        gr.rotation.set(0, 0, -1.3 * k2);
        moving = true;
      } else gr.visible = false;
    });
    if (root.current) root.current.position.x = x;
    if (moving && !document.hidden) invalidate();
  });

  return (
    <group ref={root} position={[x, 0, 0.36]}>
      {(Object.keys(sets) as PropKind[]).map(k => (
        <primitive key={k} object={sets[k]} />
      ))}
    </group>
  );
};

export default PositionProps;
