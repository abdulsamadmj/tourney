/**
 * Procedural geometry and small canvas textures for the Hammer scene (HAMMER_3D.md section 4).
 * Everything is created once and shared.
 */
import * as THREE from 'three';
import type { Team } from '@/types/database.types';
import { monogram, resolveBadge } from '../../../live';
import { HM_BG, fillOf, inkOn } from '../shared';
import { BLOCK, GAVEL } from '../rig';

const V2 = (x: number, y: number) => new THREE.Vector2(x, y);

/** Gavel head: lathe barrel along local y, shallow waist, chamfered faces. Face at y = ±0.11. */
export function gavelHeadGeometry(): THREE.LatheGeometry {
  const h = GAVEL.headLen / 2;
  const r = GAVEL.headR;
  const pts: THREE.Vector2[] = [V2(0, -h), V2(r - 0.009, -h), V2(r - 0.002, -h + 0.004), V2(r, -h + 0.009)];
  // Shallow waist between the bands.
  for (let i = 0; i <= 12; i++) {
    const y = -h + 0.012 + ((2 * h - 0.024) * i) / 12;
    const k = Math.cos((y / (h - 0.012)) * (Math.PI / 2));
    pts.push(V2(r - 0.0035 * k * k, y));
  }
  pts.push(V2(r, h - 0.009), V2(r - 0.002, h - 0.004), V2(r - 0.009, h), V2(0, h));
  // phiStart = PI puts the UV seam on the far side, away from the lens.
  return new THREE.LatheGeometry(pts, 48, Math.PI, Math.PI * 2);
}

/** Handle: turned, three beads, flared butt. Built along y, rotated so the butt is at x = 0 and the head end at x = -len. */
export function gavelHandleGeometry(): THREE.LatheGeometry {
  const L = GAVEL.len;
  const prof: [number, number][] = [
    [0.0, 0.0],
    [0.02, 0.0],
    [0.026, 0.006],
    [0.027, 0.016],
    [0.022, 0.03],
    [0.019, 0.05],
    [0.0205, 0.1],
    [0.0235, 0.112],
    [0.0205, 0.124],
    [0.0185, 0.15],
    [0.0175, 0.2],
    [0.0205, 0.212],
    [0.0175, 0.224],
    [0.0163, 0.26],
    [0.0152, 0.31],
    [0.0185, 0.322],
    [0.0152, 0.334],
    [0.0138, 0.37],
    [0.013, L - 0.04],
    [0.013, L],
    [0.0, L],
  ];
  const geo = new THREE.LatheGeometry(
    prof.map(([r, y]) => V2(r, y)),
    24,
    Math.PI,
    Math.PI * 2
  );
  geo.rotateZ(Math.PI / 2); // y → -x
  return geo;
}

/** Sound block: a low turned disc with a rounded edge. */
export function blockGeometry(): THREE.LatheGeometry {
  const R = BLOCK.r;
  const H = BLOCK.h;
  const pts = [V2(0, 0), V2(R - 0.012, 0), V2(R - 0.003, 0.003), V2(R, 0.011), V2(R, H - 0.014), V2(R - 0.004, H - 0.005), V2(R - 0.014, H), V2(R - 0.03, H), V2(R - 0.034, H - 0.002), V2(R - 0.038, H), V2(0, H)];
  return new THREE.LatheGeometry(pts, 48, Math.PI, Math.PI * 2);
}

/** Shield outline (width 0.2, height 0.26) centred on its own origin. */
export function shieldShape(scale = 1): THREE.Shape {
  const w = 0.1 * scale;
  const top = 0.13 * scale;
  const s = new THREE.Shape();
  s.moveTo(-w, top);
  s.lineTo(w, top);
  s.lineTo(w, 0.0);
  s.bezierCurveTo(w, -0.07 * scale, 0.05 * scale, -0.105 * scale, 0, -0.13 * scale);
  s.bezierCurveTo(-0.05 * scale, -0.105 * scale, -w, -0.07 * scale, -w, 0.0);
  s.lineTo(-w, top);
  return s;
}

