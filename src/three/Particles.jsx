import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import Wake from './Wake.jsx'

// Moins de particules sur téléphone / petit processeur pour rester à 60 images/s.
const LOW_END = typeof window !== 'undefined' && (
  window.matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4 || window.innerWidth < 768)
const COUNT = LOW_END ? 3200 : 6500
const REDUCED = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/* ---------- générateurs de formes (COUNT points chacun) ---------- */
function sphere() {
  const a = new Float32Array(COUNT * 3)
  for (let i = 0; i < COUNT; i++) {
    const y = 1 - (i / (COUNT - 1)) * 2
    const r = Math.sqrt(1 - y * y)
    const t = i * 2.399963
    const d = 2.3 + (Math.random() - 0.5) * 0.12
    a.set([Math.cos(t) * r * d, y * d, Math.sin(t) * r * d], i * 3)
  }
  return a
}

function torusKnot() {
  const a = new Float32Array(COUNT * 3)
  for (let i = 0; i < COUNT; i++) {
    const u = (i / COUNT) * Math.PI * 2 * 3
    const p = 2, q = 3
    const r = 1.35 + 0.55 * Math.cos((q * u) / p)
    const c = new THREE.Vector3(r * Math.cos(u), 0.55 * Math.sin((q * u) / p) * 1.6, r * Math.sin(u))
    const s = 0.28 * Math.sqrt(Math.random())
    const ang = Math.random() * Math.PI * 2
    a.set([c.x + Math.cos(ang) * s, c.y + Math.sin(ang) * s, c.z + Math.cos(ang + 1) * s], i * 3)
  }
  return a
}

function galaxy() {
  const a = new Float32Array(COUNT * 3)
  const arms = 4
  for (let i = 0; i < COUNT; i++) {
    const r = Math.pow(Math.random(), 1.6) * 3.2
    const arm = (i % arms) / arms * Math.PI * 2
    const spin = r * 1.25
    const rand = () => Math.pow(Math.random(), 3) * (Math.random() < 0.5 ? 1 : -1) * 0.45
    a.set([Math.cos(arm + spin) * r + rand(), rand() * 0.6, Math.sin(arm + spin) * r + rand()], i * 3)
  }
  return a
}

// Réseau de neurones : 4 couches de neurones et des particules qui circulent sur les connexions.
function network() {
  const a = new Float32Array(COUNT * 3)
  const layers = [5, 8, 8, 4].map((n, li, arr) =>
    Array.from({ length: n }, (_, k) => new THREE.Vector3((li - (arr.length - 1) / 2) * 1.6, (k - (n - 1) / 2) * 0.55, 0)))
  for (let i = 0; i < COUNT; i++) {
    let p
    if (i % 3 === 0) { // neurones
      const L = layers[i % layers.length]
      const n = L[Math.floor(Math.random() * L.length)]
      const v = new THREE.Vector3().randomDirection().multiplyScalar(0.09 * Math.cbrt(Math.random()))
      p = n.clone().add(v)
    } else { // connexions
      const li = Math.floor(Math.random() * (layers.length - 1))
      const A = layers[li][Math.floor(Math.random() * layers[li].length)]
      const B = layers[li + 1][Math.floor(Math.random() * layers[li + 1].length)]
      p = A.clone().lerp(B, Math.random())
    }
    a.set([p.x, p.y, p.z + (Math.random() - 0.5) * 0.05], i * 3)
  }
  return a
}

// Texte « AI » échantillonné depuis un canvas 2D.
function text(label = 'AI') {
  const c = document.createElement('canvas')
  c.width = 512; c.height = 256
  const g = c.getContext('2d')
  g.fillStyle = '#fff'
  g.font = '800 210px "Space Grotesk", Arial, sans-serif'
  g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(label, 256, 136)
  const data = g.getImageData(0, 0, 512, 256).data
  const pts = []
  for (let y = 0; y < 256; y += 2) for (let x = 0; x < 512; x += 2) if (data[(y * 512 + x) * 4 + 3] > 128) pts.push([x, y])
  const a = new Float32Array(COUNT * 3)
  for (let i = 0; i < COUNT; i++) {
    const [x, y] = pts[Math.floor(Math.random() * pts.length)]
    a.set([(x - 256) / 70 + (Math.random() - 0.5) * 0.03, -(y - 128) / 70, (Math.random() - 0.5) * 0.35], i * 3)
  }
  return a
}

