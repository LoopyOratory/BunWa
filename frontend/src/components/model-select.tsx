import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { PROVIDER_PRESETS } from "@/lib/provider-presets"

const DEFAULT_VALUE = "__default__"
const NONE_VALUE = "__none__"

type ModelOption = { model: string; label: string }

/** Unique models from the provider presets, with the provider shown in the row. */
const MODEL_OPTIONS: ModelOption[] = (() => {
  const seen = new Set<string>()
  const options: ModelOption[] = []
  for (const preset of PROVIDER_PRESETS) {
    const model = preset.model.trim()
    if (!model || seen.has(model)) continue
    seen.add(model)
    options.push({ model, label: preset.label })
  }
  return options.sort((a, b) => a.model.localeCompare(b.model))
})()

export function ModelSelect({
  id,
  value,
  onChange,
  fallback = false,
}: {
  id?: string
  value: string
  onChange: (value: string) => void
  fallback?: boolean
}) {
  const empty = fallback ? NONE_VALUE : DEFAULT_VALUE
  const current = value || empty
  const currentIsKnown = !value || MODEL_OPTIONS.some((option) => option.model === value)

  return (
    <Select
      value={current}
      onValueChange={(next) => onChange(next === empty ? "" : next)}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={fallback ? "No fallback" : "Platform default"} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={empty}>{fallback ? "No fallback" : "Platform default"}</SelectItem>
        {!currentIsKnown && (
          <SelectItem value={value}>
            {value} <span className="text-muted-foreground">· current</span>
          </SelectItem>
        )}
        {MODEL_OPTIONS.map((option) => (
          <SelectItem key={option.model} value={option.model}>
            {option.model} <span className="text-muted-foreground">· {option.label}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
