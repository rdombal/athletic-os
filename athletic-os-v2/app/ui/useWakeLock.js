'use client'
import { useEffect } from 'react'

// Keep the phone awake while training, where the browser allows it
export function useWakeLock(on) {
  useEffect(() => {
    if (!on || typeof navigator === 'undefined' || !navigator.wakeLock) return
    let lock = null, cancelled = false
    const get = () => navigator.wakeLock.request('screen').then(l => { if (cancelled) l.release(); else lock = l }).catch(() => {})
    get()
    const onVis = () => { if (document.visibilityState === 'visible') get() }
    document.addEventListener('visibilitychange', onVis)
    return () => { cancelled = true; document.removeEventListener('visibilitychange', onVis); lock?.release?.().catch?.(() => {}) }
  }, [on])
}
