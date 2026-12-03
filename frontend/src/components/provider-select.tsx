import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ProviderIcon } from "@/components/provider-icon"
import { type ProviderPreset } from "@/lib/provider-presets"

export function ProviderSelect({
  id,
  value,
  presets,
  onPick,
  placeholder = "Choose a provider",
}: {
  id?: string
  value: string
  presets: ProviderPreset[]
  onPick: (preset: ProviderPreset) => void
  placeholder?: string
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        const preset = presets.find((entry) => entry.id === next)
        if (preset) onPick(preset)
      }}
    >
      <SelectTrigger id={id} className="w-full gap-2">
        <ProviderIcon id={value} />
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {presets.map((preset) => (
          <SelectItem key={preset.id} value={preset.id}>
            <span className="flex items-center gap-2">
              <ProviderIcon id={preset.id} className="size-5" />
              {preset.label}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
