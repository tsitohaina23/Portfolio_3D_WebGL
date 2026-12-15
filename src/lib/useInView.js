import { useEffect, useRef, useState } from 'react'

// near: the scene may load (one screen ahead). visible: the scene may render.
// Off-screen canvases stop their render loop, so nothing is drawn and no GPU time is spent.
export default function useInView(margin = '100% 0px') {
  const ref = useRef(null)
  const [near, setNear] = useState(false)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const pre = new IntersectionObserver(([e]) => { if (e.isIntersecting) setNear(true) }, { rootMargin: margin })
    const vis = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { threshold: 0 })
    pre.observe(el)
    vis.observe(el)
    return () => { pre.disconnect(); vis.disconnect() }
  }, [margin])

  return { ref, near, visible }
}

// true while the browser tab is shown; requestAnimationFrame already stops in a hidden tab,
// this flag also stops our own timers and tweens.
export function usePageVisible() {
  const [shown, setShown] = useState(() => typeof document === 'undefined' || !document.hidden)
  useEffect(() => {
    const on = () => setShown(!document.hidden)
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  return shown
}
