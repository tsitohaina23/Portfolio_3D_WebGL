import { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { ContactShadows, Environment, Lightformer, OrbitControls } from '@react-three/drei'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import * as THREE from 'three'
import { REDUCED_MOTION } from '../lib/quality.js'

/*
  UV unwrapping and PBR texturing, shown the way texture artists present a breakdown:
  final render | wireframe | UV checker | texel-density heat map | each texture map, plus the UV layout.

  The object (a small speaker, real scale in metres) is unwrapped into ONE atlas:
  - every island has the same texel density (S uv per metre → S·N pixels per metre),
  - seams on edges seen least, padding between islands against mipmap bleeding,
  - the two identical knobs share (overlap) the same islands,
  - one material, one texture set: colour, normal (computed from a height field) and ORM
    (R occlusion, G roughness, B metalness, packed like glTF).
  Everything is generated at runtime: nothing is downloaded.
*/

const W = 0.3, H = 0.18, D = 0.12          // body, metres
const KR = 0.018, KH = 0.022                // knobs
const KNOBS = [[-0.085, 0.03], [0.085, 0.03]] // x, z on the top face
const STRAP = { x: 0.125, z: -0.03, rise: 0.07, w: 0.025, th: 0.003 }
const S = 1.5                                // uv units per metre (same for every island)

export const MODES = ['wire', 'checker', 'density', 'albedo', 'normal', 'rough', 'ao', 'metal']

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x)
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t) }
const mix = (a, b, t) => a + (b - a) * t

/* ---------- noise ---------- */
function hash2(x, y) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf)
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

/* ---------- materials, painted in real units (metres on the surface) ---------- */
function wood(seed) {
  return (x, y, o) => {
    x += seed * 0.37; y += seed * 0.11
    const n = vnoise(x * 9, y * 70)
    const ring = 0.5 + 0.5 * Math.sin(y * 260 + n * 7)
    const fine = vnoise(x * 60, y * 900)
    const t = ring * 0.65 + fine * 0.35
    o.r = mix(176, 104, t); o.g = mix(122, 64, t); o.b = mix(78, 38, t)
    o.h = ring * 0.12 + fine * 0.3 // varnished wood: open pores, soft growth rings
    o.rough = 0.5 + 0.25 * fine; o.metal = 0
  }
}

function front(threads) {
  const w = wood(3), b = 0.016
  return (x, y, o) => {
    const e = Math.min(x - b, W - b - x, y - b, H - b - y)
    if (e < 0) { w(x, y, o); o.h += 0.25; return }
    // woven fabric: two thread directions, slight irregularity
    const hx = Math.abs(Math.sin(x * threads * Math.PI)), hy = Math.abs(Math.sin(y * threads * Math.PI))
    const n = vnoise(x * 300, y * 300)
    const h = Math.max(hx, hy) * 0.8 + n * 0.2
    const shade = 0.72 + 0.38 * h
    o.r = 44 * shade; o.g = 48 * shade; o.b = 57 * shade
    o.h = h * 0.25 // fabric sits lower than the frame: the step shows up in the normal map
    o.rough = 0.93; o.metal = 0
  }
}

function knurl(x, y, o) {
  const k = Math.abs(((x / (2 * Math.PI * KR)) * 72) % 1 - 0.5) * 2
  const edge = smooth(0, 0.0018, Math.min(y, KH - y))
  const n = vnoise(x * 4000, y * 400)
  o.h = k * edge * 0.9
  const s = (0.78 + 0.22 * k) * mix(0.8, 1, edge)
  o.r = 198 * s; o.g = 201 * s; o.b = 207 * s
  o.rough = 0.28 + 0.12 * n; o.metal = 1
}

function cap(x, y, o) {
  const cx = x - KR, cy = y - KR, r = Math.min(Math.hypot(cx, cy), KR)
  const rings = 0.5 + 0.5 * Math.sin(r * 2 * Math.PI * 900)
  const bevel = smooth(KR, KR * 0.86, r)
  o.h = (0.6 + 0.12 * rings + 0.08 * vnoise(r * 4000, 0)) * bevel
  const s = 0.82 + 0.12 * rings
  o.r = 205 * s; o.g = 208 * s; o.b = 214 * s
  o.rough = 0.2 + 0.06 * rings; o.metal = 1
  // painted indicator line
  if (cx > KR * 0.25 && cx < KR * 0.8 && Math.abs(cy) < 0.0009) {
    o.r = 236; o.g = 234; o.b = 226; o.metal = 0; o.rough = 0.45; o.h -= 0.08
  }
}

