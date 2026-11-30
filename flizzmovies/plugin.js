const {
  URL,
  encodeURIComponent,
  decodeURIComponent,
  setTimeout,
  clearTimeout,
  http_get,
  http_post,
  nodeHtml,
  loadExtractor
} = globalThis

const TARGET = 'FlizzMovies'
const BASE = 'https://flizzmovies.org/'
const ORIGIN = 'https://flizzmovies.org'
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const VIDEO_EXTENSIONS = ['m3u8', 'mp4', 'mkv', 'webm', 'mov', 'avi', 'ts']
const IDIOMAS = {
  'audio latino': 'LAT',
  'audiolatino': 'LAT',
  latino: 'LAT',
  lat: 'LAT',
  castellano: 'CAST',
  cast: 'CAST',
  'subtitulada': 'VOSE',
  'subtitulado': 'VOSE',
  sub: 'VOSE',
  vose: 'VOSE'
}
const SERVERS = {
  vidhide: 'vidhidepro',
  turboviplay: 'emturbovid',
  abyss: '',
  krakenfiles: '',
  flizzmovies: 'kinoger',
  rpmvid: 'kinoger',
  dood: 'doodstream'
}
const SKIP_SERVER_NAMES = ['publicidad', 'anuncio', 'advertising', 'trailer', 'ads']
const SKIP_HOSTS = ['google.com', 'youtube.com', 'facebook.com', 'twitter.com', 'doubleclick.net']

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
}

