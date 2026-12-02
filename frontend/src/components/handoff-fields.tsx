import { useId, useMemo, useState } from "react"
import { Check, Loader2, Plus, RefreshCw, ShieldCheck, X } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import type { HandoffDraft, HandoffGroupState } from "@/lib/handoff"

function normalizeRecipient(raw: string): string {
  return raw.trim().replace(/\s+/g, " ")
}

/**
 * A small tag input: phones and handles are added with Enter or a comma, and
 * stay editable before the group is created. Multiple admins are first-class.
 */
function AdminRecipientInput({
  value,
  onChange,
  disabled,
}: {
  value: string[]
  onChange: (next: string[]) => void
  disabled?: boolean
}) {
  const [draft, setDraft] = useState("")
  const inputId = useId()

  const add = (raw: string) => {
    const parts = raw
      .split(/[\n,;]+/)
      .map(normalizeRecipient)
      .filter(Boolean)
    if (!parts.length) return
    const seen = new Set(value.map((item) => item.toLowerCase()))
    const next = [...value]
    for (const part of parts) {
      if (seen.has(part.toLowerCase())) continue
      seen.add(part.toLowerCase())
      next.push(part)
    }
    onChange(next.slice(0, 20))
    setDraft("")
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={inputId}>Admin phone numbers or handles</Label>
      <div className={cn(
        "rounded-xl border border-border/70 bg-background/60 p-2 transition-colors focus-within:border-primary/50",
        disabled && "opacity-60",
      )}>
        {value.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {value.map((recipient) => (
              <span
                key={recipient}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-primary/20 bg-primary/8 px-2.5 py-1 text-xs font-medium text-primary-strong"
              >
                <span className="truncate">{recipient}</span>
                <button
                  type="button"
                  className="rounded-full p-0.5 text-primary-strong/70 transition hover:bg-primary/15 hover:text-primary-strong"
                  aria-label={`Remove ${recipient}`}
                  onClick={() => onChange(value.filter((item) => item !== recipient))}
                  disabled={disabled}
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2">
          <Input
            id={inputId}
            value={draft}
            disabled={disabled}
            placeholder="e.g. 233509981202 or @ama"
            className="h-8 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
            onChange={(event) => {
              const next = event.target.value
              if (next.includes(",") || next.includes("\n") || next.includes(";")) add(next)
              else setDraft(next)
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === ",") {
                event.preventDefault()
                add(draft)
              } else if (event.key === "Backspace" && !draft && value.length) {
                onChange(value.slice(0, -1))
              }
            }}
            onBlur={() => add(draft)}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Add admin recipient"
            disabled={disabled || !draft.trim() || value.length >= 20}
            onClick={() => add(draft)}
          >
            <Plus className="size-3.5" />
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Use the country code (for example 233…). WhatsApp handles such as @ama are resolved from
        the session&apos;s contacts. Add as many admins as needed.
      </p>
    </div>
  )
}

export function HandoffFields({
  value,
  onChange,
  agentName,
  sessions = [],
  group,
  onResolve,
  resolving = false,
  disabled = false,
}: {
  value: HandoffDraft
  onChange: (next: HandoffDraft) => void
  agentName: string
  sessions?: string[]
  group?: HandoffGroupState
  onResolve?: () => void
  resolving?: boolean
  disabled?: boolean
}) {
  const sessionListId = useId()
  const sessionChoices = useMemo(() => {
    const names = [...sessions]
    if (value.session && !names.includes(value.session)) names.unshift(value.session)
    return names
  }, [sessions, value.session])
  const preview = value.groupName.trim()
  || `BunWa Handoff · ${value.session.trim() || "session"} · ${agentName.trim() || "agent"}`

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-border/70 bg-muted/20 p-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="size-4 text-primary" />
            Human handoff group
          </p>
          <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
            When a customer asks for a person, the agent posts the customer, session and last
            message to a WhatsApp group. Add the admins who should receive it.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Enabled</span>
          <Switch
            checked={value.enabled}
            onCheckedChange={(enabled) => onChange({ ...value, enabled })}
            disabled={disabled}
            aria-label="Enable human handoff"
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${sessionListId}-session`}>Group created by</Label>
          <Select
            value={value.session}
            onValueChange={(session) => onChange({ ...value, session })}
            disabled={disabled || !value.enabled}
          >
            <SelectTrigger id={`${sessionListId}-session`} className="w-full">
              <SelectValue placeholder="Choose a session" />
            </SelectTrigger>
            <SelectContent>
              {sessionChoices.map((session) => (
                <SelectItem key={session} value={session}>
                  {session}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            The account that creates and owns the handoff group. Its bot must be a member.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${sessionListId}-name`}>Group name</Label>
          <Input
            id={`${sessionListId}-name`}
            value={value.groupName}
            onChange={(event) => onChange({ ...value, groupName: event.target.value })}
            placeholder="Leave blank for the unique default"
            disabled={disabled || !value.enabled}
            maxLength={25}
          />
          <p className="text-xs text-muted-foreground">
            Exact subject is the lookup key. Leave blank for the deterministic name.
          </p>
        </div>
      </div>

      <AdminRecipientInput
        value={value.admins}
        onChange={(admins) => onChange({ ...value, admins })}
        disabled={disabled || !value.enabled}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 px-3 py-2.5">
        <div>
          <p className="text-sm font-medium">Create the group if it is missing</p>
          <p className="text-xs text-muted-foreground">Existing groups with the exact name are reused.</p>
        </div>
        <Switch
          checked={value.createIfMissing}
          onCheckedChange={(createIfMissing) => onChange({ ...value, createIfMissing })}
          disabled={disabled || !value.enabled}
          aria-label="Create the handoff group if it is missing"
        />
      </div>

      <div className="rounded-xl border border-dashed border-border/70 bg-muted/10 px-3 py-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Group preview</p>
        <p className="mt-1 break-words font-mono text-xs text-foreground">{preview}</p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          A short fingerprint is appended automatically so two agents with the same name never share a group.
        </p>
      </div>

      {group?.groupId && (
        <div className="space-y-2 rounded-xl border border-success-border/60 bg-success-bg/40 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary" className="gap-1">
              <Check className="size-3" />
              Group resolved
            </Badge>
            <span className="break-all font-mono text-xs text-muted-foreground">{group.groupId}</span>
          </div>
          {group.groupName && <p className="text-xs text-foreground">{group.groupName}</p>}
          {group.resolvedAt && (
            <p className="text-[11px] text-muted-foreground">
              Checked {new Date(group.resolvedAt).toLocaleString()}
            </p>
          )}
        </div>
      )}
      {group?.lastError && (
        <p role="alert" className="rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          {group.lastError}
        </p>
      )}

      {onResolve && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onResolve}
            disabled={resolving || disabled || !value.enabled || !value.session.trim() || value.admins.length === 0}
          >
            {resolving ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            {resolving ? "Finding group…" : "Find or create group"}
          </Button>
        </div>
      )}
    </div>
  )
}
