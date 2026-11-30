'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');

const PLUGIN_PATH = path.join(__dirname, '..', 'verpelistop', 'plugin.js');
const PLUGIN_JSON_PATH = path.join(__dirname, '..', 'verpelistop', 'plugin.json');
const BUNDLE_PATH = path.join(__dirname, '..', 'dist', 'dev.sky.skystream.verpelistop.sky');
const BASE = 'https://www1.verpelis.top/';
const ROOT = 'https://www1.verpelis.top';
const DETAIL_URL = ROOT + '/online/the-punisher-one-last-kill/';
const CATALOG_URL = BASE + 'online/';
const PREMIERE_URL = BASE + 'genero/estreno-1/';
const GENRE_URL = BASE + 'genero/accion/';
const AJAX_URL = BASE + 'wp-admin/admin-ajax.php';
const EMBED_URL = 'https://embed.example/e/abc123';
const DIRECT_URL = 'https://cdn.example.com/master.m3u8';

function decodeEntities(value) {
  return String(value || '')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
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

function elementsFrom(html, tagName) {
  const result = allTags(html);
  if (!tagName || tagName === '*') return result;
  return result.filter((element) => element.name === String(tagName).toLowerCase());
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

function readZipEntry(zipPath, entryName) {
  const archive = fs.readFileSync(zipPath);
  let eocd = -1;
  for (let offset = archive.length - 22; offset >= 0; offset--) {
    if (archive.readUInt32LE(offset) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error('ZIP EOCD not found');
  const count = archive.readUInt16LE(eocd + 10);
  let cursor = archive.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    if (archive.readUInt32LE(cursor) !== 0x02014b50) throw new Error('ZIP central directory entry not found');
    const method = archive.readUInt16LE(cursor + 10);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const name = archive.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    if (name !== entryName) {
      cursor += 46 + nameLength + extraLength + commentLength;
      continue;
    }
    const localNameLength = archive.readUInt16LE(localOffset + 26);
    const localExtraLength = archive.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = archive.subarray(dataStart, dataStart + compressedSize);
    return method === 8 ? zlib.inflateRawSync(raw).toString('utf8') : raw.toString('utf8');
  }
  throw new Error('ZIP entry not found: ' + entryName);
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function parseState(url) {
  const raw = String(url || '');
  if (raw.indexOf('sky:') !== 0) return null;
  const chunks = raw.slice(4).split('?');
  const payload = {};
  for (const pair of (chunks[1] || '').split('&')) {
    if (!pair) continue;
    const index = pair.indexOf('=');
    payload[decodeURIComponent(pair.slice(0, index))] = decodeURIComponent(pair.slice(index + 1));
  }
  return Object.assign({}, payload, { type: chunks[0] });
}

const HOME_HTML = `
<html><body>
  <nav id="header-menu"><ul><li><a href="/online/">Catálogo</a></li></ul></nav>
  <div id="slider-movies-tvshows">
    <article class="item" id="post-1457">
      <div class="image"><a href="${ROOT}/online/john-wick-capitulo-3-parabellum-121925/"><img src="${ROOT}/uploads/john-wick-185x278.jpg" alt="John Wick: Capítulo 3 – Parabellum"></a></div>
      <div class="data"><h3 class="title">John Wick: Capítulo 3 – Parabellum</h3><span>2019</span></div>
      <span class="item_type">Película</span>
    </article>
  </div>
  <div id="featured-titles" class="items featured">
    <article class="item movies">
      <div class="image"><a href="${ROOT}/online/the-punisher-one-last-kill/"><img src="${ROOT}/uploads/punisher.jpg" alt="The Punisher: One Last Kill"></a></div>
      <div class="data"><h3 class="title">The Punisher: One Last Kill</h3><span>2025</span></div>
      <span class="item_type">Película</span>
    </article>
  </div>
  <div id="sidebar">GENEROS<ul>
    <li><a href="https://verpelis.top/genero/accion/">Acción</a></li>
    <li><a href="https://www1.verpelis.top/genero/terror/">Terror</a></li>
  </ul></div>
</body></html>`;

const CATALOG_HTML = `
<html><body>
  <h1>Películas</h1>
  <div class="items">
    <article class="item movies"><div class="image"><a href="${ROOT}/online/movie-one/"><img src="${ROOT}/uploads/one.jpg" alt="Movie One"></a></div><div class="data"><h3 class="title">Movie One</h3><span>2021</span></div><span class="item_type">Película</span></article>
    <article class="item movies"><div class="image"><a href="${ROOT}/online/movie-two/"><img src="${ROOT}/uploads/two.jpg" alt="Movie Two"></a></div><div class="data"><h3 class="title">Movie Two</h3><span>2022</span></div><span class="item_type">Película</span></article>
    <article class="item tvshows"><div class="image"><a href="${ROOT}/online/show-one/"><img src="${ROOT}/uploads/show.jpg" alt="Show One"></a></div><div class="data"><h3 class="title">Show One</h3><span>2023</span></div><span class="item_type">Serie</span></article>
  </div>
  <div class="pagination"><span class="current">1</span><a href="${ROOT}/online/page/2/">2</a></div>
</body></html>`;

const GENRE_HTML = `
<html><body>
  <h1>Acción</h1>
  <div class="items">
    <article class="item movies"><div class="image"><a href="${ROOT}/online/movie-one/"><img src="${ROOT}/uploads/one.jpg" alt="Movie One"></a></div><div class="data"><h3 class="title">Movie One</h3><span>2021</span></div><span class="item_type">Película</span></article>
    <article class="item movies"><div class="image"><a href="${ROOT}/online/movie-two/"><img src="${ROOT}/uploads/two.jpg" alt="Movie Two"></a></div><div class="data"><h3 class="title">Movie Two</h3><span>2022</span></div><span class="item_type">Película</span></article>
    <article class="item movies"><div class="image"><a href="${ROOT}/online/movie-three/"><img src="${ROOT}/uploads/three.jpg" alt="Movie Three"></a></div><div class="data"><h3 class="title">Movie Three</h3><span>2023</span></div><span class="item_type">Película</span></article>
  </div>
</body></html>`;

const PREMIERE_HTML = `
<html><body><h1>Estreno</h1><div class="items">
  <article class="item movies"><div class="image"><a href="${ROOT}/online/premiere-one/"><img src="${ROOT}/uploads/premiere.jpg" alt="Premiere One"></a></div><div class="data"><h3 class="title">Premiere One</h3><span>2026</span></div><span class="item_type">Película</span></article>
</div></body></html>`;

const SEARCH_HTML = `
<html><body><h1>Resultados</h1><div class="items">
  <article class="item movies"><div class="image"><a href="${ROOT}/online/john-wick-capitulo-3-parabellum-121925/"><img src="${ROOT}/uploads/john-wick.jpg" alt="John Wick: Capítulo 3 – Parabellum"></a></div><div class="data"><h3 class="title">John Wick: Capítulo 3 – Parabellum</h3><span class="year">2019</span></div><span class="item_type">Película</span></article>
  <article class="item tvshows"><div class="image"><a href="${ROOT}/online/john-wick-series/"><img src="${ROOT}/uploads/series.jpg" alt="John Wick Series"></a></div><div class="data"><h3 class="title">John Wick Series</h3><span class="year">2023</span></div><span class="item_type">Serie</span></article>
</div><div class="pagination"><span class="current">1</span><a href="${ROOT}/page/2/?s=john+wick">2</a></div></body></html>`;

const DETAIL_HTML = `
<html><body>
  <div class="sheader">
    <div class="poster"><img src="${ROOT}/uploads/punisher.jpg"></div>
    <div class="data"><h1>The Punisher: One Last Kill</h1><span class="year">2025</span><div class="description">Frank Castle vuelve a la ciudad.</div></div>
  </div>
  <meta property="og:image" content="${ROOT}/uploads/punisher-social.jpg">
  <div id='download' class='sbox'><table><thead><tr><th>Descarga</th><th>Calidad</th><th>Idioma</th><th>Tamaño</th></tr></thead><tbody>
    <tr><td>Descarga</td><td>HD</td><td>Subtitulado</td><td>----</td></tr>
    <tr><td>Descarga</td><td>HD</td><td>Castellano</td><td>----</td></tr>
    <tr><td>Descarga</td><td>HD</td><td>Latino</td><td>----</td></tr>
  </tbody></table></div>
  <ul id="playeroptionsul">
    <li id='player-option-1' class='dooplay_player_option' data-type='movie' data-post='5535' data-nume='1'><span class='title'>PREMIUM</span><span class='server'>kamijou.top</span></li>
    <li id='player-option-2' class='dooplay_player_option' data-type='movie' data-post='5535' data-nume='2'><span class='title'>HD</span><span class='server'>embed.example</span></li>
    <li id='player-option-3' class='dooplay_player_option' data-type='movie' data-post='5535' data-nume='trailer'><span class='title'>Trailer</span></li>
  </ul>
</body></html>`;

const AJAX_EMBED_HTML = `<div id="dooplay_player_content"><iframe src="${EMBED_URL}"></iframe></div>`;
const AJAX_DIRECT_HTML = `<div id="dooplay_player_content"><iframe src="${DIRECT_URL}"></iframe></div>`;
const AJAX_MULTI_HTML = `<div id="dooplay_player_content"><iframe src="https://cdn.example.com/multi-one.mp4"></iframe><iframe src="https://cdn.example.com/multi-two.mp4"></iframe></div>`;
const AJAX_JSON_HTML = '{"url":"https:\\/\\/embed.example\\/e\\/abc123","type":"iframe"}';
const AJAX_CONTROL_HTML = '<div id="dooplay_player_content"><iframe src="https://cdn.example.com/e/a&#13;&#10;X-Injected: yes"></iframe></div>';
const POST_ONE = 'action=doo_player_ajax&post=5535&nume=1&type=movie';
const POST_TWO = 'action=doo_player_ajax&post=5535&nume=2&type=movie';
const POST_THREE = 'action=doo_player_ajax&post=5535&nume=3&type=movie';

const DEFAULT_HTML = {
  [BASE]: HOME_HTML,
  [CATALOG_URL]: CATALOG_HTML,
  [PREMIERE_URL]: PREMIERE_HTML,
  [GENRE_URL]: GENRE_HTML,
  [DETAIL_URL]: DETAIL_HTML,
  [BASE + '?s=john+wick']: SEARCH_HTML,
  [ROOT + '/online/movie-one/']: '<html><body><h1>Movie One</h1></body></html>',
  [ROOT + '/online/page/2/?s=john+wick']: SEARCH_HTML
};

function defaultExtractor(url, referer) {
  if (url.indexOf('embed.example') < 0) return [];
  return [{
    url: 'https://cdn.example.com/embedded.mp4',
    source: 'Embed',
    quality: 'HD',
    headers: { 'X-Extractor': referer ? 'yes' : 'no' }
  }];
}

function createHarness(options) {
  const config = typeof options === 'function' ? { extractor: options } : (options || {});
  const calls = { get: [], post: [], extract: [] };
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
      packageName: 'dev.sky.skystream.verpelistop',
      name: 'VerPelis Top',
      version: 1,
      baseUrl: BASE,
      description: 'Películas en español de VerPelis Top',
      languages: ['es'],
      categories: ['Movie'],
      domains: [{ name: 'VerPelis Top', url: BASE }]
    },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    setTimeout,
    clearTimeout,
    URL,
    parse_html: config.parse_html || (async (html, selector, attr) => parseHtml(html, selector, attr)),
    http_get: async (url, headers) => {
      calls.get.push({ url, headers });
      if (config.getError && config.getError.indexOf(url) >= 0) throw new Error('boom');
      const fixture = (config.html || DEFAULT_HTML)[url];
      if (!fixture) return { status: 404, body: '', headers: {} };
      if (typeof fixture === 'string') return { status: 200, body: fixture, headers: {} };
      return { status: Number(fixture.status || 200), body: String(fixture.body || ''), headers: fixture.headers || {} };
    },
    http_post: async (url, headers, body) => {
      calls.post.push({ url, headers, body });
      const fixtureMap = config.post || {};
      const fixture = Object.prototype.hasOwnProperty.call(fixtureMap, body) ? fixtureMap[body] : fixtureMap[url];
      if (fixture === undefined) return { status: 404, body: '', headers: {} };
      if (typeof fixture === 'string') return { status: 200, body: fixture, headers: {} };
      return { status: Number(fixture.status || 200), body: String(fixture.body || ''), headers: fixture.headers || {} };
    },
    loadExtractor: async (url, referer) => {
      calls.extract.push({ url, referer });
      const extractor = config.extractor === undefined ? defaultExtractor : config.extractor;
      return typeof extractor === 'function' ? extractor(url, referer) : [];
    },
    MultimediaItem,
    StreamResult,
    Episode,
    Actor: class Actor { constructor(data) { Object.assign(this, data); } },
    Trailer: class Trailer { constructor(data) { Object.assign(this, data); } },
    NextAiring: class NextAiring { constructor(data) { Object.assign(this, data); } }
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const source = config.source || fs.readFileSync(PLUGIN_PATH, 'utf8');
  vm.runInContext(source, sandbox, { filename: config.filename || PLUGIN_PATH });
  return { sandbox, calls };
}

function invoke(fn, args) {
  return new Promise((resolve, reject) => {
    try {
      fn.apply(null, args.concat([(result) => resolve(result)]));
    } catch (error) {
      reject(error);
    }
  });
}

function harnessFor(label, options) {
  const config = options || {};
  return createHarness(Object.assign({}, config, {
    source: label === 'bundle' ? readZipEntry(BUNDLE_PATH, 'plugin.js') : config.source
  }));
}

for (const label of ['source', 'bundle']) {
  test(label + ' getHome builds movie, premiere and genre sections', async () => {
    const { sandbox, calls } = harnessFor(label);
    const response = await invoke(sandbox.getHome, []);

    assert.equal(response.success, true);
    assert.deepEqual(Object.keys(response.data), ['Películas', 'Estrenos', 'Géneros']);
    assert.equal(response.data['Películas'].length, 3);
    assert.deepEqual(plain(response.data['Películas'].map((item) => item.title)), [
      'Movie One',
      'Movie Two',
      'John Wick: Capítulo 3 – Parabellum'
    ]);
    assert.equal(response.data['Películas'][0].type, 'movie');
    assert.equal(parseState(response.data['Películas'][0].url).url, ROOT + '/online/movie-one/');
    assert.equal(response.data['Estrenos'][0].title, 'Premiere One');
    assert.deepEqual(plain(response.data['Géneros'].map((item) => item.title)), ['Acción', 'Terror']);
    assert.equal(parseState(response.data['Géneros'][0].url).url, BASE + 'genero/accion/');
    assert.deepEqual(calls.get.map((call) => call.url).sort(), [BASE, CATALOG_URL, PREMIERE_URL].sort());
  });

  test(label + ' awaits async parse_html promises', async () => {
    let parseCalls = 0;
    const { sandbox } = harnessFor(label, {
      parse_html: (html, selector, attr) => {
        parseCalls += 1;
        return Promise.resolve(parseHtml(html, selector, attr));
      }
    });
    const response = await invoke(sandbox.getHome, []);

    assert.ok(parseCalls > 0);
    assert.equal(response.success, true);
    assert.deepEqual(Object.keys(response.data), ['Películas', 'Estrenos', 'Géneros']);
    assert.equal(response.data['Películas'].length, 3);
  });

  test(label + ' search maps only movie results and adds pagination', async () => {
    const { sandbox, calls } = harnessFor(label);
    const response = await invoke(sandbox.search, ['john wick', 1]);

    assert.equal(response.success, true);
    assert.equal(response.data.length, 2);
    assert.equal(response.data[0].title, 'John Wick: Capítulo 3 – Parabellum');
    assert.equal(response.data[0].year, 2019);
    assert.equal(parseState(response.data[0].url).url, ROOT + '/online/john-wick-capitulo-3-parabellum-121925/');
    assert.equal(response.data[1].title, 'Siguientes ...');
    assert.equal(parseState(response.data[1].url).url, ROOT + '/page/2/?s=john+wick');
    assert.deepEqual(calls.get.map((call) => call.url), [BASE + '?s=john+wick']);
  });

  test(label + ' load parses a DooPlay detail page into a movie', async () => {
    const { sandbox } = harnessFor(label, {
      post: { [POST_ONE]: AJAX_EMBED_HTML, [POST_TWO]: AJAX_DIRECT_HTML }
    });
    const response = await invoke(sandbox.load, [DETAIL_URL]);

    assert.equal(response.success, true);
    assert.equal(response.data.type, 'movie');
    assert.equal(response.data.title, 'The Punisher: One Last Kill');
    assert.equal(response.data.year, 2025);
    assert.equal(response.data.posterUrl, ROOT + '/uploads/punisher-social.jpg');
    assert.match(response.data.description, /Frank Castle/);
    assert.equal(response.data.episodes.length, 1);
    assert.equal(response.data.episodes[0].name, 'Reproducir');
  });

  test(label + ' load shows available languages in the movie description', async () => {
    const { sandbox } = harnessFor(label, {
      post: { [POST_ONE]: AJAX_EMBED_HTML, [POST_TWO]: AJAX_DIRECT_HTML }
    });
    const response = await invoke(sandbox.load, [DETAIL_URL]);

    assert.equal(response.success, true);
    assert.match(response.data.description, /Frank Castle vuelve a la ciudad\./);
    assert.match(response.data.description, /Idiomas: Subtitulado, Castellano, Latino/);
  });

  test(label + ' load resolves non-trailer options through ajax and loadExtractor', async () => {
    const { sandbox, calls } = harnessFor(label, {
      post: { [POST_ONE]: AJAX_EMBED_HTML, [POST_TWO]: AJAX_DIRECT_HTML }
    });
    const response = await invoke(sandbox.load, [DETAIL_URL]);

    assert.equal(response.success, true);
    assert.deepEqual(calls.post.map((call) => call.body), [POST_ONE, POST_TWO]);
    for (const call of calls.post) {
      assert.equal(call.url, AJAX_URL);
      assert.equal(call.headers['Referer'], DETAIL_URL);
      assert.equal(call.headers['Content-Type'], 'application/x-www-form-urlencoded');
    }
    assert.deepEqual(calls.extract, [{ url: EMBED_URL, referer: BASE }]);
    const urls = response.data.streams.map((stream) => stream.url);
    assert.deepEqual(plain(urls), ['https://cdn.example.com/embedded.mp4', DIRECT_URL]);
    assert.equal(response.data.streams[0].source, 'Embed');
    assert.equal(response.data.streams[0].headers['X-Extractor'], 'yes');
    assert.equal(response.data.streams[1].source, 'HD');
  });

  test(label + ' loadStreams resolves an sky option state from ajax', async () => {
    const { sandbox, calls } = harnessFor(label, { post: { [POST_ONE]: AJAX_EMBED_HTML } });
    const state = 'sky:option?url=' + encodeURIComponent(DETAIL_URL) +
      '&post=5535&nume=1&type=movie&source=PREMIUM&server=kamijou.top';
    const response = await invoke(sandbox.loadStreams, [state]);

    assert.equal(response.success, true);
    assert.equal(response.data.length, 1);
    assert.equal(response.data[0].url, 'https://cdn.example.com/embedded.mp4');
    assert.equal(response.data[0].source, 'Embed');
    assert.deepEqual(calls.post.map((call) => call.body), [POST_ONE]);
    assert.deepEqual(calls.extract, [{ url: EMBED_URL, referer: BASE }]);
  });

  test(label + ' loadStreams resolves all VerPelis ajax targets', async () => {
    const state = 'sky:option?url=' + encodeURIComponent(DETAIL_URL) +
      '&post=5535&nume=3&type=movie&source=MULTI&server=multi';
    const response = await invoke(harnessFor(label, { post: { [POST_THREE]: AJAX_MULTI_HTML } }).sandbox.loadStreams, [state]);

    assert.equal(response.success, true);
    assert.deepEqual(plain(response.data.map((stream) => stream.url)), [
      'https://cdn.example.com/multi-one.mp4',
      'https://cdn.example.com/multi-two.mp4'
    ]);
    assert.deepEqual(plain(response.data.map((stream) => stream.source)), ['MULTI', 'MULTI']);
  });

  test(label + ' loadStreams resolves VerPelis ajax JSON target', async () => {
    const state = 'sky:option?url=' + encodeURIComponent(DETAIL_URL) +
      '&post=5535&nume=3&type=movie&source=JSON&server=json';
    const { sandbox, calls } = harnessFor(label, { post: { [POST_THREE]: AJAX_JSON_HTML } });
    const response = await invoke(sandbox.loadStreams, [state]);

    assert.equal(response.success, true);
    assert.deepEqual(plain(response.data.map((stream) => stream.url)), ['https://cdn.example.com/embedded.mp4']);
    assert.deepEqual(calls.extract, [{ url: EMBED_URL, referer: BASE }]);
  });

  test(label + ' loadStreams accepts direct media and rejects unsafe URLs', async () => {
    const direct = await invoke(harnessFor(label).sandbox.loadStreams, ['https://cdn.example.com/movie.mp4']);
    assert.equal(direct.success, true);
    assert.equal(direct.data[0].url, 'https://cdn.example.com/movie.mp4');

    const script = await invoke(harnessFor(label).sandbox.loadStreams, ['javascript:alert(1)']);
    assert.equal(script.success, false);
    assert.equal(script.data, undefined);

    const lookalike = await invoke(harnessFor(label).sandbox.loadStreams, [
      'https://www1.verpelis.top.evil.example/online/movie-one/'
    ]);
    assert.equal(lookalike.success, false);
    assert.equal(lookalike.data, undefined);
  });

  test(label + ' load returns a list page for a genre state', async () => {
    const { sandbox, calls } = harnessFor(label);
    const state = 'sky:list?url=' + encodeURIComponent(BASE + 'genero/accion/') + '&title=Acci%C3%B3n';
    const response = await invoke(sandbox.load, [state]);

    assert.equal(response.success, true);
    assert.equal(response.data.title, 'Acción');
    assert.equal(response.data.type, 'other');
    assert.equal(response.data.recommendations.length, 3);
    assert.equal(parseState(response.data.recommendations[0].url).url, ROOT + '/online/movie-one/');
    assert.deepEqual(calls.get.map((call) => call.url), [GENRE_URL]);
  });

  test(label + ' search skips empty queries', async () => {
    const { sandbox, calls } = harnessFor(label);
    const response = await invoke(sandbox.search, ['   ', 1]);
    assert.deepEqual(plain(response), { success: true, data: [] });
    assert.deepEqual(calls.get, []);
  });

  test(label + ' empty ajax response produces no streams', async () => {
    const { sandbox } = harnessFor(label, { post: { [POST_ONE]: '' } });
    const state = 'sky:option?url=' + encodeURIComponent(DETAIL_URL) +
      '&post=5535&nume=1&type=movie&source=PREMIUM';
    const response = await invoke(sandbox.loadStreams, [state]);
    assert.deepEqual(plain(response), { success: true, data: [] });
  });

  test(label + ' search uses encoded html proxy when direct request is blocked', async () => {
    const target = BASE + '?s=proxy';
    const proxiedUrl = 'https://r.jina.ai/' + encodeURIComponent(target);
    const { sandbox, calls } = harnessFor(label, { html: { [proxiedUrl]: SEARCH_HTML } });
    const response = await invoke(sandbox.search, ['proxy', 1]);

    assert.equal(response.success, true);
    assert.equal(response.data.length, 2);
    assert.deepEqual(calls.get.map((call) => call.url), [target, proxiedUrl]);
    assert.equal(calls.get[1].headers['X-Respond-With'], 'html');
  });

  test(label + ' getHome keeps available sections when one request fails', async () => {
    const { sandbox } = harnessFor(label, {
      html: {
        [BASE]: { status: 403, body: 'Just a moment...' },
        [CATALOG_URL]: CATALOG_HTML,
        [PREMIERE_URL]: PREMIERE_HTML
      }
    });
    const response = await invoke(sandbox.getHome, []);

    assert.equal(response.success, true);
    assert.equal(response.data['Películas'].length, 2);
    assert.equal(response.data['Estrenos'].length, 1);
    assert.deepEqual(plain(response.data['Géneros']), []);
  });

  test(label + ' loadStreams rejects malformed sky option parameters', async () => {
    const { sandbox, calls } = harnessFor(label);
    const state = 'sky:option?url=' + encodeURIComponent(DETAIL_URL) +
      '&post=5535&nume=%3Cscript%3E&type=evil';
    const response = await invoke(sandbox.loadStreams, [state]);

    assert.equal(response.success, false);
    assert.equal(response.data, undefined);
    assert.deepEqual(calls.post, []);
  });

  test(label + ' loadStreams drops targets with control characters', async () => {
    const { sandbox, calls } = harnessFor(label, { post: { [POST_ONE]: AJAX_CONTROL_HTML } });
    const state = 'sky:option?url=' + encodeURIComponent(DETAIL_URL) +
      '&post=5535&nume=1&type=movie&source=PREMIUM';
    const response = await invoke(sandbox.loadStreams, [state]);

    assert.equal(response.success, true);
    assert.deepEqual(plain(response.data), []);
    assert.deepEqual(plain(calls.extract), []);
  });

  test(label + ' loadStreams drops extractor headers with control characters', async () => {
    const { sandbox } = harnessFor(label, {
      post: { [POST_ONE]: AJAX_EMBED_HTML },
      extractor: async () => [{
        url: 'https://cdn.example.com/embedded.mp4',
        source: 'Embed',
        headers: {
          'Referer': 'ok\r\nX-Injected: yes',
          'X\r\nX-Injected: yes': '1'
        }
      }]
    });
    const state = 'sky:option?url=' + encodeURIComponent(DETAIL_URL) +
      '&post=5535&nume=1&type=movie&source=PREMIUM';
    const response = await invoke(sandbox.loadStreams, [state]);

    assert.equal(response.success, true);
    assert.equal(response.data.length, 1);
    const headers = response.data[0].headers;
    assert.ok(Object.keys(headers).every((key) => !/[\r\n\x00-\x1F\x7F]/.test(key)));
    assert.ok(Object.values(headers).every((value) => !/[\r\n\x00-\x1F\x7F]/.test(String(value))));
  });

  test(label + ' loadStreams drops unsafe extractor links', async () => {
    const { sandbox } = harnessFor(label, {
      post: { [POST_ONE]: AJAX_EMBED_HTML },
      extractor: async () => [
        { url: 'javascript:alert(1)', source: 'Bad' },
        { url: 'https://www.youtube.com/watch?v=abc', source: 'YouTube' },
        { url: 'https://cdn.example.com/clean.mp4', source: 'Clean' }
      ]
    });
    const state = 'sky:option?url=' + encodeURIComponent(DETAIL_URL) +
      '&post=5535&nume=1&type=movie&source=PREMIUM';
    const response = await invoke(sandbox.loadStreams, [state]);

    assert.equal(response.success, true);
    assert.equal(response.data.length, 1);
    assert.equal(response.data[0].url, 'https://cdn.example.com/clean.mp4');
    assert.equal(response.data[0].source, 'Clean');
  });

  test(label + ' loadStreams rejects ports and userinfo on allowed hosts', async () => {
    const { sandbox, calls } = harnessFor(label);
    const urls = [
      'https://www1.verpelis.top:8443/online/movie-one/',
      'https://user:pass@www1.verpelis.top/online/movie-one/'
    ];
    for (const url of urls) {
      const response = await invoke(sandbox.loadStreams, [url]);
      assert.equal(response.success, false);
    }
    assert.deepEqual(calls.get, []);
  });

  test(label + ' loadStreams rejects private and reserved media hosts', async () => {
    const { sandbox, calls } = harnessFor(label);
    const urls = [
      'https://169.254.169.254/latest/meta-data?x=.mp4',
      'https://[::1]/movie.mp4',
      'https://[fd00::1]/movie.mp4',
      'https://[fe80::1]/movie.mp4',
      'https://[::ffff:169.254.169.254]/movie.mp4',
      'http://2130706433/latest/meta-data',
      'http://0x7f000001/latest/meta-data',
      'http://localhost./secret.mp4',
      'http://foo.localhost./secret.mp4',
      'http://[::ffff:7f00:1]/secret.mp4',
      'http://[0:0:0:0:0:ffff:7f00:1]/secret.mp4',
      'https://100.64.0.1/movie.mp4',
      'https://192.0.2.1/movie.mp4',
      'https://198.51.100.1/movie.mp4',
      'https://203.0.113.9/movie.mp4',
      'http://224.0.0.1/secret.mp4',
      '//127.0.0.1/x',
      'http://127.0.0.1:99999/x',
      'javascript:alert(1)',
      'file:///etc/passwd'
    ];
    for (const url of urls) {
      const response = await invoke(sandbox.loadStreams, [url]);
      assert.equal(response.success, false);
      assert.equal(response.data, undefined);
    }
    assert.deepEqual(calls.get, []);
  });

  test(label + ' search falls back to proxy when direct request throws', async () => {
    const target = BASE + '?s=throw';
    const proxiedUrl = 'https://r.jina.ai/' + encodeURIComponent(target);
    const { sandbox, calls } = harnessFor(label, {
      html: { [proxiedUrl]: SEARCH_HTML },
      getError: [target]
    });
    const response = await invoke(sandbox.search, ['throw', 1]);

    assert.equal(response.success, true);
    assert.equal(response.data.length, 2);
    assert.deepEqual(calls.get.map((call) => call.url), [target, proxiedUrl]);
  });

  if (label === 'bundle') {
    test(label + ' contains expected plugin metadata', () => {
      assert.deepEqual(JSON.parse(readZipEntry(BUNDLE_PATH, 'plugin.json')), JSON.parse(fs.readFileSync(PLUGIN_JSON_PATH, 'utf8')));
    });
  }
}