function leather(x, y, o) {
  const g = vnoise(x * 700, y * 700) * 0.6 + vnoise(x * 2200, y * 2200) * 0.4
  const s = 0.82 + 0.3 * g
  o.r = 96 * s; o.g = 56 * s; o.b = 34 * s
  o.h = g * 0.5; o.rough = 0.5 + 0.25 * (1 - g); o.metal = 0
  const e = Math.min(y, STRAP.w - y)
  if (e < 0.001) { o.r = 52; o.g = 30; o.b = 20; o.rough = 0.38 } // dyed, burnished edge
  // saddle stitching 3.5 mm from each edge
  if (Math.abs(e - 0.0035) < 0.0005) {
    const on = (x / 0.004) % 1 < 0.62
    if (on) { o.r = 214; o.g = 196; o.b = 160; o.h = 0.95; o.rough = 0.7 } else { o.h = 0.15; o.r *= 0.7; o.g *= 0.7; o.b *= 0.7 }
  }
}

/* ---------- geometry ---------- */
function strapCurve(t) {
  return new THREE.Vector3(THREE.MathUtils.lerp(-STRAP.x, STRAP.x, t), H / 2 - 0.002 + STRAP.rise * Math.sin(Math.PI * t), STRAP.z)
}
function strapLength(n = 64) {
  let L = 0, prev = strapCurve(0)
  for (let i = 1; i <= n; i++) { const p = strapCurve(i / n); L += p.distanceTo(prev); prev = p }
  return L
}

function layout(strapLen) {
  const r = (u0, v0, w, h) => [u0, v0, u0 + w, v0 + h]
  return {
    right: r(0.02, 0.22, D * S, H * S),
    left: r(0.22, 0.22, D * S, H * S),
    top: r(0.02, 0.51, W * S, D * S),
    bottom: r(0.49, 0.51, W * S, D * S),
    front: r(0.02, 0.71, W * S, H * S),
    back: r(0.49, 0.71, W * S, H * S),
    knobSide: r(0.42, 0.457, 2 * Math.PI * KR * S, KH * S),
    knobCap: r(0.61, 0.436, 2 * KR * S, 2 * KR * S),
    strap: r(0.42, 0.38, strapLen * S, STRAP.w * S),
  }
}

function remapGroup(geo, groupIndex, rect) {
  const g = geo.groups[groupIndex], idx = geo.index ? geo.index.array : null, uv = geo.attributes.uv
  const seen = new Set()
  for (let i = g.start; i < g.start + g.count; i++) {
    const v = idx ? idx[i] : i // indexed or not
    if (seen.has(v)) continue
    seen.add(v)
    uv.setXY(v, rect[0] + uv.getX(v) * (rect[2] - rect[0]), rect[1] + uv.getY(v) * (rect[3] - rect[1]))
  }
}

// least-squares affine map from two position axes to uv, on the flat part of a face
function faceAffine(geo, groupIndex, a, b, n) {
  const g = geo.groups[groupIndex], idx = geo.index ? geo.index.array : null, pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], ru = [0, 0, 0], rv = [0, 0, 0]
  const seen = new Set()
  for (let i = g.start; i < g.start + g.count; i++) {
    const v = idx ? idx[i] : i
    if (seen.has(v) || Math.abs(nor.getComponent(v, n)) < 0.999) continue
    seen.add(v)
    const row = [pos.getComponent(v, a), pos.getComponent(v, b), 1]
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) m[r][c] += row[r] * row[c]
      ru[r] += row[r] * uv.getX(v); rv[r] += row[r] * uv.getY(v)
    }
  }
  const det = (M) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0])
  const solve = (rhs) => { const d = det(m); return [0, 1, 2].map((k) => det(m.map((row, r) => row.map((x, c) => (c === k ? rhs[r] : x)))) / d) }
  return { pu: solve(ru), pv: solve(rv) }
}

