import { useMemo, useState } from "react"
import { PackageIcon } from "lucide-react"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { fmt, fmtKg, useStore, type Item } from "@/lib/store"
import { cn } from "@/lib/utils"

type Props = {
  search: string
  onSearchChange: (v: string) => void
  onPick: (item: Item) => void
  inputRef?: React.Ref<HTMLInputElement>
  onKeyDown?: React.KeyboardEventHandler<HTMLDivElement>
  selectedId?: string
  className?: string
  listClassName?: string
  placeholder?: string
  /** Show the list as a drop-down under the search box, only while typing (POS). */
  dropdown?: boolean
}

/** Name match, best first: starts with the text, a word starts with it, contains it (English or Urdu). */
const rank = (names: string[] | undefined, q: string) => {
  const text = (names?.[0] ?? "").toLowerCase(), query = q.trim().toLowerCase()
  if (!text.includes(query)) return 0
  return text.startsWith(query) ? 1 : ` ${text}`.includes(` ${query}`) ? 0.8 : 0.6
}

/** Searchable, keyboard-driven item list shared by POS and Rate Changing. */
export function ItemCommand({
  search,
  onSearchChange,
  onPick,
  inputRef,
  onKeyDown,
  selectedId,
  className,
  listClassName,
  placeholder = "Search items…",
  dropdown = false,
}: Props) {
  const all = useStore((s) => s.items)
  const items = useMemo(() => all.filter((i) => !i.archivedAt), [all])
  const [focused, setFocused] = useState(false)
  return (
    <Command
      onKeyDown={onKeyDown}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      className={cn("rounded-xl! border bg-card", dropdown && "relative overflow-visible!", className)}
      filter={(_value, q, keywords) => dropdown ? rank(keywords, q) : ((keywords?.[0] ?? "").toLowerCase().includes(q.trim().toLowerCase()) ? 1 : 0)}
    >
      <CommandInput ref={inputRef} value={search} onValueChange={onSearchChange} placeholder={placeholder} className="h-11" />
      {(!dropdown || (focused && search.trim())) && <CommandList
        // Keep the cursor in the search box while a suggestion is being clicked.
        onMouseDown={dropdown ? (e) => e.preventDefault() : undefined}
        className={cn(dropdown ? "absolute top-full right-0 left-0 z-30 mt-1 max-h-[min(60vh,420px)] overflow-auto rounded-xl border bg-popover shadow-xl" : "max-h-none flex-1", listClassName)}>
        <CommandEmpty>
          {items.length ? "No matching items." : "No items yet — add some in Item Addition."}
        </CommandEmpty>
        <CommandGroup heading={dropdown ? undefined : `${items.length} items`}>
          {items.map((item) => (
            <CommandItem
              key={item.id}
              value={`${item.name}__${item.id}`}
              keywords={[`${item.name} ${item.nameUr ?? ""}`]}
              onSelect={() => onPick(item)}
              data-checked={item.id === selectedId}
              className="py-2.5"
            >
              <div className="flex size-8 items-center justify-center rounded-lg bg-accent text-primary">
                <PackageIcon className="size-3.5" />
              </div>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={cn("font-medium", dropdown ? "break-words" : "truncate")}>{item.name}</span>
                {item.nameUr && <span dir="rtl" lang="ur" className="font-urdu block py-0.5 text-left text-[13px] leading-[2.1] text-muted-foreground">{item.nameUr}</span>}
              </span>
              <span className="ml-auto flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2">
                <span className="rounded-md bg-gold/15 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-foreground/80">{fmt(item.rate)}</span>
                {dropdown && <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs tabular-nums text-muted-foreground">per {fmtKg(item.unitWeight)}</span>}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>}
    </Command>
  )
}
