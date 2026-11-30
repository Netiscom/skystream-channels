const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const ROOT = 'https://detodopeliculas.nu';
const BASE = ROOT + '/';
const DETAIL_URL = BASE + 'pelicula/la-ventana-abierta-2026/';
const AJAX_URL = BASE + 'wp-admin/admin-ajax.php';
const PLUGIN_FILE = path.join(__dirname, '..', 'detodopeliculas', 'plugin.js');
const PLUGIN_SOURCE = fs.readFileSync(PLUGIN_FILE, 'utf8');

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

function stripTags(value) {
  return decodeEntities(String(value || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function getAttr(value, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'i').exec(value || '');
  return match ? decodeEntities(match[2]) : '';
}

function hasClass(attrs, className) {
  return getAttr(attrs, 'class').split(/\s+/).filter(Boolean).includes(className);
}

function elementsFrom(html, tagName) {
  const result = allTags(html);
  if (!tagName || tagName === '*') return result;
  return result.filter((element) => element.name === String(tagName).toLowerCase());
}

function allTags(source) {
  const text = String(source || '');
  const voidTags = new Set(['img', 'meta', 'br', 'input', 'hr', 'link']);
  const result = [];
  const stack = [];
  const regex = /<\/?([a-zA-Z][\w-]*)\b([^>]*)>/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const name = match[1].toLowerCase();
    const raw = match[0];
    if (raw.charAt(1) === '/') {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name !== name) continue;
        const open = stack[i];
        open.element.tag = text.slice(open.start, match.index + raw.length);
        open.element.inner = text.slice(open.end, match.index);
        stack.length = i;
        break;
      }
      continue;
    }
    const element = { name: name, tag: raw, attrs: match[2] || '', inner: '', index: match.index };
    result.push(element);
    if (voidTags.has(name)) continue;
    stack.push({ name: name, start: match.index, end: match.index + raw.length, element: element });
  }
  for (const open of stack) {
    open.element.tag = text.slice(open.start);
    open.element.inner = text.slice(open.end);
  }
  return result.sort((left, right) => left.index - right.index);
}

function makeEntry(element, attr) {
  return {
    text: stripTags(element.inner),
    html: element.inner,
    attr: attr ? getAttr(element.tag, attr) : ''
  };
}

