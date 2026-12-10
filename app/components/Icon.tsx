interface IconProps {
  svg: string
  size?: number
  className?: string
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
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

export function Icon({ svg, size = 24, className }: IconProps) {
  // eslint-disable-next-line greenrack/no-raw-html-element -- the icon must be an <img> so the browser sandboxes the SVG; the design-system Box cannot render one
  return <img src={svgDataUrl(svg)} alt="" width={size} height={size} className={className} />
}
