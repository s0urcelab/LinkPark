import { useEffect, useState, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { CopyIcon, ExternalLinkIcon, IncognitoIcon, TrashIcon } from '../components/icons'

type Notify = (message: string) => void

export async function openLink(url: string, mode: 'current' | 'background' | 'tab' | 'incognito', notify: Notify) {
  try {
    if (mode === 'current') await chrome.tabs.update({ url })
    else if (mode === 'incognito') await chrome.windows.create({ url, incognito: true })
    else await chrome.tabs.create({ url, active: mode === 'tab' })
    if (mode !== 'background') window.close()
  } catch (error) {
    notify(error instanceof Error ? error.message : String(error))
  }
}

export function linkButtonProps(url: string, notify: Notify) {
  function open(e: MouseEvent) {
    if (e.button !== 0 && e.button !== 1) return
    e.preventDefault()
    const background = e.button === 1 || e.ctrlKey || e.metaKey
    void openLink(url, background ? 'background' : 'current', notify)
  }
  return {
    onClick: open,
    onAuxClick: open,
    onMouseDown(e: MouseEvent) {
      if (e.button === 1) e.preventDefault() // Suppress middle-button autoscroll.
    },
    onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
      if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
      e.preventDefault()
      const r = e.currentTarget.getBoundingClientRect()
      e.currentTarget.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 24, clientY: r.top + r.height / 2 }))
    },
  }
}

// Keep drag events bubbling to the row, but only start a drag on its icon.
export function LinkHandle({ draggable, url, notify, children }: {
  draggable?: HTMLAttributes<HTMLElement>['draggable']
  url: string
  notify: Notify
  children: ReactNode
}) {
  return (
    <span
      className="relative z-1 -m-1 shrink-0 cursor-pointer p-1 [&_img]:pointer-events-none"
      draggable={draggable}
      title={draggable ? '拖动图标调整位置' : url}
      {...linkButtonProps(url, notify)}
    >
      {children}
    </span>
  )
}

export function DeleteMenuItem({ disabled, label = '删除', confirmLabel = '确认删除', onDelete }: {
  disabled?: boolean
  label?: string
  confirmLabel?: string
  onDelete(): void
}) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const timer = setTimeout(() => setArmed(false), 3000)
    return () => clearTimeout(timer)
  }, [armed])

  return (
    <ContextMenuItem
      variant="destructive"
      disabled={disabled}
      onSelect={(event) => {
        if (armed) return onDelete()
        event.preventDefault() // Keep the menu open for the second selection.
        setArmed(true)
      }}
    >
      <TrashIcon />
      {armed ? confirmLabel : label}
    </ContextMenuItem>
  )
}

interface LinkMenuProps<T> {
  item?: T
  deleteKey?: string
  onDelete(item: T): void
  notify: Notify
  children: ReactNode
}

export function LinkMenu<T extends { url: string; title: string }>({ item, deleteKey, onDelete, notify, children }: LinkMenuProps<T>) {
  return (
    <ContextMenuContent className="w-48">
      <ContextMenuItem disabled={!item} onSelect={() => item && void openLink(item.url, 'tab', notify)}>
        <ExternalLinkIcon />
        在新标签页中打开
      </ContextMenuItem>
      <ContextMenuItem disabled={!item} onSelect={() => item && void openLink(item.url, 'incognito', notify)}>
        <IncognitoIcon />
        在无痕窗口中打开
      </ContextMenuItem>
      <ContextMenuItem disabled={!item} onSelect={() => item && void navigator.clipboard.writeText(item.url).catch(() => notify('复制链接失败'))}>
        <CopyIcon />
        复制链接
      </ContextMenuItem>
      <ContextMenuSeparator />
      {children}
      <ContextMenuSeparator />
      <DeleteMenuItem key={deleteKey} disabled={!item} onDelete={() => item && onDelete(item)} />
    </ContextMenuContent>
  )
}
