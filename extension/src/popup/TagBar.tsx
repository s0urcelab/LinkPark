import { useState } from 'react'
import { ChevronDownIcon, SettingsIcon, XIcon } from '../components/icons'
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover'
import { tagKey, tagLabel, type TagInfo } from '../lib/tags'

const idle = 'chip max-w-28 bg-sage text-charcoal/80 hover:bg-mint/60 hover:text-forest dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-mint/20 dark:hover:text-mint'
const active = 'chip max-w-24 bg-mint font-medium text-forest ring-1 ring-inset ring-forest/20 dark:bg-mint/20 dark:text-mint dark:ring-mint/40'

export function SelectedTags({ selected, tags, onRemove }: { selected: string[]; tags: TagInfo[]; onRemove(name: string): void }) {
  const [open, setOpen] = useState(false)
  const chip = (name: string) => {
    const label = tags.find((t) => t.key === tagKey(name))?.label ?? tagLabel(name)
    return (
      <button key={tagKey(name)} className={active} onClick={() => { setOpen(false); onRemove(name) }} title={`移除标签：${label}`}>
        <span className="truncate">{label}</span><XIcon className="shrink-0" width={10} height={10} />
      </button>
    )
  }
  return (
    <>
      {selected.slice(0, 2).map(chip)}
      {selected.length > 2 && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild><button className={active} title="查看全部已选标签">+{selected.length - 2}</button></PopoverTrigger>
          <PopoverContent onCloseAutoFocus={(e) => { if (document.activeElement?.id === 'popup-search') e.preventDefault() }} collisionPadding={12} className="flex max-h-48 flex-wrap gap-2 overflow-y-auto p-3">
            {selected.map(chip)}
          </PopoverContent>
        </Popover>
      )}
    </>
  )
}

interface Props {
  tags: TagInfo[]
  filtering: boolean
  onAdd(name: string): void
}

export function TagBar({ tags, filtering, onAdd }: Props) {
  const [open, setOpen] = useState(false)
  const pinned = filtering ? tags : tags.filter((t) => t.pinned)
  // Three max-width chips fit per line, including the overflow trigger.
  const preview = pinned.slice(0, !filtering || tags.length > 6 ? 5 : 6)
  const chip = (t: TagInfo) => (
    <button key={t.key} className={`${idle} ${t.virtual ? 'italic' : ''}`} onClick={() => { setOpen(false); onAdd(t.name) }} title={`${t.label}（${t.count}）`}>
      <span className="truncate">{t.label}</span>
      {filtering && <span className="text-[10px] tabular-nums opacity-65">{t.count}</span>}
    </button>
  )
  if (!tags.length) return null
  return (
    <div data-tag-bar className="flex flex-wrap items-center gap-1.5 px-3 pt-2.5">
      {preview.map(chip)}
      {(!filtering || preview.length < tags.length) && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button className="chip text-charcoal/60 hover:bg-sage dark:text-zinc-400 dark:hover:bg-zinc-800">
              {preview.length ? '更多' : '全部标签'}<ChevronDownIcon width={12} height={12} />
            </button>
          </PopoverTrigger>
          <PopoverContent collisionPadding={12} className="w-[354px] p-3" onCloseAutoFocus={(e) => {
            if (document.activeElement?.id === 'popup-search') e.preventDefault()
          }}>
            <div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">{tags.map(chip)}</div>
            <button className="tool-btn mt-2" onClick={() => void chrome.tabs.create({ url: chrome.runtime.getURL('src/options/index.html#tags') })}>
              <SettingsIcon width={12} height={12} />管理标签
            </button>
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}
