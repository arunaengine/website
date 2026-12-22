// Applets live at addresses of the example realm that no machine answers. In a browser a person uses,
// links, frames and page changes to them go to the simulated node instead. Walks answer the
// addresses themselves, so an automated browser keeps them as they are.
;(function () {
  if (navigator.webdriver) return
  const APPLET = /^https:\/\/([a-z0-9-]+\.(?:apps|apps\.marburg|plant-lab)\.example\.org)(\/.*)?$/
  const local = (address) => {
    const found = APPLET.exec(address || '')
    if (!found) return null
    const path = found[2] || '/'
    return path.startsWith('/_aruna/') ? `/__sim/hosts/${found[1]}${path}` : `/__sim/applets/edge/${found[1]}${path}`
  }

  addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    const address = link && local(link.href)
    if (!address) return
    event.preventDefault()
    window.open(address, link.target || '_self', link.target === '_blank' ? 'noopener' : '')
  }, true)

  if (window.navigation) navigation.addEventListener('navigate', (event) => {
    const address = local(event.destination.url)
    if (!address || !event.cancelable) return
    event.preventDefault()
    location.assign(address)
  })

  const frames = (root) => {
    for (const frame of root.querySelectorAll('iframe[src^="https://"]')) {
      const address = local(frame.src)
      if (address) frame.src = address
    }
  }
  new MutationObserver((changes) => {
    for (const change of changes) {
      if (change.type === 'attributes') frames(change.target.parentElement || document)
      else for (const node of change.addedNodes) if (node instanceof Element) frames(node.parentElement || node)
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] })
})()
