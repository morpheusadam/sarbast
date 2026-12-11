"use client"

import { Toast } from "@base-ui/react/toast"
import { useDirection } from "@base-ui/react/direction-provider"
import { XIcon } from "lucide-react"
import type { ReactNode } from "react"
import { cn } from "../../lib/utils"

function ToastList({ closeLabel }: { closeLabel: string }) {
  const { toasts } = Toast.useToastManager()
  return toasts.map((toast) => (
    <Toast.Root
      key={toast.id}
      toast={toast}
      data-slot="toast"
      className={cn(
        "absolute end-0 bottom-0 flex w-full items-start gap-3 rounded-lg border bg-popover p-3 text-small text-popover-foreground shadow-lg transition-all duration-200 [transform:translateY(calc(var(--toast-index)*-0.6rem))_scale(calc(1-var(--toast-index)*0.04))] data-ending-style:opacity-0 data-starting-style:translate-y-4 data-starting-style:opacity-0 data-[type=error]:border-destructive/40 data-[type=success]:border-posted/40 data-[type=warning]:border-warning/50",
      )}
    >
      <Toast.Content className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Toast.Title className="font-semibold" />
        <Toast.Description className="text-muted-foreground" />
        {toast.actionProps ? (
          <Toast.Action className="mt-1 self-start text-small font-medium text-primary hover:underline" />
        ) : null}
      </Toast.Content>
      <Toast.Close aria-label={closeLabel} className="rounded-md p-1 text-muted-foreground hover:bg-muted">
        <XIcon aria-hidden className="size-4" />
      </Toast.Close>
    </Toast.Root>
  ))
}

/** Toast provider + viewport. Screens call `useToast().add({ title, type })`. */
function Toaster({ children, closeLabel }: { children: ReactNode; closeLabel: string }) {
  const dir = useDirection()
  return (
    <Toast.Provider limit={3} timeout={4000}>
      {children}
      <Toast.Portal>
        <Toast.Viewport dir={dir} className="fixed end-4 bottom-4 max-md:bottom-[calc(var(--bottomnav-h)+0.5rem)] z-[60] w-[min(22rem,calc(100vw-2rem))]">
          <ToastList closeLabel={closeLabel} />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  )
}

const useToast = Toast.useToastManager

export { Toaster, useToast }
