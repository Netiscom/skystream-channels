const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

const ROOT = 'https://flizzmovies.org'
const BASE = ROOT + '/'
const CATALOG_URL = BASE + 'peliculas'
const DETAIL_URL = BASE + 'pelicula/hot_wheels_let_s_race_attack_of_the_t_rex_2026'
const PLUGIN_FILE = path.join(__dirname, '..', 'flizzmovies', 'plugin.js')

function decodeEntities(value) {
  return String(value || '')
    .replace(/&#0*39;/g, "'")
    .replace(/&#x0*27;/gi, "'")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .trim()
}

function cleanTitle(value) {
  return decodeEntities(value).replace(/\s+/g, ' ').trim()
}

function normalizeSelector(selector) {
  return String(selector).trim().replace(/\s+/g, ' ')
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function attrMakers(attrName, attrValue) {
  if (!attrName) return []
  if (attrValue === undefined) return [new RegExp("\\s" + escapeRegex(attrName) + "\\s*=\\s*(?:\"[^\"]*\"|'[^']*'|[^\\s>]+)", "i")]
  const escapedValue = escapeRegex(attrValue)
  return [
    new RegExp("\\s" + escapeRegex(attrName) + "\\s*=\\s*\"" + escapedValue + "\"", "i"),
    new RegExp("\\s" + escapeRegex(attrName) + "\\s*=\\s*'" + escapedValue + "'", "i"),
    new RegExp("\\s" + escapeRegex(attrName) + "\\s*=\\s*" + escapedValue + "(?=\\s|>)", "i")
  ]
}

function matchesSimple(element, selector) {
  const tagMatch = /^([a-z0-9]+)/i.exec(selector)
  if (tagMatch && element.tag.toLowerCase() !== tagMatch[1].toLowerCase()) return false

  const classMatches = selector.match(/\.([A-Za-z0-9_-]+)/g) || []
  for (const token of classMatches) {
    if (!element.classes.includes(token.slice(1))) return false
  }

  const attrSpecs = selector.match(/\[[^\]]+\]/g) || []
  for (const spec of attrSpecs) {
    const inner = spec.slice(1, -1)
    const simple = /^([A-Za-z_:][-A-Za-z0-9_:.]*)$/.exec(inner)
    if (simple) {
      if (element.attrs[simple[1]] === undefined) return false
      continue
    }
    const prefixed = /^([A-Za-z_:][-A-Za-z0-9_:.]*)\*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))$/.exec(inner)
    if (prefixed) {
      const key = prefixed[1]
      const expected = prefixed[2] !== undefined ? prefixed[2] : prefixed[3] !== undefined ? prefixed[3] : prefixed[4]
      const actual = element.attrs[key]
      if (actual === undefined || !actual.includes(expected)) return false
      continue
    }
    const equality = /^([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))$/.exec(inner)
    if (equality) {
      const key = equality[1]
      const expected = equality[2] !== undefined ? equality[2] : equality[3] !== undefined ? equality[3] : equality[4]
      if (String(element.attrs[key]) !== expected) return false
      continue
    }
    return false
  }
  return true
}

