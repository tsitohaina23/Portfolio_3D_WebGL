// Device capabilities and quality tiers, decided once at start-up.
// The 3D layer reads these values and never any text: it stays independent of the page language.

const mq = (q) => typeof window !== 'undefined' && window.matchMedia(q).matches

export const REDUCED_MOTION = mq('(prefers-reduced-motion: reduce)')
export const COARSE_POINTER = mq('(pointer: coarse)')

export function webglAvailable() {
  // ?nowebgl in the address shows the fallback, to test it on any machine
  if (new URLSearchParams(window.location.search).has('nowebgl')) return false
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext() // free the test context right away
    return !!gl
  } catch {
    return false
  }
}

// Each tier sets the resolution and the amount of geometry. PerformanceMonitor can step down one tier at runtime.
export const TIERS = {
  low: { name: 'low', dpr: 1, fibers: 380, segments: 14, transmission: false, particles: 2600 },
  medium: { name: 'medium', dpr: 1.25, fibers: 820, segments: 20, transmission: true, particles: 4200 },
  high: { name: 'high', dpr: 1.75, fibers: 1500, segments: 28, transmission: true, particles: 6500 },
}
export const ORDER = ['low', 'medium', 'high']

export function initialTier() {
  const forced = new URLSearchParams(window.location.search).get('q')
  if (TIERS[forced]) return forced
  const cores = navigator.hardwareConcurrency || 4
  const memory = navigator.deviceMemory || 4
  const small = window.innerWidth < 768
  if (COARSE_POINTER && (small || cores <= 4 || memory <= 4)) return 'low'
  if (COARSE_POINTER || cores <= 4 || memory <= 4) return 'medium'
  return 'high'
}

export function lowerTier(name) {
  const i = ORDER.indexOf(name)
  return ORDER[Math.max(0, i - 1)]
}
