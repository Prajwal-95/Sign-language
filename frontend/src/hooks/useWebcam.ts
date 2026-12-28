import { useCallback, useEffect, useRef, useState } from 'react'

export type CameraStatus = 'idle' | 'requesting' | 'active' | 'denied' | 'unavailable' | 'error'
export interface WebcamError { kind: string; message: string }
export interface UseWebcamOptions { width?: number; height?: number; facingMode?: 'user' | 'environment' }
export interface CameraInfo { user: boolean; environment: boolean }

function toWebcamError(err: unknown): WebcamError {
  if (!(err instanceof DOMException)) return { kind: 'unknown', message: 'Something went wrong while starting the camera. Please try again.' }
  switch (err.name) {
    case 'NotAllowedError': case 'SecurityError':
      return { kind: 'permission-denied', message: 'Camera permission was denied. Allow camera access and press Start Camera again.' }
    case 'NotFoundError': case 'OverconstrainedError':
      return { kind: 'no-camera', message: 'No webcam was found on this device. Connect one and try again.' }
    case 'NotReadableError':
      return { kind: 'in-use', message: 'The camera is being used by another application. Close that app and try again.' }
    default:
      return { kind: 'unknown', message: `Camera error (${err.name}). Check browser settings and try again.` }
  }
}

export function useWebcam(options: UseWebcamOptions = {}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  // Always reflect the latest options so a restarted stream honours the
  // current facing mode without recreating the (stable) `start` callback.
  const optionsRef = useRef(options)
  optionsRef.current = options

  const [status, setStatus] = useState<CameraStatus>('idle')
  const [error, setError] = useState<WebcamError | null>(null)
  // Which facing modes the device actually reports. `enumerateDevices` does not
  // populate `facing` in every browser, so `enumerated` tells callers whether
  // the answer is conclusive.
  const [cameras, setCameras] = useState<CameraInfo>({ user: false, environment: false })
  const [enumerated, setEnumerated] = useState(false)

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setError(null)
    setStatus('idle')
  }, [])

  const start = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError({ kind: 'unsupported', message: 'This browser does not support camera access. Use a recent Chrome, Edge, or Firefox.' })
      setStatus('error')
      return
    }
    setError(null)
    setStatus('requesting')
    try {
      const o = optionsRef.current
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: o.facingMode ?? 'user',
          width: { ideal: o.width ?? 640 },
          height: { ideal: o.height ?? 480 },
        },
      })
      streamRef.current = stream
      // The <video> element may not be mounted yet (it mounts when status
      // becomes 'active'); the effect below attaches the stream after mount.
      // If it IS mounted (restart case), attach immediately too.
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        void videoRef.current.play().catch(() => undefined)
      }
      setStatus('active')
    } catch (err) {
      const we = toWebcamError(err)
      setError(we)
      if (we.kind === 'permission-denied') setStatus('denied')
      else if (we.kind === 'no-camera') setStatus('unavailable')
      else setStatus('error')
    }
  }, [])

  // Discover which cameras the device reports, so the front/rear switch can be
  // offered only when it is meaningful. A device that does not expose `facing`
  // (common on desktop) leaves both flags false — the caller can still offer
  // the switch optimistically when enumeration is inconclusive.
  useEffect(() => {
    let cancelled = false
    navigator.mediaDevices?.enumerateDevices().then((devices) => {
      if (cancelled) return
      const videoInputs = devices.filter((d) => d.kind === 'videoinput')
      setCameras({
        user: videoInputs.some((d) => (d as { facing?: string }).facing === 'user'),
        environment: videoInputs.some((d) => (d as { facing?: string }).facing === 'environment'),
      })
      setEnumerated(true)
    }).catch(() => {
      // Enumeration can be blocked by permissions policy or unsupported.
      // Not fatal: the caller may still offer a switch and let getUserMedia
      // report the real error.
      setEnumerated(true)
    })
    return () => { cancelled = true }
  }, [])

  // Attach the live stream to the video element AFTER it mounts.
  useEffect(() => {
    if (status !== 'active') return
    const video = videoRef.current
    if (video && streamRef.current && video.srcObject !== streamRef.current) {
      video.srcObject = streamRef.current
      void video.play().catch(() => undefined)
    }
  }, [status])

  // Stop the camera when the component unmounts.
  useEffect(() => () => stop(), [stop])

  /** Stop the active stream and start the opposite-facing camera. */
  const switchCamera = useCallback(async () => {
    stop()
    const next = (optionsRef.current.facingMode === 'environment') ? 'user' : 'environment'
    optionsRef.current = { ...optionsRef.current, facingMode: next }
    await start()
  }, [stop, start])

  return {
    videoRef,
    status,
    error,
    start,
    stop,
    switchCamera,
    cameras,
    enumerated,
    // Reflect the current facing mode so callers can mirror the preview and the
    // landmark overlay accordingly. Read from optionsRef (not state) so it stays
    // in sync with the stream that will actually be started/restarted.
    facingMode: optionsRef.current.facingMode ?? 'user',
  }
}
