import { useState } from 'react'

/**
 * A video kept with the note (added from the photo library, a file, or by AI), playing right there.
 * It knows nothing of where the video came from: it's given an address to play. `fallback`: shown
 * instead when this browser can't play it (an iPhone's HEVC video in some browsers).
 */
export function VideoPlayer({ url, name, fallback }: { url: string; name: string; fallback: React.ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (failed === url) return <>{fallback}</>
  return (
    <video
      className="note-video"
      // (#t: iPhone and iPad show a black box until it plays, unless told which picture to show)
      src={`${url}#t=0.1`}
      controls
      playsInline
      preload="metadata"
      aria-label={name}
      onError={() => setFailed(url)}
    />
  )
}
