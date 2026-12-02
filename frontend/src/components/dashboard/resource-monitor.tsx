import { useCallback, useEffect, useMemo, useState } from "react"
import { Cpu, HardDrive, MemoryStick, RefreshCw, Server } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { SectionHeading, Skeleton } from "@/components/primitives"
import { api, type DashboardRange, type DashboardSession, type ResourceSnapshot } from "@/lib/api"
import { cn } from "@/lib/utils"

const POLL_MS = 10_000

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB"
  const units = ["B", "KB", "MB", "GB", "TB"]
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

function ratioTone(ratio: number): string {
  if (ratio >= 0.9) return "bg-destructive"
  if (ratio >= 0.7) return "bg-warning"
  return "bg-primary"
}

function StatusDot({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        status === "WORKING"
          ? "bg-success"
          : status === "STOPPED"
            ? "bg-muted-foreground/50"
            : "bg-warning",
      )}
    />
  )
}

function GaugeCard({
  icon,
  label,
  value,
  hint,
  ratio,
}: {
  icon: React.ReactNode
  label: string
  value: string
  hint: string
  ratio?: number
}) {
  return (
    <Card className="border-border/70 bg-card/70">
      <CardContent className="space-y-2 p-4">
        <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {icon}
          {label}
        </div>
        <p className="font-heading text-xl font-semibold tabular-nums">{value}</p>
        {typeof ratio === "number" && (
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className={cn("h-full rounded-full transition-[width] duration-500", ratioTone(ratio))}
              style={{ width: `${Math.min(100, Math.max(0, ratio * 100))}%` }}
            />
          </div>
        )}
        <p className="text-[11px] leading-4 text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  )
}

/**
 * Host + per-session resource usage. Chrome-based sessions expose their own
 * processes; BUNWEB sessions run inside Bun and are marked "in Bun process".
 */
export function ResourceMonitor({
  sessions,
  range,
}: {
  sessions: DashboardSession[]
  range: DashboardRange
}) {
  const [data, setData] = useState<ResourceSnapshot | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    try {
      const next = await api.getDashboardResources()
      setData(next)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load resource usage")
    }
  }, [])

  useEffect(() => {
    const first = setTimeout(() => void load(), 0)
    const interval = setInterval(() => void load(), POLL_MS)
    return () => {
      clearTimeout(first)
      clearInterval(interval)
    }
  }, [load])

  const byName = useMemo(() => {
    const map = new Map<string, DashboardSession>()
    for (const session of sessions) map.set(session.name, session)
    return map
  }, [sessions])

  const refresh = async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  const memoryRatio = data ? data.system.memory.usedBytes / data.system.memory.totalBytes : 0
  const diskRatio =
    data?.system.disk && data.system.disk.totalBytes > 0
      ? data.system.disk.usedBytes / data.system.disk.totalBytes
      : 0
  const cpuRatio = data ? data.system.load.one / Math.max(1, data.system.cpuCount) : 0
  const maxSessionRss = data
    ? Math.max(1, ...data.sessions.map((session) => session.rssBytes))
    : 1

  return (
    <section className="space-y-3">
      <SectionHeading
        title="Resources"
        description="Host, process and per-session usage. Browser figures are summed across each session's Chrome processes."
        action={
          <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={refreshing}>
            <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
            Refresh
          </Button>
        }
      />

      {error && !data ? (
        <Card className="border-destructive/30 bg-destructive/5">
          <CardContent className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm text-destructive">
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              Retry
            </Button>
          </CardContent>
        </Card>
      ) : !data ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((item) => (
            <Skeleton key={item} className="h-24 w-full rounded-lg" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <GaugeCard
            icon={<Cpu className="size-3.5" />}
            label="CPU load"
            value={data.system.load.one.toFixed(2)}
            hint={`${Math.round(cpuRatio * 100)}% of ${data.system.cpuCount} cores · 5m ${data.system.load.five.toFixed(2)} · 15m ${data.system.load.fifteen.toFixed(2)}`}
            ratio={cpuRatio}
          />
          <GaugeCard
            icon={<MemoryStick className="size-3.5" />}
            label="Memory"
            value={`${formatBytes(data.system.memory.usedBytes)} / ${formatBytes(data.system.memory.totalBytes)}`}
            hint={`${Math.round(memoryRatio * 100)}% used · swap ${formatBytes(data.system.swap.usedBytes)}`}
            ratio={memoryRatio}
          />
          <GaugeCard
            icon={<HardDrive className="size-3.5" />}
            label="Disk"
            value={
              data.system.disk
                ? `${formatBytes(data.system.disk.usedBytes)} / ${formatBytes(data.system.disk.totalBytes)}`
                : "Unavailable"
            }
            hint={
              data.system.disk
                ? `${Math.round(diskRatio * 100)}% used · ${data.system.disk.path.split("/").filter(Boolean).pop() ?? "session"} volume`
                : "Could not read the session volume"
            }
            ratio={data.system.disk ? diskRatio : undefined}
          />
          <GaugeCard
            icon={<Server className="size-3.5" />}
            label="Process CPU"
            value={`${data.process.cpuPercent.toFixed(1)}%`}
            hint={`RSS ${formatBytes(data.process.rssBytes)} · heap ${formatBytes(data.process.heapUsedBytes)} · up ${formatUptime(data.process.uptimeSeconds)}`}
            ratio={data.process.cpuPercent / 100}
          />
        </div>
      )}

      <Card className="border-border/70 bg-card/70">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              Per-session usage
              <Badge variant="outline">{data?.sessions.length ?? sessions.length}</Badge>
            </CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Chrome process metrics per session · sends for the selected {range} range.
            </p>
          </div>
        </CardHeader>
        <CardContent className="p-0 pb-1">
          <div className="divide-y divide-border/40 md:hidden">
            {(data?.sessions ?? []).map((usage) => {
              const summary = byName.get(usage.name)
              return (
                <div key={usage.name} className="space-y-2.5 px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-medium">
                      <StatusDot status={usage.status} />
                      {usage.name}
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      {usage.engine} · {usage.status.toLowerCase()}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    <div>
                      <div className="text-muted-foreground">Memory</div>
                      {usage.inProcess ? (
                        <div className="text-muted-foreground">in Bun process</div>
                      ) : usage.rssBytes > 0 ? (
                        <>
                          <div className="font-medium tabular-nums">{formatBytes(usage.rssBytes)}</div>
                          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-primary"
                              style={{ width: `${Math.min(100, (usage.rssBytes / maxSessionRss) * 100)}%` }}
                            />
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {usage.processes} Chrome process{usage.processes === 1 ? "" : "es"}
                          </div>
                        </>
                      ) : (
                        <div className="text-muted-foreground">—</div>
                      )}
                    </div>
                    <div>
                      <div className="text-muted-foreground">CPU</div>
                      <div className="font-medium tabular-nums">
                        {usage.cpuPercent > 0 ? `${usage.cpuPercent.toFixed(0)}%` : "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Disk</div>
                      <div className="font-medium tabular-nums">{formatBytes(usage.diskBytes)}</div>
                    </div>
                    <div>
                      <div className="text-muted-foreground">Sends</div>
                      <div className="font-medium tabular-nums">
                        {summary ? summary.counts.sent : "—"}
                        {summary && summary.counts.failed > 0 && (
                          <span className="font-normal text-destructive"> · {summary.counts.failed} failed</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-border/60 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">Session</th>
                <th className="px-4 py-2 text-right font-medium">Memory</th>
                <th className="px-4 py-2 text-right font-medium">CPU</th>
                <th className="px-4 py-2 text-right font-medium">Disk</th>
                <th className="px-4 py-2 text-right font-medium">Sends</th>
              </tr>
            </thead>
            <tbody>
              {(data?.sessions ?? []).map((usage) => {
                const summary = byName.get(usage.name)
                return (
                  <tr key={usage.name} className="border-b border-border/40 last:border-0">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1.5 font-medium">
                        <StatusDot status={usage.status} />
                        {usage.name}
                      </div>
                      <div className="pl-3 text-[11px] text-muted-foreground">
                        {usage.engine} · {usage.status.toLowerCase()}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {usage.inProcess ? (
                        <span className="text-xs text-muted-foreground">in Bun process</span>
                      ) : usage.rssBytes > 0 ? (
                        <div className="space-y-1">
                          <div className="tabular-nums">{formatBytes(usage.rssBytes)}</div>
                          <div className="ml-auto h-1 w-24 overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-primary"
                              style={{ width: `${Math.min(100, (usage.rssBytes / maxSessionRss) * 100)}%` }}
                            />
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {usage.processes} Chrome process{usage.processes === 1 ? "" : "es"}
                          </div>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {usage.cpuPercent > 0 ? (
                        <span className="tabular-nums" title="Average since the browser processes started, summed across them">
                          {usage.cpuPercent.toFixed(0)}%
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatBytes(usage.diskBytes)}</td>
                    <td className="px-4 py-2.5 text-right text-xs">
                      {summary ? (
                        <span className="tabular-nums">
                          {summary.counts.sent} sent
                          {summary.counts.failed > 0 && (
                            <span className="text-destructive"> · {summary.counts.failed} failed</span>
                          )}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                )
              })}
              {data && data.sessions.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-sm text-muted-foreground">
                    No sessions to report.
                  </td>
                </tr>
              )}
            </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </section>
  )
}
