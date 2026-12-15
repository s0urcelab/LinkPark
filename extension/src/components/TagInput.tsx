import { useState, type KeyboardEvent } from 'react'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { normalizeTags } from '../lib/tags'

interface Props {
  value: string[]
  onChange(tags: string[]): void
  suggestions?: string[]
  autoFocus?: boolean
}

export function TagInput({ value, onChange, suggestions = [], autoFocus }: Props) {
  const [draft, setDraft] = useState('')

  const commit = (text = draft) => {
    const parts = text.split(/[,，]/)
    const next = normalizeTags([...value, ...parts])
    if (next.length !== value.length) onChange(next)
    setDraft('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
      e.preventDefault()
      commit()
    } else if (e.key === 'Backspace' && !draft && value.length) {
      onChange(value.slice(0, -1))
    }
  }

  const q = draft.trim().toLowerCase()
  const lowerValue = value.map((t) => t.toLowerCase())
  const matches = q
    ? suggestions.filter((s) => s.toLowerCase().includes(q) && !lowerValue.includes(s.toLowerCase())).slice(0, 6)
    : []

  return (
    <Popover open={matches.length > 0}>
      <PopoverAnchor asChild>
        <div className="input flex flex-wrap items-center gap-1 py-1.5">
          {value.map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded-md bg-mint/40 px-1.5 py-0.5 text-xs text-forest dark:bg-mint/15 dark:text-mint">
              {t}
              <button type="button" className="opacity-60 hover:opacity-100" onClick={() => onChange(value.filter((x) => x !== t))} aria-label={`移除 ${t}`}>
                ×
              </button>
            </span>
          ))}
          <input
            className="min-w-16 flex-1 bg-transparent text-sm outline-none"
            value={draft}
            autoFocus={autoFocus}
            placeholder={value.length ? '' : '添加标签，回车确认'}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            onBlur={() => draft && commit()}
          />
        </div>
      </PopoverAnchor>
      {/* Portaled so the editor panel's own scroll doesn't clip the list. */}
      <PopoverContent
        align="start"
        sideOffset={4}
        collisionPadding={8}
        data-tag-suggestions=""
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        className="w-(--radix-popover-trigger-width) overflow-hidden p-0"
      >
        <ul className="text-sm">
          {matches.map((m) => (
            <li key={m}>
              <button
                type="button"
                className="w-full px-3 py-1.5 text-left hover:bg-accent"
                onMouseDown={(e) => {
                  e.preventDefault()
                  onChange(normalizeTags([...value, m]))
                  setDraft('')
                }}
              >
                {m}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
