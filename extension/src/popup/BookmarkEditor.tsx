import { useState } from 'react'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { TagInput } from '../components/TagInput'
import { send } from '../lib/messages'
import type { Bookmark, UpdatePayload } from '../lib/types'

interface Props {
  bookmark: Bookmark
  allTags: string[]
  onDone(): void
}

/**
 * Edit form in a floating popover anchored to its row. Radix portals the panel out of
 * the list, so rows don't reflow and the popup's scroll position stays put, and it
 * handles positioning, outside-click dismissal and Escape for us.
 */
export function BookmarkEditor({ bookmark: b, allTags, onDone }: Props) {
  const [title, setTitle] = useState(b.title)
  const [url, setUrl] = useState(b.url)
  const [tags, setTags] = useState(b.tags)

  const save = () => {
    const patch: UpdatePayload = {}
    if (title.trim() !== b.title) patch.title = title
    if (url.trim() && url.trim() !== b.url) patch.url = url
    if (tags.join('\u0000') !== b.tags.join('\u0000')) patch.tags = tags
    if (Object.keys(patch).length) void send({ type: 'update', id: b.id, patch })
    onDone()
  }

  return (
    <Popover open onOpenChange={(open) => !open && onDone()}>
      {/* Invisible box matching the row, so the panel follows it while the list scrolls. */}
      <PopoverAnchor className="pointer-events-none absolute inset-0" />
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={4}
        collisionPadding={8}
        hideWhenDetached
        // Let the tag input's autoFocus win over the focus scope's "first tabbable".
        onOpenAutoFocus={(e) => e.preventDefault()}
        // Closing the context menu hands focus back to whatever held it (the search box),
        // which lands outside this panel. Treating that as a click-away would close the
        // editor the instant it opens, so only a real outside pointerdown or Escape
        // dismisses it.
        onFocusOutside={(e) => e.preventDefault()}
        // Suggestions are portaled out of this panel; choosing one is not a click-away.
        onInteractOutside={(e) => {
          const target = e.target
          if (target instanceof Element && target.closest('[data-tag-suggestions]')) e.preventDefault()
        }}
        onCloseAutoFocus={(e) => e.preventDefault()}
        // The list is frozen while this is open, so the panel must fit by itself.
        className="max-h-(--radix-popover-content-available-height) w-(--radix-popover-trigger-width) min-w-64 space-y-2 overflow-y-auto border-sage p-3 dark:border-zinc-700"
      >
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="标题" onKeyDown={(e) => e.key === 'Enter' && save()} />
        <input className="input text-xs" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="链接" onKeyDown={(e) => e.key === 'Enter' && save()} />
        <TagInput value={tags} onChange={setTags} suggestions={allTags} autoFocus />
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onDone}>
            取消
          </button>
          <button className="btn-primary" onClick={save}>
            保存
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