// strap: a thin leather band swept along an arc; top and bottom share the island, edges use its border
function strapGeometry(rect, segs = 56) {
  const pos = [], nor = [], uvs = []
  const pts = [], lens = [0]
  for (let i = 0; i <= segs; i++) pts.push(strapCurve(i / segs))
  for (let i = 1; i <= segs; i++) lens.push(lens[i - 1] + pts[i].distanceTo(pts[i - 1]))
  const L = lens[segs], B = new THREE.Vector3(0, 0, 1)
  const frame = pts.map((p, i) => {
    const T = pts[Math.min(i + 1, segs)].clone().sub(pts[Math.max(i - 1, 0)]).normalize()
    return new THREE.Vector3().crossVectors(B, T).normalize()
  })
  const U = (i) => rect[0] + (lens[i] / L) * (rect[2] - rect[0])
  const V = (t) => rect[1] + t * (rect[3] - rect[1])
  const band = STRAP.th / STRAP.w
  // each side: [offset(i, s) -> position, normal(i), v(s)], s ∈ {0, 1}
  const sides = [
    [(i, s) => pts[i].clone().addScaledVector(frame[i], STRAP.th / 2).addScaledVector(B, (s - 0.5) * STRAP.w), (i) => frame[i], (s) => s, false],
    [(i, s) => pts[i].clone().addScaledVector(frame[i], -STRAP.th / 2).addScaledVector(B, (s - 0.5) * STRAP.w), (i) => frame[i].clone().negate(), (s) => s, true],
    [(i, s) => pts[i].clone().addScaledVector(B, STRAP.w / 2).addScaledVector(frame[i], (s - 0.5) * STRAP.th), () => B, (s) => 1 - band + s * band, true],
    [(i, s) => pts[i].clone().addScaledVector(B, -STRAP.w / 2).addScaledVector(frame[i], (s - 0.5) * STRAP.th), () => B.clone().negate(), (s) => s * band, false],
  ]
  for (const [P, N, vs, flip] of sides) {
    for (let i = 0; i < segs; i++) {
      const q = [[i, 0], [i + 1, 0], [i + 1, 1], [i, 1]]
      const tri = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]
      for (const k of tri) {
        const [ii, s] = q[k]
        const p = P(ii, s), n = N(ii)
        pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); uvs.push(U(ii), V(vs(s)))
      }
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  return geo
}

