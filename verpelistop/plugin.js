(function () {
  'use strict';

  var DEFAULT_BASE = 'https://www1.verpelis.top/';
  var USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36';
  var HEADER_CONTROL = /[\r\n\x00-\x1F\x7F]/;
  var PROXY_BASE = 'https://r.jina.ai/';
  var PROXY_HEADERS = { 'X-Respond-With': 'html' };
  var SITE_HOSTS = ['www1.verpelis.top', 'verpelis.top'];
  var SKIP_TARGETS = [
    /\/trailer\b/i,
    /youtube\.com|youtu\.be/i,
    /\/links\//i,
    /1fichier|rapidgator|katfile|nitro|filecrypt/i,
    /fembed|sbembed|\/sb\./i
  ];

  function decodeEntities(value) {
    return String(value || '')
      .replace(/&#(\d+);/g, function (_, code) { return String.fromCharCode(Number(code)); })
      .replace(/&#x([0-9a-f]+);/gi, function (_, code) { return String.fromCharCode(parseInt(code, 16)); })
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>');
  }

  function stripTags(value) {
    return decodeEntities(String(value || ''))
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function getAttr(value, name) {
    var match = new RegExp('\\b' + name + '\\s*=\\s*(["\'])(.*?)\\1', 'i').exec(String(value || ''));
    return match ? decodeEntities(match[2]) : '';
  }

  function manifestBase() {
    try {
      if (typeof manifest !== 'undefined' && manifest && manifest.baseUrl) return normalizeBase(manifest.baseUrl);
    } catch (error) {
      void error;
    }
    return DEFAULT_BASE;
  }

  function normalizeBase(value) {
    var raw = String(value || DEFAULT_BASE).trim();
    if (raw.indexOf('//') === 0) raw = 'https:' + raw;
    if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw.replace(/^\/+/, '');
    if (!/\/$/.test(raw)) raw += '/';
    return raw;
  }

  function isMediaUrl(url) {
    var text = String(url || '');
    if (HEADER_CONTROL.test(text)) return false;
    return /\.(?:m3u8|mp4|mkv|avi|mov|webm)(?:\?|$)/i.test(text) || /\/hls2?\//i.test(text);
  }

  function isPrivateIpv4(host) {
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
    var parts = host.split('.').map(Number);
    if (parts.some(function(part) { return part > 255; })) return true;
    var first = parts[0];
    var second = parts[1];
    var third = parts[2];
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
    var value = String(host || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    if (!value || value.indexOf('%') !== -1) return '';
    var mappedDotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(value);
    if (mappedDotted) value = mappedDotted[1];
    var mappedHex = /^(?:::ffff:|(?:0+:){5}ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(value);
    if (mappedHex) {
      var high = parseInt(mappedHex[1], 16);
      var low = parseInt(mappedHex[2], 16);
      value = [high >> 8, high & 255, low >> 8, low & 255].join('.');
    }
    if (/^(?:0x[0-9a-f]+|\d+)$/i.test(value)) {
      var numeric = /^0x/i.test(value) ? parseInt(value, 16) : Number(value);
      if (!isFinite(numeric) || numeric < 0 || numeric > 0xffffffff) return '';
      value = [(numeric >>> 24) & 255, (numeric >>> 16) & 255, (numeric >>> 8) & 255, numeric & 255].join('.');
    }
    return value;
  }

  function isUnsafeUrl(value) {
    var text = String(value || '').trim();
    if (!text || HEADER_CONTROL.test(text)) return true;
    var parsed;
    try {
      parsed = new URL(text);
    } catch (error) {
      void error;
      return true;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
    if (parsed.username || parsed.password) return true;
    var host = normalizeHost(parsed.hostname);
    if (!host) return true;
    if (host === 'localhost' || host.endsWith('.localhost') ||
        host.endsWith('.local') || host.endsWith('.internal')) return true;
    if (host === '::' || host === '::1' || isPrivateIpv4(host)) return true;
    return /^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]|2001:0?db8)/i.test(host);
  }

  function isPrivateHost(url) {
    return isUnsafeUrl(url);
  }

  function validDoplay(type, post, nume) {
    return /^(?:movie|tvshow)$/i.test(String(type || '')) &&
      /^\d+$/.test(String(post || '')) &&
      /^\d+$/.test(String(nume || ''));
  }

  function resolveUrl(value, base) {
    var raw = decodeEntities(String(value || '').trim());
    if (!raw || HEADER_CONTROL.test(raw)) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.indexOf('//') === 0) return 'https:' + raw;
    try {
      return new URL(raw, base).toString();
    } catch (error) {
      void error;
      return normalizeBase(base) + raw.replace(/^\/+/, '');
    }
  }

  function originOf(url) {
    try {
      return new URL(url).origin;
    } catch (error) {
      void error;
      return '';
    }
  }

  function isAllowedSiteUrl(value) {
    try {
      var decoded = decodeEntities(String(value || '').trim());
      if (HEADER_CONTROL.test(decoded)) return false;
      var parsed = new URL(decoded);
      if (!/^https?:$/i.test(parsed.protocol)) return false;
      if (SITE_HOSTS.indexOf(parsed.hostname.toLowerCase()) < 0) return false;
      if (parsed.username || parsed.password) return false;
      return !parsed.port || parsed.port === '80' || parsed.port === '443';
    } catch (error) {
      void error;
      return false;
    }
  }

  function normalizeSiteUrl(value, base) {
    var resolved = resolveUrl(value, base || manifestBase());
    if (!resolved || !isAllowedSiteUrl(resolved)) return '';
    try {
      var parsed = new URL(resolved);
      parsed.protocol = 'https:';
      parsed.hostname = 'www1.verpelis.top';
      parsed.port = '';
      parsed.username = '';
      parsed.password = '';
      return parsed.toString();
    } catch (error) {
      void error;
      return '';
    }
  }

  function makeHeaders(url, extra) {
    var headers = {
      'User-Agent': USER_AGENT,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8'
    };
    var origin = originOf(url);
    if (origin) headers.Referer = origin + '/';
    var overrides = extra || {};
    Object.keys(overrides).forEach(function(key) {
      var value = String(overrides[key]);
      if (!HEADER_CONTROL.test(key) && !HEADER_CONTROL.test(value)) headers[key] = value;
    });
    return headers;
  }

  async function parse(html, selector, attr) {
    if (typeof parse_html !== 'function') return [];
    try {
      var result = await parse_html(html, selector, attr);
      return Array.isArray(result) ? result : [];
    } catch (error) {
      void error;
      return [];
    }
  }

  function firstText(nodes) {
    for (var i = 0; i < nodes.length; i++) {
      var text = stripTags((nodes[i] && nodes[i].text) || '');
      if (text) return text;
    }
    return '';
  }

  function firstAttr(nodes) {
    for (var i = 0; i < nodes.length; i++) {
      var value = decodeEntities((nodes[i] && nodes[i].attr) || '').trim();
      if (value) return value;
    }
    return '';
  }

  function cellTexts(html, tag) {
    var values = [];
    var regex = new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)<\\/' + tag + '>', 'gi');
    var match;
    while ((match = regex.exec(String(html || ''))) !== null) values.push(stripTags(match[1]));
    return values;
  }

  function cleanLanguage(value) {
    var text = stripTags(value);
    if (!text || /^[-–—]+$/.test(text) || /^\d+$/.test(text)) return '';
    if (/^(descarga|calidad|idioma|tamaño|clics?)$/i.test(text)) return '';
    return text;
  }

  function parseLanguages(html) {
    var source = String(html || '');
    var tables = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
    var tableMatch;
    while ((tableMatch = tables.exec(source)) !== null) {
      var table = tableMatch[1] || '';
      var headers = cellTexts(table, 'th');
      var column = -1;
      for (var h = 0; h < headers.length; h++) {
        if (/^idioma$/i.test(headers[h])) {
          column = h;
          break;
        }
      }
      if (column < 0) continue;
      var rows = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
      var rowMatch;
      var languages = [];
      var seen = {};
      while ((rowMatch = rows.exec(table)) !== null) {
        var cells = cellTexts(rowMatch[1], 'td');
        if (cells.length <= column) continue;
        var language = cleanLanguage(cells[column]);
        var key = language.toLowerCase();
        if (!language || seen[key]) continue;
        seen[key] = true;
        languages.push(language);
      }
      if (languages.length) return languages;
    }
    return [];
  }

  function makeItem(data) {
    var Item = typeof MultimediaItem === 'function' ? MultimediaItem : Object;
    return new Item(data);
  }

  function makeStream(data) {
    var Result = typeof StreamResult === 'function' ? StreamResult : Object;
    return new Result(data);
  }

  function makeEpisode(data) {
    var Entry = typeof Episode === 'function' ? Episode : Object;
    return new Entry(data);
  }

  function request(url, extraHeaders) {
    if (isUnsafeUrl(url)) return Promise.resolve({ status: 0, body: '', headers: {} });
    if (typeof http_get !== 'function') throw new Error('http_get unavailable');
    return http_get(url, makeHeaders(url, extraHeaders)).then(function (response) {
      return {
        status: Number((response && response.status) || 0),
        body: String((response && response.body) || ''),
        headers: (response && response.headers) || {}
      };
    });
  }

  function proxyUrl(url) {
    return PROXY_BASE + encodeURIComponent(String(url || ''));
  }

  function isBlocked(response) {
    return response.status >= 400 ||
      /checking your browser|captcha|access denied|enable javascript|just a moment/i.test(response.body);
  }

  async function httpGet(url, extraHeaders) {
    var response = null;
    try {
      response = await request(url, extraHeaders);
      if (!isBlocked(response) && response.body) return response.body;
    } catch (error) {
      void error;
    }
    if (/^https?:\/\//i.test(url) && !isMediaUrl(url)) {
      try {
        var proxied = await request(
          proxyUrl(url),
          makeHeaders(url, Object.assign({}, PROXY_HEADERS, extraHeaders || {}))
        );
        if (!isBlocked(proxied) && proxied.body) return proxied.body;
      } catch (error) {
        void error;
      }
    }
    throw new Error('HTTP ' + ((response && response.status) || 0) + ' for ' + url);
  }

  async function httpPost(url, headers, body) {
    if (isUnsafeUrl(url)) throw new Error('URL no válida');
    if (typeof http_post !== 'function') throw new Error('http_post unavailable');
    var response = await http_post(url, headers, body);
    var status = Number((response && response.status) || 0);
    if (status >= 400) throw new Error('HTTP ' + status + ' for ' + url);
    return String((response && response.body) || '');
  }

  function pageNumber(url) {
    var match = /\/page\/(\d+)\//i.exec(String(url || ''));
    return match ? Number(match[1]) : 1;
  }

  function addQuery(url, key, value) {
    var encoded = encodeURIComponent(String(value || '')).replace(/%20/g, '+');
    var separator = url.indexOf('?') >= 0 ? '&' : '?';
    return url + separator + encodeURIComponent(key) + '=' + encoded;
  }

  function makeStateUrl(type, payload) {
    var parts = [];
    Object.keys(payload || {}).forEach(function (key) {
      if (payload[key] === undefined || payload[key] === null) return;
      parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(payload[key])));
    });
    return 'sky:' + type + (parts.length ? '?' + parts.join('&') : '');
  }

  function parseState(url) {
    var raw = String(url || '');
    if (raw.indexOf('sky:') !== 0) return null;
    var chunks = raw.slice(4).split('?');
    var payload = {};
    (chunks[1] || '').split('&').forEach(function (pair) {
      if (!pair) return;
      var index = pair.indexOf('=');
      if (index < 0) return;
      try {
        payload[decodeURIComponent(pair.slice(0, index))] = decodeURIComponent(pair.slice(index + 1));
      } catch (error) {
        void error;
      }
    });
    var result = Object.assign({}, payload, { type: chunks[0] });
    result.dataType = payload.type || '';
    return result;
  }

  function normalizePoster(url) {
    var value = String(url || '');
    return isUnsafeUrl(value) ? '' : value.replace(/-\d+x\d+(?=\.[a-z0-9]+$)/i, '');
  }

  function isNextItem(item) {
    return !!item && item.title === 'Siguientes ...';
  }

  async function parseListing(html, base) {
    var source = String(html || '');
    var baseUrl = normalizeSiteUrl(base) || manifestBase();
    var items = [];
    var seen = {};
    var regex = /<(article|div)\b([^>]*\b(?:item|result-item)\b[^>]*)>([\s\S]*?)<\/\1>/gi;
    var match;
    while ((match = regex.exec(source)) !== null) {
      var attrs = match[2] || '';
      var inner = match[3] || '';
      if (/\b(?:tvshows|series|episodes)\b/i.test(attrs)) continue;
      if (/>\s*Serie\s*</i.test(inner)) continue;
      var hrefs = (await parse(inner, 'a[href]', 'href')).map(function (entry) { return entry.attr; });
      var href = '';
      for (var i = 0; i < hrefs.length; i++) {
        if (/\/online\//i.test(hrefs[i])) {
          href = hrefs[i];
          break;
        }
      }
      if (!href) href = firstAttr(await parse(inner, '.poster > a[href], .image > a[href], a[href]', 'href'));
      if (!href) continue;
      var url = normalizeSiteUrl(href, baseUrl);
      if (!url) continue;
      var title = firstText(await parse(inner, '.data h3.title, .data h3, h3.title, h3'))
        || firstAttr(await parse(inner, 'img[alt]', 'alt'));
      title = stripTags(title);
      if (!title) continue;
      var poster = firstAttr(await parse(inner, 'img[data-src]', 'data-src'))
        || firstAttr(await parse(inner, 'img[src]', 'src'));
      var yearText = firstText(await parse(inner, '.data span, .year'));
      var yearMatch = /\b(?:19|20)\d{2}\b/.exec(yearText || inner);
      var item = makeItem({
        title: title,
        url: makeStateUrl('movie', { url: url }),
        type: 'movie',
        posterUrl: normalizePoster(resolveUrl(poster, baseUrl)),
        year: yearMatch ? Number(yearMatch[0]) : undefined
      });
      if (seen[url]) continue;
      seen[url] = true;
      items.push(item);
    }
    var nextHref = firstAttr(await parse(source, '.pagination a[href]', 'href'));
    var nextUrl = nextHref ? normalizeSiteUrl(nextHref, baseUrl) : '';
    var current = pageNumber(baseUrl);
    if (nextUrl && pageNumber(nextUrl) > current && !seen[nextUrl]) {
      items.push(makeItem({
        title: 'Siguientes ...',
        url: makeStateUrl('list', { url: nextUrl, title: 'Siguientes ...' }),
        type: 'other',
        posterUrl: '',
        streams: []
      }));
    }
    return items;
  }

  async function parseCategories(html, base) {
    var source = String(html || '');
    var block = /GENEROS([\s\S]*?)<\/ul>/i.exec(source);
    var scope = block ? block[1] : source;
    var categories = [];
    var seen = {};
    var regex = /<a\b([^>]*\bhref\s*=\s*(["'])(.*?)\2[^>]*)>([\s\S]*?)<\/a>/gi;
    var match;
    while ((match = regex.exec(scope)) !== null) {
      var href = decodeEntities(match[3] || '');
      if (!/\/genero\//i.test(href)) continue;
      var url = normalizeSiteUrl(href, base || manifestBase());
      if (!url || seen[url]) continue;
      var title = stripTags(match[4] || '');
      if (!title) continue;
      seen[url] = true;
      categories.push(makeItem({
        title: title,
        url: makeStateUrl('list', { url: url, title: title }),
        type: 'other',
        posterUrl: '',
        streams: []
      }));
    }
    return categories;
  }

  async function parseDetail(html, url) {
    var source = String(html || '');
    var title = firstText(await parse(source, 'h1'));
    var poster = firstAttr(await parse(source, 'meta[property="og:image"]', 'content'));
    if (!poster) poster = firstAttr(await parse(source, '.sheader .poster img[src]', 'src'));
    var description = firstText(await parse(source, '.sheader .description, .description, .dtinfo p'));
    var yearText = firstText(await parse(source, '.sheader .data .year, .dtinfo .year, span.wdate, span.year'));
    var yearMatch = /\b(?:19|20)\d{2}\b/.exec(yearText || '');
    var languages = parseLanguages(source);
    var descriptionText = description;
    if (languages.length) {
      descriptionText = (descriptionText ? descriptionText + '\n' : '') + 'Idiomas: ' + languages.join(', ');
    }
    return {
      title: title,
      posterUrl: normalizePoster(resolveUrl(poster, url)),
      description: descriptionText,
      year: yearMatch ? Number(yearMatch[0]) : undefined
    };
  }

  async function parseOptions(html, url) {
    var source = String(html || '');
    var base = normalizeSiteUrl(url) || manifestBase();
    var options = [];
    var seen = {};
    var regex = /<li\b([^>]*\bdooplay_player_option\b[^>]*)>([\s\S]*?)<\/li>/gi;
    var match;
    while ((match = regex.exec(source)) !== null) {
      var attrs = match[1] || '';
      var inner = match[2] || '';
      var type = getAttr(attrs, 'data-type');
      var post = getAttr(attrs, 'data-post');
      var nume = getAttr(attrs, 'data-nume');
      if (!validDoplay(type, post, nume)) continue;
      var server = firstText(await parse(inner, 'span.server')) || '';
      var label = firstText(await parse(inner, 'span.title')) || server || 'Fuente ' + nume;
      var key = type + '|' + post + '|' + nume;
      if (seen[key]) continue;
      seen[key] = true;
      options.push({
        type: type,
        post: post,
        nume: nume,
        source: label,
        server: server,
        base: base
      });
    }
    return options;
  }

  function skipSource(source, url) {
    var text = String(source || '') + ' ' + String(url || '');
    for (var i = 0; i < SKIP_TARGETS.length; i++) {
      if (SKIP_TARGETS[i].test(text)) return true;
    }
    return false;
  }

  function extractTargets(body, base) {
    var source = decodeEntities(String(body || '')).replace(/\\\//g, '/');
    var patterns = [
      /<iframe\b[^>]*\bsrc\s*=\s*(["'])(.*?)\1/gi,
      /<video\b[^>]*\bsrc\s*=\s*(["'])(.*?)\1/gi,
      /"url"\s*:\s*"([^"]+)"/gi,
      /(?:https?:)?\/\/[^\s'"<>]+\.(?:m3u8|mp4)(?:\?[^\s'"<>]*)?/gi
    ];
    var rawValues = [];
    for (var p = 0; p < patterns.length; p++) {
      var match;
      while ((match = patterns[p].exec(source)) !== null) rawValues.push(match[2] || match[1] || match[0]);
    }
    var targets = [];
    var seen = {};
    for (var i = 0; i < rawValues.length; i++) {
      var url = resolveUrl(rawValues[i], base);
      if (!/^https?:\/\//i.test(url) || seen[url]) continue;
      seen[url] = true;
      targets.push({ url: url, media: isMediaUrl(url) });
    }
    return targets;
  }

  async function resolveTargets(targets, referer) {
    var streams = [];
    var seen = {};
    function addStream(stream) {
      if (!stream || !stream.url || seen[stream.url]) return;
      seen[stream.url] = true;
      streams.push(stream);
    }
    for (var i = 0; i < targets.length; i++) {
      var target = targets[i];
      if (!target || !target.url) continue;
      if (isPrivateHost(target.url)) continue;
      if (skipSource(target.source, target.url)) continue;
      if (target.media || isMediaUrl(target.url)) {
        addStream(makeStream({
          url: target.url,
          source: target.source || 'Directo',
          quality: target.quality || 'HD',
          headers: makeHeaders(referer)
        }));
        continue;
      }
      if (typeof loadExtractor !== 'function') continue;
      try {
        var extracted = await loadExtractor(target.url, originOf(referer) + '/');
        if (!extracted || !extracted.length) continue;
        for (var j = 0; j < extracted.length; j++) {
          var link = extracted[j];
          if (!link || !link.url) continue;
          var linkUrl = resolveUrl(link.url, target.url);
          if (!/^https?:\/\//i.test(linkUrl) || isPrivateHost(linkUrl)) continue;
          var linkSource = link.source || link.name || target.source || 'Auto';
          if (skipSource(linkSource, linkUrl)) continue;
          var linkHeaders = {};
          var allowedHeaders = ['User-Agent', 'Referer', 'Accept', 'Accept-Language', 'Origin', 'X-Extractor'];
          for (var k = 0; k < allowedHeaders.length; k++) {
            var headerValue = link.headers ? link.headers[allowedHeaders[k]] : undefined;
            if (headerValue && !HEADER_CONTROL.test(String(headerValue))) {
              linkHeaders[allowedHeaders[k]] = String(headerValue);
            }
          }
          addStream(makeStream({
            url: linkUrl,
            source: linkSource,
            quality: link.quality || target.quality || (isMediaUrl(linkUrl) ? 'HD' : 'Auto'),
            headers: Object.assign(makeHeaders(referer), linkHeaders)
          }));
        }
      } catch (error) {
        void error;
      }
    }
    return streams;
  }

  async function resolveOption(option, referer) {
    var base = normalizeSiteUrl(option.base || referer) || manifestBase();
    var origin = originOf(base);
    var ajaxUrl = (origin || originOf(manifestBase())) + '/wp-admin/admin-ajax.php';
    var body = 'action=' + encodeURIComponent('doo_player_ajax')
      + '&post=' + encodeURIComponent(option.post)
      + '&nume=' + encodeURIComponent(option.nume)
      + '&type=' + encodeURIComponent(option.type);
    var headers = makeHeaders(referer, {
      'Referer': referer,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Origin': originOf(referer),
      'X-Requested-With': 'XMLHttpRequest',
      'Accept': '*/*'
    });
    var response = await httpPost(ajaxUrl, headers, body);
    var targets = extractTargets(response, base);
    if (!targets.length) return [];
    for (var i = 0; i < targets.length; i++) {
      targets[i].source = option.source || option.server || 'Auto';
    }
    return resolveTargets(targets, referer);
  }

  async function extractStreams(html, url) {
    var options = await parseOptions(html, url);
    var groups = await Promise.all(
      options.slice(0, 10).map(function (option) {
        return resolveOption(option, url).catch(function () { return []; });
      })
    );
    var streams = [];
    for (var i = 0; i < groups.length; i++) streams = streams.concat(groups[i]);
    var seen = {};
    return streams.filter(function (stream) {
      if (!stream || !stream.url || seen[stream.url]) return false;
      seen[stream.url] = true;
      return true;
    });
  }

  async function listPage(url, title) {
    var target = normalizeSiteUrl(url) || manifestBase();
    if (!isAllowedSiteUrl(target)) throw new Error('URL no válida');
    var html = await httpGet(target);
    var items = (await parseListing(html, target)).filter(function (item) { return !isNextItem(item); });
    return makeItem({
      title: title || 'VerPelis Top',
      url: target,
      type: 'other',
      description: 'Películas de VerPelis Top',
      recommendations: items,
      streams: [],
      headers: makeHeaders(target)
    });
  }

  function sliderHtml(source) {
    var text = String(source || '');
    var start = /<div\b[^>]*\bid\s*=\s*(["'])slider-movies-tvshows\1/i.exec(text);
    if (!start) return text;
    var next = /<div\b[^>]*\bid\s*=\s*(["'])(?:featured-titles|featured)\1/i.exec(text.slice(start.index));
    return text.slice(start.index, next ? start.index + next.index : text.length);
  }

  async function getHome(cb) {
    try {
      var base = normalizeSiteUrl(manifestBase()) || DEFAULT_BASE;
      var catalogUrl = base + 'online/';
      var premiereUrl = base + 'genero/estreno-1/';
      var settled = await Promise.allSettled([httpGet(base), httpGet(catalogUrl), httpGet(premiereUrl)]);
      function bodyAt(index) {
        return settled[index].status === 'fulfilled' ? settled[index].value : '';
      }
      var baseHtml = bodyAt(0);
      var catalogHtml = bodyAt(1);
      var premiereHtml = bodyAt(2);
      if (!baseHtml && !catalogHtml && !premiereHtml) throw new Error('sin respuesta');
      var catalog = catalogHtml
        ? (await parseListing(catalogHtml, catalogUrl)).filter(function (item) { return !isNextItem(item); })
        : [];
      var home = baseHtml
        ? (await parseListing(sliderHtml(baseHtml), base)).filter(function (item) { return !isNextItem(item); })
        : [];
      var seen = {};
      var movies = [];
      catalog.concat(home).forEach(function (item) {
        if (seen[item.url]) return;
        seen[item.url] = true;
        movies.push(item);
      });
      var premieres = premiereHtml
        ? (await parseListing(premiereHtml, premiereUrl)).filter(function (item) { return !isNextItem(item); })
        : [];
      var genres = baseHtml ? await parseCategories(baseHtml, base) : [];
      cb({ success: true, data: { 'Películas': movies, 'Estrenos': premieres, 'Géneros': genres } });
    } catch (error) {
      cb({ success: false, errorCode: 'HOME_ERROR', message: String((error && error.message) || error) });
    }
  }

  async function search(query, pageOrCb, maybeCb) {
    var cb = typeof pageOrCb === 'function' ? pageOrCb : maybeCb;
    if (typeof cb !== 'function') return;
    try {
      var text = String(query || '').trim();
      if (!text) {
        cb({ success: true, data: [] });
        return;
      }
      var base = normalizeSiteUrl(manifestBase()) || DEFAULT_BASE;
      var page = Math.max(1, Number(pageOrCb) || 1);
      var target = page > 1 ? base + 'page/' + page + '/' : base;
      target = addQuery(target, 's', text);
      var html = await httpGet(target);
      var items = await parseListing(html, target);
      cb({ success: true, data: items.slice(0, 40) });
    } catch (error) {
      cb({ success: false, errorCode: 'SEARCH_ERROR', message: String((error && error.message) || error) });
    }
  }

  async function load(url, cb) {
    try {
      var state = parseState(url);
      if (state && (state.type === 'list' || state.type === 'menu' || state.type === 'category')) {
        cb({ success: true, data: await listPage(state.url, state.title) });
        return;
      }
      var plain = String(url || '');
      var target = normalizeSiteUrl((state && state.url) || plain);
      if (!target && !(state && state.type === 'option') && isMediaUrl(plain) && /^https?:\/\//i.test(plain) && !isPrivateHost(plain)) {
        target = plain;
      }
      if (!target) {
        cb({ success: false, errorCode: 'LOAD_ERROR', message: 'URL no válida' });
        return;
      }
      var html = await httpGet(target);
      var detail = await parseDetail(html, target);
      var streams = await extractStreams(html, target);
      var data = Object.assign({
        url: target,
        type: 'movie',
        streams: streams,
        recommendations: [],
        headers: makeHeaders(target)
      }, detail);
      data.episodes = [makeEpisode({
        name: 'Reproducir',
        url: makeStateUrl('movie', { url: target }),
        posterUrl: data.posterUrl,
        headers: makeHeaders(target)
      })];
      cb({ success: true, data: makeItem(data) });
    } catch (error) {
      cb({ success: false, errorCode: 'LOAD_ERROR', message: String((error && error.message) || error) });
    }
  }

  async function loadStreams(url, cb) {
    try {
      var state = parseState(url);
      var streams = [];
      if (state && state.type === 'option') {
        var referer = normalizeSiteUrl(state.url) || manifestBase();
        var optionType = state.dataType || '';
        if (!validDoplay(optionType, state.post, state.nume)) throw new Error('Opción no válida');
        streams = await resolveOption({
          type: optionType,
          post: state.post,
          nume: state.nume,
          source: state.source || state.server || 'Auto',
          server: state.server || '',
          base: referer
        }, referer);
      } else {
        var plain = String(url || '');
        var target = normalizeSiteUrl((state && state.url) || plain);
        if (!target && isMediaUrl(plain) && /^https?:\/\//i.test(plain) && !isPrivateHost(plain)) target = plain;
        if (!target) throw new Error('URL no válida');
        if (isMediaUrl(target)) {
          streams = await resolveTargets([{ url: target, media: true, source: 'Directo' }], target);
        } else {
          var html = await httpGet(target);
          streams = await extractStreams(html, target);
        }
      }
      cb({ success: true, data: streams });
    } catch (error) {
      cb({ success: false, errorCode: 'STREAM_ERROR', message: String((error && error.message) || error) });
    }
  }

  globalThis.getHome = getHome;
  globalThis.search = search;
  globalThis.load = load;
  globalThis.loadStreams = loadStreams;
})();