function matchesSimple(element, token) {
  const cleaned = String(token || '').trim().replace(/^\s*>\s*/, '');
  if (!cleaned) return false;
  const tagMatch = /^([a-zA-Z][\w-]*)/.exec(cleaned);
  if (tagMatch && element.name !== tagMatch[1].toLowerCase()) return false;
  const idMatch = /#([\w-]+)/.exec(cleaned);
  if (idMatch && getAttr(element.attrs, 'id') !== idMatch[1]) return false;
  const classMatches = cleaned.match(/\.([-\w]+)/g) || [];
  for (const classMatch of classMatches) {
    if (!hasClass(element.attrs, classMatch.slice(1))) return false;
  }
  const attrSpecs = cleaned.match(/\[[^\]]+\]/g) || [];
  for (const spec of attrSpecs) {
    const inner = spec.slice(1, -1).trim();
    const quoted = /^([-\w:]+)\s*(=|\*=|\^=|\$=)\s*(["'])(.*?)\3$/.exec(inner);
    const unquoted = /^([-\w:]+)\s*(=|\*=|\^=|\$=)\s*([^\s]+)$/.exec(inner);
    const exists = /^([-\w:]+)$/.exec(inner);
    if (exists) {
      if (!getAttr(element.tag, exists[1])) return false;
      continue;
    }
    const parsed = quoted || unquoted;
    if (!parsed) return false;
    const name = parsed[1];
    const operator = parsed[2];
    const wanted = decodeEntities(parsed[4] || parsed[3] || '');
    const actual = getAttr(element.tag, name);
    if (operator === '=' && actual !== wanted) return false;
    if (operator === '*=' && !actual.includes(wanted)) return false;
    if (operator === '^=' && !actual.startsWith(wanted)) return false;
    if (operator === '$=' && !actual.endsWith(wanted)) return false;
  }
  return true;
}

function select(source, token) {
  const parts = String(token || '').trim().split(/\s+>\s+|\s+/).filter(Boolean);
  if (!parts.length) return [];
  const firstTag = /^([a-zA-Z][\w-]*)/.exec(parts[0]);
  let current = elementsFrom(source, firstTag ? firstTag[1] : '*').filter((element) => matchesSimple(element, parts[0]));
  for (let i = 1; i < parts.length && current.length; i++) {
    const scope = current.map((element) => element.inner).join('\n');
    const tagMatch = /^([a-zA-Z][\w-]*)/.exec(parts[i]);
    current = elementsFrom(scope, tagMatch ? tagMatch[1] : '*').filter((element) => matchesSimple(element, parts[i]));
  }
  return current;
}

function parseHtml(html, selector, attr) {
  const source = String(html || '');
  const selectors = String(selector || '').split(',').map((value) => value.trim()).filter(Boolean);
  const result = [];
  const seen = new Set();
  for (const item of selectors) {
    for (const element of select(source, item)) {
      const key = element.tag + '|' + element.inner;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(makeEntry(element, attr));
    }
  }
  return result;
}

function b64(value) {
  return Buffer.from(value, 'utf8').toString('base64');
}

const LISTING_HTML = `
<article id="post-101">
  <div class="data"><h3><a href="${DETAIL_URL}">La ventana abierta (2026)</a></h3></div>
  <div class="poster"><img data-lazy-src="${ROOT}/uploads/poster.jpg"></div>
  <div class="flag"><img class="banderas" alt="lat"></div>
  <p>Una sinopsis.</p>
</article>
<article id="post-102">
  <div class="data"><h3><a href="${BASE}pelicula/la-otra-madre-2026/">La otra madre (2026)</a></h3></div>
  <div class="poster"><img data-lazy-src="${ROOT}/uploads/poster-2.jpg"></div>
  <div class="flag"><img class="banderas" alt="sub"></div>
</article>
<div class="resppages"><a href="${BASE}page/2/">1</a><a href="${BASE}page/2/">2</a></div>
`;

const DETAIL_HTML = `
<h1>La ventana abierta (2026)</h1>
<div class="poster"><img data-lazy-src="${ROOT}/uploads/poster-full.jpg"></div>
<div class="sinopsis"><p>Un thriller ambientado en una casa aislada.</p></div>
<ul class="options">
  <li class="dooplay_player_option" data-post="123" data-nume="1" data-type="movie">
    <span class="server">filemoon</span>
    <span class="flag"><img data-lazy-src="${ROOT}/uploads/flags/lat.png"></span>
  </li>
  <li class="dooplay_player_option" data-post="123" data-nume="2" data-type="movie">
    <span class="server">voe</span>
    <span class="flag"><img data-lazy-src="${ROOT}/uploads/flags/sub.png"></span>
  </li>
  <li class="dooplay_player_option" data-post="123" data-nume="3" data-type="movie">
    <span class="server">directo</span>
    <span class="flag"><img data-lazy-src="${ROOT}/uploads/flags/cas.png"></span>
  </li>
</ul>
`;

const FINAL_URLS = {
  '1': 'https://filemoon.sx/e/abc123',
  '2': 'https://voe.sx/e/def456',
  '3': 'https://cdn.example/video.m3u8'
};

function defaultAjaxPayload(url) {
  const parsed = new URL(url);
  const nume = parsed.searchParams.get('nume');
  const finalUrl = FINAL_URLS[nume] || FINAL_URLS['1'];
  return { type: 'iframe', embed_url: BASE + 'player/?id=' + b64(finalUrl) };
}

function createSandbox(overrides, options) {
  const settings = options || {};
  const requests = [];
  const extractorRequests = [];
  const ajaxPayload = settings.ajaxPayload || defaultAjaxPayload;

  const httpGet = async (url, headers) => {
    requests.push({ url, headers });
    if (url.startsWith('https://r.jina.ai/')) {
      return { status: 403, body: 'Just a moment...', headers: {} };
    }
    if (url.startsWith(AJAX_URL)) {
      return { status: 200, body: JSON.stringify(ajaxPayload(url)), headers: {} };
    }
    if (url === DETAIL_URL) {
      return { status: 200, body: DETAIL_HTML, headers: {} };
    }
    if (url === BASE + '?s=matrix') {
      return { status: 200, body: LISTING_HTML, headers: {} };
    }
    if (/^https:\/\/detodopeliculas\.nu\/(?:peliculas-de-estreno|novedades|peliculas-recomendadas|page\/)/i.test(url)) {
      return { status: 200, body: LISTING_HTML, headers: {} };
    }
    return { status: 404, body: '', headers: {} };
  };

  class MultimediaItem {
    constructor(data) {
      Object.assign(this, { type: 'movie', streams: [], recommendations: [], headers: {}, ...data });
    }
  }
  class StreamResult {
    constructor(data) {
      Object.assign(this, { source: 'Auto', ...data });
    }
  }
  class Episode {
    constructor(data) {
      Object.assign(this, { season: 0, episode: 0, streams: [], ...data });
    }
  }

  const sandbox = {
    manifest: {
      packageName: 'dev.alfa.skystream.detodopeliculas',
      name: 'DeTodoPeliculas',
      baseUrl: BASE,
      version: 1
    },
    console,
    setTimeout,
    clearTimeout,
    URL,
    btoa: (value) => Buffer.from(value, 'binary').toString('base64'),
    atob: (value) => Buffer.from(value, 'base64').toString('binary'),
    parse_html: parseHtml,
    http_get: httpGet,
    registerSettings: () => {},
    loadExtractor: async (url, referer) => {
      extractorRequests.push({ url, referer });
      if (url.includes('filemoon')) {
        return [{
          source: 'Filemoon',
          name: '1080p',
          url: 'https://cdn.filemoon.test/stream.m3u8',
          quality: 1080,
          headers: { 'X-Provider': 'filemoon' }
        }];
      }
      if (url.includes('voe')) {
        return [{
          source: 'Voe',
          name: '720p',
          url: 'https://cdn.voe.test/stream.m3u8',
          quality: 720,
          headers: { 'X-Provider': 'voe' }
        }];
      }
      return [];
    },
    MultimediaItem,
    StreamResult,
    Episode,
    Actor: class Actor { constructor(data) { Object.assign(this, data); } },
    Trailer: class Trailer { constructor(data) { Object.assign(this, data); } },
    NextAiring: class NextAiring { constructor(data) { Object.assign(this, data); } },
    ...overrides
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(PLUGIN_SOURCE, sandbox);
  return { sandbox, requests, extractorRequests };
}

function invoke(callbackApi, ...args) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('callback timeout')), 5000);
    callbackApi(...args, (result) => {
      clearTimeout(timer);
      resolve(result);
    });
  });
}

