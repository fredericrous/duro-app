import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { Icon, svgDataUrl } from "./Icon"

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
})
