import { css, html } from "react-strict-dom"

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
  // Inline markup tolerates a missing namespace; a standalone image does not.
  const root = /<svg\b[^>]*>/.exec(svg)?.[0]
  if (root && !/\sxmlns=/.test(root))
    svg = svg.replace(root, root.replace(/^<svg\b/, '<svg xmlns="http://www.w3.org/2000/svg"'))
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

/**
 * An icon drawn with `currentColor` has no colour of its own: inside an image
 * it paints black, unreadable in dark mode. Such an icon is single-colour by
 * construction, so its alpha is used as a CSS mask over a box filled with the
 * surrounding text colour. The mask is the same data URL, so it stays inert:
 * no SVG DOM, no script, no subresource.
 */
export function usesCurrentColor(svg: string): boolean {
  const body = svg.replace(/<!--[\s\S]*?-->/g, "")
  let themed = false
  for (const m of body.matchAll(
    /(?:^|[\s;"'{])(?:fill|stroke|stop-color|flood-color|lighting-color|color)\s*[:=]\s*["']?([^"';\s>/}]+)/gi,
  )) {
    const value = (m[1] ?? "").toLowerCase()
    if (value === "currentcolor") themed = true
    else if (!["none", "inherit", "transparent"].includes(value) && !value.startsWith("url(")) return false
  }
  return themed
}

const styles = css.create({
  mask: {
    display: "inline-block",
    flexShrink: 0,
    backgroundColor: "currentColor",
    forcedColorAdjust: "none",
    maskRepeat: "no-repeat",
    maskPosition: "center",
    maskSize: "contain",
    WebkitMaskRepeat: "no-repeat",
    WebkitMaskPosition: "center",
    WebkitMaskSize: "contain",
  },
  size: (size: number, url: string) => ({
    width: size,
    height: size,
    maskImage: `url("${url}")`,
    WebkitMaskImage: `url("${url}")`,
  }),
})

export function Icon({ svg, size = 24 }: IconProps) {
  if (!svg) return null
  const url = svgDataUrl(svg)
  if (usesCurrentColor(svg)) return <html.span aria-hidden={true} style={[styles.mask, styles.size(size, url)]} />
  return <html.img src={url} alt="" width={size} height={size} />
}
