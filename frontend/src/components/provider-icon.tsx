import { SlidersHorizontal } from "lucide-react"

import { cn } from "@/lib/utils"

type Logo = { src: string; invert?: boolean }

/**
 * Real provider marks. The tile is fixed per provider; the label, base URL and
 * model next to it remain editable in the form.
 */
const LOGOS: Record<string, Logo> = {
  openai: { src: "/provider-logos/openai.svg", invert: true },
  anthropic: { src: "/provider-logos/anthropic.svg", invert: true },
  google: { src: "/provider-logos/googlegemini.svg" },
  deepseek: { src: "/provider-logos/deepseek.svg" },
  commandcode: { src: "/provider-logos/commandcode.svg", invert: true },
  "opencode-go": { src: "/provider-logos/opencode.png" },
  "opencode-zen": { src: "/provider-logos/opencode.png" },
  mimo: { src: "/provider-logos/xiaomi.svg" },
  openrouter: { src: "/provider-logos/openrouter.svg" },
  groq: { src: "/provider-logos/groq.svg" },
  fish: { src: "/provider-logos/fishaudio.svg" },
  elevenlabs: { src: "/provider-logos/elevenlabs.svg", invert: true },
}

export function ProviderIcon({ id, className }: { id: string; className?: string }) {
  const logo = LOGOS[id]
  return (
    <span
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-md border border-white/10 bg-white/5",
        className,
      )}
      aria-hidden
    >
      {logo ? (
        <img
          src={logo.src}
          alt=""
          className={cn("size-4 object-contain", logo.invert && "invert")}
          loading="lazy"
        />
      ) : (
        <SlidersHorizontal className="size-3.5 text-muted-foreground" />
      )}
    </span>
  )
}
