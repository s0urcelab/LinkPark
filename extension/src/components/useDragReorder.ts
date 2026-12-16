import { useState, type DragEvent, type HTMLAttributes } from 'react'

type Source<T> = { group: string; index: number; item: T }
type Target = { group: string; index: number | null; after: boolean }

/** Index is always from the underlying group, even when some rows are hidden. */
export function useRowDrag<T>(onMove: (source: Source<T>, group: string, slot: number) => void) {
  const [source, setSource] = useState<Source<T> | null>(null)
  const [over, setOver] = useState<Target | null>(null)

  function clear() {
    setSource(null)
    setOver(null)
  }

  // Rows handle their own drops; the surrounding group accepts drops on its
  // header or padding and appends them, including when the group is collapsed.
  function dropProps(group: string, index: number | null, end = 0): HTMLAttributes<HTMLElement> {
    function target(e: DragEvent) {
      e.preventDefault()
      e.stopPropagation()
      const rect = e.currentTarget.getBoundingClientRect()
      return { group, index, after: index !== null && e.clientY >= rect.top + rect.height / 2 }
    }
    return {
      onDragOver(e) {
        if (!source) return
        const next = target(e)
        e.dataTransfer.dropEffect = 'move'
        if (over?.group !== group || over.index !== index || over.after !== next.after) setOver(next)
      },
      onDragLeave(e) {
        if (!source || e.currentTarget.contains(e.relatedTarget as Node | null)) return
        // A leave event can follow the next row's dragover in the same batch.
        setOver((current) => current?.group === group && current.index === index ? null : current)
      },
      onDrop(e) {
        if (!source) return
        const { after } = target(e)
        clear()
        onMove(source, group, index === null ? end : index + Number(after))
      },
    }
  }

  function rowProps(group: string, index: number, item: T): HTMLAttributes<HTMLElement> {
    return {
      ...dropProps(group, index),
      draggable: true,
      onDragStart(e) {
        e.dataTransfer.setData('application/x-linkpark-row', String(index))
        e.dataTransfer.effectAllowed = 'move'
        setSource({ group, index, item })
      },
      onDragEnd: clear,
    }
  }

  function rowClass(group: string, index: number) {
    const cls = ['relative cursor-grab select-none [&_img]:pointer-events-none [&_.row-link]:cursor-grab']
    if (source?.group === group && source.index === index) cls.push('opacity-40')
    if (over?.group === group && over.index === index) {
      cls.push('after:pointer-events-none after:absolute after:inset-x-1 after:h-0.5 after:bg-forest dark:after:bg-mint')
      cls.push(over.after ? 'after:bottom-0' : 'after:top-0')
    }
    return cls.join(' ')
  }

  return {
    rowProps,
    rowClass,
    groupProps: (group: string, end: number) => dropProps(group, null, end),
    groupClass: (group: string) => over?.group === group && over.index === null ? 'outline-2 -outline-offset-2 outline-forest dark:outline-mint' : '',
  }
}

/** Ranked lists persist the neighbours of the moved item, not its index. */
export function useDragReorder(ids: string[], onMove: (id: string, prev?: string, next?: string) => void, enabled = true) {
  const drag = useRowDrag<string>(({ item: id }, _, slot) => {
    const from = ids.indexOf(id)
    if (!enabled || from < 0 || slot === from || slot === from + 1) return
    const rest = ids.filter((other) => other !== id)
    const at = slot > from ? slot - 1 : slot
    onMove(id, rest[at - 1], rest[at])
  })

  return {
    rowProps: (i: number) => enabled ? drag.rowProps('', i, ids[i]) : {},
    rowClass: (i: number) => enabled ? drag.rowClass('', i) : '',
  }
}
