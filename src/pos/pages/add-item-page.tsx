import { useMemo, useRef, useState } from "react"
import { toast } from "sonner"
import { friendlyError } from "../../lib/errors"
import { formatDistanceToNow } from "date-fns"
import { ArchiveIcon, ArchiveRestoreIcon, CornerDownLeftIcon, PackagePlusIcon, PencilIcon, SearchIcon, Trash2Icon } from "lucide-react"
import { PageHeader } from "@/components/page-header"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Kbd } from "@/components/ui/kbd"
import { Label } from "@/components/ui/label"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { actions, fmt, useStore, type Item } from "@/lib/store"

const errMsg = (e: unknown) => friendlyError(e)

export function AddItemPage() {
  const items = useStore((s) => s.items)
  const [name, setName] = useState("")
  const [rate, setRate] = useState("")
  const [nameUr, setNameUr] = useState("")
  const [filter, setFilter] = useState("")
  const [view, setView] = useState<"active" | "archived">("active")
  const [lastAdded, setLastAdded] = useState<string | null>(null)
  const [toDelete, setToDelete] = useState<Item | null>(null)
  const [toEdit, setToEdit] = useState<Item | null>(null)
  const [saving, setSaving] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const rateRef = useRef<HTMLInputElement>(null)
  const urRef = useRef<HTMLInputElement>(null)

  const active = useMemo(() => items.filter((i) => !i.archivedAt), [items])
  const archived = useMemo(() => items.filter((i) => i.archivedAt), [items])
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase()
    return (view === "active" ? active : archived).filter((i) => i.name.toLowerCase().includes(q) || (i.nameUr ?? "").includes(filter.trim()))
  }, [view, active, archived, filter])

  async function save() {
    if (saving) return
    const n = name.trim()
    const r = parseFloat(rate)
    if (!n) return nameRef.current?.focus()
    const existing = actions.findByName(n)
    if (existing) {
      if (existing.archivedAt)
        toast.error(`"${existing.name}" is archived`, {
          description: "Restore it instead of adding it again.",
          action: { label: "Restore", onClick: () => void restore(existing) },
          duration: 6000,
        })
      else toast.error(`"${existing.name}" already exists`, { description: "Use Rate Changing to update its rate." })
      return nameRef.current?.select()
    }
    if (rate.trim() === "" || !(r >= 0)) {
      toast.error("Enter a valid rate")
      return rateRef.current?.focus()
    }
    setSaving(true)
    let item: Item
    try {
      item = await actions.addItem(n, r, nameUr)
    } catch (e) {
      return void toast.error("Item not saved", { description: errMsg(e) })
    } finally {
      setSaving(false)
    }
    toast.success(`Added ${item.name}`, { description: `${fmt(r)} · now available in POS` })
    setLastAdded(item.id)
    setName("")
    setRate("")
    setNameUr("")
    nameRef.current?.focus()
  }

  async function archive(item: Item) {
    try {
      await actions.archiveItem(item.id)
      toast.success(`Archived ${item.name}`, {
        description: "Hidden from the POS.",
        action: { label: "Undo", onClick: () => void restore(item) },
        duration: 6000,
      })
    } catch (e) {
      toast.error("Archive failed", { description: errMsg(e) })
    }
  }

  async function restore(item: Item) {
    try {
      await actions.restoreItem(item.id)
      toast.success(`Restored ${item.name}`)
    } catch (e) {
      toast.error("Restore failed", { description: errMsg(e) })
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Item Addition" description="Add new items with their rate. They become available in the POS immediately." />

      <Card className="rounded-2xl shadow-panel">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <PackagePlusIcon className="size-4" /> New item
          </CardTitle>
          <CardDescription>Type the English name, Urdu name and rate — press Enter to move to the next field and save.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid items-end gap-4 md:grid-cols-2 xl:grid-cols-[1fr_1fr_180px_auto]">
            <div className="grid gap-2">
              <Label htmlFor="item-name">Item Name</Label>
              <Input
                id="item-name"
                ref={nameRef}
                autoFocus
                autoComplete="off"
                placeholder="e.g. Milk 1L"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && name.trim()) urRef.current?.focus()
                }}
                className="h-10 text-base"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="item-name-ur">Urdu Name</Label>
              <Input
                id="item-name-ur"
                ref={urRef}
                dir="rtl"
                lang="ur"
                autoComplete="off"
                placeholder="مثلاً چنا دال"
                value={nameUr}
                onChange={(e) => setNameUr(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && rateRef.current?.focus()}
                className="font-urdu h-10 text-base"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="item-rate">Rate</Label>
              <Input
                id="item-rate"
                ref={rateRef}
                type="number"
                min={0}
                step="any"
                inputMode="decimal"
                placeholder="0.00"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void save()}
                className="h-10 text-right font-mono text-base"
              />
            </div>
            <Button size="lg" className="h-10" disabled={saving} onClick={() => void save()}>
              Save item
              <Kbd className="bg-primary-foreground/15 text-primary-foreground">
                <CornerDownLeftIcon />
              </Kbd>
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="gap-0 py-0 rounded-2xl shadow-panel">
        <div className="flex flex-wrap items-center gap-3 border-b p-4">
          <Tabs value={view} onValueChange={(v) => setView(v as "active" | "archived")}>
            <TabsList>
              <TabsTrigger value="active">
                Active <Badge variant="secondary">{active.length}</Badge>
              </TabsTrigger>
              <TabsTrigger value="archived">
                Archived <Badge variant="secondary">{archived.length}</Badge>
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="relative ml-auto w-full max-w-md">
            <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search items by English or Urdu name…" aria-label="Search items" className="h-10 pl-9 text-base" />
          </div>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-4">Item Name</TableHead>
              <TableHead>Urdu Name</TableHead>
              <TableHead className="text-right">Rate</TableHead>
              <TableHead className="hidden md:table-cell">{view === "active" ? "Added" : "Archived"}</TableHead>
              <TableHead className="w-0 pr-4" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((item) => (
              <TableRow key={item.id} className="group/row">
                <TableCell className="pl-4 font-medium">
                  <EditableCell plain value={item.name} placeholder="Item name" onSave={(v) => actions.updateDetails(item.id, { name: v })} />
                  {item.id === lastAdded && (
                    <Badge className="ml-2" variant="secondary">
                      New
                    </Badge>
                  )}
                </TableCell>
                <TableCell>
                  <EditableCell
                    value={item.nameUr ?? ""}
                    placeholder="+ Add Urdu"
                    urdu
                    onSave={(v) => actions.updateDetails(item.id, { nameUr: v })}
                  />
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">{fmt(item.rate)}</TableCell>

                <TableCell className="hidden text-muted-foreground md:table-cell">
                  {formatDistanceToNow(new Date(item.archivedAt ?? item.createdAt), { addSuffix: true })}
                </TableCell>
                <TableCell className="pr-4">
                  <div className="flex justify-end gap-1">
                    <Button variant="outline" size="sm" aria-label={`Edit ${item.name}`} onClick={() => setToEdit(item)}>
                      <PencilIcon /> Edit
                    </Button>
                    {view === "active" ? (
                      <Button variant="ghost" size="sm" className="opacity-60 group-hover/row:opacity-100" onClick={() => void archive(item)}>
                        <ArchiveIcon /> Archive
                      </Button>
                    ) : (
                      <>
                        <Button variant="outline" size="sm" onClick={() => void restore(item)}>
                          <ArchiveRestoreIcon /> Restore
                        </Button>
                        <Button variant="ghost" size="icon-sm" aria-label={`Delete ${item.name} permanently`} onClick={() => setToDelete(item)}>
                          <Trash2Icon />
                        </Button>
                      </>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {!visible.length && (
              <TableRow>
                <TableCell colSpan={5} className="py-12 text-center text-muted-foreground">
                  {filter
                    ? "No items match your filter."
                    : view === "active"
                      ? "Your catalogue is empty. Add your first item above."
                      : "No archived items. Archived items are hidden from the POS and can be restored here."}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </Card>

      <EditItemDialog item={toEdit} onClose={() => setToEdit(null)} />

      <AlertDialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{toDelete?.name}” permanently?</AlertDialogTitle>
            <AlertDialogDescription>This can’t be undone. Past sales that include it are kept.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={async () => {
                const item = toDelete
                setToDelete(null)
                if (!item) return
                try {
                  await actions.deleteItemForever(item.id)
                  toast.success(`Deleted ${item.name}`)
                } catch (e) {
                  toast.error("Delete failed", { description: errMsg(e) })
                }
              }}
            >
              Delete forever
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/**
 * Edit an item's English name, Urdu name and rate. Updates the same row by its id (no new row; created date,
 * archive state and past sales are untouched). Only the fields that changed are sent; the rate is left as it is
 * unless it was changed here.
 */
function EditItemDialog({ item, onClose }: { item: Item | null; onClose: () => void }) {
  const [name, setName] = useState("")
  const [nameUr, setNameUr] = useState("")
  const [rate, setRate] = useState("")
  const [saving, setSaving] = useState(false)
  const [openFor, setOpenFor] = useState<string | null>(null)
  if (item && openFor !== item.id) {
    setOpenFor(item.id)
    setName(item.name)
    setNameUr(item.nameUr ?? "")
    setRate(String(item.rate))
  }
  if (!item && openFor !== null) setOpenFor(null)

  async function submit() {
    if (!item || saving) return
    const n = name.trim()
    if (!n) return void toast.error("Item name is required")
    const rateChanged = rate.trim() !== String(item.rate)
    const r = parseFloat(rate)
    if (rateChanged && (rate.trim() === "" || !(r >= 0))) return void toast.error("Enter a valid rate")
    const details: { name?: string; nameUr?: string } = {}
    if (n !== item.name) details.name = n
    if (nameUr.trim() !== (item.nameUr ?? "").trim()) details.nameUr = nameUr
    if (!details.name && details.nameUr === undefined && !rateChanged) return onClose()
    setSaving(true)
    try {
      if (details.name !== undefined || details.nameUr !== undefined) await actions.updateDetails(item.id, details)
      if (rateChanged) await actions.updateRate(item.id, r)
      toast.success(`Saved ${n}`)
      onClose()
    } catch (e) {
      toast.error("Not saved", { description: errMsg(e) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit item</DialogTitle>
          <DialogDescription>Correct the English or Urdu spelling, or the rate. Past bills keep the name they were saved with.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <div className="grid gap-2">
            <Label htmlFor="edit-item-name">Item Name</Label>
            <Input id="edit-item-name" autoFocus autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} className="h-10 text-base" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="edit-item-name-ur">Urdu Name</Label>
            <Input id="edit-item-name-ur" dir="rtl" lang="ur" autoComplete="off" placeholder="مثلاً چنا دال" value={nameUr} onChange={(e) => setNameUr(e.target.value)} className="font-urdu h-10 text-base" />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="edit-item-rate">Rate</Label>
            <Input id="edit-item-rate" type="number" min={0} step="any" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} className="h-10 text-right font-mono text-base" />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Click to edit; Enter or blur saves, Esc cancels. */
function EditableCell({
  value,
  onSave,
  placeholder = "—",
  suffix = "",
  urdu,
  numeric,
  plain,
}: {
  value: string
  onSave: (v: string) => Promise<void>
  placeholder?: string
  suffix?: string
  urdu?: boolean
  numeric?: boolean
  /** Ordinary text (English item name): left-aligned, normal font. */
  plain?: boolean
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)

  const commit = async () => {
    setEditing(false)
    if (draft.trim() === value.trim()) return
    try {
      await onSave(draft)
      toast.success("Saved")
    } catch (e) {
      toast.error("Not saved", { description: errMsg(e) })
    }
  }

  if (!editing)
    return (
      <button
        type="button"
        onClick={() => {
          setDraft(value)
          setEditing(true)
        }}
        dir={urdu ? "rtl" : undefined}
        lang={urdu ? "ur" : undefined}
        className={`rounded-md border border-transparent px-2 py-1 transition-colors hover:border-border hover:bg-muted ${urdu ? "font-urdu" : plain ? "text-left font-medium" : "font-mono tabular-nums"} ${value ? "" : "text-muted-foreground"}`}
      >
        {value ? `${value}${suffix}` : placeholder}
      </button>
    )

  return (
    <Input
      autoFocus
      dir={urdu ? "rtl" : undefined}
      lang={urdu ? "ur" : undefined}
      type={numeric ? "number" : "text"}
      step="any"
      value={draft}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === "Enter") void commit()
        else if (e.key === "Escape") setEditing(false)
      }}
      className={`h-9 ${urdu ? "font-urdu w-44" : plain ? "w-full max-w-xs font-medium" : "ml-auto w-24 text-right font-mono"}`}
    />
  )
}
