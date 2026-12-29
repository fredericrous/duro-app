import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { Icon, svgDataUrl, usesCurrentColor } from "./Icon"

const hostile =
  '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><rect width="1" height="1"/></svg>'

describe("Icon", () => {
  it("renders an icon carrying <script> and onload= inert, as an image", () => {
    const html = renderToStaticMarkup(<Icon svg={hostile} size={32} />)
    expect(html).toMatch(/^<img /)
    expect(html).toContain('src="data:image/svg+xml;charset=utf-8,')
    // The markup never reaches the DOM: no element, no raw attribute.
    expect(html).not.toContain("<script")
    expect(html).not.toContain("<svg")
    expect(html).not.toMatch(/\sonload=/)
    expect(html).toContain('width="32"')
  })

  it("round-trips the markup through the data URL", () => {
    const url = svgDataUrl(hostile)
    expect(decodeURIComponent(url.slice(url.indexOf(",") + 1))).toBe(hostile)
  })

  it("adds the SVG namespace an image needs and renders nothing for an empty icon", () => {
    const url = svgDataUrl('<svg viewBox="0 0 1 1"/>')
    expect(decodeURIComponent(url)).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(renderToStaticMarkup(<Icon svg="" />)).toBe("")
  })

  it("finds the root tag behind an XML prolog and comment", () => {
    const url = svgDataUrl('<?xml version="1.0"?><!-- xmlns= --><svg viewBox="0 0 1 1"/>')
    expect(decodeURIComponent(url)).toContain('<svg xmlns="http://www.w3.org/2000/svg" viewBox')
  })

  it("draws a currentColor icon as a mask in the text colour, still inert", () => {
    const themed =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><path fill="currentColor" d="M0 0h1v1z"/></svg>'
    const html = renderToStaticMarkup(<Icon svg={themed} size={32} />)
    expect(html).toMatch(/^<span /)
    expect(html).not.toContain("<img")
    expect(html).not.toContain("<script")
    expect(html).not.toContain("<svg")
    expect(html).not.toMatch(/\sonload=/)
  })

  it("keeps the mask for single-colour icons only", () => {
    expect(usesCurrentColor('<svg><path fill="currentColor" d="M0 0"/></svg>')).toBe(true)
    expect(usesCurrentColor('<svg><path style="stroke: currentColor" fill="none"/></svg>')).toBe(true)
    expect(usesCurrentColor('<svg><!-- fill="currentColor" --><path fill="#e00"/></svg>')).toBe(false)
    expect(usesCurrentColor('<svg><path fill="#e00"/><path stroke="currentColor"/></svg>')).toBe(false)
    expect(usesCurrentColor('<svg color="red"><path fill="currentColor"/></svg>')).toBe(false)
    expect(
      usesCurrentColor('<svg><style>.a{fill:#e00}</style><path class="a"/><path fill="currentColor"/></svg>'),
    ).toBe(false)
    expect(usesCurrentColor('<svg><style>.a{fill:currentColor}</style><path class="a"/></svg>')).toBe(true)
    expect(usesCurrentColor('<svg><title>currentColor</title><path fill="#000"/></svg>')).toBe(false)
  })

  it("renders a mixed-colour icon as an image and the mask as a hidden span", () => {
    const mixed = '<svg viewBox="0 0 1 1"><path fill="#e00"/><path stroke="currentColor"/></svg>'
    expect(renderToStaticMarkup(<Icon svg={mixed} />)).toMatch(/^<img /)
    expect(renderToStaticMarkup(<Icon svg='<svg><path fill="currentColor"/></svg>' />)).toContain('aria-hidden="true"')
  })
})
