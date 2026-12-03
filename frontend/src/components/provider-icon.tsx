import {
  AudioLines,
  Bot,
  Braces,
  Brain,
  Code2,
  Cpu,
  Fish,
  Globe2,
  Route,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Zap,
} from "lucide-react"

import { cn } from "@/lib/utils"

const ICONS: Record<string, { Icon: typeof Sparkles; tone: string }> = {
  openai: { Icon: Sparkles, tone: "bg-emerald-400/15 text-emerald-300" },
  anthropic: { Icon: Brain, tone: "bg-orange-400/15 text-orange-300" },
  google: { Icon: Globe2, tone: "bg-sky-400/15 text-sky-300" },
  deepseek: { Icon: Braces, tone: "bg-indigo-400/15 text-indigo-300" },
  commandcode: { Icon: Terminal, tone: "bg-fuchsia-400/15 text-fuchsia-300" },
  "opencode-go": { Icon: Code2, tone: "bg-teal-400/15 text-teal-300" },
  "opencode-zen": { Icon: Code2, tone: "bg-teal-400/15 text-teal-300" },
  mimo: { Icon: Cpu, tone: "bg-amber-400/15 text-amber-300" },
  openrouter: { Icon: Route, tone: "bg-cyan-400/15 text-cyan-300" },
  groq: { Icon: Zap, tone: "bg-yellow-400/15 text-yellow-300" },
  fish: { Icon: Fish, tone: "bg-cyan-400/15 text-cyan-300" },
  elevenlabs: { Icon: AudioLines, tone: "bg-violet-400/15 text-violet-300" },
  custom: { Icon: SlidersHorizontal, tone: "bg-muted text-muted-foreground" },
}

export function ProviderIcon({ id, className }: { id: string; className?: string }) {
  const entry = ICONS[id] ?? { Icon: Bot, tone: "bg-muted text-muted-foreground" }
  const Icon = entry.Icon
  return (
    <span
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-white/5",
        entry.tone,
        className,
      )}
      aria-hidden
    >
      <Icon className="size-3.5" />
    </span>
  )
}
