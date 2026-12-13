import { useEffect, useRef, useState } from 'react'
import type { VideoCue } from '../data/council'

type ScrollVideoProps = {
  src: string
  poster?: string
  label: string
  position?: string
  /** Total scroll track height. The pinned distance is this minus one viewport. */
  trackHeight?: string
  overlay?: string
  /** Subtitles shown while the scrubbed time is inside each cue's range. */
  cues?: VideoCue[]
}

const FPS = 24
// How fast the displayed frame catches up with the scroll position (0–1).
// Lower = smoother/floatier, higher = tighter to the scrollbar.
const EASE = 0.18

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

/**
 * Apple-style scroll-scrubbed video. The video is pinned (sticky) while the
 * user scrolls through a tall track; scroll position maps to currentTime, so
 * scrolling down plays forward and scrolling up plays backward.
 *
 * The source file must be encoded with every frame as a keyframe (-g 1) or
 * seeking will stutter.
 */
export function ScrollVideo({
  src,
  poster,
  label,
  position = '50% 50%',
  trackHeight = '250vh',
  overlay,
  cues = [],
}: ScrollVideoProps) {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [reduced] = useState(prefersReducedMotion)
  const [activeCue, setActiveCue] = useState(-1)

  // Load the whole file up front as a blob so every seek is instant and
  // never waits on the network (some browsers only buffer a few seconds).
  useEffect(() => {
    if (reduced) return
    const video = videoRef.current
    if (!video) return
    let objectUrl: string | null = null
    let cancelled = false

    // React sets `muted` only as a property; iOS autoplay rules also look for
    // the attribute.
    video.muted = true
    video.setAttribute('muted', '')

    // iOS ignores preload="auto": it loads metadata only, and frame data never
    // arrives (so seeks hang) until play() is called. Play muted for an
    // instant, then pause, to make it decode. If iOS refuses (Low Power Mode
    // blocks even muted autoplay), try again on the user's first touch.
    let primed = false
    const prime = () => {
      if (primed || cancelled) return
      video
        .play()
        .then(() => {
          primed = true
          video.pause()
          removeGestureListeners()
        })
        .catch(() => {})
    }
    const gestures = ['touchend', 'click', 'keydown'] as const
    const removeGestureListeners = () =>
      gestures.forEach((g) => window.removeEventListener(g, prime))
    gestures.forEach((g) => window.addEventListener(g, prime, { passive: true }))

    const setSource = (url: string) => {
      video.src = url
      video.load()
      prime()
    }

    fetch(src)
      .then((res) => {
        if (!res.ok) throw new Error(`${res.status}`)
        return res.blob()
      })
      .then((blob) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setSource(objectUrl)
      })
      .catch(() => {
        if (!cancelled) setSource(src)
      })

    return () => {
      cancelled = true
      removeGestureListeners()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [src, reduced])

  // Scrub loop: only runs while the track is near the viewport.
  useEffect(() => {
    if (reduced) return
    const track = trackRef.current
    const video = videoRef.current
    if (!track || !video) return

    let raf = 0
    let running = false
    let shown = 0 // eased time currently displayed
    let lastFrame = -1
    let lastCue = -1

    const targetTime = () => {
      const duration = video.duration
      if (!Number.isFinite(duration) || duration <= 0) return 0
      const rect = track.getBoundingClientRect()
      const vh = window.innerHeight
      // Start only once the video is pinned and fills the screen, so the
      // subtitles at the bottom of the frame are visible from the first word.
      // Finish when the pin releases.
      const distance = rect.height - vh
      const progress = Math.min(1, Math.max(0, -rect.top / distance))
      // Stop just short of the end so the last frame always decodes.
      return progress * (duration - 1 / FPS)
    }

    const tick = () => {
      const target = targetTime()
      shown += (target - shown) * EASE
      if (Math.abs(target - shown) < 0.002) shown = target

      const frame = Math.round(shown * FPS)
      if (frame !== lastFrame && !video.seeking && video.readyState >= 1) {
        video.currentTime = frame / FPS
        lastFrame = frame
      }

      // Cues follow the displayed time, so they stay in sync with the lips.
      const cue = cues.findIndex((c) => shown >= c.start && shown < c.end)
      if (cue !== lastCue) {
        lastCue = cue
        setActiveCue(cue)
      }
      if (running) raf = requestAnimationFrame(tick)
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !running) {
          running = true
          raf = requestAnimationFrame(tick)
        } else if (!entry.isIntersecting && running) {
          running = false
          cancelAnimationFrame(raf)
        }
      },
      { rootMargin: '50% 0px 50% 0px' },
    )
    observer.observe(track)

    return () => {
      running = false
      cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [reduced, cues])

  const overlays = (
    <>
      <div
        aria-hidden
        className="absolute inset-0 bg-gradient-to-b from-abyss via-transparent to-abyss"
      />
      {overlay && (
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ background: overlay }}
        />
      )}
    </>
  )

  // Reduced motion: a still frame in the same banner shape as other sections.
  if (reduced) {
    return (
      <div className="relative left-1/2 -mb-8 h-[42vh] w-screen -translate-x-1/2 sm:h-[56vh]">
        <img
          src={poster}
          alt={label}
          style={{ objectPosition: position }}
          className="h-full w-full object-cover"
        />
        {overlays}
      </div>
    )
  }

  return (
    <div
      ref={trackRef}
      className="relative left-1/2 -mb-8 w-screen -translate-x-1/2"
      style={{ height: trackHeight }}
    >
      <div className="sticky top-0 h-[100svh] overflow-hidden">
        <video
          ref={videoRef}
          poster={poster}
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
          disableRemotePlayback
          role="img"
          aria-label={label}
          style={{ objectPosition: position }}
          className="h-full w-full object-cover"
        />
        {overlays}
        {cues.length > 0 && <Subtitles cues={cues} active={activeCue} />}
      </div>
    </div>
  )
}

function Subtitles({ cues, active }: { cues: VideoCue[]; active: number }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[14svh] px-6 text-center">
      {cues.map((cue, i) => (
        <div
          key={i}
          aria-hidden={i !== active}
          className={`subtitle absolute inset-x-0 bottom-0 transition-all duration-500 ease-out ${
            i === active
              ? 'translate-y-0 opacity-100 blur-0'
              : 'translate-y-2 opacity-0 blur-[2px]'
          }`}
        >
          <p
            dir="rtl"
            lang="he"
            className="text-glow font-hebrew text-3xl leading-loose text-council sm:text-4xl"
          >
            {cue.hebrew}
          </p>
          <p className="mt-1 font-display text-xl italic text-neutral-100 sm:text-2xl">
            "{cue.translation}"
          </p>
          {cue.citation && (
            <p className="mt-2 font-body text-[0.65rem] tracking-[0.3em] text-neutral-500 uppercase">
              {cue.citation}
            </p>
          )}
        </div>
      ))}
    </div>
  )
}
