// Hand gestures with MediaPipe, loaded from a CDN the first time (needs internet once).
export type GestureHandlers = {
  onSwipe: (direction: 'left' | 'right') => void
  onFist: () => void
  onOpenPalm: () => void
}

const BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14'
const MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let landmarker: any = null

export async function startGestures(
  video: HTMLVideoElement,
  handlers: GestureHandlers,
  onStatus: (text: string) => void,
): Promise<() => void> {
  if (!landmarker) {
    onStatus('Loading hand model...')
    const mod = await import(/* @vite-ignore */ `${BASE}/+esm`)
    const files = await mod.FilesetResolver.forVisionTasks(`${BASE}/wasm`)
    landmarker = await mod.HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: MODEL },
      runningMode: 'VIDEO',
      numHands: 1,
    })
  }

  let running = true
  let trail: { x: number; t: number }[] = []
  let lastFire = 0
  let openSince = 0
  const tips = [8, 12, 16, 20]
  const pips = [6, 10, 14, 18]

  const loop = () => {
    if (!running) return
    if (video.readyState >= 2) {
      const hand = landmarker.detectForVideo(video, performance.now()).landmarks?.[0] as
        | { x: number; y: number }[]
        | undefined
      if (hand) {
        const now = performance.now()
        trail.push({ x: hand[0].x, t: now })
        trail = trail.filter(p => now - p.t < 400)
        if (now - lastFire > 1200) {
          const extended = tips.filter((tip, i) => hand[tip].y < hand[pips[i]].y).length
          const dx = trail[trail.length - 1].x - trail[0].x
          if (Math.abs(dx) > 0.3) {
            lastFire = now
            openSince = 0
            handlers.onSwipe(dx > 0 ? 'right' : 'left')
          } else if (extended === 0 && trail.length > 5) {
            lastFire = now
            openSince = 0
            handlers.onFist()
          } else if (extended === 4) {
            openSince = openSince || now
            if (now - openSince > 1000) {
              lastFire = now
              openSince = 0
              handlers.onOpenPalm()
            }
          } else {
            openSince = 0
          }
        }
      } else {
        trail = []
        openSince = 0
      }
    }
    requestAnimationFrame(loop)
  }

  onStatus('Gestures on')
  loop()
  return () => {
    running = false
    onStatus('Gestures off')
  }
}
