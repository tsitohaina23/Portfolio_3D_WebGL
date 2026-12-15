import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { PerformanceMonitor } from '@react-three/drei'
import * as THREE from 'three'
import Wake from './Wake.jsx'
import { REDUCED_MOTION } from '../lib/quality.js'

/*
  Fibre-optic lamp, as close as possible to the real object.
  - Real fibres are clear PMMA strands about 0.75 mm thick: almost invisible along their length,
    the light comes out at the cut end (bright point + halo) and through tiny surface scratches (glints).
  - Shape: each strand leaves the bundle almost vertically, then bends outwards and droops under its own
    weight (parabolic arc). The root never moves; the breeze grows with the square of the position.
  - One instanced ribbon per fibre (1 draw call), facing the camera, width in world units, never thinner
    than one pixel: below that, the lost coverage becomes transparency, so strands stay thin, never bushy.
  - Colour: like the rotating colour wheel in the lamp base, hues drift slowly across the bundle.
*/

const common = /* glsl */ `
uniform float uTime;
uniform float uWind;
attribute vec3 aRoot;
attribute vec2 aDir;
attribute float aSpread;
attribute float aLen;
attribute float aSag;
attribute float aPhase;
attribute float aHue;

vec3 spine(float t) {
  // outward bend grows with t², vertical rise minus gravity sag
  vec2 out2 = aDir * aSpread * aLen * (0.08 * t + 0.92 * t * t);
  float y = aLen * (t - aSag * t * t);
  float sway = sin(uTime * 0.7 + aPhase * 6.2831) * 0.65 + sin(uTime * 1.7 + aPhase * 17.0) * 0.35;
  float gust = sin(uTime * 0.23 + aRoot.x * 2.0) * 0.5 + 0.5;
  vec2 wind = vec2(1.0, 0.3) * sway * uWind * (0.08 + 0.1 * gust) * aLen * t * t;
  return aRoot + vec3(out2.x + wind.x, y - abs(wind.x) * 0.15, out2.y + wind.y);
}

vec3 lampColor() {
  float sector = atan(aDir.y, aDir.x) / 6.2831;
  float h = uTime * 0.02 + sector * 0.45 + aHue * 0.08;
  vec3 c = 0.5 + 0.5 * cos(6.2831 * (h + vec3(0.0, 0.33, 0.67)));
  return mix(c, vec3(1.0), 0.15);
}
`

const fibreVertex = /* glsl */ `
${common}
uniform float uWidth;
uniform float uPixel;
varying float vT;
varying float vSide;
varying float vCover;
varying float vLen;
varying float vPhase;
varying vec3 vColor;
varying vec3 vTangent;

void main() {
  float t = uv.y;
  vT = t;
  vSide = uv.x * 2.0 - 1.0;
  vLen = aLen;
  vPhase = aPhase;
  vColor = lampColor();

  vec3 p = spine(t);
  vec3 dir = spine(min(t + 0.01, 1.0)) - spine(max(t - 0.01, 0.0));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vec3 tangent = normalize((modelViewMatrix * vec4(dir, 0.0)).xyz);
  vec3 side = normalize(cross(tangent, normalize(-mv.xyz)));
  vTangent = tangent;

  float w = uWidth * mix(1.0, 0.85, t);
  float drawn = max(w, 1.5 * uPixel * -mv.z);
  vCover = w / drawn;
  mv.xyz += side * vSide * drawn * 0.5;
  gl_Position = projectionMatrix * mv;
}
`

const fibreFragment = /* glsl */ `
uniform float uTime;
uniform float uPulse;
varying float vT;
varying float vSide;
varying float vCover;
varying float vLen;
varying float vPhase;
varying vec3 vColor;
varying vec3 vTangent;

float hash(float n) { return fract(sin(n) * 43758.5453); }
// interleaved gradient noise: per-pixel dither that removes 8-bit banding in faint gradients
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

void main() {
  float edge = 1.0 - abs(vSide);
  float px = fwidth(vSide) + 1e-4;            // ribbon width covered by one pixel (2.0 = ribbon 1 px wide)
  float thin = clamp(px * 0.5, 0.0, 1.0);
  // wide ribbon: round strand with a bright core; ribbon of 1–2 px: plain triangle filter, energy kept
  float wideShape = smoothstep(0.0, px, edge) * (0.35 + 0.65 * edge * edge);
  float shape = mix(wideShape, edge * 1.6, thin);

  // scratches along the strand leak small sparkles of light
  float cell = vT * vLen * 34.0;
  float h = hash(floor(cell) + vPhase * 311.0);
  float glint = step(0.975, h) * smoothstep(0.5, 0.0, abs(fract(cell) - 0.5))
              * (0.55 + 0.45 * sin(uTime * 1.6 + h * 60.0));

  float tipLeak = smoothstep(0.93, 1.0, vT);
  float t2 = vT * vT;   // light already lost along the way makes the outer half a bit brighter
  float d = vT - fract(uTime * 0.12 + vPhase);
  float pulse = exp(-d * d * 300.0) * uPulse;

  // specular highlight of a thin cylinder (anisotropic, driven by the strand direction):
  // it slides along the fibre as it sways, like room light on clear plastic
  vec3 T = normalize(vTangent);
  vec3 H = normalize(normalize(vec3(-0.35, 0.6, 0.7)) + vec3(0.0, 0.0, 1.0));
  float th = dot(T, H);
  float spec = pow(sqrt(max(0.0, 1.0 - th * th)), 90.0);

  float alpha = shape * vCover * (mix(0.03, 0.18, smoothstep(0.02, 0.35, vT)) + 0.22 * t2 + 0.7 * glint + 0.6 * tipLeak + 0.7 * pulse + 0.3 * spec);
  vec3 color = vColor * (0.9 + 1.2 * glint + 1.2 * tipLeak + 1.5 * pulse) + 0.08 + 0.6 * spec;
  alpha += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(color, alpha);
  #include <colorspace_fragment>
}
`

