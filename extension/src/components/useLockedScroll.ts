import { useLayoutEffect, type RefObject } from 'react'

/**
 * Holds a scroll container still while `locked` is true.
 *
 * The `data-frozen` attribute (see the `scroll-area` utility) already rejects wheel and
 * drag scrolling, but a programmatic scroll — a focus change, a `scrollIntoView` from a
 * portalled panel — can still move the container. That matters when something floating
 * is anchored to content inside it: the anchor would slide out from under the panel.
 *
 * The position is captured when the lock engages, so pass the row reveal in via
 * `onLock` and let it run first.
 */
export function useLockedScroll(ref: RefObject<HTMLElement | null>, locked: boolean, onLock?: () => void) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !locked) return
    onLock?.()
    let at = el.scrollTop
    const pin = () => {
      if (el.scrollTop !== at) el.scrollTop = at
    }
    el.addEventListener('scroll', pin)
    return () => el.removeEventListener('scroll', pin)
    // `onLock` is deliberately not a dependency: it must only run when the lock engages.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, locked])
}
