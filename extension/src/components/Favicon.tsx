import { useEffect, useRef, useState } from 'react'
import { pickFaviconSrc, usableFavicon } from '../lib/favicon'
import { getIcon, onIcon } from '../lib/iconDb'

type Props = { url: string; hostHash?: string; stored?: string; iconHash?: string; size?: number }

export function Favicon(props: Props) {
  return <Icon key={JSON.stringify([props.url, props.iconHash, props.hostHash, props.size])} {...props} />
}

function Icon({ url, stored, iconHash, hostHash, size = 16 }: Props) {
  const root = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [local, setLocal] = useState<string>()
  const [failed, setFailed] = useState<string[]>([])
  const fallback = usableFavicon(stored)

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect()
        setVisible(true)
      }
    })
    observer.observe(root.current!)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    let disposed = false
    let objectUrl: string | undefined
    let requested = false
    let hostUrl: string | undefined
    async function load() {
      if (iconHash) {
        const blob = await getIcon(iconHash).catch(() => undefined)
        if (disposed || objectUrl) return
        if (blob) {
          objectUrl = URL.createObjectURL(blob)
          setFailed([])
          setLocal(objectUrl)
          return
        }
        if (!requested) {
          requested = true
          void chrome.runtime.sendMessage({ type: 'iconPriority', hash: iconHash }).catch(() => {})
        }
      }
      const src = await pickFaviconSrc(url, fallback, size * 2).catch(() => fallback)
      if (disposed || objectUrl) return
      if (src) return setLocal(src)
      // Host matches are display-only and never override a page-specific icon.
      if (!hostHash || hostHash === iconHash || hostUrl) return
      const blob = await getIcon(hostHash).catch(() => undefined)
      if (disposed || objectUrl || hostUrl || !blob) return
      hostUrl = URL.createObjectURL(blob)
      setLocal(hostUrl)
    }
    const unsubscribe = iconHash ? onIcon(iconHash, load) : undefined
    const unsubscribeHost = hostHash && hostHash !== iconHash ? onIcon(hostHash, load) : undefined
    void load()
    return () => {
      disposed = true
      unsubscribe?.()
      unsubscribeHost?.()
      if (hostUrl) URL.revokeObjectURL(hostUrl)
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [visible, iconHash, hostHash, url, fallback, size])

  let domain = ''
  try {
    domain = new URL(url).hostname.replace(/^www[.]/i, '')
  } catch { /* malformed imported bookmark */ }
  const hue = Array.from(domain).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 0)
  const src = [local, fallback].find(value => value && !failed.includes(value))
  return (
    <span ref={root} aria-hidden="true" className="inline-flex shrink-0 items-center justify-center rounded-sm"
      style={{ width: size, height: size, fontSize: size * 0.7, color: 'white',
        backgroundColor: src ? undefined : 'hsl(' + hue + ' 52% 40%)' }}>
      {src ? (
        <img src={src} width={size} height={size} alt="" className="block rounded-sm"
          onError={() => setFailed(previous => [...previous, src])} />
      ) : domain.charAt(0).toUpperCase() || '?'}
    </span>
  )
}
