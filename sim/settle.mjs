// Waits until a page settled: every request it started has answered. Event streams stay open by
// design and the dev server's socket is no page request, so both are left out.
export function watchRequests(page) {
  const open = new Set()
  const counted = (request) => request.resourceType() !== 'websocket' && !request.headers().accept?.includes('text/event-stream')
  page.on('request', (request) => {
    // A new document ends the requests of the old one, which the browser does not always report.
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) open.clear()
    if (counted(request)) open.add(request)
  })
  const done = (request) => open.delete(request)
  page.on('response', (response) => done(response.request()))
  page.on('requestfailed', done)
  // Six empty checks in a row let the page draw the last answer and start what follows from it.
  return async function settle(limit = 30_000) {
    const end = Date.now() + limit
    let calm = 0
    while (Date.now() < end) {
      calm = open.size ? 0 : calm + 1
      if (calm >= 6) return true
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    return false
  }
}