/* ---------- texture painting ---------- */
function paintAtlas(N, islands, decals) {
  const albedo = new Uint8ClampedArray(N * N * 4)
  const height = new Float32Array(N * N)
  const rough = new Float32Array(N * N).fill(1)
  const metal = new Float32Array(N * N)
  for (let i = 0; i < N * N; i++) { albedo[i * 4] = 24; albedo[i * 4 + 1] = 26; albedo[i * 4 + 2] = 30; albedo[i * 4 + 3] = 255 }
  const o = { r: 0, g: 0, b: 0, h: 0, rough: 1, metal: 0 }
  const pad = 4 // edge padding (dilation): mip levels never sample the empty background
  for (const isl of islands) {
    const [u0, v0, u1, v1] = isl.rect, [mw, mh] = isl.size
    const x0 = Math.max(0, Math.floor(u0 * N) - pad), x1 = Math.min(N - 1, Math.ceil(u1 * N) + pad)
    const y0 = Math.max(0, Math.floor((1 - v1) * N) - pad), y1 = Math.min(N - 1, Math.ceil((1 - v0) * N) + pad)
    for (let py = y0; py <= y1; py++) {
      const lv = clamp01((1 - (py + 0.5) / N - v0) / (v1 - v0))
      for (let px = x0; px <= x1; px++) {
        const lu = clamp01(((px + 0.5) / N - u0) / (u1 - u0))
        isl.paint(lu * mw, lv * mh, o)
        const i = py * N + px
        albedo[i * 4] = o.r; albedo[i * 4 + 1] = o.g; albedo[i * 4 + 2] = o.b
        height[i] = o.h; rough[i] = o.rough; metal[i] = o.metal
      }
    }
  }

  // decals drawn with Canvas 2D: R = metal badge (0.5 = engraved text), G = paint, B = occlusion
  const dec = document.createElement('canvas')
  dec.width = dec.height = N
  const ctx = dec.getContext('2d')
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, N, N)
  decals(ctx)
  const d = ctx.getImageData(0, 0, N, N).data
  const ao = new Float32Array(N * N)
  for (let i = 0; i < N * N; i++) {
    const plate = d[i * 4] / 255, paint = d[i * 4 + 1] / 255, occ = d[i * 4 + 2] / 255
    let r = albedo[i * 4], g = albedo[i * 4 + 1], b = albedo[i * 4 + 2]
    if (plate > 0) {
      const pf = Math.min(1, plate * 2)
      const tf = plate > 0.3 ? 1 - Math.min(1, Math.abs(plate - 0.5) * 4) : 0
      r = mix(r, 210, pf); g = mix(g, 213, pf); b = mix(b, 219, pf)
      r = mix(r, 38, tf); g = mix(g, 40, tf); b = mix(b, 46, tf)
      height[i] += 0.55 * pf - 0.35 * tf
      rough[i] = mix(mix(rough[i], 0.24, pf), 0.6, tf)
      metal[i] = mix(mix(metal[i], 1, pf), 0, tf)
    }
    if (paint > 0) {
      r = mix(r, 232, paint); g = mix(g, 222, paint); b = mix(b, 198, paint)
      height[i] += 0.12 * paint; rough[i] = mix(rough[i], 0.45, paint); metal[i] = mix(metal[i], 0, paint)
    }
    albedo[i * 4] = r; albedo[i * 4 + 1] = g; albedo[i * 4 + 2] = b
    ao[i] = 1 - 0.75 * occ
  }

  // normal map from the height field (central differences), tangent space, green = +v
  const normal = new Uint8ClampedArray(N * N * 4), orm = new Uint8ClampedArray(N * N * 4)
  const k = 2.6 * (N / 1024)
  for (let y = 0; y < N; y++) {
    const ym = Math.max(y - 1, 0) * N, yp = Math.min(y + 1, N - 1) * N
    for (let x = 0; x < N; x++) {
      const i = y * N + x
      let nx = (height[y * N + Math.max(x - 1, 0)] - height[y * N + Math.min(x + 1, N - 1)]) * k
      let ny = (height[yp + x] - height[ym + x]) * k
      const l = Math.hypot(nx, ny, 1)
      normal[i * 4] = (nx / l * 0.5 + 0.5) * 255
      normal[i * 4 + 1] = (ny / l * 0.5 + 0.5) * 255
      normal[i * 4 + 2] = (1 / l * 0.5 + 0.5) * 255
      normal[i * 4 + 3] = 255
      orm[i * 4] = ao[i] * 255; orm[i * 4 + 1] = rough[i] * 255; orm[i * 4 + 2] = metal[i] * 255; orm[i * 4 + 3] = 255
    }
  }
  const toCanvas = (data) => {
    const c = document.createElement('canvas')
    c.width = c.height = N
    c.getContext('2d').putImageData(new ImageData(data, N, N), 0, 0)
    return c
  }
  return { albedo: toCanvas(albedo), normal: toCanvas(normal), orm: toCanvas(orm) }
}

function checkerCanvas(N) {
  const c = document.createElement('canvas')
  c.width = c.height = N
  const g = c.getContext('2d')
  const n = 8, s = N / n
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      g.fillStyle = `hsl(${(x * 45 + y * 20) % 360} 55% ${(x + y) % 2 ? 42 : 58}%)`
      g.fillRect(x * s, y * s, s, s)
      g.fillStyle = 'rgba(255,255,255,0.18)'
      for (let k = 0; k < 4; k++) for (let j = 0; j < 4; j++) if ((k + j) % 2) g.fillRect(x * s + (k * s) / 4, y * s + (j * s) / 4, s / 4, s / 4)
      g.fillStyle = '#fff'
      g.font = `700 ${Math.round(s * 0.32)}px Inter, Arial, sans-serif`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(`${'ABCDEFGH'[x]}${n - y}`, x * s + s / 2, y * s + s / 2)
    }
  }
  return c
}

