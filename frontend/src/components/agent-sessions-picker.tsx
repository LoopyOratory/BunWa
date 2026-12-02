import { useState } from "react"
import { Check, ChevronDown, MessageSquare } from "lucide-react"

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"

export interface SessionOption {
  name: string
  /** Set when another agent already answers on this session. */
  owner?: string | null
}

/**
 * Multi-select for the WhatsApp accounts an agent answers on. Selecting none
 * means the agent does not reply at all; selecting several is the point.
 */
export function AgentSessionsPicker({
  value,
  options,
  onToggle,
  disabled = false,
  label = "Reply sessions",
}: {
  value: string[]
  options: SessionOption[]
  onToggle: (name: string) => void
  disabled?: boolean
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const summary =
    value.length === 0 ? "No sessions" : value.length === 1 ? value[0] : `${value[0]} +${value.length - 1}`

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          title={value.length ? value.join(", ") : "Choose reply sessions"}
          className={cn(
            "inline-flex max-w-[18rem] items-center gap-1.5 rounded-full border border-border/70 bg-muted/30 px-2.5 py-1 text-xs font-medium transition hover:border-primary/40 hover:text-foreground disabled:opacity-60",
            value.length === 0 && "text-muted-foreground",
          )}
        >
          <MessageSquare className="size-3.5 shrink-0" />
          <span className="truncate">{summary}</span>
          <ChevronDown className="size-3.5 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-1.5">
        <p className="px-2 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {label}
        </p>
        <div className="max-h-64 space-y-0.5 overflow-y-auto">
          {options.length === 0 && (
            <p className="px-2 py-2 text-xs text-muted-foreground">No WhatsApp sessions yet.</p>
          )}
          {options.map((option) => {
            const checked = value.includes(option.name)
            const blocked = Boolean(option.owner) && !checked
            return (
              <button
                key={option.name}
                type="button"
                disabled={blocked}
                onClick={() => onToggle(option.name)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition hover:bg-muted/60 disabled:cursor-not-allowed disabled:opacity-55",
                  checked && "text-foreground",
                )}
              >
                <span
                  className={cn(
                    "grid size-4 shrink-0 place-items-center rounded border border-border",
                    checked && "border-primary bg-primary text-primary-foreground",
                  )}
                >
                  {checked && <Check className="size-3" />}
                </span>
                <span className="min-w-0 flex-1 truncate">{option.name}</span>
                {blocked && (
                  <span className="shrink-0 text-[10px] text-muted-foreground">used by {option.owner}</span>
                )}
              </button>
            )
          })}
        </div>
        <p className="border-t border-border/60 px-2 pb-1 pt-2 text-[11px] leading-4 text-muted-foreground">
          The agent answers on every selected account. One account can only belong to one agent.
        </p>
      </PopoverContent>
    </Popover>
  )
}
