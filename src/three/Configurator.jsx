import { Suspense, forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { ContactShadows, Environment, OrbitControls, PerformanceMonitor } from '@react-three/drei'
import { preload, suspend } from 'suspend-react'
import * as THREE from 'three'
import Wake from './Wake.jsx'

// HDRI libres de droits (CC0, Poly Haven via @pmndrs/assets). Elles ne sont PAS affichées en fond :
// elles servent uniquement à éclairer la scène et à créer des reflets réalistes sur les objets.
const HDRI = {
  apartment: () => import('@pmndrs/assets/hdri/apartment.exr'),
  lobby: () => import('@pmndrs/assets/hdri/lobby.exr'),
  sunset: () => import('@pmndrs/assets/hdri/sunset.exr'),
  studio: () => import('@pmndrs/assets/hdri/studio.exr'),
}
preload(HDRI.apartment, ['hdri', 'apartment'])
function preloadOthers() {
  const idle = window.requestIdleCallback || ((cb) => setTimeout(cb, 1500))
  idle(() => Object.keys(HDRI).forEach((k) => preload(HDRI[k], ['hdri', k])))
}

/* ---------- textures générées en code (aucun fichier image) ---------- */
function canvasTexture(size, draw, srgb = true) {
  const c = document.createElement('canvas')
  c.width = c.height = size
  draw(c.getContext('2d'), size)
  const t = new THREE.CanvasTexture(c)
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = 8
  return t
}

// Bois de noyer : veinures longues et irrégulières, quelques nœuds. Graine fixe = même texture à chaque visite.
function makeWood() {
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const color = canvasTexture(1024, (g, s) => {
    const grad = g.createLinearGradient(0, 0, 0, s)
    grad.addColorStop(0, '#83593a'); grad.addColorStop(0.5, '#6e4a2f'); grad.addColorStop(1, '#7c5436')
    g.fillStyle = grad; g.fillRect(0, 0, s, s)
    for (let i = 0; i < 420; i++) {
      const y = rnd() * s
      const dark = rnd() < 0.6
      g.strokeStyle = dark ? `rgba(45,26,14,${0.05 + rnd() * 0.2})` : `rgba(190,140,95,${0.04 + rnd() * 0.1})`
      g.lineWidth = 0.6 + rnd() * 3
      g.beginPath()
      const a = rnd() * 6, f = 0.003 + rnd() * 0.004
      for (let x = -10; x <= s + 10; x += 12) g.lineTo(x, y + Math.sin(x * f + a) * 14 + Math.sin(x * 0.03 + a * 2) * 2)
      g.stroke()
    }
    for (let k = 0; k < 3; k++) {
      const x = rnd() * s, y = rnd() * s
      for (let r = 26; r > 2; r -= 3) {
        g.strokeStyle = `rgba(40,22,12,${0.12 + (26 - r) / 120})`
        g.lineWidth = 1.2
        g.beginPath(); g.ellipse(x, y, r * 2.4, r, 0, 0, Math.PI * 2); g.stroke()
      }
    }
  })
  const rough = canvasTexture(512, (g, s) => {
    g.fillStyle = '#8a8a8a'; g.fillRect(0, 0, s, s)
    for (let i = 0; i < 300; i++) {
      g.fillStyle = `rgba(${rnd() < 0.5 ? '255,255,255' : '0,0,0'},${rnd() * 0.06})`
      g.fillRect(0, rnd() * s, s, 1 + rnd() * 3)
    }
  }, false)
  return { color, rough }
}

// Trame de tissu (lin) : relief et rugosité de l'abat-jour en tissu.
function makeFabric() {
  return canvasTexture(256, (g, s) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, s, s)
    for (let i = 0; i < s; i += 4) {
      g.fillStyle = `rgba(255,255,255,${0.1 + Math.random() * 0.08})`; g.fillRect(0, i, s, 2)
      g.fillStyle = `rgba(0,0,0,${0.1 + Math.random() * 0.08})`; g.fillRect(i, 0, 2, s)
    }
    for (let k = 0; k < 2500; k++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},0.06)`
      g.fillRect(Math.random() * s, Math.random() * s, 1, 1)
    }
  }, false)
}

/* ---------- matériaux ---------- */
function applyFinish(mats, state) {
  const { shade, base, liner, bulb, fabric } = mats
  const f = state.finish
  shade.color.set(state.shade.hex)
  if (f === 'matte') { // tissu
    shade.roughness = 0.92; shade.metalness = 0
    shade.sheen = 1; shade.sheenRoughness = 0.6
    shade.sheenColor.set(state.shade.hex).lerp(new THREE.Color('#ffffff'), 0.4)
    shade.clearcoat = 0
    shade.bumpMap = fabric; shade.bumpScale = 1.2; shade.roughnessMap = fabric
  } else { // laqué ou métal
    shade.roughness = f === 'satin' ? 0.28 : 0.18
    shade.metalness = f === 'metal' ? 0.9 : 0
    shade.sheen = 0
    shade.clearcoat = f === 'satin' ? 1 : 0.3; shade.clearcoatRoughness = 0.12
    shade.bumpMap = null; shade.roughnessMap = null
  }
  shade.needsUpdate = true

  base.color.set(state.base.hex)
  const metallic = f === 'metal' || state.base.id === 'brass'
  base.metalness = metallic ? 1 : 0
  base.roughness = metallic ? 0.22 : f === 'matte' ? 0.65 : 0.3
  base.clearcoat = !metallic && f === 'satin' ? 0.8 : 0
  base.needsUpdate = true

  liner.emissiveIntensity = state.lit ? 1.1 : 0
  bulb.emissiveIntensity = state.lit ? 5 : 0.05
}

/* ---------- objets ---------- */
function Lamp({ mats, lit }) {
  // profil décrit de bas en haut : normales vers l'extérieur, éclairage correct
  const shadeGeo = useMemo(() => {
    const pts = []
    for (let i = 0; i <= 40; i++) {
      const t = 1 - i / 40
      pts.push(new THREE.Vector2(0.5 + Math.pow(t, 1.3) * 0.72, 0.95 - t * 0.9))
    }
    const g = new THREE.LatheGeometry(pts, 160)
    g.computeVertexNormals()
    const uv = g.attributes.uv // répétition de la trame du tissu
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 12, uv.getY(i) * 3)
    return g
  }, [])

  return (
    <group name="lamp">
      <mesh position={[0, 0.05, 0]} material={mats.base}><cylinderGeometry args={[0.62, 0.66, 0.1, 128]} /></mesh>
      <mesh position={[0, 0.115, 0]} material={mats.base}><cylinderGeometry args={[0.2, 0.3, 0.05, 96]} /></mesh>
      <mesh position={[0, 1.0, 0]} material={mats.base}><cylinderGeometry args={[0.032, 0.04, 1.8, 32]} /></mesh>
      <mesh position={[0, 1.86, 0]} rotation={[Math.PI / 2, 0, 0]} material={mats.base}><torusGeometry args={[0.07, 0.018, 16, 48]} /></mesh>
      <group position={[0, 1.33, 0]}>
        {/* extérieur : faces avant seulement */}
        <mesh geometry={shadeGeo} material={mats.shade} />
        {/* doublure intérieure : faces arrière seulement, donc aucune superposition ni scintillement */}
        <mesh geometry={shadeGeo} material={mats.liner} />
      </group>
      <mesh position={[0, 1.66, 0]} material={mats.bulb}><sphereGeometry args={[0.12, 32, 32]} /></mesh>
      {lit && <pointLight position={[0, 1.6, 0]} intensity={4} distance={5} decay={1.7} color="#ffc98a" />}
      {lit && <pointLight position={[0, 0.6, 0]} intensity={1.6} distance={2.5} color="#ffc98a" />}
    </group>
  )
}

function Table({ wood }) {
  const mats = useMemo(() => {
    const top = new THREE.MeshPhysicalMaterial({ map: wood.color, roughnessMap: wood.rough, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.4 })
    const sideMap = wood.color.clone(); sideMap.repeat.set(3, 0.12); sideMap.needsUpdate = true
    const side = new THREE.MeshPhysicalMaterial({ map: sideMap, roughness: 0.6 })
    return [side, top, top] // cylindre : [côté, dessus, dessous]
  }, [wood])
  return (
    <group name="table" position={[0, -0.06, 0]}>
      <mesh material={mats}><cylinderGeometry args={[2.1, 2.1, 0.12, 160]} /></mesh>
      <mesh position={[0, -1.6, 0]} material={mats[0]}><cylinderGeometry args={[0.16, 0.24, 3.1, 48]} /></mesh>
    </group>
  )
}

function Lighting({ name, lit }) {
  const key = HDRI[name] ? name : 'apartment'
  const file = suspend(HDRI[key], ['hdri', key]).default
  return <Environment files={file} background={false} environmentIntensity={lit ? 0.6 : 1} />
}

/* ---------- rendus automatiques + export AR ---------- */
const Engine = forwardRef(function Engine({ mats, state, lampRef, tableRef }, ref) {
  const { gl, scene } = useThree()
  useImperativeHandle(ref, () => ({
    async batch(variants, onProgress) {
      const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 100)
      const prev = { size: gl.getSize(new THREE.Vector2()), ratio: gl.getPixelRatio() }
      const studio = new THREE.Color('#f3f3f1')
      gl.setPixelRatio(1)
      gl.setSize(800, 800, false)
      const out = []
      const angles = [0.6, -0.55]
      for (let i = 0; i < variants.length; i++) {
        applyFinish(mats, { ...state, ...variants[i] })
        const a = angles[i % 2]
        cam.position.set(Math.sin(a) * 6.6, 2.4, Math.cos(a) * 6.6)
        cam.lookAt(0, 0.95, 0)
        scene.background = studio // réappliqué à chaque image
        tableRef.current.visible = false
        gl.render(scene, cam)
        out.push({ ...variants[i], url: gl.domElement.toDataURL('image/jpeg', 0.92) })
        onProgress?.(i + 1)
        await new Promise((r) => setTimeout(r, 40))
      }
      scene.background = null
      tableRef.current.visible = true
      gl.setPixelRatio(prev.ratio)
      gl.setSize(prev.size.x, prev.size.y, false)
      applyFinish(mats, state)
      return out
    },

    // Exporte la lampe configurée en GLB (format 3D standard), à l'échelle réelle, pour la réalité augmentée.
    async exportGLB() {
      const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js')
      const root = new THREE.Group()
      const clone = lampRef.current.clone(true)
      const lights = []
      clone.traverse((o) => {
        if (o.isLight) lights.push(o)
        // glTF ne connaît pas les « faces arrière » : on retourne la doublure pour qu'elle reste à l'intérieur
        if (o.isMesh && o.material.side === THREE.BackSide) {
          const g = o.geometry.clone()
          const idx = g.index.array
          for (let i = 0; i < idx.length; i += 3) { const b = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = b }
          const n = g.attributes.normal
          for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i))
          o.geometry = g
          o.material = o.material.clone()
          o.material.side = THREE.FrontSide
          o.scale.set(0.985, 1, 0.985) // légèrement en retrait de l'extérieur
        }
      })
      lights.forEach((l) => l.parent.remove(l))
      clone.position.set(0, 0, 0)
      root.add(clone)
      root.scale.setScalar(0.22) // ≈ 50 cm de haut, abat-jour de 54 cm : la taille d'une vraie lampe de table
      root.updateMatrixWorld(true)
      const buffer = await new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: true })
      return URL.createObjectURL(new Blob([buffer], { type: 'model/gltf-binary' }))
    },
  }), [gl, scene, mats, state, lampRef, tableRef])
  return null
})

// Sur mobile : glisser verticalement fait défiler la page, horizontalement fait tourner la lampe.
function TouchScroll() {
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    const id = requestAnimationFrame(() => { gl.domElement.style.touchAction = 'pan-y' })
    return () => cancelAnimationFrame(id)
  }, [gl])
  return null
}

const Configurator = forwardRef(function Configurator({ state, active = true }, ref) {
  // écran tactile : on démarre en résolution 1, PerformanceMonitor monte ensuite si l'appareil suit
  const [dpr, setDpr] = useState(() => (matchMedia('(pointer: coarse)').matches ? 1 : 1.5))
  const wood = useMemo(makeWood, [])
  const mats = useMemo(() => ({
    fabric: makeFabric(),
    shade: new THREE.MeshPhysicalMaterial({ side: THREE.FrontSide }),
    liner: new THREE.MeshStandardMaterial({ side: THREE.BackSide, color: '#f4ece0', roughness: 0.95, emissive: '#ffcf8a', emissiveIntensity: 0 }),
    base: new THREE.MeshPhysicalMaterial(),
    bulb: new THREE.MeshStandardMaterial({ color: '#fff8ea', emissive: '#ffd59a', emissiveIntensity: 0.05 }),
  }), [])
  const lampRef = useRef()
  const tableRef = useRef()

  useEffect(preloadOthers, [])
  useEffect(() => applyFinish(mats, state), [mats, state])

  return (
    <Canvas frameloop={active ? 'always' : 'never'} camera={{ position: window.innerWidth < 640 ? [4.3, 2.6, 5.3] : [3.6, 2.3, 4.4], fov: 38 }} dpr={dpr}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance', toneMapping: THREE.ACESFilmicToneMapping }}>
      <PerformanceMonitor onDecline={() => setDpr(1)} onIncline={() => setDpr(Math.min(2, window.devicePixelRatio))} flipflops={3} onFallback={() => setDpr(1)} />
      <Suspense fallback={null}><Lighting name={state.ambience} lit={state.lit} /></Suspense>
      <group ref={lampRef}><Lamp mats={mats} lit={state.lit} /></group>
      <group ref={tableRef}><Table wood={wood} /></group>
      {/* ombre calculée une seule fois (la lampe ne bouge pas) : stable, sans taches ni scintillement */}
      <ContactShadows frames={1} position={[0, 0.004, 0]} scale={3.2} resolution={1024} blur={2.6} far={2.2} opacity={0.75} color="#1a1008" />
      <OrbitControls target={[0, 0.95, 0]} enablePan={false} minDistance={3.2} maxDistance={8}
        minPolarAngle={0.6} maxPolarAngle={1.5} autoRotate={!state.lit} autoRotateSpeed={0.6} enableDamping />
      <TouchScroll />
      <Wake active={active} />
      <Engine ref={ref} mats={mats} state={state} lampRef={lampRef} tableRef={tableRef} />
    </Canvas>
  )
})

export default Configurator
