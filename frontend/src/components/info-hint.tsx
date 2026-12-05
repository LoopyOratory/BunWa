import type { ReactNode } from "react"
import { Info } from "lucide-react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

/**
 * A small info icon that carries the sentence we would otherwise print under
 * a field. Behaviour notes and security details belong here, not in permanent
 * body copy.
 */
export function InfoHint({
  children,
  label = "More information",
}: {
  children: ReactNode
  label?: string
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
        >
          <Info className="size-3.5" strokeWidth={1.75} />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-72 text-xs leading-5">{children}</TooltipContent>
    </Tooltip>
  )
}
