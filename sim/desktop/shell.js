// The window half of the simulated Aruna Desktop shell. It runs before the portal, as the
// shell's own start script does, and defines the injected context and Tauri's event channel.
;(function () {
  const start = __START__
  const LOGIN_WINDOW = 'aruna-sign-in'
  const TURN_KEY = 'aruna-sim-desktop-turn'

  // The sign-in window hands its answer to the app and closes, as the shell's own window does.
  if (window.name === LOGIN_WINDOW && location.pathname === '/auth/callback') {
    window.stop()
    if (window.opener) window.opener.postMessage({ simulatedSignIn: location.pathname + location.search }, location.origin)
    window.close()
    return
  }

  // A new scene starts like a new app: what the portal stored about this computer goes.
  function enterScene(turn) {
    if (localStorage.getItem(TURN_KEY) === String(turn)) return false
    for (const key of Object.keys(localStorage)) if (key.startsWith('aruna.desktop.')) localStorage.removeItem(key)
    localStorage.setItem(TURN_KEY, String(turn))
    return true
  }
  enterScene(start.turn)

  const callbacks = new Map()
  const listeners = new Map()
  let lastId = 0

  function emit(event, payload) {
    for (const [id, name] of listeners) if (name === event && callbacks.has(id)) callbacks.get(id)({ event, id, payload })
  }

  async function command(name, args) {
    const response = await fetch(`/__sim/desktop/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args || {}) })
    const body = await response.json()
    if (!response.ok) throw new Error(body.error)
    return body.answer
  }

  async function read(url, init) {
    const response = await fetch(url, init)
    const body = await response.json()
    if (!response.ok) throw new Error(body.error_description || body.error || `The provider answered ${response.status}.`)
    return body
  }

  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  const local = {
    auth_open: ({ url }) => {
      const login = window.open(url, LOGIN_WINDOW, 'popup,width=520,height=680')
      // Without a second window the sign-in runs in this one; its callback returns here either way.
      if (!login) return location.assign(url)
      const watch = setInterval(() => {
        if (!login.closed) return
        clearInterval(watch)
        setTimeout(() => emit('auth-cancelled', null), 1_000)
      }, 500)
    },
    open_external: ({ url }) => void window.open(url, '_blank', 'noopener'),
    reveal_path: ({ path }) => console.info(`The simulated desktop would show ${path} in the file manager.`),
    oidc_discovery: ({ url }) => read(url),
    oidc_token: ({ endpoint, form }) => read(endpoint, { method: 'POST', body: new URLSearchParams(form) }),
    app_quit: () => {
      document.body.innerHTML = '<main style="display:grid;place-content:center;gap:16px;min-height:100vh;text-align:center"><p>Aruna Desktop is closed.</p><a href="/" style="text-decoration:underline">Open it again</a></main>'
    },
    app_restart: async () => {
      await command('finish_update')
      location.assign('/')
    },
    update_install: async () => {
      const total = 96 * 1024 * 1024
      for (let step = 0; step <= 20; step++) {
        emit('update-progress', { downloaded: Math.round((total * step) / 20), total })
        await pause(150)
      }
    },
    'plugin:event|listen': ({ event, handler }) => {
      listeners.set(handler, event)
      return handler
    },
    'plugin:event|unlisten': ({ eventId }) => void listeners.delete(eventId),
  }

  async function invoke(name, args) {
    return local[name] ? local[name](args || {}) : command(name, args)
  }

  window.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback(callback) {
      callbacks.set(++lastId, callback)
      return lastId
    },
    unregisterCallback: (id) => void callbacks.delete(id),
  }
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (_event, id) => void listeners.delete(id) }
  window.addEventListener('message', (message) => {
    if (message.origin === location.origin && message.data?.simulatedSignIn) emit('navigate', message.data.simulatedSignIn)
  })
  Object.defineProperty(window, '__ARUNA_DESKTOP__', {
    value: Object.freeze({ ...start.context, bridge: Object.freeze({ version: 8, invoke }) }),
  })

  // The shell pushes each change of its node and its context; the simulation is asked for them.
  let known = start
  const signature = (status) => JSON.stringify({ ...status, uptimeSeconds: 0 })
  setInterval(async () => {
    if (document.hidden) return
    const next = await read('/__sim/desktop/state').catch(() => null)
    if (!next) return
    if (enterScene(next.turn)) return location.assign('/')
    if (next.context.revision !== known.context.revision) emit('context-changed', next.context)
    if (signature(next.status) !== signature(known.status)) emit('node-status', next.status)
    known = next
  }, 1_000)
})()
