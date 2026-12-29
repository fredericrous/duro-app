import type { ReactNode } from "react"
import { useOutletContext } from "react-router"

/** The admin layout's side panel, handed to its child routes through the Outlet context. */
export interface AdminSidePanelContext {
  open: boolean
  onOpenChange: (open: boolean) => void
  content: ReactNode | null
  setContent: (content: ReactNode | null) => void
  /** Register a callback that fires when panel is closed externally (ESC, close button) */
  onCloseRef: React.MutableRefObject<(() => void) | null>
}

export function useAdminSidePanel() {
  return useOutletContext<AdminSidePanelContext>()
}
