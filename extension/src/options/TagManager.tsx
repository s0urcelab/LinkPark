import { useMemo, useRef, useState } from 'react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { EditIcon, GripIcon, PinIcon, TrashIcon } from '../components/icons'
import { useDragReorder } from '../components/useDragReorder'
import { useStorage } from '../components/useStorage'
import { send } from '../lib/messages'
import { buildState, makeDeleteOp, makeTagOp } from '../lib/ops'
import { rankBetween, rankSequence } from '../lib/rank'
import { buildTagList, normalizeTag, tagKey, UNTAGGED_LABEL, type TagInfo } from '../lib/tags'
import type { Op } from '../lib/types'

const sendOps = (ops: Op[]) => void send({ type: 'ops', ops })

type Pending =
  | { type: 'taken'; name: string }
  | { type: 'merge'; from: TagInfo; to: string; targetName: string }
  | { type: 'delete'; tag: TagInfo }

export function TagManager() {
  const cache = useStorage('cache')
  const outbox = useStorage('outbox')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)

  const tags = useMemo(() => {
    if (!cache || !outbox) return []
    const s = buildState(cache, outbox)
    return buildTagList(s.bookmarks, s.tags)
  }, [cache, outbox])

  const byKey = useMemo(() => new Map(tags.map((t) => [t.key, t])), [tags])

  const reorder = useDragReorder(
    tags.map((t) => t.key),
    (key, prev, next) => {
      if (tags.every((t) => t.rank)) {
        return sendOps([makeTagOp(byKey.get(key)!.name, { rank: rankBetween(prev && byKey.get(prev)?.rank, next && byKey.get(next)?.rank) })])
      }
      // Some tags have no rank yet (created by hand): give everyone a fresh, evenly spaced one.
      const order = tags.filter((t) => t.key !== key)
      order.splice(next === undefined ? order.length : order.findIndex((t) => t.key === next), 0, byKey.get(key)!)
      const ranks = rankSequence(null, order.length)
      sendOps(order.flatMap((t, i) => (t.rank === ranks[i] ? [] : [makeTagOp(t.name, { rank: ranks[i] })])))
    },
    renaming === null,
  )

  if (!cache || !outbox) return null
  if (tags.length === 0) return <p className="text-sm text-zinc-500">还没有标签。</p>

  const rename = (t: TagInfo, raw: string) => {
    setRenaming(null)
    const to = normalizeTag(raw)
    if (t.virtual) {
      const next = !to || to === UNTAGGED_LABEL ? '' : to
      if ((next || UNTAGGED_LABEL) === t.label) return
      const target = next ? byKey.get(tagKey(next)) : undefined
      if (target && !target.virtual) {
        setPending({ type: 'taken', name: target.name })
        return
      }
      sendOps([makeTagOp(t.name, { name: next })])
      return
    }
    if (!to || to === t.name) return
    const target = byKey.get(tagKey(to))
    if (target && target.key !== t.key && !target.virtual) {
      setPending({ type: 'merge', from: t, to, targetName: target.name })
      return
    }
    sendOps([makeTagOp(t.name, { name: to })])
  }

  const remove = (t: TagInfo) => setPending({ type: 'delete', tag: t })

  return (
    <div className="space-y-3">
      <p className="text-sm text-zinc-500">
        拖动调整顺序，弹窗标签栏按此顺序显示；固定的标签直接显示，其余收在“更多”里。没有任何标签的书签归入默认组。默认组可以改名，不能删除。
      </p>
      <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
        {tags.map((t, i) => (
          <li key={t.key} {...reorder.rowProps(i)} className={`group flex items-center gap-2 px-3 py-1.5 ${reorder.rowClass(i)}`}>
            <GripIcon width={14} height={14} className="shrink-0 cursor-grab text-zinc-300 dark:text-zinc-600" />
            {renaming === t.key ? (
              <input
                className="input h-7 flex-1 py-0 text-sm"
                defaultValue={t.label}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => rename(t, e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') e.currentTarget.blur()
                  if (e.key === 'Escape') setRenaming(null)
                }}
              />
            ) : (
              <span className={`min-w-0 flex-1 truncate text-sm ${t.virtual ? 'text-zinc-500 italic' : ''}`}>{t.label}</span>
            )}
            <span className="w-10 shrink-0 text-right text-xs text-zinc-400">{t.count}</span>
            <button
              className={`btn-ghost shrink-0 p-1.5 ${t.pinned ? 'text-forest dark:text-mint' : 'text-zinc-400'}`}
              title={t.pinned ? '取消固定' : '固定到标签栏'}
              aria-pressed={t.pinned}
              onClick={() => sendOps([makeTagOp(t.name, { pinned: !t.pinned })])}
            >
              <PinIcon width={14} height={14} filled={t.pinned} />
            </button>
            <button
              className="btn-ghost shrink-0 p-1.5 disabled:invisible"
              title={t.virtual ? '重命名默认组' : '重命名（改成已有的名称会合并两个标签）'}
              onClick={() => setRenaming(t.key)}
            >
              <EditIcon width={14} height={14} />
            </button>
            <button className="btn-danger shrink-0 p-1.5 disabled:invisible" title="删除标签（保留书签）" disabled={t.virtual} onClick={() => remove(t)}>
              <TrashIcon width={14} height={14} />
            </button>
          </li>
        ))}
      </ul>
      <TagPrompt pending={pending} onClose={() => setPending(null)} />
    </div>
  )
}

/** Confirms a merge or a delete, and explains when the default group cannot take a name. */
function TagPrompt({ pending, onClose }: { pending: Pending | null; onClose(): void }) {
  // Keep the last prompt while the dialog animates closed.
  const shownRef = useRef(pending)
  if (pending) shownRef.current = pending
  const shown = pending ?? shownRef.current

  return (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        {shown?.type === 'taken' && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>这个名字已经有标签了</AlertDialogTitle>
              <AlertDialogDescription>已有标签“{shown.name}”，默认组不能改成这个名字。</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>知道了</AlertDialogCancel>
            </AlertDialogFooter>
          </>
        )}
        {shown?.type === 'merge' && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>合并到“{shown.targetName}”？</AlertDialogTitle>
              <AlertDialogDescription>
                “{shown.from.label}”的 {shown.from.count} 个书签都会改用“{shown.targetName}”，顺序和固定状态以“{shown.targetName}”为准。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={() => sendOps([makeTagOp(shown.from.name, { name: shown.to })])}>合并</AlertDialogAction>
            </AlertDialogFooter>
          </>
        )}
        {shown?.type === 'delete' && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>删除标签“{shown.tag.label}”？</AlertDialogTitle>
              <AlertDialogDescription>它会从 {shown.tag.count} 个书签上移除，书签本身保留。</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction onClick={() => sendOps([makeDeleteOp(shown.tag.name, 'tag')])}>删除</AlertDialogAction>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}
