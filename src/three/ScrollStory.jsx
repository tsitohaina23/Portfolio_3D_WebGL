import { useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Environment, Lightformer, PerformanceMonitor, RoundedBox } from '@react-three/drei'
import { ParametricGeometry } from 'three/examples/jsm/geometries/ParametricGeometry.js'
import * as THREE from 'three'
import Wake from './Wake.jsx'
import { REDUCED_MOTION } from '../lib/quality.js'

/*
  Scroll-driven sequence in one canvas. The page scroll gives a progress value 0 → 1 (progressRef),
  smoothed here with a critically damped follow; with reduced motion the scene jumps straight to the state.
    0.00 – 0.45  a device moves forward from behind a smoked-glass panel and grows
    0.45 – 0.62  a Möbius ribbon appears, a light beam enters it         (phase 1)
    0.62 – 0.80  the beam runs the whole loop and its trail fills it      (phase 2)
    0.80 – 1.00  the ribbon glows as a whole                              (phase 3)
  Everything is procedural: no texture or model download, so the scene costs only its JavaScript.
*/

const clamp01 = (x) => Math.min(1, Math.max(0, x))
const span = (p, a, b) => clamp01((p - a) / (b - a))
const ease = (x) => x * x * (3 - 2 * x)
const lerp = THREE.MathUtils.lerp

/* ---------- device screen: procedural interface ---------- */
const screenVertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`
const screenFragment = /* glsl */ `
uniform float uTime;
uniform float uOn;
varying vec2 vUv;
float rbox(vec2 p, vec2 c, vec2 s, float r) {
  vec2 d = abs(p - c) - s + r;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
}
void main() {
  vec2 p = vUv;
  vec3 col = mix(vec3(0.015, 0.03, 0.07), vec3(0.07, 0.04, 0.14), p.y);
  vec2 c = (p - vec2(0.5, 0.72)) * vec2(1.0, 2.15);
  col += vec3(0.2, 0.4, 0.95) * exp(-dot(c, c) * 14.0) * 0.7;
  float ring = abs(length(c) - 0.17);
  col += vec3(0.65, 0.55, 1.0) * smoothstep(0.012, 0.0, ring) * (0.65 + 0.35 * sin(uTime * 2.0));
  for (int i = 0; i < 3; i++) {
    float y = 0.43 - float(i) * 0.12;
    float d = rbox(p, vec2(0.5, y), vec2(0.38, 0.045), 0.02);
    col += vec3(0.55, 0.75, 1.0) * 0.1 * smoothstep(0.004, 0.0, d);
    col += vec3(0.5, 0.7, 1.0) * 0.3 * smoothstep(0.005, 0.0, abs(d));
    float bar = rbox(p, vec2(0.3 + 0.1 * float(i), y), vec2(0.12 + 0.05 * sin(uTime + float(i)), 0.008), 0.008);
    col += vec3(0.95, 0.75, 1.0) * 0.5 * smoothstep(0.003, 0.0, bar);
  }
  gl_FragColor = vec4(col * uOn, 1.0);
  #include <colorspace_fragment>
}
`

/* ---------- Möbius ribbon with a travelling beam ---------- */
const ribbonVertex = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vView;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vNormal = normalize(mat3(modelMatrix) * normal);
  vView = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`