test('getHome separa secciones y conserva idiomas del listado', async () => {
  const { sandbox } = createSandbox();
  const result = await invoke(sandbox.getHome);

  assert.equal(result.success, true);
  assert.deepEqual(Object.keys(result.data), ['Estrenos', 'Novedades', 'Recomendadas']);
  assert.equal(result.data['Estrenos'][0].title, 'La ventana abierta');
  assert.equal(result.data['Estrenos'][0].year, 2026);
  assert.equal(result.data['Estrenos'][0].posterUrl, `${ROOT}/uploads/poster.jpg`);
  assert.deepEqual(Array.from(result.data['Estrenos'][0].languages), ['LAT']);
  assert.equal(result.data['Estrenos'][1].title, 'La otra madre');
  assert.deepEqual(Array.from(result.data['Estrenos'][1].languages), ['VOSE']);
  assert.equal(result.data['Estrenos'][2].title, 'Página siguiente');
  assert.match(result.data['Estrenos'][2].url, /^alfa:list\?/);
});

test('load convierte opciones Dooplay en streams con idioma y servidor', async () => {
  const { sandbox, requests, extractorRequests } = createSandbox();
  const result = await invoke(sandbox.load, 'alfa:movie?url=' + encodeURIComponent(DETAIL_URL));

  assert.equal(result.success, true);
  assert.equal(result.data.title, 'La ventana abierta');
  assert.equal(result.data.year, 2026);
  assert.equal(result.data.posterUrl, `${ROOT}/uploads/poster-full.jpg`);
  assert.equal(result.data.description, 'Un thriller ambientado en una casa aislada.');
  assert.deepEqual(Array.from(result.data.streams, (stream) => stream.source), ['[LAT] Filemoon', '[CAST] Directo', '[VOSE] Voe']);
  assert.deepEqual(Array.from(result.data.streams, (stream) => stream.url), [
    'https://cdn.filemoon.test/stream.m3u8',
    FINAL_URLS['3'],
    'https://cdn.voe.test/stream.m3u8'
  ]);
  assert.equal(result.data.streams[0].headers['X-Provider'], 'filemoon');
  assert.equal(result.data.streams[2].headers.Referer, DETAIL_URL);

  const ajaxRequests = requests.filter((request) => request.url.startsWith(AJAX_URL));
  assert.equal(ajaxRequests.length, 3);
  assert.match(ajaxRequests[0].url, /[?&]action=doo_player_ajax/);
  assert.match(ajaxRequests[0].url, /[?&]post=123/);
  assert.match(ajaxRequests[0].url, /[?&]nume=1/);
  assert.match(ajaxRequests[0].url, /[?&]type=movie/);
  assert.equal(ajaxRequests[0].headers.Referer, DETAIL_URL);
  assert.deepEqual(extractorRequests.map((request) => request.url), [FINAL_URLS['1'], FINAL_URLS['2']]);
});

