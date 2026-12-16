import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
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

interface LinkMenuProps<T> {
  item?: T
  deleteTitle: string
  onDelete(item: T): void
  notify: Notify
  children: ReactNode
}

export function LinkMenu<T extends { url: string; title: string }>({ item, deleteTitle, onDelete, notify, children }: LinkMenuProps<T>) {
  // Keep the selected item after Radix closes the menu and clears its target.
  const [confirm, setConfirm] = useState<T | null>(null)
  return (
    <>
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
        <ContextMenuItem variant="destructive" disabled={!item} onSelect={() => item && setConfirm(item)}>
          <TrashIcon />
          删除…
        </ContextMenuItem>
      </ContextMenuContent>
      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{deleteTitle}</AlertDialogTitle>
            <AlertDialogDescription className="break-all">{confirm?.title || confirm?.url}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirm && onDelete(confirm)}>删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
