import { useMemo, useState } from "react"
import type { DateRange } from "react-day-picker"
import { CalendarRange, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { cn } from "@/lib/utils"

function toDate(value: string | null): Date | undefined {
  if (!value) return undefined
  const date = new Date(`${value.slice(0, 10)}T00:00:00`)
  return Number.isNaN(date.getTime()) ? undefined : date
}

function toDateValue(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function formatRange(from: string | null, to: string | null): string {
  if (!from || !to) return "Custom dates"
  const start = toDate(from)
  const end = toDate(to)
  if (!start || !end) return "Custom dates"
  const short = (date: Date) => date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })
  return `${short(start)} – ${short(end)}`
}

const TODAY = new Date()

export function DateRangePicker({
  from,
  to,
  onApply,
  onClear,
}: {
  from: string | null
  to: string | null
  onApply: (from: string, to: string) => void
  onClear: () => void
}) {
  const [open, setOpen] = useState(false)
  const [range, setRange] = useState<DateRange | undefined>(undefined)
  const [month, setMonth] = useState<Date>(TODAY)
  const [error, setError] = useState<string | null>(null)

  const openPicker = () => {
    const start = toDate(from)
    const end = toDate(to)
    setRange(start && end ? { from: start, to: end } : start ? { from: start } : undefined)
    setMonth(start ?? TODAY)
    setError(null)
    setOpen(true)
  }

  const label = useMemo(() => formatRange(from, to), [from, to])
  const active = Boolean(from && to)

  const apply = () => {
    if (!range?.from || !range?.to) {
      setError("Choose both a start and end date.")
      return
    }
    const start = toDateValue(range.from)
    const end = toDateValue(range.to)
    if (end < start) {
      setError("The end date must be on or after the start date.")
      return
    }
    const span = (range.to.getTime() - range.from.getTime()) / 86_400_000
    if (span > 366) {
      setError("Choose a range of one year or less.")
      return
    }
    onApply(start, end)
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={openPicker}
          className={cn(
            "h-9 gap-2 rounded-full px-3 text-xs",
            active && "border-primary/40 bg-primary-soft/70 text-primary-strong",
          )}
          aria-label="Choose a custom date range"
        >
          <CalendarRange className="size-3.5" />
          <span className="max-w-40 truncate">{label}</span>
        </Button>
      </PopoverTrigger>

      <PopoverContent align="end" className="w-auto overflow-hidden rounded-xl p-0">
        <Calendar
          mode="range"
          month={month}
          onMonthChange={setMonth}
          selected={range}
          onSelect={(next) => {
            setRange(next)
            setError(null)
          }}
          disabled={{ after: TODAY }}
          numberOfMonths={1}
          defaultMonth={range?.from ?? TODAY}
          className="p-3"
        />

        <div className="flex items-center justify-between gap-2 border-t border-border/60 px-3 py-2.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-xs"
            onClick={() => {
              setRange(undefined)
              setError(null)
              onClear()
              setOpen(false)
            }}
            disabled={!active && !range?.from}
          >
            <RotateCcw className="size-3.5" />
            Clear
          </Button>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-2 text-xs"
              onClick={() => {
                setRange({ from: TODAY, to: TODAY })
                setMonth(TODAY)
                setError(null)
              }}
            >
              Today
            </Button>
            <Button type="button" size="sm" className="h-8 px-3 text-xs" onClick={apply}>
              Apply range
            </Button>
          </div>
        </div>

        {error && (
          <p role="alert" className="border-t border-destructive/20 bg-destructive/5 px-3 py-2 text-xs font-medium text-destructive">
            {error}
          </p>
        )}
      </PopoverContent>
    </Popover>
  )
}
