import { useEffect, useRef, useState } from 'react'
import { startGestures, type GestureHandlers } from '../services/gestureService'

type Props = {
  onCapture: (dataUrl: string) => void
  onClose: () => void
  gestureHandlers: GestureHandlers
  deviceId?: string
  onStream?: () => void
}

export default function CameraPanel({ onCapture, onClose, gestureHandlers, deviceId, onStream }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const stopGestureRef = useRef<(() => void) | null>(null)
  const handlersRef = useRef(gestureHandlers)
  const [status, setStatus] = useState('Starting camera...')
  const [gesturesOn, setGesturesOn] = useState(false)

  handlersRef.current = gestureHandlers

  useEffect(() => {
    let cancelled = false
    setGesturesOn(false)
    navigator.mediaDevices
      .getUserMedia({
        video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } },
        audio: false,
      })
      .then(async stream => {
        if (cancelled) {
          stream.getTracks().forEach(track => track.stop())
          return
        }
        streamRef.current = stream
        const video = videoRef.current
        if (video) {
          video.srcObject = stream
          await video.play().catch(() => {})
        }
        setStatus('Point at an object, then tap Look.')
        onStream?.()
      })
      .catch(() => setStatus('Camera blocked. Allow camera access for NOVA in Android settings.'))

    return () => {
      cancelled = true
      stopGestureRef.current?.()
      streamRef.current?.getTracks().forEach(track => track.stop())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId])

  function look() {
    const video = videoRef.current
    if (!video || !video.videoWidth) return
    const scale = Math.min(1, 1024 / video.videoWidth)
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
    onCapture(canvas.toDataURL('image/jpeg', 0.8))
  }

  async function toggleGestures() {
    if (gesturesOn) {
      stopGestureRef.current?.()
      stopGestureRef.current = null
      setGesturesOn(false)
      return
    }
    const video = videoRef.current
    if (!video) return
    try {
      stopGestureRef.current = await startGestures(
        video,
        {
          onSwipe: direction => handlersRef.current.onSwipe(direction),
          onFist: () => handlersRef.current.onFist(),
          onOpenPalm: () => handlersRef.current.onOpenPalm(),
        },
        setStatus,
      )
      setGesturesOn(true)
    } catch {
      setStatus('Could not load the hand model. Check your internet connection.')
    }
  }

  return (
    <div className="camera-panel">
      <header className="rx-card-head"><i />VIDEO // LIVE FEED</header>
      <video ref={videoRef} playsInline muted />
      <p>{status}</p>
      <div className="agent-row">
        <button type="button" className="agent-go" onClick={look}>Look</button>
        <button type="button" onClick={() => void toggleGestures()}>
          {gesturesOn ? 'Gestures: ON' : 'Gestures: OFF'}
        </button>
        <button type="button" onClick={onClose}>Close</button>
      </div>
    </div>
  )
}
