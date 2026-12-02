import { useState } from "react"

import type { ScreenshotState } from "@/components/session-screenshot-dialog"
import { api } from "@/lib/api"

function friendlyScreenshotError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (/Protocol error|Internal error|Target closed|Session closed/i.test(message)) {
    return "The browser behind this session stopped responding. Restart it to capture the screen again."
  }
  return message || "Failed to take the screenshot"
}

/**
 * Shared by the Dashboard and Sessions pages. The image lives in this state
 * only; `close()` drops it, which unmounts the dialog and frees the data URL.
 */
export function useSessionScreenshot() {
  const [state, setState] = useState<ScreenshotState | null>(null)
  const [restarting, setRestarting] = useState(false)

  const capture = async (name: string) => {
    try {
      const data = await api.getScreenshot(name)
      if (!data?.screenshot) throw new Error("Screenshot not available")
      const raw = data.screenshot
      setState((current) =>
        current?.session === name
          ? { ...current, image: raw.startsWith("data:") ? raw : `data:image/png;base64,${raw}`, error: null }
          : current,
      )
    } catch (error) {
      setState((current) =>
        current?.session === name ? { ...current, error: friendlyScreenshotError(error) } : current,
      )
    }
  }

  const open = (name: string) => {
    setRestarting(false)
    setState({ session: name, image: null, error: null })
    void capture(name)
  }

  const restart = async () => {
    const name = state?.session
    if (!name) return
    setRestarting(true)
    setState({ session: name, image: null, error: null })
    try {
      await api.restartSession(name)
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        const session = await api.getSession(name)
        if (session.status === "WORKING") break
        if (session.status === "STOPPED" || session.status === "FAILED") {
          throw new Error(`Session ${name} is ${session.status.toLowerCase()}. Start it, then try again.`)
        }
        if (attempt === 29) throw new Error(`Session ${name} did not become ready in time.`)
      }
      await capture(name)
    } catch (error) {
      setState((current) =>
        current?.session === name ? { ...current, error: friendlyScreenshotError(error) } : current,
      )
    } finally {
      setRestarting(false)
    }
  }

  const close = () => {
    setState(null)
    setRestarting(false)
  }

  return { state, restarting, open, restart, close }
}
