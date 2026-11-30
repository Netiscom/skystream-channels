(function() {
  const DEFAULT_BASE = 'https://detodopeliculas.nu/';
  const AJAX_PATH = 'wp-admin/admin-ajax.php';
  const PLAYER_PREFIX = 'https://detodopeliculas.nu/player/?id=';
  const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
  const PROXY_BASE = 'https://r.jina.ai/';
  const PROXY_HEADERS = { 'X-Respond-With': 'html' };
  const LANGUAGES = { sub: 'VOSE', lat: 'LAT', cas: 'CAST', LAT: 'LAT' };
  const LANGUAGE_ORDER = ['LAT', 'CAST', 'VOSE'];
  const SERVER_NAMES = {
    filemoon: 'Filemoon',
    voe: 'Voe',
    vidguard: 'Vidguard',
    maxplay: 'Voe',
    hlswish: 'Streamwish'
  };
  const SKIP_SERVERS = [
    'trailer',
    'fembed',
    'dood',
    'doodstream',
    '1fichier',
    'onefichier',
    'mediafire',
    'mega',
    'megaup',
    'utorrent',
    'torrent'
  ];
  const BLOCK_MARKERS = [
    /Just a moment/i,
    /cf-browser-verification/i,
    /cf_chl_/i,
    /Attention Required/i,
    /Access denied/i,
    /Enable JavaScript and cookies/i,
    /Proxy is launching/i,
    /AuthenticationRequiredError/i
  ];

  function decodeEntities(value) {
    return String(value || '')
      .replace(/&#(\d+);/g, function(_, code) { return String.fromCharCode(Number(code)); })
      .replace(/&#x([0-9a-f]+);/gi, function(_, code) { return String.fromCharCode(parseInt(code, 16)); })
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>');
  }

  function cleanTitle(value) {
    return decodeEntities(value).replace(/\s+/g, ' ').trim();
  }

  function extractYear(value) {
    const title = cleanTitle(value);
    const match = /\s*\(((?:19|20)\d{2})\)\s*$/.exec(title);
    if (!match) return { title: title, year: 0 };
    return { title: title.slice(0, match.index).trim(), year: Number(match[1]) };
  }

  function originOf(url) {
    const match = /^(https?:\/\/[^/]+)/i.exec(String(url || ''));
    return match ? match[1] : DEFAULT_BASE.replace(/\/+$/, '');
  }

  function makeHeaders(refererUrl, extra) {
    return Object.assign({
      'User-Agent': USER_AGENT,
      'Referer': String(refererUrl || DEFAULT_BASE)
    }, extra || {});
  }

  function normalizeBase(url) {
    const raw = decodeEntities(String(url || '')).trim();
    return /^https?:\/\//i.test(raw) ? raw.replace(/\/+$/, '') : DEFAULT_BASE.replace(/\/+$/, '');
  }

  function resolveUrl(value, base) {
    const raw = decodeEntities(String(value || '')).trim();
    if (!raw) return '';
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return raw;
    if (raw.indexOf('//') === 0) return 'https:' + raw;
    const baseMatch = /^(https?:\/\/[^/?#]+)(\/[^?#]*)?/i.exec(String(base || ''));
    if (!baseMatch) return raw;
    const origin = baseMatch[1];
    const basePath = baseMatch[2] || '/';
    const queryIndex = raw.search(/[?#]/);
    const suffix = queryIndex >= 0 ? raw.slice(queryIndex) : '';
    const clean = queryIndex >= 0 ? raw.slice(0, queryIndex) : raw;
    const trailingSlash = clean.charAt(clean.length - 1) === '/';
    const dir = basePath.charAt(basePath.length - 1) === '/' ? basePath : basePath.replace(/\/[^/]*$/, '/');
    const path = clean.charAt(0) === '/' ? clean : dir + clean;
    const parts = [];
    const segments = path.split('/');
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      if (!segment || segment === '.') continue;
      if (segment === '..') {
        parts.pop();
        continue;
      }
      parts.push(segment);
    }
    return origin + '/' + parts.join('/') + (trailingSlash && parts.length ? '/' : '') + suffix;
  }

  function joinUrl(base, path) {
    const cleanBase = normalizeBase(base);
    const cleanPath = String(path || '').trim();
    if (!cleanPath) return cleanBase + '/';
    if (/^https?:\/\//i.test(cleanPath) || cleanPath.indexOf('//') === 0) return resolveUrl(cleanPath, cleanBase);
    return resolveUrl(cleanPath.replace(/^\/+/, ''), cleanBase + '/');
  }

  function addQuery(url, key, value) {
    const separator = url.indexOf('?') >= 0 ? '&' : '?';
    return url + separator + key + '=' + encodeURIComponent(value);
  }

  function makeStateUrl(type, payload) {
    const data = payload || {};
    const query = Object.keys(data).map(function(key) {
      return encodeURIComponent(key) + '=' + encodeURIComponent(String(data[key] || ''));
    }).join('&');
    return 'alfa:' + type + (query ? '?' + query : '');
  }

  function parseState(url) {
    const raw = String(url || '');
    if (raw.indexOf('alfa:') !== 0) return null;
    const chunks = raw.slice(5).split('?');
    const payload = {};
    const pairs = (chunks[1] || '').split('&');
    for (let i = 0; i < pairs.length; i++) {
      if (!pairs[i]) continue;
      const index = pairs[i].indexOf('=');
      const key = decodeURIComponent(index >= 0 ? pairs[i].slice(0, index) : pairs[i]);
      payload[key] = decodeURIComponent(index >= 0 ? pairs[i].slice(index + 1) : '');
    }
    const state = Object.assign({}, payload, { type: chunks[0] });
    if (payload.type) state.videoType = payload.type;
    return state;
  }

  function firstAttr(entries) {
    for (let i = 0; i < entries.length; i++) {
      const value = entries[i] && String(entries[i].attr || '').trim();
      if (value) return value;
    }
    return '';
  }

  function firstText(entries) {
    for (let i = 0; i < entries.length; i++) {
      const value = entries[i] && String(entries[i].text || '').trim();
      if (value) return cleanTitle(value);
    }
    return '';
  }

  async function parse(html, selector, attr) {
    try {
      const result = await parse_html(html, selector, attr);
      return Array.isArray(result) ? result : [];
    } catch (error) {
      return [];
    }
  }

  function nodeHtml(entry) {
    return String((entry && (entry.html || entry.innerHTML || entry.text)) || '');
  }

  function decodeBase64Utf8(value) {
    let text = String(value || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    while (text.length % 4) text += '=';
    let binary;
    try {
      binary = atob(text);
    } catch (error) {
      return String(value || '');
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    try {
      if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(bytes);
      let encoded = '';
      for (let i = 0; i < bytes.length; i++) {
        let hex = bytes[i].toString(16);
        if (hex.length < 2) hex = '0' + hex;
        encoded += '%' + hex;
      }
      return decodeURIComponent(encoded);
    } catch (error) {
      return binary;
    }
  }

  function normalizeServer(text, url) {
    const raw = cleanTitle(text || '').toLowerCase();
    const match = /[a-z0-9][a-z0-9_-]*/.exec(raw);
    let server = match ? match[0] : '';
    if (SERVER_NAMES[server]) server = SERVER_NAMES[server];
    if (!server) server = originOf(url).replace(/^https?:\/\//i, '').split('.')[0] || 'Directo';
    return server.charAt(0).toUpperCase() + server.slice(1);
  }

  function skipServer(server, url) {
    const lower = (String(server || '') + ' ' + String(url || '')).toLowerCase();
    for (let i = 0; i < SKIP_SERVERS.length; i++) {
      if (new RegExp('\\b' + SKIP_SERVERS[i] + '\\b', 'i').test(lower)) return true;
    }
    return false;
  }

  function isMediaUrl(url) {
    return /\.(?:m3u8|mp4|mkv|avi|mov)(?:\?|$)/i.test(String(url || '')) || /\/hls2?\//i.test(String(url || ''));
  }

  function languageFromFlag(value) {
    const source = String(value || '');
    const match = /flags\/([^/?#.]+)\.png/i.exec(source);
    const code = match ? match[1] : source.trim();
    return LANGUAGES[code] || 'VOSE';
  }

  function isBlocked(response) {
    const body = String((response && response.body) || '');
    const status = Number((response && response.status) || 0);
    if (!body || status >= 400) return true;
    for (let i = 0; i < BLOCK_MARKERS.length; i++) {
      if (BLOCK_MARKERS[i].test(body)) return true;
    }
    return false;
  }

  function proxyUrl(url) {
    return PROXY_BASE + encodeURIComponent(String(url || ''));
  }

  function normalizeResponse(response) {
    return {
      status: Number((response && (response.status || response.statusCode)) || 0),
      body: String((response && response.body) || ''),
      headers: (response && response.headers) || {}
    };
  }

  async function request(url, headers) {
    return normalizeResponse(await http_get(url, headers));
  }

  async function requestPost(url, headers, body) {
    return normalizeResponse(await http_post(url, headers, body));
  }

  async function httpGet(url, headers) {
    let response = null;
    try {
      response = await request(url, headers);
    } catch (error) {
      response = null;
    }
    if (response && !isBlocked(response)) return response;
    try {
      const proxied = await request(proxyUrl(url), Object.assign({}, headers || {}, PROXY_HEADERS));
      if (proxied && !isBlocked(proxied)) return proxied;
    } catch (error) {
      return response || { status: 0, body: '', headers: {} };
    }
    return response || { status: 0, body: '', headers: {} };
  }

  async function parseListing(html, base, isSearch) {
    const cards = await parse(html, 'article');
    const items = [];
    const seen = {};

    for (let i = 0; i < cards.length; i++) {
      const card = nodeHtml(cards[i]);
      if (!card) continue;
      const links = await parse(card, 'div.data h3 a[href], div.title a[href], h3 a[href]', 'href');
      if (!links.length || !links[0].attr) continue;
      const url = resolveUrl(links[0].attr, base);
      if (!/\/pelicula\//i.test(url)) continue;
      const rawTitle = firstText(links) || firstText(await parse(card, 'h3'));
      const parsed = extractYear(rawTitle);
      if (!parsed.title) continue;
      const poster = firstAttr([
        (await parse(card, 'div.poster img[data-lazy-src]', 'data-lazy-src'))[0],
        (await parse(card, 'div.poster img[data-src]', 'data-src'))[0],
        (await parse(card, 'div.poster img[src]', 'src'))[0]
      ]);
      const flagEntries = await parse(card, 'img.banderas[alt]', 'alt');
      const styleEntries = await parse(card, 'span.flag[style]', 'style');
      const languages = [];
      for (let j = 0; j < flagEntries.length; j++) {
        const lang = LANGUAGES[flagEntries[j].attr] || 'VOSE';
        if (languages.indexOf(lang) < 0) languages.push(lang);
      }
      for (let j = 0; j < styleEntries.length; j++) {
        const lang = languageFromFlag(styleEntries[j].attr);
        if (languages.indexOf(lang) < 0) languages.push(lang);
      }
      if (seen[url]) continue;
      seen[url] = true;
      items.push(new MultimediaItem({
        title: parsed.title,
        url: makeStateUrl('movie', { url: url }),
        posterUrl: resolveUrl(poster, base),
        type: 'movie',
        year: parsed.year || undefined,
        languages: languages,
        description: firstText(await parse(card, 'div.dtinfo p, p')),
        headers: makeHeaders(url)
      }));
    }

    if (!isSearch) {
      const pages = await parse(html, 'div.resppages a[href], div.pagination a[href]', 'href');
      if (pages.length > 1) {
        const nextUrl = resolveUrl(pages[pages.length - 1].attr, base);
        if (nextUrl && nextUrl !== resolveUrl(base, base)) {
          items.push(new MultimediaItem({
            title: 'Página siguiente',
            url: makeStateUrl('list', { url: nextUrl, title: 'Página siguiente' }),
            posterUrl: '',
            type: 'other',
            description: 'Cargar más resultados',
            headers: makeHeaders(nextUrl)
          }));
        }
      }
    }
    return items;
  }

  async function parseDetail(html, url) {
    const heading = firstText(await parse(html, 'h1'));
    const parsed = extractYear(heading);
    const poster = firstAttr([
      (await parse(html, 'div.poster img[data-lazy-src]', 'data-lazy-src'))[0],
      (await parse(html, 'div.poster img[data-src]', 'data-src'))[0],
      (await parse(html, 'div.poster img[src]', 'src'))[0]
    ]);
    const description = firstText(await parse(html, 'div.sinopsis p, .sinopsis p, p.sinopsis, .description, .plot'));
    return {
      title: parsed.title,
      year: parsed.year || undefined,
      posterUrl: resolveUrl(poster, url),
      description: description,
      headers: makeHeaders(url)
    };
  }

  async function parsePlayerOptions(html, url) {
    const options = [];
    const entries = await parse(html, 'li.dooplay_player_option');
    const posts = await parse(html, 'li.dooplay_player_option', 'data-post');
    const numes = await parse(html, 'li.dooplay_player_option', 'data-nume');
    const types = await parse(html, 'li.dooplay_player_option', 'data-type');

    for (let i = 0; i < entries.length; i++) {
      const inner = nodeHtml(entries[i]);
      const serverText = firstText(await parse(inner, 'span.server')) || firstText(await parse(inner, 'span.title')) || entries[i].text;
      const flag = firstAttr([
        (await parse(inner, 'span.flag img[data-lazy-src]', 'data-lazy-src'))[0],
        (await parse(inner, 'span.flag img[data-src]', 'data-src'))[0],
        (await parse(inner, 'span.flag img[src]', 'src'))[0],
        (await parse(inner, 'span.flag img[alt]', 'alt'))[0]
      ]);
      options.push({
        post: String((posts[i] && posts[i].attr) || '').trim(),
        nume: String((numes[i] && numes[i].attr) || '').trim(),
        type: String((types[i] && types[i].attr) || 'movie').trim(),
        server: normalizeServer(serverText, url),
        lang: languageFromFlag(flag),
        referer: url,
        finalUrl: '',
        index: i
      });
    }
    return options;
  }

  async function parseIframeSources(html, url, options) {
    const sources = [];
    const boxes = await parse(html, 'div.source-box');
    const ids = await parse(html, 'div.source-box', 'id');
    for (let i = 0; i < boxes.length; i++) {
      const id = String((ids[i] && ids[i].attr) || '').trim();
      const match = /(\d+)\s*$/.exec(id);
      if (!match) continue;
      const option = options.filter(function(item) { return item.nume === match[1]; })[0];
      if (!option) continue;
      const iframe = firstAttr(await parse(nodeHtml(boxes[i]), 'iframe[src]', 'src'));
      const finalUrl = resolveUrl(iframe, url);
      if (!/^https?:\/\//i.test(finalUrl)) continue;
      sources.push(Object.assign({}, option, { finalUrl: finalUrl }));
    }
    return sources;
  }

  function buildAjaxUrl(referer, option) {
    let url = joinUrl(originOf(referer), AJAX_PATH);
    url = addQuery(url, 'action', 'doo_player_ajax');
    url = addQuery(url, 'post', option.post);
    url = addQuery(url, 'nume', option.nume);
    url = addQuery(url, 'type', option.type);
    return url;
  }

  function ajaxBody(option) {
    return 'action=doo_player_ajax' +
      '&post=' + encodeURIComponent(option.post) +
      '&nume=' + encodeURIComponent(option.nume) +
      '&type=' + encodeURIComponent(option.type);
  }

  function ajaxPayload(body) {
    let payload = null;
    try {
      payload = JSON.parse(String(body || ''));
    } catch (error) {
      return null;
    }
    return payload && payload.type === 'iframe' ? payload : null;
  }

  function streamFromLink(link, option, referer) {
    const source = normalizeServer(link.source || link.name || option.server || originOf(link.url), link.url);
    return new StreamResult({
      url: link.url,
      source: '[' + option.lang + '] ' + source,
      quality: link.quality || 'Auto',
      headers: Object.assign(makeHeaders(referer), link.headers || {})
    });
  }

  async function resolveOption(option, referer) {
    const streams = [];
    let finalUrl = String(option.finalUrl || '');

    if (!finalUrl) {
      let payload = null;
      if (typeof http_post === 'function') {
        try {
          const postHeaders = makeHeaders(referer, {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'X-Requested-With': 'XMLHttpRequest'
          });
          const response = await requestPost(joinUrl(originOf(referer), AJAX_PATH), postHeaders, ajaxBody(option));
          payload = ajaxPayload(response.body);
        } catch (error) {
          payload = null;
        }
      }
      if (!payload) {
        const response = await httpGet(buildAjaxUrl(referer, option), makeHeaders(referer));
        payload = ajaxPayload(response.body);
      }
      if (!payload) return streams;
      const embedUrl = String(payload.embed_url || '');
      if (embedUrl.indexOf(PLAYER_PREFIX) !== 0) return streams;
      finalUrl = decodeBase64Utf8(embedUrl.slice(PLAYER_PREFIX.length)).trim();
    }

    if (!/^https?:\/\//i.test(finalUrl)) return streams;
    if (skipServer(option.server, finalUrl)) return streams;

    if (isMediaUrl(finalUrl)) {
      streams.push(streamFromLink({ url: finalUrl, source: option.server }, option, referer));
      return streams;
    }

    if (typeof loadExtractor === 'function') {
      let resolved = [];
      try {
        resolved = await loadExtractor(finalUrl, originOf(referer) + '/');
      } catch (error) {
        resolved = [];
      }
      if (resolved && resolved.length) {
        for (let i = 0; i < resolved.length; i++) {
          const link = resolved[i];
          if (link && link.url) streams.push(streamFromLink(link, option, referer));
        }
      }
    }
    return streams;
  }

  async function resolveOptions(options, referer) {
    const rank = function(lang) {
      const index = LANGUAGE_ORDER.indexOf(lang);
      return index < 0 ? LANGUAGE_ORDER.length : index;
    };
    const ordered = options.slice().sort(function(left, right) {
      return rank(left.lang) - rank(right.lang) || left.index - right.index;
    });
    const streams = [];
    const seen = {};
    for (let i = 0; i < ordered.length; i++) {
      const resolved = await resolveOption(ordered[i], referer);
      for (let j = 0; j < resolved.length; j++) {
        const stream = resolved[j];
        if (!stream || !stream.url || seen[stream.url]) continue;
        seen[stream.url] = true;
        streams.push(stream);
      }
    }
    return streams;
  }

  async function extractStreams(html, url) {
    const options = await parsePlayerOptions(html, url);
    if (!options.length) return [];
    const iframes = await parseIframeSources(html, url, options);
    return await resolveOptions(iframes.length ? iframes : options, url);
  }

  async function getHome(cb) {
    try {
      const base = normalizeBase((typeof manifest !== 'undefined' && manifest.baseUrl) || DEFAULT_BASE);
      const sections = [
        { title: 'Estrenos', url: joinUrl(base, 'peliculas-de-estreno/') },
        { title: 'Novedades', url: joinUrl(base, 'novedades/') },
        { title: 'Recomendadas', url: joinUrl(base, 'peliculas-recomendadas/') }
      ];
      const responses = await Promise.all(sections.map(function(section) { return httpGet(section.url); }));
      const data = {};
      for (let i = 0; i < sections.length; i++) {
        data[sections[i].title] = await parseListing(responses[i] ? responses[i].body : '', sections[i].url, false);
      }
      cb({ success: true, data: data });
    } catch (error) {
      cb({ success: false, errorCode: 'HOME_ERROR', message: String((error && error.stack) || error) });
    }
  }

  async function search(query, pageOrCb, maybeCb) {
    const cb = typeof pageOrCb === 'function' ? pageOrCb : maybeCb;
    if (typeof cb !== 'function') return;
    try {
      const text = String(query || '').trim();
      if (!text) {
        cb({ success: true, data: [] });
        return;
      }
      const base = normalizeBase((typeof manifest !== 'undefined' && manifest.baseUrl) || DEFAULT_BASE);
      const target = addQuery(base + '/', 's', text);
      const response = await httpGet(target);
      const items = await parseListing(response.body, target, true);
      cb({ success: true, data: items.slice(0, 40) });
    } catch (error) {
      cb({ success: false, errorCode: 'SEARCH_ERROR', message: String((error && error.stack) || error) });
    }
  }

  async function optionFromState(state) {
    return {
      post: state.post || '',
      nume: state.nume || '',
      type: state.videoType || 'movie',
      server: normalizeServer(state.server || state.title || '', state.referer || DEFAULT_BASE),
      lang: LANGUAGES[state.lang] || state.lang || 'VOSE',
      referer: state.referer || DEFAULT_BASE,
      finalUrl: state.url || '',
      index: Number(state.index || 0)
    };
  }

  async function load(url, cb) {
    try {
      const state = parseState(url);
      const target = state && state.url ? state.url : String(url || '');

      if (state && (state.type === 'list' || state.type === 'menu')) {
        const response = await httpGet(target);
        const items = await parseListing(response.body, target, false);
        cb({
          success: true,
          data: new MultimediaItem({
            title: state.title || 'DeTodoPeliculas',
            url: url,
            type: 'other',
            description: 'Películas de DeTodoPeliculas',
            recommendations: items,
            streams: [],
            headers: makeHeaders(target)
          })
        });
        return;
      }

      if (state && state.type === 'option') {
        const option = await optionFromState(state);
        const streams = await resolveOption(option, option.referer);
        cb({
          success: true,
          data: new MultimediaItem({
            title: state.title || option.server,
            url: url,
            type: 'movie',
            streams: streams,
            recommendations: [],
            headers: makeHeaders(option.referer)
          })
        });
        return;
      }

      const response = await httpGet(target);
      const detail = await parseDetail(response.body, target);
      const streams = await extractStreams(response.body, target);
      const related = await parseListing(response.body, target, false);
      cb({
        success: true,
        data: new MultimediaItem(Object.assign({
          url: target,
          type: 'movie',
          streams: streams,
          recommendations: related.slice(0, 8)
        }, detail))
      });
    } catch (error) {
      cb({ success: false, errorCode: 'LOAD_ERROR', message: String((error && error.stack) || error) });
    }
  }

  async function loadStreams(url, cb) {
    try {
      const state = parseState(url);
      let streams = [];
      if (state && state.type === 'option') {
        const option = await optionFromState(state);
        streams = await resolveOption(option, option.referer);
      } else {
        const target = state && state.url ? state.url : String(url || '');
        const response = await httpGet(target);
        streams = await extractStreams(response.body, target);
      }
      cb({ success: true, data: streams });
    } catch (error) {
      cb({ success: false, errorCode: 'STREAM_ERROR', message: String((error && error.stack) || error) });
    }
  }

  globalThis.getHome = getHome;
  globalThis.search = search;
  globalThis.load = load;
  globalThis.loadStreams = loadStreams;
})();