function cleanText(value) {
  return decodeEntities(String(value || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
}

function cleanTitle(value) {
  return cleanText(String(value || '').replace(/<small\b[^>]*>[\s\S]*?<\/small>/gi, ' '))
}

function stripYear(value) {
  const text = cleanTitle(value)
  const match = /\s*\((19|20)\d{2}\)\s*$/.exec(text)
  if (!match) return { title: text, year: null }
  return { title: text.slice(0, match.index).trim(), year: Number(match[0].replace(/\D/g, '')) }
}

function cleanMetaTitle(value) {
  const text = cleanTitle(value)
    .replace(/^Ver\s+Película\s+/i, '')
    .replace(/^Ver\s+Pelicula\s+/i, '')
    .replace(/\s+Online\s*\|[\s\S]*$/i, '')
    .replace(/\s*\|[\s\S]*$/, '')
    .trim()
  return stripYear(text)
}

function formEncode(value) {
  return encodeURIComponent(String(value)).replace(/%20/g, '+')
}

function success(data) {
  return { success: true, data, message: '' }
}

function failure(message, data = null) {
  return { success: false, data, message }
}

function normalizeBase(value) {
  if (!value) return BASE
  try {
    const url = new URL(String(value))
    if (!/^https?:$/.test(url.protocol)) return BASE
    return url.origin + '/'
  } catch {
    return BASE
  }
}

function originOf(value) {
  return normalizeBase(value).replace(/\/$/, '')
}

function normalizeUrl(raw, base = BASE) {
  const value = decodeEntities(String(raw || '').replace(/['"]/g, '').trim())
  if (!value || /^(javascript|data|tel|mailto):/i.test(value)) return ''
  try {
    const url = new URL(value, normalizeBase(base))
    if (!/^https?:$/.test(url.protocol)) return ''
    const normalized = url.href.replace(/\/+$/, '')
    return normalized || url.origin + '/'
  } catch {
    return ''
  }
}

function addQuery(url, pairs) {
  const normalized = normalizeUrl(url, BASE)
  try {
    const parsed = new URL(normalized || BASE)
    for (const [key, value] of Object.entries(pairs)) parsed.searchParams.set(key, String(value))
    return parsed.href
  } catch {
    return normalized
  }
}

function idFromUrl(url) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean)
    return decodeURIComponent(parts[parts.length - 1] || '')
  } catch {
    return ''
  }
}

function pageNumber(url) {
  const match = /(?:page|pagina)\/(\d+)/i.exec(String(url || ''))
  if (match) return Number(match[1])
  try {
    const value = new URL(url).searchParams.get('page')
    return value && /^\d+$/.test(value) ? Number(value) : null
  } catch {
    return null
  }
}

function makeUrl(state) {
  const query = Object.entries(state)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => key + '=' + encodeURIComponent(String(value)))
    .join('|')
  return 'alfa:' + query
}

function requestHeaders(referer = BASE, xhr = false) {
  const headers = {
    'User-Agent': USER_AGENT,
    Accept: xhr ? 'application/json, text/javascript, */*; q=0.01' : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
    Referer: normalizeBase(referer)
  }
  if (xhr) {
    headers['X-Requested-With'] = 'XMLHttpRequest'
    headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8'
  }
  return headers
}

function responseText(response) {
  return response && typeof response.body === 'string' ? response.body : ''
}

function isBlocked(response) {
  if (!response || Number(response.status) >= 400) return true
  const text = responseText(response)
  if (!text.trim()) return true
  return /cf-challenge|cloudflare|just a moment|access denied|enable javascript and cookies|bloquead|403 forbidden/i.test(text)
}

async function httpGet(url, headers = {}) {
  if (typeof http_get !== 'function') throw new Error('http_get no disponible')
  return http_get(url, headers)
}

async function httpPost(url, headers = {}, body = '') {
  if (typeof http_post !== 'function') throw new Error('http_post no disponible')
  return http_post(url, headers, body)
}

async function htmlEntries(html, selector, attr) {
  if (typeof nodeHtml !== 'function') return []
  const entries = await nodeHtml(String(html || ''), selector, attr)
  return Array.isArray(entries) ? entries : []
}

function entryValue(entry, attr) {
  if (!entry) return ''
  if (attr === 'html' || attr === 'innerHTML' || attr === 'outerHTML') {
    return String(entry.html || entry.innerHTML || entry.outerHTML || '')
  }
  const direct = entry[attr]
  if (typeof direct === 'string' && direct.trim()) return cleanText(direct)
  const htmlValue = entry.html || entry.innerHTML || entry.outerHTML || entry.text || ''
  return cleanText(htmlValue)
}

function firstValue(entries, attr) {
  for (const entry of entries) {
    const value = entryValue(entry, attr)
    if (value) return value
  }
  return ''
}

function firstText(entries) {
  for (const entry of entries) {
    const value = entryValue(entry, 'text') || entryValue(entry, 'html') || entryValue(entry, 'innerHTML')
    if (value) return value
  }
  return ''
}

async function firstImage(html, base) {
  for (const selector of ['img.load[data-src]', 'img[data-src]', 'img[src]']) {
    for (const attr of ['data-src', 'src']) {
      const value = firstValue(await htmlEntries(html, selector, attr), attr)
      if (value) return normalizeUrl(value, base)
    }
  }
  return ''
}

async function parseNextPage(html, referer) {
  const entries = await htmlEntries(html, 'div.pagination a[href]', 'href')
  let candidate = null
  let candidatePage = Infinity
  const current = pageNumber(referer) || 1
  for (const entry of entries) {
    const url = normalizeUrl(entryValue(entry, 'href') || entryValue(entry, 'src'), referer)
    const next = pageNumber(url)
    if (!url || !next || next <= current) continue
    if (next < candidatePage) {
      candidatePage = next
      candidate = { title: 'Página siguiente', url: makeUrl({ page: 'list', url, title: 'Página siguiente' }), type: 'other', posterUrl: '' }
    }
  }
  return candidate
}

async function parseCards(html, referer, options = {}) {
  const entries = await htmlEntries(html, 'ul.container_cards li.item')
  const seen = new Set()
  const items = []
  for (const entry of entries) {
    const cardHtml = entryValue(entry, 'html') || entryValue(entry, 'innerHTML') || entryValue(entry, 'text')
    const links = await htmlEntries(cardHtml, 'a[href]', 'href')
    const href = firstValue(links, 'href') || firstValue(links, 'src')
    const url = normalizeUrl(href, referer)
    if (!url || !/\/pelicula\//i.test(url)) continue
    if (seen.has(url)) continue
    const id = idFromUrl(url)
    if (!id) continue
    const titleEntries = await htmlEntries(cardHtml, 'div.card_title p')
    const titleHtml = firstValue(titleEntries, 'html') || firstValue(titleEntries, 'innerHTML') || firstText(titleEntries)
    const parsedTitle = stripYear(cleanTitle(titleHtml))
    if (!parsedTitle.title) continue
    const info = firstText(await htmlEntries(cardHtml, 'div.card_info'))
    const yearMatch = /\b((?:19|20)\d{2})\b/.exec(info)
    const posterUrl = await firstImage(cardHtml, referer)
    seen.add(url)
    items.push({
      title: parsedTitle.title,
      year: yearMatch ? Number(yearMatch[1]) : parsedTitle.year,
      url: makeUrl({ page: 'movie', id }),
      posterUrl,
      description: '',
      type: 'movie'
    })
  }
  if (options.includePagination) {
    const nextPage = await parseNextPage(html, referer)
    if (nextPage) items.push(nextPage)
  }
  return items
}

async function parseFilters(html, referer, type) {
  const selector = type === 'genero' ? 'a[href*="/genero/"]' : 'a[href*="/year/"]'
  const entries = await htmlEntries(html, selector, 'href')
  const seen = new Set()
  const items = []
  for (const entry of entries) {
    const url = normalizeUrl(entryValue(entry, 'href') || entryValue(entry, 'src'), referer)
    if (!url || seen.has(url)) continue
    let title = cleanTitle(entryValue(entry, 'text') || entryValue(entry, 'html') || entryValue(entry, 'innerHTML'))
      .replace(/\s+\d+\s*$/, '')
      .trim()
    if (!title) {
      const yearMatch = /\/year\/((?:19|20)\d{2})/.exec(url)
      title = yearMatch ? yearMatch[1] : ''
    }
    if (!title) continue
    seen.add(url)
    items.push({ title, url: makeUrl({ page: 'list', url, title }), type: 'other', posterUrl: '' })
  }
  return items
}

function normalizeLanguage(value) {
  const text = cleanText(value).toLowerCase()
  for (const [key, code] of Object.entries(IDIOMAS)) {
    if (text.includes(key)) return code
  }
  return text ? text.toUpperCase() : 'LAT'
}

function languagePriority(code) {
  if (code === 'LAT') return 0
  if (code === 'CAST') return 1
  if (code === 'VOSE') return 2
  return 3
}

function languageCode(option) {
  return normalizeLanguage(option.langKey || option.lang || '')
}

function capitalize(value) {
  const text = cleanText(value)
  if (!text) return TARGET
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function typeFromUrl(url) {
  try {
    const pathname = new URL(url).pathname.toLowerCase()
    if (pathname.endsWith('.m3u8')) return 'hls'
    if (pathname.endsWith('.mp4')) return 'mp4'
    return ''
  } catch {
    return ''
  }
}

function isMediaUrl(url) {
  try {
    const pathname = new URL(url).pathname.toLowerCase()
    return VIDEO_EXTENSIONS.some((extension) => pathname.endsWith('.' + extension))
  } catch {
    return false
  }
}

function skipServer(server, url) {
  const name = cleanText(server).toLowerCase()
  if (SKIP_SERVER_NAMES.some((token) => name.includes(token))) return true
  try {
    const host = new URL(url).hostname.toLowerCase()
    return SKIP_HOSTS.some((token) => host.includes(token))
  } catch {
    return false
  }
}

function decodeJsonLink(text) {
  try {
    const parsed = JSON.parse(text)
    const link = parsed && (parsed.link || parsed.url)
    return typeof link === 'string' && link.trim() ? link.trim() : ''
  } catch {
    return ''
  }
}

async function resolveOptionLinks(id, referer) {
  let link = ''
  if (typeof http_post === 'function') {
    try {
      const response = await httpPost(referer, requestHeaders(referer, true), 'ajax=1&idF=' + encodeURIComponent(id))
      if (!isBlocked(response)) link = decodeJsonLink(responseText(response))
    } catch {}
  }
  if (!link) {
    try {
      const response = await httpGet(addQuery(referer, { ajax: '1', idF: id }), requestHeaders(referer, true))
      if (!isBlocked(response)) link = decodeJsonLink(responseText(response))
    } catch {}
  }
  const normalized = normalizeUrl(link, referer)
  return normalized ? [normalized] : []
}

function makeStream(option, url) {
  const server = capitalize(option.server || option.title || TARGET)
  const code = languageCode(option)
  return {
    source: code ? '[' + code + '] ' + server : server,
    url,
    quality: cleanText(option.quality) || 'HD',
    behavior: 'default',
    type: typeFromUrl(url),
    headers: requestHeaders(BASE)
  }
}

function normalizeStream(extracted, option) {
  const url = normalizeUrl(extracted.url, BASE)
  return {
    source: makeStream(option, url || TARGET).source === capitalize(option.server || option.title || TARGET)
      ? capitalize(extracted.source || option.server || TARGET)
      : '[' + languageCode(option) + '] ' + capitalize(extracted.source || option.server || TARGET),
    url,
    quality: cleanText(extracted.quality) || cleanText(option.quality) || '',
    behavior: cleanText(extracted.behavior) || 'default',
    type: cleanText(extracted.type) || typeFromUrl(url),
    headers: { ...requestHeaders(BASE), ...(extracted.headers || {}) }
  }
}

async function parseDetail(html, referer) {
  const rawTitle = firstValue(await htmlEntries(html, 'meta[property="og:title"]', 'content'), 'content') ||
    firstText(await htmlEntries(html, 'h1'))
  const parsedTitle = cleanMetaTitle(rawTitle)
  const posterUrl = normalizeUrl(firstValue(await htmlEntries(html, 'meta[property="og:image"]', 'content'), 'content'), referer)
  const description = cleanText(firstValue(await htmlEntries(html, 'meta[name="description"]', 'content'), 'content'))
  const containers = await htmlEntries(html, 'div.dropdown-container')
  const options = []
  for (const container of containers) {
    const containerHtml = entryValue(container, 'html') || entryValue(container, 'innerHTML') || entryValue(container, 'text')
    const lang = firstValue(await htmlEntries(containerHtml, 'div.dropdown-toggle img[alt]', 'alt'), 'alt') ||
      firstText(await htmlEntries(containerHtml, 'div.dropdown-toggle span'))
    const langKey = normalizeLanguage(lang)
    const optionEntries = await htmlEntries(containerHtml, 'li[id]')
    for (let index = 0; index < optionEntries.length; index += 1) {
      const optionEntry = optionEntries[index]
      const id = cleanText(entryValue(optionEntry, 'id'))
      if (!/^\d+$/.test(id)) continue
      const optionHtml = entryValue(optionEntry, 'html') || entryValue(optionEntry, 'innerHTML') || entryValue(optionEntry, 'text')
      const server = firstValue(await htmlEntries(optionHtml, 'a.reportbtn[data-server]', 'data-server'), 'data-server') ||
        firstText(await htmlEntries(optionHtml, 'span.servNa'))
      const quality = firstText(await htmlEntries(optionHtml, 'ul.qualcnt')) || 'HD'
      const numText = firstValue(await htmlEntries(optionHtml, 'a.reportbtn[data-num]', 'data-num'), 'data-num')
      const num = /^\d+$/.test(numText) ? Number(numText) : index + 1
      options.push({ id, server, lang, langKey, quality, num, referer })
    }
  }
  options.sort((a, b) => languagePriority(a.langKey) - languagePriority(b.langKey) || a.num - b.num)
  return { title: parsedTitle.title, year: parsedTitle.year, posterUrl, description, options }
}

async function resolveOptions(options, config = {}) {
  const streams = []
  for (const option of options) {
    if (config.maxStreams && streams.length >= config.maxStreams) break
    if (skipServer(option.server, option.referer)) continue
    const links = await resolveOptionLinks(option.id, option.referer)
    for (const link of links) {
      if (isMediaUrl(link)) {
        streams.push(makeStream(option, link))
        continue
      }
      let added = false
      try {
        const extracted = await loadExtractor(link, BASE)
        if (Array.isArray(extracted)) {
          for (const item of extracted) {
            if (item && item.url) {
              streams.push(normalizeStream(item, option))
              added = true
            }
          }
        }
      } catch {}
      if (!added) streams.push(makeStream(option, link))
    }
  }
  return streams
}

async function loadList(state, config = {}) {
  try {
    const url = normalizeUrl(state.url, BASE)
    if (!url) return failure('Falta la URL de la lista')
    const response = await httpGet(url, requestHeaders(url))
    if (isBlocked(response)) return failure('No se pudo cargar la lista')
    const items = await parseCards(responseText(response), url, { includePagination: true })
    if (!items.length) return failure('No se encontraron títulos')
    return success(items)
  } catch (error) {
    return failure(error.message || 'No se pudo cargar la lista')
  }
}

async function loadStreams(state, config = {}) {
  try {
    if (!state || !state.url) return failure('Falta la URL')
    const referer = normalizeUrl(state.url, BASE)
    const id = cleanText(state.id)
    if (!id) return failure('Falta el identificador de la opción')
    const direct = normalizeUrl(state.finalUrl || state.link || '', referer)
    const links = direct ? [direct] : await resolveOptionLinks(id, referer)
    if (!links.length) return failure('No se pudo resolver el enlace')
    const streams = []
    for (const link of links) {
      if (isMediaUrl(link)) {
        streams.push(makeStream(state, link))
        continue
      }
      if (skipServer(state.server, link)) continue
      let added = false
      try {
        const extracted = await loadExtractor(link, BASE)
        if (Array.isArray(extracted)) {
          for (const item of extracted) {
            if (item && item.url) {
              streams.push(normalizeStream(item, state))
              added = true
            }
          }
        }
      } catch {}
      if (!added) streams.push(makeStream(state, link))
    }
    if (!streams.length) return failure('No se pudo resolver el enlace')
    return success(streams)
  } catch (error) {
    return failure(error.message || 'No se pudo resolver el enlace')
  }
}

async function getHome(state = {}, config = {}) {
  try {
    const catalogUrl = normalizeUrl('peliculas', BASE)
    const response = await httpGet(catalogUrl, requestHeaders(BASE))
    if (isBlocked(response)) return failure('No se pudo cargar el catálogo')
    const html = responseText(response)
    const movies = await parseCards(html, catalogUrl, { includePagination: true })
    const genres = await parseFilters(html, catalogUrl, 'genero')
    const years = await parseFilters(html, catalogUrl, 'year')
    const data = {}
  if (movies.length) data['Películas'] = movies
  if (genres.length) data['Géneros'] = genres
  if (years.length) data['Años'] = years
    if (!Object.keys(data).length) return failure('No se pudo cargar el catálogo')
    return success(data)
  } catch (error) {
    return failure(error.message || 'No se pudo cargar el catálogo')
  }
}

async function search(state = {}, config = {}) {
  try {
    const text = cleanText(state.text || state.query || '')
    if (!text) return failure('Escribe un título para buscar')
    const searchUrl = addQuery(BASE, { s: text })
    let response = null
    if (typeof http_post === 'function') {
      try {
        response = await httpPost(BASE, requestHeaders(BASE, true), 's=' + formEncode(text))
      } catch {}
    }
    if (!response || isBlocked(response)) {
      try {
        response = await httpGet(searchUrl, requestHeaders(BASE))
      } catch {}
    }
    if (!response || isBlocked(response)) return failure('No se pudo realizar la búsqueda')
    const items = await parseCards(responseText(response), searchUrl, { includePagination: false })
    if (!items.length) return failure('No se encontraron resultados')
    return success(items)
  } catch (error) {
    return failure(error.message || 'No se pudo realizar la búsqueda')
  }
}

async function load(state = {}, config = {}) {
  try {
    if (!state || !state.url) return failure('Falta la URL')
    if (state.page === 'list') return loadList(state, config)
    if (state.page === 'option' || state.id) return loadStreams(state, config)
    const url = normalizeUrl(state.url, BASE)
    if (!url) return failure('La URL no es válida')
    const response = await httpGet(url, requestHeaders(url))
    if (isBlocked(response)) return failure('No se pudo cargar el contenido')
    const detail = await parseDetail(responseText(response), url)
    const streams = await resolveOptions(detail.options, config)
    if (!streams.length) return failure('No se encontraron opciones de reproducción')
    return success({
      title: detail.title || cleanText(state.title) || '',
      year: detail.year || state.year || null,
      posterUrl: detail.posterUrl || normalizeUrl(state.posterUrl, BASE) || '',
      description: detail.description || cleanText(state.description) || '',
      streams
    })
  } catch (error) {
    return failure(error.message || 'No se pudo cargar el contenido')
  }
}

globalThis.getHome = getHome;
globalThis.search = search;
globalThis.load = load;
globalThis.loadStreams = loadStreams;

module.exports = { getHome, search, load, loadStreams }
