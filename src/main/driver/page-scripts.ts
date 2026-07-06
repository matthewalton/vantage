// JavaScript evaluated inside the live app's page via Runtime.evaluate. The
// page is untrusted web content; these scripts only read layout and text or
// scroll — every state change goes through trusted CDP input events instead,
// so the app behaves exactly as it would under a real user.

/** Scrolls the selector's element into view and returns its viewport centre. */
export function locateScript(selector: string): string {
  return `(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return { error: 'nothing matches that selector' }
    el.scrollIntoView({ block: 'center', inline: 'center' })
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return { error: 'the element is not visible' }
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  })()`
}

/**
 * A textual outline of the current page: title, URL, headings, and every
 * visible interactive element with a CSS selector that uniquely reaches it —
 * the agent picks selectors from here for click and fill.
 */
export function snapshotScript(): string {
  return `(() => {
    const MAX_ITEMS = 200
    const cssPath = (el) => {
      if (el.id) return '#' + CSS.escape(el.id)
      const parts = []
      let node = el
      while (node && node.nodeType === 1 && node !== document.body) {
        let part = node.tagName.toLowerCase()
        const parent = node.parentElement
        if (parent) {
          const siblings = Array.from(parent.children).filter((c) => c.tagName === node.tagName)
          if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(node) + 1) + ')'
        }
        parts.unshift(part)
        if (node.id) { parts[0] = '#' + CSS.escape(node.id); break }
        node = parent
      }
      return parts.join(' > ')
    }
    const labelOf = (el) => {
      const text = el.getAttribute('aria-label')
        || (el.labels && el.labels[0] && el.labels[0].innerText)
        || el.placeholder
        || el.innerText
        || el.value
        || el.name
        || ''
      return String(text).trim().replace(/\\s+/g, ' ').slice(0, 80)
    }
    const lines = ['Title: ' + document.title, 'URL: ' + location.href, '']
    for (const h of document.querySelectorAll('h1, h2, h3')) {
      const text = h.innerText.trim().replace(/\\s+/g, ' ')
      if (text) lines.push(h.tagName.toLowerCase() + ': ' + text.slice(0, 120))
    }
    lines.push('', 'Interactive elements:')
    const selector = 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [contenteditable="true"]'
    let count = 0
    for (const el of document.querySelectorAll(selector)) {
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      if (count >= MAX_ITEMS) { lines.push('… truncated at ' + MAX_ITEMS + ' elements'); break }
      count += 1
      const kind = el.tagName.toLowerCase() + (el.type && el.tagName === 'INPUT' ? '[' + el.type + ']' : '')
      lines.push(kind + ' "' + labelOf(el) + '" → ' + cssPath(el))
    }
    if (count === 0) lines.push('(none visible)')
    return lines.join('\\n')
  })()`
}