export function badgeGeometry(scale = 1, depth = 0.03): THREE.ExtrudeGeometry {
  const g = new THREE.ExtrudeGeometry(shieldShape(scale), {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.006,
    bevelSegments: 3,
    curveSegments: 16,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Curtain: wide plane with folds (two summed sines pushed into z). */
export function curtainGeometry(): THREE.PlaneGeometry {
  const g = new THREE.PlaneGeometry(8, 3.4, 120, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    p.setZ(i, 0.06 * Math.sin(x * 7.3) + 0.035 * Math.sin(x * 15.1 + 1.3));
  }
  g.computeVertexNormals();
  return g;
}

/* ------------------------------------------------------------------------------------------
   Canvas textures
   ------------------------------------------------------------------------------------------ */

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Brushed-brass roughness streaks (256px): mid grey with fine horizontal streaks. */
export function brassRoughnessTexture(): THREE.CanvasTexture {
  const c = canvas(256, 256);
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgb(128,128,128)';
  g.fillRect(0, 0, 256, 256);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i++) {
    const y = rnd() * 256;
    const v = 100 + rnd() * 70;
    g.fillStyle = `rgba(${v},${v},${v},0.35)`;
    g.fillRect(rnd() * 256 - 64, y, 40 + rnd() * 180, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Soft round dot for the dust points. */
export function dotTexture(): THREE.CanvasTexture {
  const c = canvas(64, 64);
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'> & { logo_url?: string | null };

const badgeImages = new Map<string, HTMLImageElement>();

/**
 * The club badge as a drawable image, or null (no badge, failed, or not loaded yet: then `onReady`
 * fires once it has loaded). Cross-origin badges are requested with CORS: a canvas painted with
 * an image without CORS headers could not be uploaded to WebGL, so such a badge stays a monogram
 * on the 3D paddle (the 2D crests still show it).
 */
function badgeImage(team: TeamLike, onReady?: () => void): { img: HTMLImageElement; light: boolean } | null {
  const b = resolveBadge(team);
  if (b.kind !== 'logo' || typeof Image === 'undefined') return null;
  let img = badgeImages.get(b.src);
  if (!img) {
    img = new Image();
    if (/^https?:/i.test(b.src) && !b.src.startsWith(location.origin)) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.src = b.src;
    badgeImages.set(b.src, img);
  }
  if (img.complete && img.naturalWidth > 0) return { img, light: b.tone === 'light' };
  if (onReady && !img.complete) img.addEventListener('load', onReady, { once: true });
  return null;
}

/**
 * Badge face (256px): team primary above a diagonal, secondary below, monogram in readable ink.
 * The only texture in the scene with letters.
 */
export function drawBadge(c: HTMLCanvasElement, team: TeamLike | null) {
  const g = c.getContext('2d')!;
  const S = c.width;
  g.clearRect(0, 0, S, S);
  g.fillStyle = HM_BG;
  g.fillRect(0, 0, S, S);
  if (!team) return;
  const primary = fillOf(team);
  const secondary = team.secondary_color || primary;
  g.fillStyle = secondary;
  g.fillRect(0, 0, S, S);
  g.fillStyle = primary;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(S, 0);
  g.lineTo(S, S * 0.56);
  g.lineTo(0, S * 0.72);
  g.closePath();
  g.fill();
  const mono = monogram(team.name);
  g.fillStyle = inkOn(primary);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `800 ${mono.length > 1 ? 104 : 120}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  g.fillText(mono, S / 2, S * 0.4);
}

/** Bid paddle handle: turned wood along +y from the grip (y = 0) to the head (y = 0.21). */
export function paddleHandleGeometry(): THREE.LatheGeometry {
  const prof: [number, number][] = [
    [0.0, 0.0],
    [0.014, 0.0],
    [0.018, 0.008],
    [0.017, 0.02],
    [0.012, 0.035],
    [0.0115, 0.09],
    [0.0145, 0.1],
    [0.0115, 0.11],
    [0.012, 0.18],
    [0.016, 0.195],
    [0.016, 0.215],
    [0.0, 0.215],
  ];
  return new THREE.LatheGeometry(
    prof.map(([r, y]) => V2(r, y)),
    20,
    Math.PI,
    Math.PI * 2
  );
}

/**
 * Bid paddle face (256px): the club crest printed on the round head: team primary disc with a
 * secondary ring and the monogram in readable ink. Blank (ivory) when no club.
 */
export function drawPaddleFace(c: HTMLCanvasElement, team: TeamLike | null, onBadgeReady?: () => void) {
  const g = c.getContext('2d')!;
  const S = c.width;
  g.clearRect(0, 0, S, S);
  if (!team) {
    g.fillStyle = '#E9E1CF';
    g.fillRect(0, 0, S, S);
    return;
  }
  const primary = fillOf(team);
  const secondary = team.secondary_color || primary;
  const badge = badgeImage(team, onBadgeReady);
  if (badge) {
    // Club badge printed on an ivory (or walnut, for white artwork) disc in a team-colour rim.
    g.fillStyle = primary;
    g.fillRect(0, 0, S, S);
    g.fillStyle = badge.light ? '#1B1410' : '#F5EFE2';
    g.beginPath();
    g.arc(S / 2, S / 2, S * 0.4, 0, Math.PI * 2);
    g.fill();
    const box = S * 0.54;
    const { naturalWidth: w, naturalHeight: h } = badge.img;
    const k = Math.min(box / w, box / h);
    try {
      g.drawImage(badge.img, (S - w * k) / 2, (S - h * k) / 2, w * k, h * k);
    } catch {
      /* undecodable: plate only */
    }
    return;
  }
  g.fillStyle = secondary;
  g.fillRect(0, 0, S, S);
  g.fillStyle = primary;
  g.beginPath();
  g.arc(S / 2, S / 2, S * 0.43, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = 'rgba(245,239,226,0.9)';
  g.lineWidth = S * 0.018;
  g.beginPath();
  g.arc(S / 2, S / 2, S * 0.43, 0, Math.PI * 2);
  g.stroke();
  const mono = monogram(team.name);
  g.fillStyle = inkOn(primary);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `800 ${mono.length > 1 ? 112 : 132}px "Barlow Condensed", "Arial Narrow", sans-serif`;
  g.fillText(mono, S / 2, S * 0.53);
}

/* ------------------------------------------------------------------------------------------
   Football: one sphere; the 32 panels are classified per fragment from the object-space
   normal (12 pentagon centres = icosahedron vertices, 20 hexagon centres = face centres),
   with dark seams where two panels meet. Crisp at any size, ~2k triangles.
   ------------------------------------------------------------------------------------------ */

export function footballCentres(): { penta: THREE.Vector3[]; hexa: THREE.Vector3[] } {
  const ico = new THREE.IcosahedronGeometry(1, 0);
  const pos = ico.attributes.position as THREE.BufferAttribute;
  const verts: THREE.Vector3[] = [];
  const hexa: THREE.Vector3[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(pos, i);
    const b = new THREE.Vector3().fromBufferAttribute(pos, i + 1);
    const c = new THREE.Vector3().fromBufferAttribute(pos, i + 2);
    hexa.push(a.clone().add(b).add(c).normalize());
    for (const v of [a, b, c]) if (!verts.some(u => u.distanceToSquared(v) < 1e-6)) verts.push(v.clone().normalize());
  }
  ico.dispose();
  return { penta: verts, hexa };
}

export function footballMaterial(): THREE.MeshStandardMaterial {
  const { penta, hexa } = footballCentres();
  const m = new THREE.MeshStandardMaterial({ color: 0xf2ede0, roughness: 0.55, metalness: 0 });
  m.onBeforeCompile = shader => {
    shader.uniforms.uPenta = { value: penta };
    shader.uniforms.uHexa = { value: hexa };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObjN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjN = normalize(position);');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vObjN;
uniform vec3 uPenta[12];
uniform vec3 uHexa[20];`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec3 n = normalize(vObjN);
  float best = -2.0; float second = -2.0; float isP = 0.0;
  for (int i = 0; i < 12; i++) { float d = dot(n, uPenta[i]); if (d > best) { second = best; best = d; isP = 1.0; } else if (d > second) { second = d; } }
  for (int i = 0; i < 20; i++) { float d = dot(n, uHexa[i]); if (d > best) { second = best; best = d; isP = 0.0; } else if (d > second) { second = d; } }
  float seam = 1.0 - smoothstep(0.004, 0.012, best - second);
  vec3 panel = mix(diffuseColor.rgb, vec3(0.035, 0.035, 0.04), isP);
  diffuseColor.rgb = mix(panel, vec3(0.02, 0.02, 0.022), seam * 0.9);
}`
      );
  };
  return m;
}