/* ---------- build everything once ---------- */
export function buildAsset(N) {
  const L = strapLength()
  const R = layout(L)

  const body = new RoundedBoxGeometry(W, H, D, 3, 0.01)
  ;['right', 'left', 'top', 'bottom', 'front', 'back'].forEach((k, i) => remapGroup(body, i, R[k]))
  const knob = new THREE.CylinderGeometry(KR, KR, KH, 48, 1)
  remapGroup(knob, 0, R.knobSide)
  remapGroup(knob, 1, R.knobCap)
  remapGroup(knob, 2, R.knobCap)
  const top = faceAffine(body, 2, 0, 2, 1)
  const frontA = faceAffine(body, 4, 0, 1, 2)

  // canvas transform: draw in millimetres around (a0, b0) on a face; flipB for faces seen from above
  const onFace = (ctx, aff, a0, b0, flipB) => {
    const { pu, pv } = aff, sb = flipB ? 1 : -1
    ctx.setTransform(N * pu[0] / 1000, -N * pv[0] / 1000, sb * N * pu[1] / 1000, -sb * N * pv[1] / 1000,
      N * (pu[0] * a0 + pu[1] * b0 + pu[2]), N * (1 - (pv[0] * a0 + pv[1] * b0 + pv[2])))
  }
  const decals = (ctx) => {
    // metal badge with engraved name on the frame of the front
    onFace(ctx, frontA, 0, -0.058, false) // body geometry is centred: y = -58 mm is low on the fabric
    ctx.fillStyle = 'rgb(255,0,0)'
    ctx.beginPath(); ctx.roundRect(-22, -5.5, 44, 11, 2); ctx.fill()
    ctx.fillStyle = 'rgb(128,0,0)'
    ctx.font = '700 6.5px Inter, Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillText('STR · 3D', 0, 0.3)
    ctx.globalCompositeOperation = 'lighter'
    // printed scales and labels around the knobs, contact occlusion under knobs and strap ends
    KNOBS.forEach(([x, z], k) => {
      onFace(ctx, top, x, z, true)
      ctx.strokeStyle = 'rgb(0,255,0)'; ctx.lineWidth = 0.9
      for (let t = 0; t <= 10; t++) {
        const a = THREE.MathUtils.degToRad(-135 + t * 27), r1 = KR * 1000 + 4, r2 = KR * 1000 + (t % 5 === 0 ? 9 : 7.5)
        ctx.beginPath(); ctx.moveTo(Math.sin(a) * r1, -Math.cos(a) * r1); ctx.lineTo(Math.sin(a) * r2, -Math.cos(a) * r2); ctx.stroke()
      }
      ctx.fillStyle = 'rgb(0,255,0)'; ctx.font = '700 4.2px Inter, Arial, sans-serif'; ctx.textAlign = 'center'
      ctx.fillText(k ? 'VOL' : 'TONE', 0, KR * 1000 + 15)
      const gr = ctx.createRadialGradient(0, 0, KR * 1000, 0, 0, KR * 1000 + 12)
      gr.addColorStop(0, 'rgba(0,0,255,0.6)'); gr.addColorStop(1, 'rgba(0,0,255,0)')
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, KR * 1000 + 12, 0, 7); ctx.fill()
    })
    ;[-1, 1].forEach((sx) => {
      onFace(ctx, top, sx * STRAP.x, STRAP.z, true)
      const gr = ctx.createRadialGradient(0, 0, 3, 0, 0, 20)
      gr.addColorStop(0, 'rgba(0,0,255,0.7)'); gr.addColorStop(1, 'rgba(0,0,255,0)')
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, 20, 0, 7); ctx.fill()
    })
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalCompositeOperation = 'source-over'
  }

  const islands = [
    { rect: R.right, size: [D, H], paint: wood(1) },
    { rect: R.left, size: [D, H], paint: wood(2) },
    { rect: R.top, size: [W, D], paint: wood(4) },
    { rect: R.bottom, size: [W, D], paint: wood(5) },
    { rect: R.front, size: [W, H], paint: front(N >= 1024 ? 420 : 260) },
    { rect: R.back, size: [W, H], paint: wood(6) },
    { rect: R.knobSide, size: [2 * Math.PI * KR, KH], paint: knurl },
    { rect: R.knobCap, size: [2 * KR, 2 * KR], paint: cap },
    { rect: R.strap, size: [L, STRAP.w], paint: leather },
  ]
  const maps = paintAtlas(N, islands, decals)

  const parts = [
    { geo: body.index ? body.toNonIndexed() : body, position: [0, H / 2, 0], unique: true },
    ...KNOBS.map(([x, z], i) => ({ geo: knob.toNonIndexed(), position: [x, H + KH / 2, z], unique: i === 0 })),
    { geo: strapGeometry(R.strap), position: [0, H / 2, 0], unique: true },
  ]
  knob.dispose()

  // texel density per triangle → heat-map colours and statistics
  const target = S * N
  let tris = 0, inRange = 0, area = 0, uvArea = 0
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3()
  const ok = new THREE.Color('#22c55e'), hi = new THREE.Color('#3b82f6'), lo = new THREE.Color('#ef4444'), col = new THREE.Color()
  for (const p of parts) {
    const pos = p.geo.attributes.position, uv = p.geo.attributes.uv
    const colors = new Float32Array(pos.count * 3)
    for (let i = 0; i < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2)
      const wA = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2
      const u0 = uv.getX(i), v0 = uv.getY(i)
      const uA = Math.abs((uv.getX(i + 1) - u0) * (uv.getY(i + 2) - v0) - (uv.getX(i + 2) - u0) * (uv.getY(i + 1) - v0)) / 2
      const ratio = wA > 1e-12 ? Math.sqrt(uA / wA) * N / target : 1
      if (Math.abs(ratio - 1) <= 0.1) col.copy(ok)
      else if (ratio > 1) col.copy(ok).lerp(hi, clamp01((ratio - 1.1) / 0.4) * 0.7 + 0.3)
      else col.copy(ok).lerp(lo, clamp01((0.9 - ratio) / 0.4) * 0.7 + 0.3)
      for (let k = 0; k < 3; k++) colors.set([col.r, col.g, col.b], (i + k) * 3)
      tris++
      if (p.unique) { area += wA; uvArea += uA; if (Math.abs(ratio - 1) <= 0.1) inRange += wA }
    }
    p.geo.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  }

  return {
    parts, maps, checker: checkerCanvas(N), N,
    stats: { tris, N, target: Math.round(target), inRange: Math.floor((inRange / area) * 1000) / 10, occupancy: Math.round(uvArea * 1000) / 10 },
  }
}