function ownElements(source, selector) {
  const normalized = normalizeSelector(selector)
  const parts = normalized.split(' ').filter(Boolean).map((part) => {
    const match = /^([a-z0-9]+)?((?:[.#][A-Za-z0-9_-]+|\[[^\]]+\])*)$/i.exec(part)
    return match ? { tag: match[1] || '', selector: match[2] || '' } : null
  }).filter(Boolean)
  if (parts.length === 0) return []

  let current = [source]
  for (const part of parts) {
    const next = []
    for (const htmlValue of current) {
      for (const element of parseElements(htmlValue)) {
        if (part.tag && element.tag.toLowerCase() !== part.tag.toLowerCase()) continue
        if (matchesSimple(element, part.selector)) next.push(element.outer)
      }
    }
    current = next
  }
  return current
}

function allTags(source) {
  const text = String(source || '')
  const result = []
  const regex = /<[^>]*>/g
  let match
  while ((match = regex.exec(text)) !== null) result.push({ raw: match[0], index: match.index })
  return result
}

function elementsFrom(source, selector) {
  const normalized = normalizeSelector(selector)
  if (!normalized) return []
  const tokens = normalized.split(',').map((token) => token.trim()).filter(Boolean)
  const result = []
  for (const token of tokens) {
    const parts = token.split(' ').filter(Boolean)
    if (!parts.length) continue
    const leaf = parts[parts.length - 1]
    const ancestors = parts.slice(0, -1).join(' ')
    const scope = ancestors ? ownElements(source, ancestors) : [source]
    for (const htmlValue of scope) {
      for (const element of parseElements(htmlValue)) {
        if (!matchesSimple(element, leaf)) continue
        if (!result.includes(element.outer)) result.push(element.outer)
      }
    }
  }
  return result
}

function makeEntry(element, attr) {
  const text = cleanTitle(element.inner.replace(/<[^>]*>/g, ' ') + ' ' + (element.attrs.alt || element.attrs.content || ''))
  const base = { html: element.inner, text: text, href: element.attrs.href || '', src: element.attrs.src || '' }
  for (const [key, value] of Object.entries(element.attrs)) base[key] = value === undefined ? '' : decodeEntities(value)
  if (!attr) return base
  return { ...base, [attr]: element.attrs[attr] === undefined ? text : decodeEntities(element.attrs[attr]) }
}

function parse(html, selector, attr) {
  return elementsFrom(html, selector).map((outer) => {
    const element = parseElements(outer)[0]
    if (element) return makeEntry(element, attr)
    return makeEntry({ tag: 'div', attrs: {}, inner: outer, outer: outer }, attr)
  })
}

function htmlShell(tag, attrs, inner) {
  const attrText = attrs.map(([name, value]) => value === undefined ? ' ' + name : ' ' + name + '="' + String(value).replace(/"/g, '&quot;') + '"').join('')
  return '<' + tag + attrText + '>' + inner + '</' + tag + '>'
}

function indexOfTagEnd(text, start) {
  let quote = ''
  for (let index = start; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '>') return index
  }
  return text.length - 1
}

function indexOfAttributeEnd(text, start) {
  let quote = ''
  for (let index = start; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '>' || char === '/') return index
  }
  return text.length
}

function parseElements(source) {
  const text = String(source || '')
  const elements = []
  const stack = []
  const voidTags = new Set(['br', 'hr', 'img', 'input', 'meta', 'link'])
  const regex = /<\/?([a-z0-9]+)\b[^>]*>/gi
  let match
  while ((match = regex.exec(text)) !== null) {
    const raw = match[0]
    const name = match[1].toLowerCase()
    if (raw.charAt(1) === '/') {
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        if (stack[index].name !== name) continue
        const open = stack[index]
        open.element.inner = text.slice(open.end, match.index)
        open.element.outer = text.slice(open.start, match.index + raw.length)
        stack.length = index
        break
      }
      continue
    }
    const attrs = {}
    const attrSection = raw.slice(name.length + 1).replace(/\/?>$/, '')
    const attrRegex = /([A-Za-z_:][-A-Za-z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
    let attrMatch
    while ((attrMatch = attrRegex.exec(attrSection)) !== null) {
      attrs[attrMatch[1]] = attrMatch[2] !== undefined ? attrMatch[2] : attrMatch[3] !== undefined ? attrMatch[3] : attrMatch[4] !== undefined ? attrMatch[4] : undefined
    }
    const classes = (attrs.class || '').split(/\s+/).filter(Boolean)
    const start = match.index
    const end = start + raw.length
    const element = { tag: name, attrs, classes, inner: '', outer: raw }
    elements.push(element)
    if (!voidTags.has(name)) stack.push({ name, start, end, element })
  }
  for (const open of stack) {
    open.element.inner = text.slice(open.end)
    open.element.outer = text.slice(open.start)
  }
  return elements
}

function extractSourceCode(source) {
  const marker = 'const {'
  const start = source.indexOf(marker)
  if (start >= 0) return source.slice(start)
  return source.slice(source.indexOf('const') >= 0 ? source.indexOf('const') : 0)
}

function createCliParser() {
  return function nodeHtml(html, selector, attr) {
    return parse(html, selector, attr).map((entry) => {
      const normalized = { ...entry, innerHTML: entry.html }
      delete normalized.html
      return normalized
    })
  }
}

const CATALOG_HTML = `<html><body>
<div class="container"><ul>
<li><a href="${BASE}genero/accion"><li class="genrel"><div>Acción <span>1097</span></div></li></a></li>
<li><a href="${BASE}genero/animacion"><li class="genrel"><div>Animación <span>802</span></div></li></a></li>
</ul></div>
<div class="container"><ul>
<li><a href="${BASE}year/2026"><li class="yearsl"><div>2026 <span>308</span></div></li></a></li>
</ul></div>
<ul class="container_cards">
<li class="item"><a href="${DETAIL_URL}"><div class="card"><div class="card_content"><img class="load" data-src="${ROOT}/uploads/poster.jpg"><div class="card_title"><p>Hot Wheels ¡A correr!: El ataque del T-Rex</p></div><div class="card_info">2026 | 45 min | <b>N/A</b> | <i class="fa-solid fa-star"></i> 6.4</div></div></div></a></li>
<li class="item"><a href="${BASE}pelicula/otra_pelicula_2025"><div class="card"><div class="card_content"><img class="load" data-src="${ROOT}/uploads/otra.jpg"><div class="card_title"><p>Otra película</p></div><div class="card_info">2025 | 90 min</div></div></div></a></li>
</ul>
<div class="pagination"><a class="link" href="${BASE}peliculas/page/2">2</a></div>
</body></html>`

const SEARCH_HTML = `<html><body><div class="cerrar"></div><ul class="mScroll container_cards"><li class="item"><a href="${DETAIL_URL}"><div class="card"><div class="card_content"><img src="${ROOT}/thumbs/hot.jpg"><div class="card_title"><p>Hot Wheels ¡A correr!: El ataque del T-Rex <small>(Hot Wheels Let's Race: Attack of the T-Rex)</small></p></div><div class="card_info">2026 | 45 min | <b>N/A</b></div></div></div></a></li></ul></body></html>`

const DETAIL_HTML = `<html><head>
<meta property="og:title" content="Ver Película Hot Wheels ¡A correr!: El ataque del T-Rex (2026) Online | FlizzMovies - El Mejor Cine Online">
<meta property="og:image" content="${ROOT}/images/full.jpg">
<meta name="description" content="Cuando un gigantesco tiranosaurio irrumpe en la ciudad, Hot Wheels debe correr contra el tiempo.">
</head><body>
<div class="player mb-1_5">
  <div class="dropdown-container">
    <div class="dropdown-toggle click-dropdown"><img class="lang" src="${BASE}images/latino.svg" alt="audiolatino"> <span>Audio Latino</span></div>
    <div class="dropdown-menu"><ul>
      <li id="130953"><a class="option" data-id="130953"><span class="countopt">1</span> <img class="icon" src="${ROOT}/images/vidara.ico" alt="vidara.to"> <span class="servNa">vidara</span><ul class="qualcnt f-r"><li><span>HD</span></li></ul></a><a class="reportbtn" data-id="130953" data-type="Reproductor" data-lang="Audio Latino" data-num="1" data-server="vidara"><i></i></a></li>
      <li id="130957"><a class="option" data-id="130957"><span class="countopt">2</span> <img class="icon" src="${ROOT}/images/streamwish.png" alt="streamwish.to"> <span class="servNa">streamwish</span><ul class="qualcnt f-r"><li><span>HD</span></li></ul></a><a class="reportbtn" data-id="130957" data-type="Reproductor" data-lang="Audio Latino" data-num="2" data-server="streamwish"><i></i></a></li>
    </ul></div>
  </div>
  <div class="dropdown-container">
    <div class="dropdown-toggle click-dropdown"><img class="lang" src="${BASE}images/castellano.svg" alt="castellano"> <span>Castellano</span></div>
    <div class="dropdown-menu"><ul>
      <li id="130962"><a class="option" data-id="130962"><span class="countopt">1</span> <img class="icon" src="${ROOT}/images/byse.svg" alt="byse.sx"> <span class="servNa">byse</span><ul class="qualcnt f-r"><li><span>HD</span></li></ul></a><a class="reportbtn" data-id="130962" data-type="Reproductor" data-lang="Castellano" data-num="1" data-server="byse"><i></i></a></li>
    </ul></div>
  </div>
</div></body></html>`

const AJAX_LINKS = {
  '130953': 'https://vidara.to/e/abc123',
  '130957': 'https://streamwish.to/e/def456',
  '130962': 'https://byse.sx/e/ghi789',
  '130999': 'https://cdn.example/video/master.m3u8'
}

function makeUrl(state) {
  return 'alfa:' + Object.entries(state).map(([key, value]) => key + '=' + encodeURIComponent(value)).join('|')
}

function blockedResponse() {
  return { status: 403, body: 'Forbidden', headers: {} }
}

function jsonResponse(id) {
  return { status: 200, body: JSON.stringify({ id: id, link: AJAX_LINKS[id], page_id: 'm-3740' }), headers: { 'content-type': 'application/json' } }
}

function createSandbox(options = {}) {
  const state = { getRequests: [], postRequests: [], extractorRequests: [] }

  function defaultGet(url) {
    if (url === CATALOG_URL || url.startsWith(CATALOG_URL + '/')) return { status: 200, body: CATALOG_HTML, headers: {} }
    if (url === DETAIL_URL) return { status: 200, body: DETAIL_HTML, headers: {} }
    if (url.includes('ajax=1')) {
      const match = /[?&]idF=([^&]+)/.exec(url)
      if (match) return jsonResponse(decodeURIComponent(match[1]))
    }
    return { status: 404, body: 'Not found', headers: {} }
  }

  function defaultPost(url, headers, body) {
    if (url === BASE && String(body).startsWith('s=')) return { status: 200, body: SEARCH_HTML, headers: {} }
    if (url === DETAIL_URL) {
      const match = /(?:^|&)idF=([^&]+)/.exec(String(body))
      if (match) return jsonResponse(decodeURIComponent(match[1]))
    }
    return { status: 404, body: 'Not found', headers: {} }
  }

  function defaultExtractor(url) {
    state.extractorRequests.push(url)
    if (url.includes('streamwish')) {
      return [{ source: 'StreamWish', url: 'https://cdn.streamwish.test/hls/master.m3u8', quality: '1080p', behavior: 'default', type: 'hls' }]
    }
    if (url.includes('byse')) {
      return [{ source: 'Byse', url: 'https://cdn.byse.test/video.mp4', quality: '720p', behavior: 'default', type: 'mp4' }]
    }
    return []
  }

  async function httpGet(url, headers) {
    state.getRequests.push({ url: url, headers: headers })
    if (options.httpGet) return options.httpGet(url, headers)
    return defaultGet(url, headers)
  }

  async function httpPost(url, headers, body) {
    state.postRequests.push({ url: url, headers: headers, body: body })
    if (options.httpPost) return options.httpPost(url, headers, body)
    return defaultPost(url, headers, body)
  }

  async function loadExtractor(url, referer) {
    state.extractorRequests.push(url)
    if (options.loadExtractor) return options.loadExtractor(url, referer)
    return defaultExtractor(url)
  }

  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    module: { exports: {} },
    exports: {},
    require: (name) => {
      if (name === 'nodehtml') throw new Error('nodehtml is provided by nodeHtml()')
      return require(name)
    },
    setTimeout,
    clearTimeout,
    URL,
    encodeURIComponent,
    decodeURIComponent,
    http_get: httpGet,
    http_post: options.httpPost === false ? undefined : httpPost,
    loadExtractor,
    nodeHtml: options.nodeHtml || createCliParser()
  }
  sandbox.exports = sandbox.module.exports
  vm.createContext(sandbox)
  const source = fs.readFileSync(PLUGIN_FILE, 'utf8')
  vm.runInContext(extractSourceCode(source), sandbox)
  return { sandbox, state }
}

test('getHome separa películas, géneros y años del catálogo', async () => {
  const { sandbox, state } = createSandbox()
  const result = await sandbox.module.exports.getHome({})
  assert.equal(result.success, true, result.message)
  assert.deepEqual(Object.keys(result.data), ['Películas', 'Géneros', 'Años'])

  const movies = result.data['Películas']
  assert.equal(movies[0].title, 'Hot Wheels ¡A correr!: El ataque del T-Rex')
  assert.equal(movies[0].year, 2026)
  assert.equal(movies[0].posterUrl, ROOT + '/uploads/poster.jpg')
  assert.equal(movies[0].url, makeUrl({ page: 'movie', id: 'hot_wheels_let_s_race_attack_of_the_t_rex_2026' }))
  assert.equal(movies.at(-1).title, 'Página siguiente')
  assert.match(movies.at(-1).url, /page%2F2|page=2/)

  assert.equal(result.data['Géneros'][0].title, 'Acción')
  assert.equal(result.data['Géneros'][0].url, makeUrl({ page: 'list', url: BASE + 'genero/accion', title: 'Acción' }))
  assert.equal(result.data['Años'][0].title, '2026')
  assert.equal(result.data['Años'][0].url, makeUrl({ page: 'list', url: BASE + 'year/2026', title: '2026' }))
  assert.equal(state.getRequests[0].url, CATALOG_URL)
})

test('search publica POST en raíz y limpia títulos con small', async () => {
  const { sandbox, state } = createSandbox()
  const result = await sandbox.module.exports.search({ text: 'hot wheels' }, {})
  assert.equal(result.success, true, result.message)
  assert.equal(result.data.length, 1)
  assert.equal(result.data[0].title, 'Hot Wheels ¡A correr!: El ataque del T-Rex')
  assert.equal(result.data[0].year, 2026)
  assert.equal(result.data[0].posterUrl, ROOT + '/thumbs/hot.jpg')
  assert.equal(state.postRequests[0].url, BASE)
  assert.equal(state.postRequests[0].body, 's=hot+wheels')
  assert.match(state.postRequests[0].headers['Content-Type'], /application\/x-www-form-urlencoded/)
})

test('load convierte ficha en streams con idioma, servidor y descripción', async () => {
  const { sandbox, state } = createSandbox()
  const result = await sandbox.module.exports.load({ url: DETAIL_URL }, {})
  assert.equal(result.success, true, result.message)
  assert.equal(result.data.title, 'Hot Wheels ¡A correr!: El ataque del T-Rex')
  assert.equal(result.data.year, 2026)
  assert.equal(result.data.posterUrl, ROOT + '/images/full.jpg')
  assert.match(result.data.description, /tiranosaurio/)
  assert.deepEqual([...result.data.streams.map((stream) => stream.source)], ['[LAT] Vidara', '[LAT] StreamWish', '[CAST] Byse'])
  assert.equal(result.data.streams[0].url, AJAX_LINKS['130953'])
  assert.equal(result.data.streams[1].url, 'https://cdn.streamwish.test/hls/master.m3u8')
  assert.match(result.data.streams[1].headers.Referer, /^https:\/\/flizzmovies\.org\/?$/)
  assert.equal(result.data.streams[2].url, 'https://cdn.byse.test/video.mp4')
  assert.ok(state.postRequests.some((request) => request.body.includes('idF=130953')))
})

test('loadStreams usa GET cuando http_post no existe', async () => {
  const { sandbox, state } = createSandbox({ httpPost: false })
  const result = await sandbox.module.exports.loadStreams({
    url: DETAIL_URL,
    id: '130957',
    title: 'Hot Wheels',
    server: 'Streamwish',
    lang: 'Audio Latino',
    quality: 'HD'
  }, {})
  assert.equal(result.success, true, result.message)
  assert.equal(result.data[0].url, 'https://cdn.streamwish.test/hls/master.m3u8')
  assert.ok(state.getRequests.some((request) => request.url.includes('ajax=1') && request.url.includes('idF=130957')))
})

test('loadStreams devuelve stream directo para URL de medios sin loadExtractor', async () => {
  const { sandbox, state } = createSandbox()
  const result = await sandbox.module.exports.loadStreams({
    url: DETAIL_URL,
    id: '130999',
    title: 'Hot Wheels',
    server: 'Directo',
    lang: 'Audio Latino',
    quality: 'HD'
  }, {})
  assert.equal(result.success, true, result.message)
  assert.equal(result.data[0].url, AJAX_LINKS['130999'])
  assert.equal(result.data[0].source, '[LAT] Directo')
  assert.deepEqual(state.extractorRequests, [])
})

test('load maneja estado de listado y opción sin descargar la ficha', async () => {
  const listResult = await createSandbox().sandbox.module.exports.load({
    page: 'list',
    url: BASE + 'peliculas/page/2',
    title: 'Página siguiente'
  }, {})
  assert.equal(listResult.success, true, listResult.message)
  assert.ok(listResult.data.some((item) => item.title === 'Otra película'))

  const { sandbox, state } = createSandbox()
  const optionResult = await sandbox.module.exports.load({
    page: 'option',
    url: DETAIL_URL,
    id: '130953',
    title: 'Hot Wheels',
    server: 'Vidara',
    lang: 'Audio Latino',
    quality: 'HD'
  }, {})
  assert.equal(optionResult.success, true, optionResult.message)
  assert.equal(optionResult.data[0].source, '[LAT] Vidara')
  assert.ok(!state.getRequests.some((request) => request.url === DETAIL_URL))
})

test('nodeHtml estilo CLI usa innerHTML', async () => {
  const { sandbox } = createSandbox({
    nodeHtml: (html, selector, attr) => parse(html, selector, attr).map((entry) => {
      const copy = { ...entry, innerHTML: entry.html }
      delete copy.html
      return copy
    })
  })
  const result = await sandbox.module.exports.search({ text: 'hot wheels' }, {})
  assert.equal(result.success, true, result.message)
  assert.equal(result.data[0].title, 'Hot Wheels ¡A correr!: El ataque del T-Rex')
})

test('search devuelve fallo controlado cuando el sitio bloquea la respuesta', async () => {
  const { sandbox } = createSandbox({
    httpPost: async () => blockedResponse(),
    httpGet: async () => blockedResponse()
  })
  const result = await sandbox.module.exports.search({ text: 'hot wheels' }, {})
  assert.equal(result.success, false)
  assert.equal(result.data, null)
})

test('el plugin puede cargarse en VM con globals mínimos', () => {
  const { sandbox } = createSandbox()
  assert.equal(typeof sandbox.module.exports.getHome, 'function')
  assert.equal(typeof sandbox.module.exports.search, 'function')
  assert.equal(typeof sandbox.module.exports.load, 'function')
  assert.equal(typeof sandbox.module.exports.loadStreams, 'function')
})
