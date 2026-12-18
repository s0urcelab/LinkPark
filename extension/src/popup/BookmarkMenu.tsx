import { captureIcon, usableFavicon } from '../lib/favicon'
import { useRef } from 'react'
import { ContextMenuItem } from '@/components/ui/context-menu'
import { ArchiveIcon, EditIcon, RefreshIcon } from '../components/icons'
import { LinkMenu } from './LinkActions'
import { send } from '../lib/messages'
import { findByUrl, makeDeleteOp, makeStashCreateOp } from '../lib/ops'
import type { Bookmark } from '../lib/types'

interface Props {
  /** Row the menu was opened on; null when the right-click missed a row. */
  bookmark?: Bookmark
  /** Used to refuse pointing this bookmark at a URL that is already saved. */
  bookmarks: Bookmark[]
  onEdit(id: string): void
  /** Closes the row editor when this bookmark is about to change out from under it. */
  onDismiss(id: string): void
  onNotify(msg: string): void
}

/**
 * The list's single context menu. It is rendered once per list rather than per row, so
 * one menu instance covers rows and the gaps between them alike, and a right-click can
 * never fall through to the browser's native menu.
 */
export function BookmarkMenu({ bookmark, bookmarks, onEdit, onDismiss, onNotify }: Props) {
  const disabled = !bookmark
  // The menu drops its target when it closes, so an action keeps the row it was opened on.
  const bookmarkRef = useRef(bookmark)
  if (bookmark) bookmarkRef.current = bookmark

  const updateToCurrent = async () => {
    const current = bookmarkRef.current
    if (!current) return
    onDismiss(current.id)
    try {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true })
      const url = active?.url?.trim()
      if (!url) return onNotify('无法获取当前页面')
      if (url === current.url) return onNotify('已经是当前网址')
      const others = bookmarks.filter((b) => b.id !== current.id)
      if (findByUrl(others, url)) return onNotify('该页面已收藏')
      await send({
        type: 'update',
        id: current.id,
        patch: { url, favicon: active.favIconUrl ?? '' },
      })
      onNotify('已更新为当前网址')
    } catch (e) {
      onNotify(e instanceof Error ? e.message : String(e))
    }
  }

  /** Drops the bookmark and keeps the page as its own stash group. */
  const sendToStash = async () => {
    const current = bookmarkRef.current
    if (!current) return
    onDismiss(current.id)
    const title = current.title.trim() || current.url
    const name = Array.from(title).slice(0, 200).join('')
    try {
      const iconHash = current.iconHash || await captureIcon(current.url, usableFavicon(current.favicon)).catch(() => undefined)
      await send({
        type: 'ops',
        ops: [makeStashCreateOp([{ url: current.url, title, iconHash }], name), makeDeleteOp(current.id)],
      })
      onNotify('已发送到暂存区')
    } catch (e) {
      onNotify(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <LinkMenu
      item={bookmark}
      notify={onNotify}
      deleteKey={bookmark?.id}
      onDelete={({ id }) => {
        onDismiss(id)
        void send({ type: 'delete', id })
      }}
    >
      <ContextMenuItem disabled={disabled} onSelect={() => bookmarkRef.current && onEdit(bookmarkRef.current.id)}>
        <EditIcon />
        编辑
      </ContextMenuItem>
      <ContextMenuItem disabled={disabled} onSelect={() => void updateToCurrent()}>
        <RefreshIcon />
        更新为当前网址
      </ContextMenuItem>
      <ContextMenuItem disabled={disabled} onSelect={() => void sendToStash()}>
        <ArchiveIcon />
        发送到暂存区
      </ContextMenuItem>
    </LinkMenu>
  )
}