/* ---------- shader : particules rondes, douces, colorées ---------- */
const vertex = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  varying vec3 vColor;
  uniform float uPixel;
  void main() {
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uPixel * (7.0 / -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`
const fragment = /* glsl */ `
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(vColor, a * a);
  }
`

function Particles({ onShape }) {
  const points = useRef()
  const group = useRef()
  const { viewport, gl } = useThree()
  const shapes = useMemo(() => [sphere(), network(), torusKnot(), text('3D'), galaxy()], [])
  const state = useRef({ shape: 0, last: 0 })

  const { pos, vel, colors, sizes, ph } = useMemo(() => {
    const pos = new Float32Array(COUNT * 3)
    for (let i = 0; i < COUNT * 3; i++) pos[i] = (Math.random() - 0.5) * 14 // explosion initiale
    const colors = new Float32Array(COUNT * 3)
    const c1 = new THREE.Color('#5eead4'), c2 = new THREE.Color('#a78bfa'), c3 = new THREE.Color('#f0abfc'), tmp = new THREE.Color()
    for (let i = 0; i < COUNT; i++) {
      const t = Math.random()
      tmp.copy(c1).lerp(t < 0.7 ? c2 : c3, t)
      colors.set([tmp.r, tmp.g, tmp.b], i * 3)
    }
    const sizes = new Float32Array(COUNT).map(() => 0.6 + Math.random() * 1.6)
    const ph = new Float32Array(COUNT * 2)
    for (let i = 0; i < COUNT; i++) { const a = Math.random() * Math.PI * 2; ph[i * 2] = Math.cos(a); ph[i * 2 + 1] = Math.sin(a) }
    return { pos, vel: new Float32Array(COUNT * 3), colors, sizes, ph }
  }, [])

  const uniforms = useMemo(() => ({ uPixel: { value: Math.min(gl.getPixelRatio(), 2) * 3 } }), [gl])
  const mouse = useMemo(() => new THREE.Vector3(), [])

  // clic = forme suivante
  useEffect(() => {
    const next = () => { state.current.shape = (state.current.shape + 1) % shapes.length; state.current.last = performance.now(); onShape?.(state.current.shape) }
    gl.domElement.addEventListener('click', next) // « click » : ne se déclenche pas quand on fait défiler au doigt
    return () => gl.domElement.removeEventListener('click', next)
  }, [gl, shapes, onShape])

  useFrame(({ clock, pointer }, dt) => {
    const t = clock.elapsedTime
    const s = state.current
    if (!REDUCED && performance.now() - s.last > 6500) { // changement automatique
      s.shape = (s.shape + 1) % shapes.length; s.last = performance.now(); onShape?.(s.shape)
    }
    const target = shapes[s.shape]
    const g = group.current
    g.rotation.y = Math.sin(t * 0.25) * 0.45 + pointer.x * 0.25
    g.rotation.x = -pointer.y * 0.18 + (s.shape === 4 ? 0.55 : 0)
    g.updateMatrixWorld()

    // position de la souris dans le repère local des particules
    mouse.set((pointer.x * viewport.width) / 2, (pointer.y * viewport.height) / 2, 0)
    g.worldToLocal(mouse)

    const k = Math.min(dt, 0.033) * 60
    const drag = Math.pow(0.9, k) // same damping per second at any frame rate
    const st = Math.sin(t * 1.3), ct = Math.cos(t * 1.3)
    for (let i = 0; i < COUNT; i++) {
      const ix = i * 3
      // frémissement : rotation de la phase propre à chaque particule (2 multiplications au lieu de sin/cos)
      const jx = ph[i * 2] * ct - ph[i * 2 + 1] * st
      const jy = ph[i * 2] * st + ph[i * 2 + 1] * ct
      let x = pos[ix], y = pos[ix + 1], z = pos[ix + 2]
      // ressort vers la forme cible + léger frémissement
      let fx = (target[ix] - x) * 0.012 + jx * 0.0009
      let fy = (target[ix + 1] - y) * 0.012 + jy * 0.0009
      let fz = (target[ix + 2] - z) * 0.012
      // répulsion de la souris
      const dx = x - mouse.x, dy = y - mouse.y, dz = z - mouse.z
      const d2 = dx * dx + dy * dy + dz * dz
      if (d2 < 1.4) {
        const f = (1.4 - d2) * 0.045
        const inv = 1 / Math.sqrt(d2 + 0.0001)
        fx += dx * inv * f; fy += dy * inv * f; fz += dz * inv * f
      }
      vel[ix] = (vel[ix] + fx * k) * drag
      vel[ix + 1] = (vel[ix + 1] + fy * k) * drag
      vel[ix + 2] = (vel[ix + 2] + fz * k) * drag
      pos[ix] = x + vel[ix] * k
      pos[ix + 1] = y + vel[ix + 1] * k
      pos[ix + 2] = z + vel[ix + 2] * k
    }
    points.current.geometry.attributes.position.needsUpdate = true
  })

  const wide = viewport.aspect > 1.15
  return (
    <group scale={wide ? 0.95 : 0.7}>
      <group ref={group}>
        <points ref={points} frustumCulled={false}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[pos, 3]} usage={THREE.DynamicDrawUsage} />
            <bufferAttribute attach="attributes-aColor" args={[colors, 3]} />
            <bufferAttribute attach="attributes-aSize" args={[sizes, 1]} />
          </bufferGeometry>
          <shaderMaterial vertexShader={vertex} fragmentShader={fragment} uniforms={uniforms}
            transparent depthWrite={false} blending={THREE.AdditiveBlending} />
        </points>
      </group>
    </group>
  )
}

export default function Particles3D({ onShape, active = true }) {
  return (
    <Canvas frameloop={active ? 'always' : 'never'} aria-hidden="true" camera={{ position: [0, 0, 7.5], fov: 50 }}
      dpr={LOW_END ? 1 : [1, 1.5]} gl={{ antialias: false, alpha: true, powerPreference: 'high-performance' }}>
      <Wake active={active} />
      <Particles onShape={onShape} />
    </Canvas>
  )
}
