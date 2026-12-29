import { useEffect, useRef, type ReactNode } from "react"
import { html } from "react-strict-dom"
import { CenteredCardPage } from "~/shared/components/CenteredCardPage/CenteredCardPage"
import { Heading, Stack, StatusIcon, Text } from "@greenharness/greenrack-ui"

type ErrorCardTone = "error" | "warning" | "info" | "success"

interface ErrorCardProps {
  icon?: "x-circle" | "clock" | "check-done"
  title: string
  message: string
  tone?: ErrorCardTone
  action?: ReactNode
  /** Move focus to the title on mount, for a card that replaces what the person was looking at. */
  focusTitle?: boolean
}

export function ErrorCard({
  icon = "x-circle",
  title,
  message,
  tone = "error",
  action,
  focusTitle = false,
}: ErrorCardProps) {
  const titleRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (focusTitle) titleRef.current?.focus()
  }, [focusTitle])
  return (
    <CenteredCardPage>
      {/* StatusIcon stays outside the Stack: it is inline-flex and carries its
          own bottom margin, so a flex parent would blockify it to full width
          and centre the glyph away from the left-aligned text below. */}
      <StatusIcon name={icon} variant={tone} />
      {/* Card lays its children out with no rhythm of its own, so the gaps have
          to come from a Stack — same as every other CenteredCardPage screen.
          Without it the message sits flush against the action button. */}
      <Stack gap="lg">
        <Stack gap="sm">
          {/* Focus lands on the heading's own wrapper, as StepHeading does, so no ring outlines the page. */}
          <html.div ref={titleRef} tabIndex={focusTitle ? -1 : undefined}>
            <Heading level={1}>{title}</Heading>
          </html.div>
          <Text variant="bodyLg" color="muted" as="p">
            {message}
          </Text>
        </Stack>
        {action}
      </Stack>
    </CenteredCardPage>
  )
}