const ribbonFragment = /* glsl */ `
uniform float uTime;
uniform float uHead;
uniform float uTail;
uniform float uFill;
uniform float uGlow;
uniform vec3 uBase;
uniform vec3 uBeam;
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vView;
void main() {
  float cosT = abs(dot(normalize(vNormal), vView));
  float fres = 0.04 + 0.96 * pow(1.0 - cosT, 5.0); // Fresnel term, F0 of a dielectric
  vec3 col = uBase * (0.35 + 1.6 * fres);
  float edge = 1.0 - abs(vUv.y * 2.0 - 1.0);
  float behind = fract(uHead - vUv.x);                 // 0 at the beam head, grows along the trail
  float trail = uTail > 0.001 ? smoothstep(uTail, 0.0, behind) : 0.0;
  float head = exp(-behind * behind * 3600.0) * step(0.001, uTail);
  col += uBeam * trail * trail * 0.55 * (0.35 + 0.65 * edge);
  col += vec3(1.0, 0.85, 1.0) * head * 2.2 * (0.4 + 0.6 * edge);
  col += uBeam * uFill * (0.18 + 0.12 * sin(vUv.x * 40.0 - uTime * 3.0));
  col += uBeam * uGlow * (0.15 + fres * 0.9);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

function mobius(u, v, target) {
  const a = u * Math.PI * 2
  const w = (v - 0.5) * 0.34
  const r = 1 + w * Math.cos(a / 2)
  target.set(r * Math.cos(a), w * Math.sin(a / 2), r * Math.sin(a))
}

/* ---------- web window behind the smoked glass (canvas texture, no image file) ---------- */
function windowTexture() {
  const c = document.createElement('canvas')
  c.width = 1024; c.height = 640
  const g = c.getContext('2d')
  g.fillStyle = '#0b1220'; g.fillRect(0, 0, 1024, 640)
  g.fillStyle = '#16233a'; g.fillRect(0, 0, 1024, 54)
  ;['#f87171', '#fbbf24', '#34d399'].forEach((col, i) => { g.fillStyle = col; g.beginPath(); g.arc(30 + i * 26, 27, 8, 0, 7); g.fill() })
  g.fillStyle = '#22314d'; g.fillRect(140, 16, 560, 22)
  g.fillStyle = '#7dd3fc'; g.fillRect(60, 110, 380, 34)
  g.fillStyle = '#334866'; for (let i = 0; i < 4; i++) g.fillRect(60, 170 + i * 26, 420 - i * 60, 12)
  g.strokeStyle = '#a78bfa'; g.lineWidth = 3
  for (let i = 0; i < 3; i++) { g.strokeRect(60 + i * 310, 340, 280, 230) }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function Scene({ progressRef, tier }) {
  const smooth = useRef(0)
  const viewportShift = useRef(0)
  const size = useThree((s) => s.size)
  viewportShift.current = size.width > 860 ? -0.9 : 0
  const narrow = size.width / size.height < 1 // portrait screens: smaller objects, centred, below the title
  const glass = useRef()
  const web = useRef()
  const phone = useRef()
  const ribbon = useRef()
  const ribbonGeo = useMemo(() => new ParametricGeometry(mobius, tier.name === 'low' ? 160 : 260, 10), [tier.name])
  const webTex = useMemo(windowTexture, [])

  const screenUniforms = useMemo(() => ({ uTime: { value: 0 }, uOn: { value: 0.25 } }), [])
  const ribbonUniforms = useMemo(() => ({
    uTime: { value: 0 }, uHead: { value: 0 }, uTail: { value: 0 }, uFill: { value: 0 }, uGlow: { value: 0 },
    uBase: { value: new THREE.Color('#1c2740') }, uBeam: { value: new THREE.Color('#7dd3fc') },
  }), [])

  const glassMaterial = useMemo(() => (tier.transmission
    ? new THREE.MeshPhysicalMaterial({
      transmission: 1, thickness: 0.5, roughness: 0.38, ior: 1.45, color: '#9aa7b6',
      attenuationColor: '#2f3a48', attenuationDistance: 0.9, clearcoat: 1, clearcoatRoughness: 0.08, transparent: true,
    })
    : new THREE.MeshStandardMaterial({ color: '#6f7d8e', roughness: 0.25, metalness: 0.1, transparent: true, opacity: 0.45 })),
  [tier.transmission])
  const bodyMaterial = useMemo(() => new THREE.MeshPhysicalMaterial({ color: '#12161c', metalness: 0.85, roughness: 0.28, clearcoat: 0.6 }), [])

  useFrame(({ clock, pointer, camera }, dt) => {
    const target = progressRef.current
    smooth.current = REDUCED_MOTION ? target : THREE.MathUtils.damp(smooth.current, target, 5, dt)
    const p = smooth.current
    const time = REDUCED_MOTION ? 2 : clock.elapsedTime

    // phase A: the device comes forward through the glass
    const a = ease(span(p, 0.02, 0.42))
    const out = ease(span(p, 0.42, 0.6))
    const k = narrow ? 0.55 : 1
    const dy = narrow ? -0.35 : 0
    glass.current.scale.setScalar(k)
    glass.current.position.set(lerp(0, -3.2, a) * k, 0.1 + dy, lerp(0, -0.6, a))
    glass.current.rotation.y = lerp(-0.18, 0.7, a)
    glassMaterial.opacity = 1 - a
    glass.current.visible = a < 0.98
    web.current.material.opacity = 0.85 * (1 - a)

    const ph = phone.current
    ph.position.set(lerp(0.15, 0.7, a) * k * k + out * 2.6, lerp(-0.05, 0, a) + out * 0.3 + dy, lerp(-1.7, 1.2, a) - out * 2.2)
    ph.scale.setScalar(lerp(0.62, 1.12, a) * (1 - out * 0.45) * (narrow ? 0.62 : 1))
    ph.rotation.set(0, lerp(0.55, -0.22, a) + Math.sin(time * 0.6) * 0.04, lerp(0.05, 0, a))
    screenUniforms.uOn.value = lerp(0.25, 1, a)
    screenUniforms.uTime.value = time

    // phases 1–3: Möbius ribbon and its beam
    const show = ease(span(p, 0.45, 0.6))
    const p1 = span(p, 0.45, 0.62)
    const p2 = span(p, 0.62, 0.8)
    const p3 = span(p, 0.8, 1.0)
    const r = ribbon.current
    r.visible = show > 0.001
    r.scale.setScalar((narrow ? 0.62 : 1.05) * show)
    r.position.set(viewportShift.current, narrow ? -0.45 : -0.15, 0)
    r.rotation.set(0.45 + Math.sin(time * 0.3) * 0.05, time * 0.12 * (REDUCED_MOTION ? 0 : 1) + p * 2.0, 0.15)
    const u = ribbonUniforms
    u.uTime.value = time
    u.uHead.value = (p1 * 0.5 + p2 * 0.5 + p3 * 0.35 + (p3 > 0 ? time * 0.05 : 0)) % 1
    u.uTail.value = p1 > 0 ? lerp(0.12, 1, ease(p2)) : 0
    u.uFill.value = ease(p3)
    u.uGlow.value = ease(span(p, 0.88, 1.0))

    if (!REDUCED_MOTION) {
      camera.position.x = THREE.MathUtils.damp(camera.position.x, pointer.x * 0.35, 2, dt)
      camera.position.y = THREE.MathUtils.damp(camera.position.y, 0.15 + pointer.y * 0.2, 2, dt)
      camera.lookAt(0, 0, 0)
    }
  })

  return (
    <>
      <group ref={glass}>
        <RoundedBox args={[3.4, 2.1, 0.06]} radius={0.05} smoothness={4} material={glassMaterial} />
        <mesh ref={web} position={[0, 0, -0.08]}>
          <planeGeometry args={[3.2, 1.95]} />
          <meshBasicMaterial map={webTex} transparent opacity={0.85} toneMapped={false} />
        </mesh>
      </group>

      <group ref={phone}>
        <RoundedBox args={[0.8, 1.64, 0.09]} radius={0.1} smoothness={6} material={bodyMaterial} />
        <mesh position={[0, 0, 0.047]}>
          <planeGeometry args={[0.72, 1.55]} />
          <shaderMaterial vertexShader={screenVertex} fragmentShader={screenFragment} uniforms={screenUniforms} toneMapped={false} />
        </mesh>
      </group>

      <mesh ref={ribbon} geometry={ribbonGeo} visible={false}>
        <shaderMaterial vertexShader={ribbonVertex} fragmentShader={ribbonFragment} uniforms={ribbonUniforms} side={THREE.DoubleSide} />
      </mesh>
    </>
  )
}

export default function ScrollStory({ progressRef, tier, active = true, onDecline }) {
  return (
    <Canvas
      frameloop={active ? 'always' : 'never'}
      dpr={tier.dpr}
      camera={{ position: [0, 0.15, 6], fov: 35 }}
      gl={{ antialias: tier.name !== 'low', alpha: true, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping }}
      aria-hidden="true"
    >
      <PerformanceMonitor onDecline={onDecline} flipflops={2} />
      <Wake active={active} />
      {/* environment built from light panels: reflections and refraction without downloading an HDRI */}
      <Environment resolution={tier.name === 'low' ? 64 : 128} frames={1}>
        <Lightformer form="rect" intensity={2.5} color="#7dd3fc" position={[-4, 2, 3]} scale={[4, 1.2, 1]} />
        <Lightformer form="rect" intensity={1.6} color="#c4b5fd" position={[4, -1, 2]} scale={[3, 2, 1]} />
        <Lightformer form="ring" intensity={1.2} color="#ffffff" position={[0, 4, -3]} scale={2} />
      </Environment>
      <directionalLight position={[2, 3, 4]} intensity={1.2} />
      <Scene progressRef={progressRef} tier={tier} />
    </Canvas>
  )
}