// cut ends: a bright core and a soft halo at each tip, faint points at the bundle
const endVertex = /* glsl */ `
${common}
uniform float uScale;
attribute float aEnd;
varying float vEnd;
varying float vBright;
varying vec3 vColor;
void main() {
  vEnd = aEnd;
  vColor = lampColor();
  vBright = aEnd > 0.5 ? 0.75 + 0.25 * sin(uTime * 1.3 + aPhase * 40.0) : 0.25;
  vec4 mv = modelViewMatrix * vec4(spine(aEnd), 1.0);
  float worldSize = aEnd > 0.5 ? 0.055 : 0.02;
  gl_PointSize = clamp(worldSize * uScale / -mv.z, 2.0, 64.0);
  gl_Position = projectionMatrix * mv;
}
`
const endFragment = /* glsl */ `
varying float vEnd;
varying float vBright;
varying vec3 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float core = exp(-d * d * 45.0);
  float halo = exp(-d * d * 6.0) * 0.4 * vEnd;
  vec3 c = mix(vColor, vec3(1.0), core * 0.55);
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); // dither the soft halo
  gl_FragColor = vec4(c, (core + halo) * vBright + (n - 0.5) / 255.0);
  #include <colorspace_fragment>
}
`

function seeded(seed) {
  let s = seed
  return () => ((s = (s * 16807) % 2147483647) / 2147483647)
}

const ROOT_Y = -1.35

function buildField(count, segments) {
  const rnd = seeded(7) // fixed seed: the same bouquet on every visit
  const plane = new THREE.PlaneGeometry(1, 1, 1, segments)
  const geo = new THREE.InstancedBufferGeometry()
  geo.index = plane.index
  geo.setAttribute('position', plane.attributes.position)
  geo.setAttribute('uv', plane.attributes.uv)

  const attrs = {
    aRoot: [new Float32Array(count * 3), 3],
    aDir: [new Float32Array(count * 2), 2],
    aSpread: [new Float32Array(count), 1],
    aLen: [new Float32Array(count), 1],
    aSag: [new Float32Array(count), 1],
    aPhase: [new Float32Array(count), 1],
    aHue: [new Float32Array(count), 1],
  }
  for (let i = 0; i < count; i++) {
    const a = rnd() * Math.PI * 2
    const r = Math.sqrt(rnd()) * 0.11 // tight bundle in the ferrule
    attrs.aRoot[0].set([Math.cos(a) * r, ROOT_Y, Math.sin(a) * r], i * 3)
    const b = a + (rnd() - 0.5) * 0.6
    attrs.aDir[0].set([Math.cos(b), Math.sin(b)], i * 2)
    // strands at the edge of the bundle open wider
    const spread = 0.1 + Math.pow(rnd(), 0.9) * 0.48 * (0.65 + (r / 0.11) * 0.35)
    attrs.aSpread[0][i] = spread
    attrs.aLen[0][i] = 1.9 + rnd() * 1.0
    attrs.aSag[0][i] = 0.3 + rnd() * 0.35 + spread * 0.45 // the more open, the more it droops
    attrs.aPhase[0][i] = rnd()
    attrs.aHue[0][i] = rnd()
  }
  for (const [name, [arr, n]] of Object.entries(attrs)) geo.setAttribute(name, new THREE.InstancedBufferAttribute(arr, n))
  geo.instanceCount = count

  // end points: every fibre twice (aEnd 0 = bundle, 1 = tip), same per-fibre attributes
  const ends = new THREE.BufferGeometry()
  for (const [name, [arr, n]] of Object.entries(attrs)) {
    const out = new Float32Array(arr.length * 2)
    out.set(arr)
    out.set(arr, arr.length)
    ends.setAttribute(name, new THREE.BufferAttribute(out, n))
  }
  ends.setAttribute('position', ends.getAttribute('aRoot'))
  const end = new Float32Array(count * 2)
  end.fill(1, count)
  ends.setAttribute('aEnd', new THREE.BufferAttribute(end, 1))
  plane.dispose()
  return { geo, ends }
}

