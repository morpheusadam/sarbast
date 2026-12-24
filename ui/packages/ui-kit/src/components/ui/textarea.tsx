import * as React from "react"
import { cn } from "../../lib/utils"
import { hintPlaceholder, useExampleHints } from "../../lib/example-hints"

type TextareaProps = React.ComponentProps<"textarea"> & {
  /** R1: example text shown as the placeholder while the "example hints" setting is on. */
  example?: string
}

function Textarea({ className, example, placeholder, ...props }: TextareaProps) {
  const [hintsOn] = useExampleHints()
  return (
    <textarea
      placeholder={hintPlaceholder(hintsOn, example, placeholder)}
      data-slot="textarea"
      placeholder={hintPlaceholder(hintsOn, example, placeholder)}
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-body outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