test('loadStreams omite respuestas que no son iframe válido', async () => {
  const { sandbox } = createSandbox(null, {
    ajaxPayload: (url) => {
      const nume = new URL(url).searchParams.get('nume');
      if (nume === '1') return { type: 'direct', embed_url: BASE + 'player/?id=' + b64(FINAL_URLS['1']) };
      if (nume === '2') return { type: 'iframe', embed_url: 'https://otro.example/player/?id=' + b64(FINAL_URLS['2']) };
      return { type: 'iframe', embed_url: BASE + 'player/?id=' + b64(FINAL_URLS['3']) };
    }
  });
  const result = await invoke(sandbox.loadStreams, DETAIL_URL);

  assert.equal(result.success, true);
  assert.deepEqual(Array.from(result.data, (stream) => stream.source), ['[CAST] Directo']);
});

test('loadStreams respeta estado de opción simple sin consultar AJAX', async () => {
  const { sandbox, requests } = createSandbox();
  const stateUrl = 'alfa:option?' +
    'post=999&nume=7&type=movie&server=filemoon&lang=lat&referer=' + encodeURIComponent(DETAIL_URL) +
    '&url=' + encodeURIComponent('https://filemoon.sx/e/direct');

  const result = await invoke(sandbox.loadStreams, stateUrl);

  assert.equal(result.success, true);
  assert.deepEqual(Array.from(result.data, (stream) => stream.source), ['[LAT] Filemoon']);
  assert.equal(requests.filter((request) => request.url.startsWith(AJAX_URL)).length, 0);
});

test('parse_html estilo CLI usa innerHTML para listados y opciones', async () => {
  const cliParse = async (html, selector, attr) => parseHtml(html, selector, attr).map((entry) => ({
    text: entry.text,
    attr: entry.attr,
    innerHTML: entry.html
  }));
  const { sandbox } = createSandbox({ parse_html: cliParse });

  const home = await invoke(sandbox.getHome);
  assert.equal(home.success, true);
  assert.equal(home.data['Estrenos'][0].title, 'La ventana abierta');

  const detail = await invoke(sandbox.load, 'alfa:movie?url=' + encodeURIComponent(DETAIL_URL));
  assert.equal(detail.success, true);
  assert.deepEqual(Array.from(detail.data.streams, (stream) => stream.source), ['[LAT] Filemoon', '[CAST] Directo', '[VOSE] Voe']);
});

test('loadStreams usa http_post cuando el sandbox lo expone', async () => {
  const postCalls = [];
  const getCalls = [];
  const { sandbox } = createSandbox({
    http_get: async (url, headers) => {
      getCalls.push({ url, headers });
      return { status: 200, body: DETAIL_HTML, headers: {} };
    },
    http_post: async (url, headers, body) => {
      postCalls.push({ url, headers, body });
      const match = /(?:^|&)nume=([^&]+)/.exec(String(body || ''));
      const nume = match ? decodeURIComponent(match[1]) : '1';
      const finalUrl = FINAL_URLS[nume] || FINAL_URLS['1'];
      return {
        status: 200,
        body: JSON.stringify({ type: 'iframe', embed_url: BASE + 'player/?id=' + b64(finalUrl) }),
        headers: {}
      };
    }
  });
  const stateUrl = 'alfa:option?' +
    'post=321&nume=3&type=movie&server=directo&lang=cas&referer=' + encodeURIComponent(DETAIL_URL);

  const result = await invoke(sandbox.loadStreams, stateUrl);

  assert.equal(result.success, true);
  assert.deepEqual(Array.from(result.data, (stream) => stream.source), ['[CAST] Directo']);
  assert.equal(result.data[0].url, FINAL_URLS['3']);
  assert.equal(postCalls.length, 1);
  assert.equal(postCalls[0].url, AJAX_URL);
  assert.equal(postCalls[0].headers['X-Requested-With'], 'XMLHttpRequest');
  assert.match(postCalls[0].body, /action=doo_player_ajax/);
  assert.match(postCalls[0].body, /post=321/);
  assert.match(postCalls[0].body, /nume=3/);
  assert.match(postCalls[0].body, /type=movie/);
  assert.equal(getCalls.length, 0);
});

test('search consulta el buscador raíz y filtra resultados útiles', async () => {
  const { sandbox, requests } = createSandbox();
  const result = await invoke(sandbox.search, 'matrix');

  assert.equal(result.success, true);
  assert.equal(result.data.length, 2);
  assert.equal(result.data[0].title, 'La ventana abierta');
  assert.ok(requests.some((request) => request.url === BASE + '?s=matrix'));
});
