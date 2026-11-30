let runtime
const container = document.getElementById('diagram')

function loadRuntime(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = url
    script.onload = resolve
    script.onerror = reject
    document.head.append(script)
  })
}

window.addEventListener('message', async (event) => {
  if (event.source !== window.parent || event.origin !== window.location.origin) return
  const { id, source, asset } = event.data ?? {}
  if (!Number.isSafeInteger(id) || typeof source !== 'string' || typeof asset !== 'string') return
  try {
    const url = new URL(asset)
    if (url.origin !== window.location.origin || !/\/mermaid[.-][\w.-]+\.js$/.test(url.pathname))
      throw new Error('Invalid bundle')
    runtime ??= loadRuntime(url.href)
    await runtime
    const mermaid = window.mermaid
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      maxTextSize: 16_000,
      maxEdges: 100,
      suppressErrorRendering: true,
      deterministicIds: true,
      htmlLabels: false,
      theme: 'neutral',
      flowchart: { htmlLabels: false, curve: 'basis', padding: 12, useMaxWidth: false },
    })
    const { svg } = await mermaid.render('mermaid-diagram', source, container)
    window.parent.postMessage({ id, svg }, event.origin)
  } catch {
    window.parent.postMessage({ id }, event.origin)
  } finally {
    container.replaceChildren()
  }
})