/* ---------- materials for each view ---------- */
const viewVertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`
const viewFragment = /* glsl */ `
uniform sampler2D uMap;
uniform int uMode;      // 0 colour texture, 1 raw rgb, 2 R, 3 G, 4 B
varying vec2 vUv;
void main() {
  vec4 t = texture2D(uMap, vUv);
  if (uMode == 0) { gl_FragColor = linearToOutputTexel(vec4(t.rgb, 1.0)); return; }
  vec3 c = uMode == 1 ? t.rgb : vec3(uMode == 2 ? t.r : uMode == 3 ? t.g : t.b);
  gl_FragColor = vec4(c, 1.0); // data maps are shown as stored, without colour conversion
}
`

function useMaterials(asset, gl) {
  return useMemo(() => {
    const aniso = Math.min(8, gl.capabilities.getMaxAnisotropy())
    const tex = (canvas, srgb) => {
      const t = new THREE.CanvasTexture(canvas)
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
      t.anisotropy = aniso
      return t
    }
    const albedo = tex(asset.maps.albedo, true), normal = tex(asset.maps.normal, false), orm = tex(asset.maps.orm, false), checker = tex(asset.checker, true)
    const view = (map, mode) => new THREE.ShaderMaterial({ vertexShader: viewVertex, fragmentShader: viewFragment, uniforms: { uMap: { value: map }, uMode: { value: mode } }, side: THREE.DoubleSide })
    const materials = {
      final: new THREE.MeshStandardMaterial({ map: albedo, normalMap: normal, aoMap: orm, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1, side: THREE.DoubleSide }),
      wire: new THREE.MeshStandardMaterial({ color: '#2a2f38', roughness: 0.8, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
      checker: new THREE.MeshBasicMaterial({ map: checker, side: THREE.DoubleSide }),
      density: new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }),
      albedo: view(albedo, 0), normal: view(normal, 1), rough: view(orm, 3), ao: view(orm, 2), metal: view(orm, 4),
    }
    const overlay = new THREE.MeshBasicMaterial({ color: '#7dd3fc', wireframe: true, transparent: true, opacity: 0.75 })
    return { materials, overlay, textures: [albedo, normal, orm, checker] }
  }, [asset, gl])
}

/* ---------- split-screen renderer: left = final, right = selected view ---------- */
function Scene({ asset, mode, splitRef, onHover }) {
  const { gl, scene, camera, size } = useThree()
  const { materials, overlay, textures } = useMaterials(asset, gl)
  const meshes = useRef([])
  const shadows = useRef()

  useEffect(() => () => {
    textures.forEach((t) => t.dispose())
    Object.values(materials).forEach((m) => m.dispose())
    overlay.dispose()
    asset.parts.forEach((p) => p.geo.dispose())
  }, [asset, materials, overlay, textures])

  const set = (m) => meshes.current.forEach((x) => { if (x) x.material = m })

  useFrame(() => {
    const w = Math.round(size.width * splitRef.current), h = size.height
    gl.autoClear = false
    gl.setScissorTest(true)
    gl.setScissor(0, 0, size.width, h)
    gl.clear()
    gl.setScissor(0, 0, w, h)
    set(materials.final)
    gl.render(scene, camera)
    gl.setScissor(w, 0, size.width - w, h)
    set(materials[mode])
    gl.render(scene, camera)
    if (mode === 'wire') {
      if (shadows.current) shadows.current.visible = false
      scene.overrideMaterial = overlay
      gl.render(scene, camera)
      scene.overrideMaterial = null
      if (shadows.current) shadows.current.visible = true
    }
    set(materials.final)
    gl.setScissorTest(false)
    gl.autoClear = true
  }, 1)

  return (
    <>
      <Environment resolution={128} frames={1}>
        <Lightformer form="rect" intensity={3} color="#ffffff" position={[-2, 2, 2]} scale={[2.5, 1.2, 1]} />
        <Lightformer form="rect" intensity={1.4} color="#cfe3ff" position={[2.5, 1, -1]} scale={[2, 2, 1]} />
        <Lightformer form="rect" intensity={0.8} color="#ffd9b0" position={[0, -1, 3]} scale={[3, 0.6, 1]} />
      </Environment>
      <directionalLight position={[0.6, 1.2, 0.8]} intensity={1.1} />
      <group
        onPointerMove={(e) => { e.stopPropagation(); if (e.uv) onHover(e.uv.x, e.uv.y) }}
        onPointerOut={() => onHover(null)}
      >
        {asset.parts.map((p, i) => (
          <mesh key={i} ref={(m) => { meshes.current[i] = m }} geometry={p.geo} position={p.position} material={materials.final} />
        ))}
      </group>
      <group ref={shadows}>
        <ContactShadows position={[0, 0, 0]} scale={0.9} blur={2.4} far={0.25} opacity={0.6} resolution={512} frames={1} />
      </group>
      <OrbitControls target={[0, 0.1, 0]} enablePan={false} minDistance={0.4} maxDistance={1.2} maxPolarAngle={Math.PI * 0.49}
        autoRotate={!REDUCED_MOTION} autoRotateSpeed={0.7} enableDamping />
    </>
  )
}

/* ---------- UV layout: albedo with a dark wireframe overlay, live hover marker ---------- */
function UvPanel({ asset, hoverRef, label }) {
  const ref = useRef()
  const overlay = useMemo(() => {
    const n = 512, c = document.createElement('canvas')
    c.width = c.height = n
    const g = c.getContext('2d')
    g.drawImage(asset.maps.albedo, 0, 0, n, n)
    g.strokeStyle = 'rgba(0,0,0,0.6)'
    g.lineWidth = 0.6
    g.beginPath()
    for (const p of asset.parts) {
      if (!p.unique) continue
      const uv = p.geo.attributes.uv
      for (let i = 0; i < uv.count; i += 3) {
        g.moveTo(uv.getX(i) * n, (1 - uv.getY(i)) * n)
        g.lineTo(uv.getX(i + 1) * n, (1 - uv.getY(i + 1)) * n)
        g.lineTo(uv.getX(i + 2) * n, (1 - uv.getY(i + 2)) * n)
        g.closePath()
      }
    }
    g.stroke()
    return c
  }, [asset])

  useEffect(() => {
    let raf, last = null // null: forces the first draw
    const draw = () => {
      const c = ref.current, h = hoverRef.current
      const key = h ? `${h[0].toFixed(3)},${h[1].toFixed(3)}` : ''
      if (c && key !== last) {
        last = key
        const g = c.getContext('2d'), n = c.width
        g.drawImage(overlay, 0, 0, n, n)
        if (h) {
          const x = h[0] * n, y = (1 - h[1]) * n
          g.strokeStyle = '#f0abfc'; g.lineWidth = 1.5
          g.beginPath(); g.moveTo(x - 10, y); g.lineTo(x + 10, y); g.moveTo(x, y - 10); g.lineTo(x, y + 10); g.stroke()
          g.beginPath(); g.arc(x, y, 5, 0, 7); g.stroke()
        }
      }
      raf = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [overlay, hoverRef])

  return <canvas ref={ref} width={512} height={512} className="uv-canvas" role="img" aria-label={label} />
}

export default function TextureLab({ t, tier, active = true }) {
  const N = tier.name === 'low' ? 512 : 1024
  const asset = useMemo(() => buildAsset(N), [N])
  const [mode, setMode] = useState('wire')
  const [split, setSplit] = useState(0.5)
  const splitRef = useRef(0.5)
  const hoverRef = useRef(null)
  splitRef.current = split
  const fmt = (n) => n.toLocaleString(t.locale)

  return (
    <div className="tex-lab">
      <div className="tex-view">
        <Canvas
          frameloop={active ? 'always' : 'never'}
          dpr={tier.dpr}
          camera={{ position: [0.42, 0.3, 0.62], fov: 32 }}
          gl={{ antialias: true, alpha: true, toneMapping: THREE.ACESFilmicToneMapping }}
          aria-hidden="true"
        >
          <Scene asset={asset} mode={mode} splitRef={splitRef} onHover={(u, v) => { hoverRef.current = u === null ? null : [u, v] }} />
        </Canvas>
        <div className="split-line" style={{ left: `${split * 100}%` }} aria-hidden="true" />
        <span className="split-label left">{t.final}</span>
        <span className="split-label right">{t.channels[mode]}</span>
        <label className="split-range">
          <span className="sr-only">{t.split}</span>
          <input type="range" min="0" max="1" step="0.01" value={split} onChange={(e) => setSplit(+e.target.value)} />
        </label>
      </div>
      <div className="tex-side">
        <div className="seg wrap" role="group" aria-label={t.views}>
          {MODES.map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>{t.channels[m]}</button>
          ))}
        </div>
        {mode === 'density' && <p className="legend">{t.legend}</p>}
        <h4>{t.uvTitle}</h4>
        <UvPanel asset={asset} hoverRef={hoverRef} label={t.uvTitle} />
        <p className="legend">{t.hover}</p>
        <dl className="stats">
          <div><dt>{t.stats.tris}</dt><dd>{fmt(asset.stats.tris)}</dd></div>
          <div><dt>{t.stats.atlas}</dt><dd>{asset.stats.N} × {asset.stats.N}</dd></div>
          <div><dt>{t.stats.density}</dt><dd>{fmt(asset.stats.target)} px/m</dd></div>
          <div><dt>{t.stats.inRange}</dt><dd>{fmt(asset.stats.inRange)} %</dd></div>
          <div><dt>{t.stats.occupancy}</dt><dd>{fmt(asset.stats.occupancy)} %</dd></div>
          <div><dt>{t.stats.download}</dt><dd>0 Ko</dd></div>
        </dl>
      </div>
    </div>
  )
}
