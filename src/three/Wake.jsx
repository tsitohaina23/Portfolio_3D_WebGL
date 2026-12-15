import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'

// React Three Fiber does not restart its loop when frameloop goes from 'never' back to 'always':
// we wake it explicitly when the scene becomes visible again.
export default function Wake({ active }) {
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    if (active) invalidate()
  }, [active, invalidate])
  return null
}
