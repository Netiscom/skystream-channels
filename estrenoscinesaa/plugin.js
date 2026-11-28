(function() {
  const DEFAULT_BASE = 'https://www.estrenoscinesaa.com/';
  const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
  const PROXY_BASE = 'https://r.jina.ai/';
  const PROXY_HEADERS = { 'X-Respond-With': 'html' };
  const MOVIE_PATH = '/movies/';
  const TV_PATH = '/tvshows/';
  const EPISODE_PATH = '/episodes/';
  const GENRE_PATH = '/genre/';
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
  const SKIP_MARKERS = [/mirrorace/i, /waaw/i, /netu/i, /trailer/i, /1fichier/i, /onefichier/i, /mediafire/i, /mega\b/i, /utorrent/i, /torrent/i];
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
    return decodeEntities(value)
      .replace(/&8211;/g, '-')
      .replace(/\s+/g, ' ')
      .replace(/\s*-\s*EstrenosCinesaa(?:\.com)?\s*$/i, '')
      .trim();
  }

  function normalizePoster(value) {
    return String(value || '').replace(/-(?:185x278|300x450|200x300)(?=\.(?:jpe?g|png|webp))/i, '');
  }

  const HEADER_CONTROL = /[\r\n\x00-\x1F\x7F]/;
  const MAX_COOKIE_PAIRS = 16;
  const MAX_COOKIE_PAIR_LENGTH = 512;
  const MAX_COOKIE_HEADER_LENGTH = 4096;
  const UQLOAD_DOMAINS = ['uqload.com', 'uqload.vc', 'uqload.to', 'uqload.ws', 'uqload.bz'];
  const POWVIDEO_DOMAINS = ['powvideo.org', 'powvideo.net', 'powvideo.io', 'powvideo.tv', 'powvideo.to', 'powvideo.ws'];
  function isPrivateIpv4(host) {
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
    const parts = host.split('.').map(Number);
    if (parts.some((part) => part > 255)) return true;
    const first = parts[0];
    const second = parts[1];
    const third = parts[2];
    return first === 0 || first === 10 || first === 127 ||
      (first === 100 && second >= 64 && second <= 127) ||
      (first === 169 && second === 254) ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && (second === 0 || second === 168)) ||
      (first === 192 && second === 88 && third === 99) ||
      (first === 198 && (second === 18 || second === 19 || (second === 51 && third === 100))) ||
      (first === 203 && second === 0 && third === 113) ||
      first >= 224;
  }

  function normalizeHost(host) {
    let value = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    if (!value || value.indexOf('%') !== -1) return '';
    const mappedDotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(value);
    if (mappedDotted) value = mappedDotted[1];
    const mappedHex = /^(?:::ffff:|(?:0+:){5}ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(value);
    if (mappedHex) {
      const high = parseInt(mappedHex[1], 16);
      const low = parseInt(mappedHex[2], 16);
      value = [high >> 8, high & 255, low >> 8, low & 255].join('.');
    }
    if (/^(?:0x[0-9a-f]+|\d+)$/i.test(value)) {
      const numeric = /^0x/i.test(value) ? parseInt(value, 16) : Number(value);
      if (!Number.isFinite(numeric) || numeric < 0 || numeric > 0xffffffff) return '';
      value = [(numeric >>> 24) & 255, (numeric >>> 16) & 255, (numeric >>> 8) & 255, numeric & 255].join('.');
    }
    return value;
  }

  function isUnsafeUrl(value) {
    const text = String(value || '').trim();
    if (!text || HEADER_CONTROL.test(text)) return true;
    let parsed;
    try {
      parsed = new URL(text);
    } catch (error) {
      void error;
      return true;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
    if (parsed.username || parsed.password) return true;
    const host = normalizeHost(parsed.hostname);
    if (!host) return true;
    if (host === 'localhost' || host.endsWith('.localhost') ||
        host.endsWith('.local') || host.endsWith('.internal')) return true;
    if (host === '::' || host === '::1' || isPrivateIpv4(host)) return true;
    return /^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]|2001:0?db8)/i.test(host);
  }

  function originOf(url) {
    const text = String(url || '');
    if (HEADER_CONTROL.test(text)) return DEFAULT_BASE.replace(/\/+$/, '');
    const match = /^(https?:\/\/[^\s/?#]+)/i.exec(text);
    return match ? match[1] : DEFAULT_BASE.replace(/\/+$/, '');
  }

  function makeHeaders(refererUrl, extra) {
    const headers = {
      'User-Agent': USER_AGENT,
      Referer: originOf(refererUrl) + '/'
    };
    const overrides = extra || {};
    Object.keys(overrides).forEach(function(key) {
      const value = String(overrides[key]);
      if (!HEADER_CONTROL.test(key) && !HEADER_CONTROL.test(value)) headers[key] = value;
    });
    return headers;
  }


  function splitSetCookieValues(value) {
    const text = String(value || '');
    return /,\s*[^;,=\s]+\s*=/.test(text) ? text.split(/,\s*(?=[^;,=\s]+\s*=)/) : [text];
  }

  function cookieHeaderFromResponse(headers) {
    if (!headers) return '';
    let values = [];
    if (typeof headers.getSetCookie === 'function') {
      values = headers.getSetCookie();
    } else if (typeof headers.get === 'function') {
      const value = headers.get('set-cookie');
      if (value) values = Array.isArray(value) ? value : [value];
    } else {
      const key = Object.keys(headers).find(function(name) {
        return name.toLowerCase() === 'set-cookie';
      });
      if (key) values = Array.isArray(headers[key]) ? headers[key] : [headers[key]];
    }
    if (!Array.isArray(values)) values = [values];
    const pairs = [];
    let total = 0;
    for (let i = 0; i < values.length && pairs.length < MAX_COOKIE_PAIRS; i++) {
      const parts = splitSetCookieValues(values[i]);
      for (let j = 0; j < parts.length && pairs.length < MAX_COOKIE_PAIRS; j++) {
        const pair = parts[j].split(';')[0].trim();
        if (!pair || pair.length > MAX_COOKIE_PAIR_LENGTH || pair.indexOf('=') < 0) continue;
        if (HEADER_CONTROL.test(pair) || pairs.indexOf(pair) >= 0) continue;
        const next = total + pair.length + (pairs.length ? 2 : 0);
        if (next > MAX_COOKIE_HEADER_LENGTH) break;
        pairs.push(pair);
        total = next;
      }
    }
    return pairs.join('; ');
  }

  function hostnameOf(value) {
    try {
      return new URL(String(value || '')).hostname.toLowerCase().replace(/\.$/, '');
    } catch (error) {
      return '';
    }
  }

  function isSameHostOrSubdomain(value, host) {
    const target = hostnameOf(value);
    return !!target && !!host && (target === host || target.endsWith('.' + host));
  }

  function isUqLoadUrl(value) {
    const host = hostnameOf(value);
    return UQLOAD_DOMAINS.some(function(domain) {
      return host === domain || host.endsWith('.' + domain);
    });
  }

  function isUqLoadCandidate(value, embed) {
    const host = hostnameOf(value);
    return isUqLoadUrl(value) || (!!host && host === hostnameOf(embed));
  }

  function isPowVideoUrl(value) {
    const host = hostnameOf(value);
    return POWVIDEO_DOMAINS.some(function(domain) {
      return host === domain || host.endsWith('.' + domain);
    });
  }

  function normalizeBase(url) {
    const raw = decodeEntities(String(url || '')).trim();
    return /^https?:\/\//i.test(raw) ? raw.replace(/\/+$/, '') : DEFAULT_BASE.replace(/\/+$/, '');
  }

  function resolveUrl(value, base) {
    const raw = decodeEntities(String(value || '')).trim();
    if (!raw || HEADER_CONTROL.test(raw)) return '';
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return isUnsafeUrl(raw) ? '' : raw;
    if (raw.indexOf('//') === 0) {
      const resolved = 'https:' + raw;
      return isUnsafeUrl(resolved) ? '' : resolved;
    }
    const baseMatch = /^(https?:\/\/[^/?#]+)(\/[^?#]*)?/i.exec(String(base || ''));
    if (!baseMatch) return raw;
    const origin = baseMatch[1];
    if (isUnsafeUrl(origin)) return '';
    const basePath = baseMatch[2] || '/';
    const queryIndex = raw.search(/[?#]/);
    const suffix = queryIndex >= 0 ? raw.slice(queryIndex) : '';
    const clean = queryIndex >= 0 ? raw.slice(0, queryIndex) : raw;
    const trailingSlash = clean.charAt(clean.length - 1) === '/';
    let path;
    if (clean.charAt(0) === '/') {
      path = clean;
    } else {
      const dir = basePath.charAt(basePath.length - 1) === '/' ? basePath : basePath.replace(/\/[^/]*$/, '/');
      path = dir + clean;
    }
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
    return 'sky:' + type + (query ? '?' + query : '');
  }

  function parseState(url) {
    const raw = String(url || '');
    if (raw.indexOf('sky:') !== 0) return null;
    const chunks = raw.slice(4).split('?');
    const payload = {};
    const pairs = chunks[1] || '';
    const entries = pairs.split('&');
    for (let i = 0; i < entries.length; i++) {
      if (!entries[i]) continue;
      const index = entries[i].indexOf('=');
      const key = decodeURIComponent(index >= 0 ? entries[i].slice(0, index) : entries[i]);
      const value = decodeURIComponent(index >= 0 ? entries[i].slice(index + 1) : '');
      payload[key] = value;
    }
    return Object.assign({ type: chunks[0] }, payload);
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
      if (!Array.isArray(result)) return [];
      return result.map(function(entry) {
        if (!entry) return { text: '', html: '', attr: '' };
        return Object.assign({}, entry, { html: entry.html || entry.innerHTML || '' });
      });
    } catch (error) {
      return [];
    }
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

  async function request(url, headers) {
    if (isUnsafeUrl(url)) return { status: 0, body: '', headers: {} };
    const response = await http_get(url, headers);
    return {
      status: Number((response && response.status) || 0),
      body: String((response && response.body) || ''),
      headers: (response && response.headers) || {}
    };
  }

  async function httpGet(url, headers) {
    if (isUnsafeUrl(url)) return { status: 0, body: '', headers: {} };
    let response = null;
    try {
      response = await request(url, headers || makeHeaders(url));
    } catch (error) {
      response = null;
    }
    if (response && !isBlocked(response)) return response;
    try {
      const proxiedHeaders = makeHeaders(url, Object.assign({}, PROXY_HEADERS, headers || {}));
      const proxied = await request(proxyUrl(url), proxiedHeaders);
      if (proxied && !isBlocked(proxied)) return Object.assign({}, proxied, { viaProxy: true });
    } catch (error) {
      return response || { status: 0, body: '', headers: {} };
    }
    return response || { status: 0, body: '', headers: {} };
  }

  function contentType(url) {
    const target = String(url || '');
    if (target.indexOf(EPISODE_PATH) >= 0) return 'episode';
    if (target.indexOf(TV_PATH) >= 0) return 'tv';
    if (target.indexOf(MOVIE_PATH) >= 0) return 'movie';
    if (target.indexOf(GENRE_PATH) >= 0) return 'list';
    return '';
  }

  function pageNumber(url) {
    const match = /\/page\/(\d+)\//i.exec(String(url || ''));
    return match ? Number(match[1]) : 1;
  }

  async function parseListing(html, base) {
    const cards = await parse(html, 'article.item, div.result-item');
    const items = [];
    const seen = {};
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i].html || cards[i].text;
      if (!card) continue;
      const links = await parse(card, '.data h3 a[href], h3 a[href], .poster > a[href], a[href]', 'href');
      const href = resolveUrl(firstAttr(links), base);
      const kind = contentType(href);
      if (!kind || kind === 'list') continue;
      const headings = await parse(card, '.data h3 a, h3 a, h3');
      const images = await parse(card, '.poster img[src], .poster img[data-src], img[src], img[data-src]', 'src');
      const dataImages = await parse(card, '.poster img[data-src], img[data-src]', 'data-src');
      const altTitles = await parse(card, 'img[alt]', 'alt');
      const plots = await parse(card, '.dtinfo .texto, .data .texto, .plot, p');
      const dateTexts = await parse(card, '.data span, .metadata span, span.year, span.date');
      let title = firstText(headings) || firstAttr(altTitles);
      if (!title) continue;
      const image = firstAttr(images) || firstAttr(dataImages);
      const poster = normalizePoster(resolveUrl(image, base));
      const dates = dateTexts.map(function(entry) { return String(entry.text || ''); }).join(' ');
      const yearMatch = /\b(?:19|20)\d{2}\b/.exec(dates + ' ' + title);
      const year = yearMatch ? Number(yearMatch[0]) : undefined;
      const episodeMatch = /-(\d+)x(\d+)\//i.exec(href);
      if (kind === 'episode' && episodeMatch) {
        const season = Number(episodeMatch[1]);
        const episode = Number(episodeMatch[2]);
        title = season + 'x' + episode + ' - ' + title.replace(/^\s*\d+x\d+\s*-?\s*/i, '');
      }
      const stateType = kind === 'episode' ? 'episode' : (kind === 'tv' ? 'tv' : 'movie');
      const itemType = kind === 'movie' ? 'movie' : 'series';
      const itemUrl = makeStateUrl(stateType, { url: href });
      if (seen[itemUrl]) continue;
      seen[itemUrl] = true;
      items.push(new MultimediaItem({
        title: cleanTitle(title),
        url: itemUrl,
        posterUrl: poster,
        type: itemType,
        year: year,
        description: plots.length ? cleanTitle(plots[0].text) : '',
        headers: makeHeaders(href)
      }));
    }
    const current = pageNumber(base);
    const pages = await parse(html, 'div.pagination a.arrow_pag[href], div.pagination a.inactive[href], div.resppages a[href]', 'href');
    for (let i = 0; i < pages.length; i++) {
      const nextUrl = resolveUrl(pages[i].attr, base);
      if (pageNumber(nextUrl) <= current) continue;
      items.push(new MultimediaItem({
        title: 'Página siguiente',
        url: makeStateUrl('list', { url: nextUrl, title: 'Página siguiente' }),
        posterUrl: '',
        type: 'other',
        description: 'Cargar más resultados',
        headers: makeHeaders(nextUrl)
      }));
      break;
    }
    return items;
  }

  async function parseCategories(html, base) {
    const source = String(html || '');
    const nav = /<nav\b[^>]*class=["'][^"']*\bgenres\b[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i.exec(source);
    const list = /<ul\b[^>]*class=["'][^"']*\bgenres\b[^"']*["'][^>]*>([\s\S]*?)<\/ul>/i.exec(source);
    const scope = nav ? nav[1] : (list ? list[1] : '');
    if (!scope) return [];
    const anchors = /<a\b[^>]*href=["']([^"']*\/genre\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
    const items = [];
    const seen = {};
    let match;
    while ((match = anchors.exec(scope)) !== null) {
      const href = resolveUrl(decodeEntities(match[1]), base);
      if (href.indexOf(GENRE_PATH) < 0) continue;
      const slugMatch = /\/genre\/([^/]+)\//i.exec(href);
      const slug = slugMatch ? slugMatch[1].toLowerCase() : '';
      if (!slug || seen[href]) continue;
      const label = cleanTitle(String(match[2]).replace(/<[^>]*>/g, ' ')) || slug.replace(/-/g, ' ');
      if (!label) continue;
      seen[href] = true;
      items.push(new MultimediaItem({
        title: label,
        url: makeStateUrl('list', { url: href, title: label }),
        posterUrl: '',
        type: 'other',
        description: 'Películas y series de ' + label,
        headers: makeHeaders(href)
      }));
    }
    return items;
  }

  function ogImage(html) {
    const match = /<meta\b[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i.exec(String(html || ''));
    if (match) return decodeEntities(match[1]);
    const reversed = /<meta\b[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i.exec(String(html || ''));
    return reversed ? decodeEntities(reversed[1]) : '';
  }

  async function parseDetail(html, url, stateType) {
    const headings = await parse(html, '#info.sbox h1.epih1, .sheader .data h1, h1');
    const plots = await parse(html, '#info [itemprop="description"], .wp-content[itemprop="description"], .sinopsis, .description, #info p');
    const runtimes = await parse(html, '.runtime[itemprop="duration"], .runtime');
    const scores = await parse(html, '[itemprop="ratingValue"], .dt_rating_vgs');
    const dates = await parse(html, '.date[itemprop="dateCreated"], .date');
    const tags = await parse(html, '.sgeneros a[rel="tag"], nav.genres a[href*="/genre/"]');
    const episodeTitles = await parse(html, '.epih3, .episodiotitle a');
    const posterImages = await parse(html, '.sheader .poster img[src], .sheader .poster img[data-src], img[itemprop="image"][src], img[itemprop="image"][data-src]', 'src');
    const posterDataImages = await parse(html, '.sheader .poster img[data-src], img[itemprop="image"][data-src]', 'data-src');
    const image = firstAttr(posterImages) || firstAttr(posterDataImages) || ogImage(html) || firstAttr(await parse(html, 'img[src]', 'src'));
    const rawTitle = firstText(headings) || decodeEntities(String((/<title>([^<]*)<\/title>/i.exec(html) || [])[1] || ''));
    const yearMatch = (/\b(?:19|20)\d{2}\b/.exec(firstText(dates) + ' ' + rawTitle) ||
      /"datePublished":"(?:19|20)\d{2}/.exec(String(html)) ||
      [])[0];
    const scoreMatch = /([0-9]+(?:\.[0-9]+)?)/.exec(firstText(scores));
    const durationMatch = /(\d+)/.exec(firstText(runtimes));
    const episodeMatch = /(\d+)\s*x\s*(\d+)/i.exec(rawTitle + ' ' + url);
    let title = cleanTitle(rawTitle);
    if (stateType === 'episode' && episodeMatch) {
      const episodeName = firstText(episodeTitles).replace(/^\s*\d+\s*x\s*\d+\s*-?\s*/i, '');
      title = episodeMatch[1] + 'x' + episodeMatch[2] + (episodeName ? ' - ' + episodeName : '');
    }
    const tagList = [];
    for (let i = 0; i < tags.length && tagList.length < 8; i++) {
      const tag = cleanTitle(tags[i].text);
      if (tag && tagList.indexOf(tag) < 0) tagList.push(tag);
    }
    return {
      title: title,
      year: yearMatch ? Number(String(yearMatch).replace(/\D/g, '').slice(0, 4)) : undefined,
      posterUrl: normalizePoster(resolveUrl(image, url)),
      description: plots.length ? cleanTitle(plots[0].text) : '',
      score: scoreMatch ? Number(scoreMatch[1]) : undefined,
      duration: durationMatch ? Number(durationMatch[1]) : undefined,
      tags: tagList
    };
  }

  async function parseSeasons(html, base) {
    const seasons = await parse(html, '#seasons .se-c');
    const episodes = [];
    const seen = {};
    for (let i = 0; i < seasons.length; i++) {
      const block = seasons[i].html || seasons[i].text;
      if (!block) continue;
      const seasonTexts = await parse(block, '.se-t, .se-q .title');
      const seasonMatch = /(\d+)/.exec(firstText(seasonTexts));
      const season = seasonMatch ? Number(seasonMatch[1]) : i + 1;
      const episodeBlocks = await parse(block, 'ul.episodios li');
      for (let j = 0; j < episodeBlocks.length; j++) {
        const episodeHtml = episodeBlocks[j].html || episodeBlocks[j].text;
        if (!episodeHtml) continue;
        const links = await parse(episodeHtml, '.episodiotitle a[href]', 'href');
        const titles = await parse(episodeHtml, '.episodiotitle a');
        const numerando = await parse(episodeHtml, '.numerando');
        const images = await parse(episodeHtml, '.imagen img[src]', 'src');
        const href = resolveUrl(firstAttr(links), base);
        if (!href || href.indexOf(EPISODE_PATH) < 0 || seen[href]) continue;
        const numbers = /(\d+)\s*-\s*(\d+)/.exec(firstText(numerando));
        const episode = numbers ? Number(numbers[2]) : j + 1;
        const properSeason = numbers ? Number(numbers[1]) : season;
        const name = firstText(titles) || 'Episodio ' + episode;
        seen[href] = true;
        episodes.push(new Episode({
          name: properSeason + 'x' + episode + ' - ' + name,
          url: makeStateUrl('episode', { url: href }),
          season: properSeason,
          episode: episode,
          posterUrl: normalizePoster(resolveUrl(firstAttr(images), base)),
          headers: makeHeaders(href)
        }));
      }
    }
    return episodes;
  }

  async function parsePlayerSources(html, base) {
    const sources = [];
    const boxes = await parse(html, 'div.source-box');
    const boxIds = await parse(html, 'div.source-box', 'id');
    const options = await parse(html, 'li.dooplay_player_option');
    const optionNums = await parse(html, 'li.dooplay_player_option', 'data-nume');
    const names = {};
    for (let i = 0; i < options.length; i++) {
      const optionHtml = options[i].html || options[i].text;
      const title = firstText(await parse(optionHtml, 'span.title'));
      const num = String(optionNums[i] && optionNums[i].attr || '').trim();
      if (num) names[num] = title || ('Fuente ' + num);
    }
    for (let i = 0; i < boxes.length; i++) {
      const boxHtml = boxes[i].html || boxes[i].text;
      const id = String(boxIds[i] && boxIds[i].attr || '').trim();
      const numMatch = /(\d+)\s*$/.exec(id);
      if (!boxHtml || !numMatch) continue;
      const num = numMatch[1];
      const iframes = await parse(boxHtml, 'iframe', 'src');
      const url = resolveUrl(firstAttr(iframes), base);
      if (!/^https?:\/\//i.test(url)) continue;
      sources.push({ url: url, source: names[num] || ('Fuente ' + num), num: num });
    }
    if (!sources.length) {
      const regex = /<div[^>]*id=["']source-player-(\d+)["'][\s\S]*?<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi;
      let match;
      while ((match = regex.exec(String(html || ''))) !== null) {
        sources.push({
          url: resolveUrl(decodeEntities(match[2]), base),
          source: names[match[1]] || ('Fuente ' + match[1]),
          num: match[1]
        });
      }
    }
    if (!sources.length) {
      const links = await parse(html, 'a[href*="/links/"]', 'href');
      for (let i = 0; i < links.length; i++) {
        const url = resolveUrl(links[i].attr, base);
        if (url) sources.push({ url: url, source: 'Descarga', kind: 'link' });
      }
    }
    return sources;
  }

  function skipSource(source, url) {
    const text = String(source || '') + ' ' + String(url || '');
    for (let i = 0; i < SKIP_MARKERS.length; i++) {
      if (SKIP_MARKERS[i].test(text)) return true;
    }
    return false;
  }

  function isMediaUrl(url) {
    if (isUnsafeUrl(url)) return false;
    return /\.(?:m3u8|mp4|mkv|avi|mov)(?:\?|$)/i.test(url) || /\/hls2?\//i.test(url);
  }

  function absoluteUrl(value, base) {
    const raw = decodeEntities(String(value || '').trim()).replace(/\\+\//g, '/');
    if (!raw || HEADER_CONTROL.test(raw)) return '';
    if (/^https?:\/\//i.test(raw)) return isUnsafeUrl(raw) ? '' : raw;
    if (raw.indexOf('//') === 0) {
      const resolved = 'https:' + raw;
      return isUnsafeUrl(resolved) ? '' : resolved;
    }
    if (raw.charAt(0) === '/' && raw.charAt(1) !== '/') {
      const host = raw.slice(1).split('/')[0];
      if (/\./.test(host) && !/^pass_md5$/i.test(host)) {
        const resolved = 'https://' + raw.slice(1);
        return isUnsafeUrl(resolved) ? '' : resolved;
      }
    }
    return resolveUrl(raw, base);
  }

  function randomString(length) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let value = '';
    for (let i = 0; i < length; i++) {
      value += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return value;
  }

  function extractMediaUrls(body) {
    const text = String(body || '');
    const regex = /(?:https?:)?\/\/[^\s'"<>]+\.(?:m3u8|mp4)(?:\?[^\s'"<>]*)?/gi;
    const urls = [];
    let match;
    while ((match = regex.exec(text)) !== null) {
      urls.push(match[0]);
    }
    return urls;
  }

  function hostedKind(url) {
    if (/streamtape|strbamtape/i.test(url)) return 'streamtape';
    if (/dood|playmogo/i.test(url)) return 'dood';
    if (isUqLoadUrl(url)) return 'uqload';
    if (isPowVideoUrl(url) || /powwideo/i.test(url)) return 'powvideo';
    return '';
  }

  function skipWhitespace(source, state) {
    while (state.index < source.length && /\s/.test(source.charAt(state.index))) state.index++;
  }

  function readInteger(source, state) {
    const match = /^\d+/.exec(source.slice(state.index));
    if (!match) return null;
    state.index += match[0].length;
    return parseInt(match[0], 10);
  }

  function evaluateSubstringChain(value, source, state) {
    let result = String(value);
    while (source.slice(state.index, state.index + '.substring'.length) === '.substring') {
      state.index += '.substring'.length;
      skipWhitespace(source, state);
      if (source.charAt(state.index) !== '(') return null;
      state.index++;
      skipWhitespace(source, state);
      const start = readInteger(source, state);
      if (start === null) return null;
      skipWhitespace(source, state);
      let end = result.length;
      if (source.charAt(state.index) === ',') {
        state.index++;
        skipWhitespace(source, state);
        end = readInteger(source, state);
        if (end === null) return null;
        skipWhitespace(source, state);
      }
      if (source.charAt(state.index) !== ')') return null;
      state.index++;
      result = result.substring(start, end);
      skipWhitespace(source, state);
    }
    return result;
  }

  function readStringLiteral(source, state) {
    skipWhitespace(source, state);
    let grouped = false;
    if (source.charAt(state.index) === '(') {
      grouped = true;
      state.index++;
      skipWhitespace(source, state);
    }
    const quote = source.charAt(state.index);
    if (quote !== "'" && quote !== '"') return null;
    state.index++;
    let value = '';
    let closed = false;
    while (state.index < source.length) {
      const char = source.charAt(state.index++);
      if (char === '\\') {
        const escaped = source.charAt(state.index++);
        if (escaped === '\\' || escaped === "'" || escaped === '"' || escaped === '/') {
          value += escaped;
        } else if (escaped === 'n') {
          value += '\n';
        } else if (escaped === 'r') {
          value += '\r';
        } else if (escaped === 't') {
          value += '\t';
        } else if (escaped === 'x') {
          const hex = source.substr(state.index, 2);
          if (!/^[0-9a-f]{2}$/i.test(hex)) return null;
          value += String.fromCharCode(parseInt(hex, 16));
          state.index += 2;
        } else if (escaped === 'u') {
          const hex = source.substr(state.index, 4);
          if (!/^[0-9a-f]{4}$/i.test(hex)) return null;
          value += String.fromCharCode(parseInt(hex, 16));
          state.index += 4;
        } else {
          return null;
        }
        continue;
      }
      if (char === quote) {
        closed = true;
        break;
      }
      value += char;
    }
    if (!closed) return null;
    if (grouped) {
      skipWhitespace(source, state);
      if (source.charAt(state.index) !== ')') return null;
      state.index++;
    }
    return evaluateSubstringChain(value, source, state);
  }

  function evaluateStringExpression(expression) {
    const source = String(expression || '').trim();
    const state = { index: 0 };
    let value = readStringLiteral(source, state);
    if (value === null) return '';
    skipWhitespace(source, state);
    while (source.charAt(state.index) === '+') {
      state.index++;
      const part = readStringLiteral(source, state);
      if (part === null) return '';
      value += part;
      skipWhitespace(source, state);
    }
    return state.index === source.length ? value : '';
  }

  function isStreamTapeUrl(value) {
    return /^https?:\/\/(?:[a-z0-9-]+\.)*streamtape\.com(?:\/|$)/i.test(value) && /get_video/i.test(value);
  }

  function evaluateInnerHtmlUrl(body, target) {
    const text = String(body || '');
    const regex = /innerHTML\s*=\s*([^;]+);/gi;
    let last = '';
    let match;
    while ((match = regex.exec(text)) !== null) {
      const value = absoluteUrl(evaluateStringExpression(match[1]), target);
      if (isStreamTapeUrl(value)) last = value;
    }
    return last;
  }

  function resolveStreamTape(body, target) {
    const text = String(body || '');
    const candidates = [];
    const evaluated = evaluateInnerHtmlUrl(text, target);
    if (evaluated) {
      candidates.push(evaluated);
    } else {
      const literal = /(?:(?:https?:)?\/\/|\/)[^\s'"<>]+\/get_video\?[^\s'"<>]+/i.exec(text);
      if (literal) candidates.push(literal[0]);
      const split = /innerHTML\s*=\s*['"]([^'"]+)['"]\s*\+\s*\(?\s*['"]([^'"]*)['"]/i.exec(text);
      if (split) candidates.push(split[1] + split[2]);
    }
    const media = extractMediaUrls(text);
    for (let i = 0; i < media.length; i++) candidates.push(media[i]);
    const mapped = candidates.map(function(value) {
      return absoluteUrl(value, target);
    }).filter(function(value) {
      return /^https?:\/\//i.test(value) && (isStreamTapeUrl(value) || isMediaUrl(value));
    });
    return mapped.filter(function(value, index) {
      for (let i = 0; i < mapped.length; i++) {
        if (i !== index && mapped[i].length > value.length && mapped[i].indexOf(value) === 0) return false;
      }
      return true;
    });
  }

  async function resolveDood(body, target) {
    const match = /\/pass_md5\/[^'"\s<>]+/i.exec(String(body || ''));
    if (!match) return [];
    const md5Url = absoluteUrl(match[0], target);
    const md5Response = await httpGet(md5Url, makeHeaders(target, { Referer: target }));
    if (isBlocked(md5Response)) return [];
    const base = decodeEntities(String(md5Response.body || '').trim());
    if (!/^https?:\/\//i.test(base)) return [];
    const tokenMatch = /[?&]token=([^&"'\s]+)/i.exec(md5Url);
    const segments = md5Url.split('/');
    const lastSegment = (segments[segments.length - 1] || '').split('?')[0];
    const token = tokenMatch ? tokenMatch[1] : (lastSegment && lastSegment !== 'pass_md5' ? lastSegment : '');
    const suffix = randomString(10) + (token ? '?token=' + token + '&expiry=' + Date.now() : '?expiry=' + Date.now());
    return [base + suffix];
  }

  function readJsString(text, index) {
    const quote = text.charAt(index);
    if (quote !== "'" && quote !== '"') return null;
    const escapes = {};
    escapes["'"] = "'";
    escapes['"'] = '"';
    escapes['\\'] = '\\';
    escapes.n = '\n';
    escapes.r = '\r';
    escapes.t = '\t';
    let value = '';
    let cursor = index + 1;
    while (cursor < text.length) {
      const char = text.charAt(cursor);
      if (char === '\\') {
        const next = text.charAt(cursor + 1);
        value += Object.prototype.hasOwnProperty.call(escapes, next) ? escapes[next] : next;
        cursor += 2;
        continue;
      }
      if (char === quote) return { value: value, end: cursor + 1 };
      value += char;
      cursor++;
    }
    return null;
  }

  function unpackPackedJsAt(text, start) {
    const marker = text.indexOf('return p}', start);
    if (marker < 0) return null;
    const payloadStart = text.indexOf("'", marker);
    if (payloadStart < 0) return null;
    const payload = readJsString(text, payloadStart);
    if (!payload) return null;
    const header = /^\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*/.exec(text.slice(payload.end));
    if (!header) return null;
    const keys = readJsString(text, payload.end + header[0].length);
    if (!keys) return null;
    const separator = text.slice(keys.end, keys.end + 24);
    if (!/\.split\(\s*['"]\|['"]\s*\)/.test(separator)) return null;
    const radix = parseInt(header[1], 10);
    let count = parseInt(header[2], 10);
    if (!isFinite(radix) || radix < 2 || radix > 36 || !isFinite(count) || count < 0) return null;
    const dictionary = keys.value.split('|');
    if (count > dictionary.length) count = dictionary.length;
    let unpacked = payload.value;
    while (count--) {
      const word = dictionary[count];
      if (word) {
        unpacked = unpacked.replace(new RegExp('\\b' + count.toString(radix) + '\\b', 'g'), function() {
          return word;
        });
      }
    }
    const closing = text.indexOf('))', keys.end);
    return {
      unpacked: unpacked.replace(/\\+\//g, '/'),
      end: closing >= 0 ? closing + 2 : keys.end
    };
  }

  function unpackPackedJs(body) {
    const text = String(body || '');
    const extras = [];
    let offset = 0;
    while (offset < text.length) {
      const start = text.indexOf('eval(function(p,a,c,k,e,d)', offset);
      if (start < 0) break;
      const packed = unpackPackedJsAt(text, start);
      if (!packed) {
        offset = start + 1;
        continue;
      }
      extras.push(packed.unpacked);
      offset = Math.max(packed.end, start + 1);
    }
    if (!extras.length) return text;
    return text + '\n' + extras.join('\n');
  }

  function uqloadFromQuery(url) {
    const chunks = String(url || '').split('?');
    for (let i = 1; i < chunks.length; i++) {
      const pairs = chunks[i].split('&');
      for (let j = 0; j < pairs.length; j++) {
        const pair = pairs[j];
        const equal = pair.indexOf('=');
        let value = equal >= 0 ? pair.slice(equal + 1) : pair;
        try {
          value = decodeURIComponent(value);
        } catch (error) {
          value = equal >= 0 ? pair.slice(equal + 1) : pair;
        }
        if (/^[a-z0-9.-]+\/(?:.*\/)?i\/\d+/i.test(value)) {
          const candidate = 'https://' + value.replace(/\/+$/, '') + '/v.mp4';
          if (isUqLoadCandidate(candidate, url)) return candidate;
        }
      }
    }
    return '';
  }

  function resolveUqLoad(body, target) {
    const text = unpackPackedJs(body);
    const candidates = [];
    const queryDirect = uqloadFromQuery(target);
    if (queryDirect) candidates.push(queryDirect);
    const sources = /sources\s*:\s*\[\s*["']([^"']+)["']/i.exec(text);
    if (sources) candidates.push(sources[1]);
    const file = /["']?file["']?\s*:\s*["']([^"']+)["']/i.exec(text);
    if (file) candidates.push(file[1]);
    const media = extractMediaUrls(text);
    for (let i = 0; i < media.length; i++) candidates.push(media[i]);
    return candidates.map(function(value) {
      return absoluteUrl(value, target);
    }).filter(isMediaUrl).filter(function(value) {
      return isUqLoadCandidate(value, target);
    });
  }

  function decodeBase64(value) {
    const text = String(value || '').replace(/\s+/g, '');
    if (!text || text.length > 65536 || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return '';
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    let decoded = '';
    for (let i = 0; i < text.length; i += 4) {
      const first = alphabet.indexOf(text.charAt(i));
      const second = alphabet.indexOf(text.charAt(i + 1));
      const third = text.charAt(i + 2) === '=' ? 0 : alphabet.indexOf(text.charAt(i + 2));
      const fourth = text.charAt(i + 3) === '=' ? 0 : alphabet.indexOf(text.charAt(i + 3));
      if (first < 0 || second < 0 || third < 0 || fourth < 0) return '';
      const bits = (first << 18) | (second << 12) | (third << 6) | fourth;
      decoded += String.fromCharCode((bits >> 16) & 255);
      if (text.charAt(i + 2) !== '=') decoded += String.fromCharCode((bits >> 8) & 255);
      if (text.charAt(i + 3) !== '=') decoded += String.fromCharCode(bits & 255);
    }
    return decoded;
  }

  function collectPowVideoCandidates(value, out, depth) {
    if (depth > 4 || out.length > 32) return;
    if (typeof value === 'string') {
      const text = value.trim();
      if (text && !HEADER_CONTROL.test(text)) out.push(text);
      return;
    }
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) collectPowVideoCandidates(value[i], out, depth + 1);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const keys = ['file', 'src', 'source', 'url', 'video', 'media', 'link', 'streamingUrl', 'sources'];
    for (let i = 0; i < keys.length; i++) {
      if (Object.prototype.hasOwnProperty.call(value, keys[i])) {
        collectPowVideoCandidates(value[keys[i]], out, depth + 1);
      }
    }
  }

  function resolvePowVideo(body, target) {
    const text = unpackPackedJs(String(body || ''));
    const candidates = [];
    const file = /["']?file["']?\s*:\s*["']([^"']+)["']/i.exec(text);
    if (file) candidates.push(file[1]);
    const source = /<source\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(text);
    if (source) candidates.push(source[1]);
    const media = extractMediaUrls(text);
    for (let i = 0; i < media.length; i++) candidates.push(media[i]);
    const jsonBlocks = /<script\b[^>]*\btype\s*=\s*["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let match;
    while ((match = jsonBlocks.exec(text)) !== null) {
      const raw = match[1].trim();
      const decoded = /^[A-Za-z0-9+/=\s]{24,}$/.test(raw) ? decodeBase64(raw) : raw;
      if (!decoded) continue;
      try {
        collectPowVideoCandidates(JSON.parse(decoded), candidates, 0);
      } catch (error) {
        void error;
      }
    }
    const encodedCalls = /atob\s*\(\s*["']([A-Za-z0-9+/=\s]{24,})["']\s*\)/gi;
    while ((match = encodedCalls.exec(text)) !== null) {
      const decoded = decodeBase64(match[1]);
      if (!decoded) continue;
      try {
        collectPowVideoCandidates(JSON.parse(decoded), candidates, 0);
      } catch (error) {
        void error;
      }
    }
    const unique = [];
    for (let i = 0; i < candidates.length; i++) {
      if (unique.indexOf(candidates[i]) < 0) unique.push(candidates[i]);
    }
    return unique.map(function(value) {
      return absoluteUrl(value, target);
    }).filter(function(value) {
      return isMediaUrl(value) && isPowVideoUrl(value) && isSameHostOrSubdomain(value, hostnameOf(target));
    });
  }

  async function resolveHosted(url, source) {
    const kind = hostedKind(url);
    if (!kind) return [];
    const response = await httpGet(url);
    const usable = !isBlocked(response);
    if (!usable && kind !== 'uqload') return [];
    const body = usable ? decodeEntities(response.body) : '';
    let candidates = [];
    if (kind === 'streamtape') {
      candidates = resolveStreamTape(body, url);
    } else if (kind === 'dood') {
      candidates = await resolveDood(body, url);
    } else if (kind === 'uqload') {
      candidates = resolveUqLoad(body, url);
    } else {
      candidates = resolvePowVideo(body, url);
    }
    const allowExactReferer = !HEADER_CONTROL.test(url);
    const baseHeaders = makeHeaders(url);
    const exactHeaders = makeHeaders(url, { Referer: url });
    const cookie = kind === 'uqload' && usable && response.viaProxy !== true && allowExactReferer
      ? cookieHeaderFromResponse(response.headers)
      : '';
    const secureCookie = /^https:\/\//i.test(url);
    const cookieHost = hostnameOf(url);
    const streams = [];
    for (let i = 0; i < candidates.length; i++) {
      const media = String(candidates[i] || '').trim();
      if (!/^https?:\/\//i.test(media)) continue;
      let headers = kind === 'dood' ? exactHeaders : baseHeaders;
      if (kind === 'uqload') {
        headers = cookie && secureCookie && /^https:\/\//i.test(media) && isSameHostOrSubdomain(media, cookieHost)
          ? Object.assign({}, exactHeaders, { Cookie: cookie })
          : exactHeaders;
      }
      streams.push(new StreamResult({
        url: media,
        source: source || 'Directo',
        quality: 'HD',
        headers: headers
      }));
    }
    return streams;
  }

  async function resolveOptions(options, referer) {
    const streams = [];
    const seen = {};
    const addStream = function(stream) {
      if (!stream || !stream.url || isUnsafeUrl(stream.url) || seen[stream.url]) return;
      seen[stream.url] = true;
      streams.push(stream);
    };
    for (let i = 0; i < options.length; i++) {
      const option = options[i];
      if (!option || !option.url) continue;
      let target = resolveUrl(option.url, referer);
      if (!target || isUnsafeUrl(target)) continue;
      if (option.kind === 'link' || /\/links\/[^/?#]+/i.test(target)) {
        const response = await httpGet(target);
        const direct = await parse(response.body, 'a#link[href], #link[href], a[href^="http"]', 'href');
        if (direct.length) target = resolveUrl(firstAttr(direct), target);
        if (/\/links\/[^/?#]+/i.test(target)) continue;
      }
      if (!target || isUnsafeUrl(target)) continue;
      if (skipSource(option.source, target)) continue;
      if (/^https?:\/\//i.test(target) && !isMediaUrl(target)) {
        const hosted = await resolveHosted(target, option.source);
        if (hosted.length) {
          for (let j = 0; j < hosted.length; j++) addStream(hosted[j]);
          continue;
        }
      }
      if (typeof loadExtractor === 'function') {
        try {
          const extracted = await loadExtractor(target, originOf(referer) + '/');
          if (extracted && extracted.length) {
            for (let j = 0; j < extracted.length; j++) {
              const link = extracted[j];
              if (!link || !link.url) continue;
              addStream(new StreamResult({
                url: link.url,
                source: link.source || link.name || option.source,
                quality: link.quality || option.quality || (isMediaUrl(link.url) ? 'HD' : 'Auto'),
                headers: makeHeaders(referer, link.headers || {})
              }));
            }
            continue;
          }
        } catch (error) {
          void error;
        }
      }
      if (!/^https?:\/\//i.test(target) || !isMediaUrl(target)) continue;
      addStream(new StreamResult({
        url: target,
        source: option.source || 'Directo',
        quality: option.quality || (isMediaUrl(target) ? 'HD' : 'Auto'),
        headers: makeHeaders(referer)
      }));
    }
    return streams;
  }

  async function extractStreams(html, url) {
    const sources = await parsePlayerSources(html, url);
    return await resolveOptions(sources, url);
  }

  async function listPage(url, title) {
    const response = await httpGet(url);
    const items = await parseListing(response.body, url);
    return new MultimediaItem({
      title: title || 'EstrenosCinesaa',
      url: url,
      posterUrl: items.length ? items[0].posterUrl : '',
      type: 'other',
      description: 'Contenido de EstrenosCinesaa',
      recommendations: items,
      streams: [],
      headers: makeHeaders(url)
    });
  }

  function itemHomeKind(item) {
    const state = parseState(item && item.url);
    if (state && state.type === 'episode') return 'episode';
    if (item && item.type === 'movie') return 'movie';
    if (item && item.type === 'series') return 'series';
    return '';
  }

  function withHomeItems(catalogItems, homeItems, kind) {
    const primary = [];
    for (let i = 0; i < homeItems.length; i++) {
      if (itemHomeKind(homeItems[i]) === kind) primary.push(homeItems[i]);
    }
    if (!primary.length) return catalogItems;
    const result = [];
    const seen = {};
    const candidates = primary.concat(catalogItems);
    for (let i = 0; i < candidates.length; i++) {
      const item = candidates[i];
      const key = item.url || item.title;
      if (!key || seen[key]) continue;
      seen[key] = true;
      result.push(item);
    }
    return result;
  }

  async function getHome(cb) {
    try {
      const base = normalizeBase((typeof manifest !== 'undefined' && manifest.baseUrl) || DEFAULT_BASE) + '/';
      const urls = {
        'Películas': joinUrl(base, 'movies/'),
        'Series': joinUrl(base, 'tvshows/'),
        'Últimos episodios': joinUrl(base, 'episodes/')
      };
      const responses = await Promise.all([
        httpGet(urls['Películas']),
        httpGet(urls['Series']),
        httpGet(urls['Últimos episodios']),
        httpGet(base)
      ]);
      const homeItems = await parseListing(responses[3].body, base);
      const data = {};
      data['Películas'] = withHomeItems(await parseListing(responses[0].body, urls['Películas']), homeItems, 'movie');
      data['Series'] = withHomeItems(await parseListing(responses[1].body, urls['Series']), homeItems, 'series');
      data['Últimos episodios'] = withHomeItems(await parseListing(responses[2].body, urls['Últimos episodios']), homeItems, 'episode');
      data['Géneros'] = await parseCategories(responses[3].body, base);
      cb({ success: true, data: data });
    } catch (error) {
      cb({ success: false, errorCode: 'HOME_ERROR', message: String((error && error.message) || error) });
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
      const items = await parseListing(response.body, target);
      cb({ success: true, data: items.slice(0, 40) });
    } catch (error) {
      cb({ success: false, errorCode: 'SEARCH_ERROR', message: String((error && error.message) || error) });
    }
  }

  async function load(url, cb) {
    try {
      const state = parseState(url);
      const plain = String(url || '').trim();
      const stateUrl = state && state.url ? String(state.url).trim() : '';
      const target = stateUrl || plain;
      if ((!state && !/^https?:\/\//i.test(plain)) || (stateUrl && !/^https?:\/\//i.test(stateUrl))) {
        cb({ success: false, errorCode: 'LOAD_ERROR', message: 'URL no válida' });
        return;
      }
      if (isUnsafeUrl(target)) {
        cb({ success: true, data: [] });
        return;
      }
      const stateType = state && state.type ? state.type : contentType(target);
      if (stateType === 'list' || stateType === 'menu' || stateType === 'category' || contentType(target) === 'list') {
        cb({ success: true, data: await listPage(target, state && state.title) });
        return;
      }
      if (!/^https?:\/\//i.test(target)) {
        cb({ success: false, errorCode: 'LOAD_ERROR', message: 'URL no válida' });
        return;
      }
      const response = await httpGet(target);
      const detail = await parseDetail(response.body, target, stateType);
      const data = Object.assign({
        url: target,
        type: stateType === 'episode' || stateType === 'tv' ? 'series' : 'movie',
        streams: [],
        recommendations: [],
        headers: makeHeaders(target)
      }, detail);
      if (stateType === 'tv') {
        data.episodes = await parseSeasons(response.body, target);
      } else {
        data.streams = (await extractStreams(response.body, target)).filter((stream) => stream && !isUnsafeUrl(stream.url));
        data.episodes = [new Episode({
          name: detail.title || 'Reproducir',
          url: makeStateUrl(stateType === 'episode' ? 'episode' : 'movie', { url: target }),
          posterUrl: data.posterUrl,
          headers: makeHeaders(target)
        })];
      }
      cb({ success: true, data: new MultimediaItem(data) });
    } catch (error) {
      cb({ success: false, errorCode: 'LOAD_ERROR', message: String((error && error.message) || error) });
    }
  }

  async function loadStreams(url, cb) {
    try {
      const state = parseState(url);
      const target = state && state.url ? state.url : String(url || '');
      if (isUnsafeUrl(target)) {
        cb({ success: true, data: [] });
        return;
      }
      let streams = [];
      if (state && state.type === 'option') {
        streams = await resolveOptions([{
          url: target,
          source: state.source || 'Directo',
          quality: state.quality || 'Auto'
        }], target);
      } else {
        const response = await httpGet(target);
        streams = await extractStreams(response.body, target);
        if (!streams.length && isMediaUrl(target)) {
          streams = await resolveOptions([{ url: target, source: 'Directo' }], target);
        }
      }
      cb({ success: true, data: streams.filter((stream) => stream && !isUnsafeUrl(stream.url)) });
    } catch (error) {
      cb({ success: false, errorCode: 'STREAM_ERROR', message: String((error && error.message) || error) });
    }
  }

  globalThis.getHome = getHome;
  globalThis.search = search;
  globalThis.load = load;
  globalThis.loadStreams = loadStreams;
})();
