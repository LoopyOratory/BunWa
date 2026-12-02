import { useRef, useState } from "react"
import { Loader2, Upload } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { agentApi, type ParsedSkillDraft } from "@/lib/agents-api"

/**
 * One upload control for both the create wizard and the agent editor. The
 * server does the parsing so a ZIP with a dozen skills costs one request and
 * the same rules apply everywhere.
 */
export function SkillImportButton({
  onImported,
  disabled = false,
}: {
  onImported: (skills: ParsedSkillDraft[]) => Promise<void> | void
  disabled?: boolean
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length) return
    setBusy(true)
    try {
      const imported: ParsedSkillDraft[] = []
      for (const file of Array.from(files)) {
        const result = await agentApi.parseSkillUpload(file)
        imported.push(...result.skills)
        if (result.warnings.length) {
          toast.warning(result.warnings[0], {
            description:
              result.warnings.length > 1
                ? `${result.warnings.length - 1} more file${result.warnings.length === 2 ? "" : "s"} skipped.`
                : undefined,
          })
        }
      }
      if (!imported.length) {
        toast.error("No skills were found in that file")
        return
      }
      await onImported(imported)
      toast.success(`Imported ${imported.length} skill${imported.length === 1 ? "" : "s"}`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not import the skill file")
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ""
    }
  }

  return (
    <div className="space-y-1.5">
      <input
        ref={inputRef}
        type="file"
        accept=".md,.markdown,.zip,text/markdown,application/zip"
        multiple
        className="sr-only"
        aria-label="Import skills from Markdown or ZIP files"
        onChange={(event) => void handleFiles(event.target.files)}
      />
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={disabled || busy}
        onClick={() => inputRef.current?.click()}
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
        {busy ? "Reading…" : "Import .md or .zip"}
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        One Markdown file is one skill; a ZIP can hold many · up to 5 MB
      </p>
    </div>
  )
}