// lamp base: dark metal ferrule and body, lit by the light that escapes from the bundle
function Base() {
  return (
    <group position={[0, ROOT_Y, 0]} scale={0.75}>
      <mesh position={[0, -0.09, 0]}>
        <cylinderGeometry args={[0.17, 0.2, 0.18, 48]} />
        <meshStandardMaterial color="#2a3038" metalness={0.85} roughness={0.35} />
      </mesh>
      <mesh position={[0, -0.51, 0]}>
        <cylinderGeometry args={[0.36, 0.55, 0.66, 64]} />
        <meshStandardMaterial color="#171a20" metalness={0.6} roughness={0.5} />
      </mesh>
      <mesh position={[0, 0.002, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.16, 48]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.3} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
      <pointLight position={[0, 0.25, 0.35]} intensity={2.5} distance={2.5} color="#cfe8ff" />
    </group>
  )
}

function Fibres({ count, segments, width, wind, pulse }) {
  const { gl, viewport, camera, size } = useThree()
  const invalidate = useThree((s) => s.invalidate)
  const group = useRef()
  const field = useMemo(() => buildField(count, segments), [count, segments])
  useEffect(() => () => { field.geo.dispose(); field.ends.dispose() }, [field])

  const uniforms = useMemo(() => ({
    uTime: { value: 6.0 },
    uWind: { value: wind },
    uWidth: { value: width },
    uPixel: { value: 0.001 },
    uPulse: { value: pulse ? 1 : 0 },
  }), []) // eslint-disable-line react-hooks/exhaustive-deps
  const endUniforms = useMemo(() => ({ uTime: uniforms.uTime, uWind: uniforms.uWind, uScale: { value: 500 } }), [uniforms])

  // with reduced motion the loop runs on demand: redraw once when a setting changes
  useEffect(() => { invalidate() }, [width, wind, pulse, invalidate])

  useFrame(({ pointer }, dt) => {
    if (!REDUCED_MOTION) uniforms.uTime.value += Math.min(dt, 0.05)
    uniforms.uWind.value = wind
    uniforms.uWidth.value = width
    uniforms.uPulse.value = pulse ? 1 : 0
    // pixels per world unit at distance 1, and its inverse (size of one device pixel)
    const scale = (size.height * gl.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2))
    endUniforms.uScale.value = scale
    uniforms.uPixel.value = 1 / scale
    if (group.current && !REDUCED_MOTION) {
      group.current.rotation.y = THREE.MathUtils.damp(group.current.rotation.y, pointer.x * 0.4, 2.5, dt)
      group.current.rotation.x = THREE.MathUtils.damp(group.current.rotation.x, 0.12 - pointer.y * 0.06, 2.5, dt)
    }
  })

  const wide = viewport.aspect > 1.15
  return (
    <group position={[wide ? viewport.width * 0.24 : 0, wide ? -0.15 : 0.35, 0]} scale={wide ? 1.15 : 0.8}>
      <group ref={group} rotation={[0.12, 0, 0]}>
        <Base />
        <mesh geometry={field.geo} frustumCulled={false}>
          <shaderMaterial vertexShader={fibreVertex} fragmentShader={fibreFragment} uniforms={uniforms}
            transparent depthWrite={false} blending={THREE.AdditiveBlending} side={THREE.DoubleSide} />
        </mesh>
        <points geometry={field.ends} frustumCulled={false} renderOrder={1}>
          <shaderMaterial vertexShader={endVertex} fragmentShader={endFragment} uniforms={endUniforms}
            transparent depthWrite={false} blending={THREE.AdditiveBlending} />
        </points>
      </group>
    </group>
  )
}

export default function FiberField({ tier, active = true, width = 0.006, wind = 0.6, pulse = false, onDecline }) {
  return (
    <Canvas
      frameloop={!active ? 'never' : REDUCED_MOTION ? 'demand' : 'always'}
      dpr={tier.dpr}
      camera={{ position: [0, 0.5, 7], fov: 40 }}
      gl={{ antialias: false, alpha: true, powerPreference: 'high-performance' }}
      aria-hidden="true"
    >
      <PerformanceMonitor onDecline={onDecline} flipflops={2} />
      <Wake active={active} />
      <hemisphereLight args={['#9fb4d0', '#05070b', 0.35]} />
      <Fibres key={tier.name} count={tier.fibers} segments={tier.segments} width={width} wind={wind} pulse={pulse} />
    </Canvas>
  )
}
