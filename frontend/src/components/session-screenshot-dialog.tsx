import { Loader2, MonitorSmartphone, RefreshCw } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"

export interface ScreenshotState {
  session: string
  image: string | null
  error: string | null
}

/**
 * The screenshot exists only while this dialog is open. The parent drops the
 * state on close, so nothing is cached in the app or written to disk.
 */
export function SessionScreenshotDialog({
  state,
  onClose,
  onRestart,
  restarting = false,
}: {
  state: ScreenshotState | null
  onClose: () => void
  onRestart?: () => void
  restarting?: boolean
}) {
  // Unmount completely on close: no empty dialog, no base64 left in the tree.
  if (!state) return null
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MonitorSmartphone className="size-4 text-primary" />
            {state.session ? `${state.session} · screen` : "Session screen"}
          </DialogTitle>
          <DialogDescription>
            Temporary preview of the browser behind this session. It is discarded when you close this dialog.
          </DialogDescription>
        </DialogHeader>

        {state.image ? (
          <img
            src={state.image}
            alt={`Screenshot of the ${state.session} session`}
            className="max-h-[70vh] w-full rounded-xl border border-border/70 bg-muted/20 object-contain"
          />
        ) : state.error ? (
          <div className="space-y-3 rounded-xl border border-destructive/20 bg-destructive/5 px-3 py-3">
            <p className="text-sm text-destructive">{state.error}</p>
            {onRestart && (
              <Button variant="outline" size="sm" onClick={onRestart} disabled={restarting}>
                {restarting ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
                {restarting ? "Restarting the session…" : "Restart session and try again"}
              </Button>
            )}
          </div>
        ) : (
          <div className="grid h-64 place-items-center rounded-xl border border-dashed border-border/70 bg-muted/10">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {restarting ? "Restarting the session…" : "Capturing the session screen…"}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
