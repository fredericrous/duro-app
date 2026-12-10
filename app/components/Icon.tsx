import { html } from "react-strict-dom"

interface IconProps {
  svg: string
  size?: number
}

/**
 * App icons arrive as raw SVG markup from the app catalog, and an account that
 * can write a DashboardApp controls that markup. It is therefore never put in
 * the DOM: an SVG loaded through <img> runs no script and loads no external
 * resource, whatever it carries (`<script>`, `onload=`, `<foreignObject>`).
 * A sanitiser would be an allow-list to keep current; the image sandbox is
 * the browser's own and has no list.
 */
export function svgDataUrl(svg: string): string {
  // holds-until: a themed (currentColor) icon path replaces this; follow-up filed with an-t130's closure.
  // Inline markup tolerates a missing namespace; a standalone image does not.
  const root = /<svg\b[^>]*>/.exec(svg)?.[0]
  if (root && !/\sxmlns=/.test(root))
    svg = svg.replace(root, root.replace(/^<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"'))
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export function Icon({ svg, size = 24 }: IconProps) {
  if (!svg) return null
  return <html.img src={svgDataUrl(svg)} alt="" width={size} height={size} />
}
