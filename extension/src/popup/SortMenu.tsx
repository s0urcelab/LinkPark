import { ChevronDownIcon, SortIcon } from '../components/icons'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import type { SortKey } from '../lib/ops'

type Choice = SortKey | 'relevance'
const OPTIONS: { key: Choice; label: string; hint?: string }[] = [
  { key: 'default', label: '默认', hint: '可拖拽调整顺序' },
  { key: 'added', label: '最近添加' },
  { key: 'visits', label: '访问频率', hint: '需授权读取历史记录' },
  { key: 'title', label: '名称' },
]

export function SortMenu({ value, searching, onChange }: { value: Choice; searching: boolean; onChange(key: Choice): void }) {
  const options = searching ? [{ key: 'relevance' as const, label: '相关性', hint: '优先显示标题匹配' }, ...OPTIONS] : OPTIONS
  const current = options.find((o) => o.key === value) ?? OPTIONS[0]

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          className="tool-btn data-[state=open]:bg-sage data-[state=open]:text-charcoal dark:data-[state=open]:bg-zinc-800 dark:data-[state=open]:text-zinc-200"
          title="排序方式"
        >
          <SortIcon width={13} height={13} />
          {current.label}
          <ChevronDownIcon width={12} height={12} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8} className="w-44">
        <DropdownMenuRadioGroup value={value} onValueChange={(key) => onChange(key as Choice)}>
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.key} value={o.key} className="group text-xs data-[state=checked]:bg-mint/30 dark:data-[state=checked]:bg-mint/10">
              <span className="min-w-0">
                <span className="block group-data-[state=checked]:font-medium">{o.label}</span>
                {o.hint && <span className="mt-0.5 block text-[10px] text-charcoal/50 dark:text-zinc-400">{o.hint}</span>}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
