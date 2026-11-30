'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');

const PLUGIN_PATH = path.join(__dirname, '..', 'poseidonhd', 'plugin.js');
const PLUGIN_JSON_PATH = path.join(__dirname, '..', 'poseidonhd', 'plugin.json');
const BUNDLE_PATH = path.join(__dirname, '..', 'dist', 'dev.sky.skystream.poseidonhd.sky');
const BASE = 'https://www.poseidonhd2.co/';
const ROOT = 'https://www.poseidonhd2.co';
const PLAYER_BASE = 'https://player.poseidonhd2.co/';
const FS_BASE = 'https://fs.www.poseidonhd2.co/';
const CATALOG_URL = BASE + 'peliculas';
const SERIES_CATALOG_URL = BASE + 'series';
const PREMIERE_URL = BASE + 'peliculas/estrenos';
const SEARCH_URL = BASE + 'search?q=john+wick';
const DETAIL_URL = ROOT + '/pelicula/1643567/ghosts-the-possession-of-button-house';
const SERIES_DETAIL_URL = ROOT + '/serie/777/the-series';
const GENRE_URL = BASE + 'genero/accion';
const PLAYER_VAR = PLAYER_BASE + 'player.php?h=var1';
const PLAYER_VOE = PLAYER_BASE + 'player.php?h=voe1';
const PLAYER_HIDDEN = PLAYER_BASE + 'player.php?h=hidden1';
const PLAYER_INDEX = PLAYER_BASE + 'player.php?h=index1';
const PLAYER_API = PLAYER_BASE + 'player.php?h=api1';
const PLAYER_FILE = PLAYER_BASE + 'player.php?h=file1';
const PLAYER_LOOP = PLAYER_BASE + 'player.php?h=loop1';
const PLAYER_SOURCES = PLAYER_BASE + 'player.php?h=sources1';
const DIRECT_SOURCES = 'https://cdn.example.com/sources.mp4';
const DOWNLOAD_FILEMOON = PLAYER_BASE + 'download.php?h=download1';
const DIRECT_VAR = 'https://cdn.example.com/var.mp4';
const DIRECT_VOE = 'https://cdn.example.com/voe.mp4';
const DIRECT_DOOD = 'https://cdn.example.com/dood.mp4';
const DIRECT_HIDDEN = 'https://cdn.example.com/hidden.mp4';
const DIRECT_API = 'https://cdn.example.com/api.mp4';
const DIRECT_HLS = 'https://cdn.example.com/stream.m3u8';
const VOE_URL = 'https://voe.sx/e/abc123';

function postKey(url, body) {
  return url + '|' + body;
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
    if (index < 0) continue;
    payload[decodeURIComponent(pair.slice(0, index))] = decodeURIComponent(pair.slice(index + 1));
  }
  return Object.assign({}, payload, { type: chunks[0] });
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

const HOME_HTML = `
<html><body>
  <nav><a href="/peliculas">Películas</a><a href="/series">Series</a></nav>
  <div class="TPostMv"><div class="TPost C hentry"><a href="/pelicula/1643567/ghosts-the-possession-of-button-house"><div class="Image"><span class="Year">2026</span><img alt="Ghosts: The Possession of Button House" srcSet="/_next/image?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Foriginal%2Fposter.jpg&amp;w=256&amp;q=75 1x"></div><span class="Title block">Ghosts: The Possession of Button House</span></a></div></div>
  >Generos<ul><li><a href="/genero/accion">Acción</a></li><li><a href="/genero/terror">Terror</a></li></ul>
</body></html>`;

const CATALOG_HTML = `
<html><body>
  <h1>Películas</h1>
  <li class="TPostMv"><div class="TPost C hentry"><a href="/pelicula/1643567/ghosts-the-possession-of-button-house"><div class="Image"><span class="Year">2026</span><img alt="Ghosts: The Possession of Button House" srcSet="/_next/image?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Foriginal%2Fposter.jpg&amp;w=256&amp;q=75 1x, /_next/image?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Foriginal%2Fposter.jpg&amp;w=384&amp;q=75 2x"></div><span class="Title block">Ghosts: The Possession of Button House</span></a><div class="TPMvCn"><div class="Title">Ghosts: The Possession of Button House</div><p class="Info"><span class="Date">2026</span></p><div class="Description"><p>It is a matter of life and death.</p></div></div></div></li>
  <li class="TPostMv"><div class="TPost C hentry"><a href="/pelicula/1400763/touch-me"><div class="Image"><span class="Year">2026</span><img alt="Touch Me" srcSet="/_next/image?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Foriginal%2Ftouch.jpg&amp;w=256&amp;q=75 1x"></div><span class="Title block">Touch Me</span></a></div></div>
  <nav class="navigation pagination"><span class="page-link current">1</span><a class="page-link" href="/peliculas/page/2">2</a></nav>
</body></html>`;

const SERIES_CATALOG_HTML = `
<html><body><h1>Series</h1>
  <li class="TPostMv"><div class="TPost C hentry"><a href="/serie/777/the-series"><div class="Image"><span class="Year">2025</span><img alt="The Series" srcSet="/_next/image?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Foriginal%2Fseries.jpg&amp;w=256&amp;q=75 1x"></div><span class="Title block">The Series</span></a></div></div>
</body></html>`;

const PREMIERE_HTML = `
<html><body><h1>Estrenos</h1>
  <li class="TPostMv"><div class="TPost C hentry"><a href="/pelicula/1643567/ghosts-the-possession-of-button-house"><div class="Image"><span class="Year">2026</span><img alt="Ghosts: The Possession of Button House" srcSet="/_next/image?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Foriginal%2Fposter.jpg&amp;w=256&amp;q=75 1x"></div><span class="Title block">Ghosts: The Possession of Button House</span></a></div></div>
</body></html>`;

const SEARCH_HTML = `
<html><body><h1>Resultados</h1>
  <li class="TPostMv"><div class="TPost C hentry"><a href="/pelicula/1643567/ghosts-the-possession-of-button-house"><div class="Image"><span class="Year">2026</span><img alt="Ghosts: The Possession of Button House" srcSet="/_next/image?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Foriginal%2Fposter.jpg&amp;w=256&amp;q=75 1x"></div><span class="Title block">Ghosts: The Possession of Button House</span></a></div></div>
  <nav class="navigation pagination"><span class="page-link current">1</span><a class="page-link" href="/search?q=john+wick&page=2">2</a></nav>
</body></html>`;

const GENRE_HTML = `
<html><body><h1>Acción</h1>
  <li class="TPostMv"><div class="TPost C hentry"><a href="/pelicula/1643567/ghosts-the-possession-of-button-house"><div class="Image"><span class="Year">2026</span><img alt="Ghosts: The Possession of Button House" srcSet="/_next/image?url=https%3A%2F%2Fimage.tmdb.org%2Ft%2Fp%2Foriginal%2Fposter.jpg&amp;w=256&amp;q=75 1x"></div><span class="Title block">Ghosts: The Possession of Button House</span></a></div></div>
</body></html>`;

const DETAIL_HTML = `
<html><body>
  <h1 class="Title">Ghosts: The Possession of Button House</h1>
  <meta property="og:image" content="https://image.tmdb.org/t/p/original/poster.jpg"/>
  <p class="Info"><span class="Date">2026</span></p>
  <div class="Description"><p>It is a matter of life and death for Alison and the ghosts.</p></div>
  <li class="open_submenu active actives"><div class="_3CT5n_0"><svg></svg><div>
    <span>Español Latino</span><span>CALIDAD HD</span>
    <ul>
      <li><a data-tr="${PLAYER_VAR}"><span><!-- -->. <!-- -->voesx<!-- --></span></a></li>
      <li><a data-tr="${PLAYER_VOE}"><span><!-- -->. <!-- -->doodstream<!-- --></span></a></li>
      <li><a data-tr="${PLAYER_BASE}player.php?h=skip"><span><!-- -->. <!-- -->plustream<!-- --></span></a></li>
    </ul>
  </div></div></li>
  <table><tbody>
    <tr><td><span class="Num">#<!-- -->03</span> <!-- -->filemoon</td><td>Subtitulado</td><td><span>HD</span></td><td><a href="${DOWNLOAD_FILEMOON}">Descargar</a></td></tr>
    <tr><td><span class="Num">#<!-- -->04</span> <!-- -->1fichier</td><td>Español</td><td><span>HD</span></td><td><a href="${PLAYER_BASE}download.php?h=skip">Descargar</a></td></tr>
  </tbody></table>
</body></html>`;

const DETAIL_HTML_CLOUDFLARE_ASSET = DETAIL_HTML + `
<script src="/cdn-cgi/scripts/7d0fa10a/cloudflare-static/rocket-loader.min.js" data-cf-settings="d42848063282f5e6e616d536-|49" defer></script>`;

const SERIES_DETAIL_HTML = `
<html><body>
  <h1 class="Title">The Series</h1>
  <meta property="og:image" content="https://image.tmdb.org/t/p/original/series.jpg"/>
  <div class="Description"><p>Series description.</p></div>
  <select><option value="1">1</option><option value="2">2</option></select>
  <script>{"number":1,"episodes":[{"title":"Pilot","number":1,"image":"https://image.tmdb.org/t/p/original/ep1.jpg"},{"title":"Second","number":2,"image":"https://image.tmdb.org/t/p/original/ep2.jpg"}]}</script>
  <script>{"number":2,"episodes":[{"title":"Finale","number":1,"image":"https://image.tmdb.org/t/p/original/ep3.jpg"}]}</script>
</body></html>`;

const HTTP = {
  [BASE]: HOME_HTML,
  [CATALOG_URL]: CATALOG_HTML,
  [SERIES_CATALOG_URL]: SERIES_CATALOG_HTML,
  [PREMIERE_URL]: PREMIERE_HTML,
  [SEARCH_URL]: SEARCH_HTML,
  [GENRE_URL]: GENRE_HTML,
  [DETAIL_URL]: DETAIL_HTML,
  [SERIES_DETAIL_URL]: SERIES_DETAIL_HTML,
  [PLAYER_VAR]: `<script>var url = '${DIRECT_VAR}';</script>`,
  [PLAYER_VOE]: `<script>var url = '${VOE_URL}';</script>`,
  [PLAYER_HIDDEN]: '<input type="hidden" name="data" value="hidden1">',
  [PLAYER_INDEX]: '<iframe src="/index.php?h=index1"></iframe>',
  [PLAYER_API]: '<iframe src="/index.php?h=api1"></iframe>',
  [PLAYER_FILE]: `"file": "${DIRECT_HLS}",\n"type": "hls"`,
  [DOWNLOAD_FILEMOON]: `<script>var url = '${DIRECT_DOOD}';</script>`
};

const POSTS = {
  [postKey(BASE + 'r.php', 'data=hidden1')]: {
    status: 200,
    body: '',
    headers: { location: PLAYER_INDEX }
  },
  [postKey(FS_BASE + 'r.php', 'h=index1')]: {
    status: 200,
    body: DIRECT_HIDDEN,
    headers: {}
  },
  [postKey(FS_BASE + 'r.php', 'h=api1')]: {
    status: 500,
    body: '',
    headers: {}
  },
  [postKey(FS_BASE + 'api.php', 'h=api1')]: {
    status: 200,
    body: '{"url":"https:\\/\\/cdn.example.com\\/api.mp4"}',
    headers: {}
  }
};

const LOOP_HTML = {};
const LOOP_POSTS = {};
for (let hop = 1; hop <= 12; hop += 1) {
  const player = PLAYER_BASE + 'player.php?h=loop' + hop;
  const next = hop < 12 ? PLAYER_BASE + 'player.php?h=loop' + (hop + 1) : DIRECT_HIDDEN;
  LOOP_HTML[player] = '<iframe src="/index.php?h=loop' + hop + '"></iframe>';
  LOOP_POSTS[postKey(FS_BASE + 'r.php', 'h=loop' + hop)] = {
    status: 200,
    body: '',
    headers: { location: next }
  };
}

function defaultExtractor(url) {
  if (url.indexOf('voe.sx') < 0) return [];
  return [{
    url: DIRECT_VOE,
    source: 'Voe',
    quality: 'HD',
    headers: { Referer: 'https://voe.sx/' }
  }];
}

function createHarness(options) {
  const config = options || {};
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
      packageName: 'dev.sky.skystream.poseidonhd',
      name: 'PoseidonHD',
      version: 1,
      baseUrl: BASE,
      description: 'Películas y series en español de PoseidonHD',
      languages: ['es'],
      categories: ['Movie', 'TVShow'],
      domains: [{ name: 'PoseidonHD', url: BASE }]
    },
    console: { log: () => {}, warn: () => {}, error: () => {} },
    setTimeout,
    clearTimeout,
    URL,
    parse_html: async () => [],
    http_get: async (url, headers) => {
      calls.get.push({ url, headers });
      if (config.getError && config.getError.indexOf(url) >= 0) throw new Error('boom');
      const fixture = (config.html || HTTP)[url];
      if (!fixture) return { status: 404, body: '', headers: {} };
      if (typeof fixture === 'string') return { status: 200, body: fixture, headers: {} };
      return { status: Number(fixture.status || 200), body: String(fixture.body || ''), headers: fixture.headers || {} };
    },
    http_post: async (url, headers, body) => {
      calls.post.push({ url, headers, body });
      const fixture = (config.post || POSTS)[postKey(url, body)];
      if (!fixture) return { status: 404, body: '', headers: {} };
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
    Trailer: class Trailer { constructor(data) { Object.assign(this, data); } }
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

function optionState(player, extra) {
  const payload = Object.assign({
    url: DETAIL_URL,
    player: player,
    source: 'Auto',
    language: 'Lat',
    quality: 'HD'
  }, extra || {});
  return 'sky:option?' + Object.keys(payload)
    .map((key) => encodeURIComponent(key) + '=' + encodeURIComponent(payload[key]))
    .join('&');
}

for (const label of ['source', 'bundle']) {
  test(label + ' getHome builds movies, series, premieres and genres', async () => {
    const { sandbox, calls } = harnessFor(label);
    const response = await invoke(sandbox.getHome, []);

    assert.equal(response.success, true);
    assert.deepEqual(Object.keys(response.data), ['Películas', 'Series', 'Estrenos', 'Géneros']);
    assert.equal(response.data['Películas'].length, 2);
    assert.equal(response.data['Series'].length, 1);
    assert.equal(response.data['Estrenos'].length, 1);
    assert.deepEqual(plain(response.data['Géneros'].map((item) => item.title)), ['Acción', 'Terror']);
    assert.deepEqual(calls.get.map((call) => call.url).sort(), [BASE, CATALOG_URL, SERIES_CATALOG_URL, PREMIERE_URL].sort());
  });

  test(label + ' catalog cards expose title, year, poster and next page', async () => {
    const { sandbox } = harnessFor(label);
    const response = await invoke(sandbox.load, ['sky:list?url=' + encodeURIComponent(CATALOG_URL) + '&title=Pel%C3%ADculas']);

    assert.equal(response.success, true);
    assert.equal(response.data.recommendations.length, 3);
    const first = response.data.recommendations[0];
    assert.equal(first.title, 'Ghosts: The Possession of Button House');
    assert.equal(first.year, 2026);
    assert.equal(first.posterUrl, 'https://image.tmdb.org/t/p/original/poster.jpg');
    assert.equal(parseState(first.url).url, DETAIL_URL);
    const next = response.data.recommendations[2];
    assert.equal(next.title, 'Siguientes ...');
    assert.equal(parseState(next.url).url, ROOT + '/peliculas/page/2');
  });

  test(label + ' search maps results and skips empty queries', async () => {
    const { sandbox, calls } = harnessFor(label);
    const empty = await invoke(sandbox.search, ['   ', 1]);
    assert.deepEqual(plain(empty), { success: true, data: [] });
    assert.deepEqual(calls.get, []);

    const response = await invoke(sandbox.search, ['john wick', 1]);
    assert.equal(response.success, true);
    assert.equal(response.data.length, 2);
    assert.equal(response.data[0].title, 'Ghosts: The Possession of Button House');
    assert.equal(parseState(response.data[1].url).url, ROOT + '/search?q=john+wick&page=2');
    assert.deepEqual(calls.get.map((call) => call.url), [SEARCH_URL]);
  });

  test(label + ' load parses movie detail, options, downloads and playable episode', async () => {
    const { sandbox, calls } = harnessFor(label);
    const response = await invoke(sandbox.load, [DETAIL_URL]);

    assert.equal(response.success, true);
    assert.equal(response.data.type, 'movie');
    assert.equal(response.data.title, 'Ghosts: The Possession of Button House');
    assert.equal(response.data.year, 2026);
    assert.equal(response.data.posterUrl, 'https://image.tmdb.org/t/p/original/poster.jpg');
    assert.match(response.data.description, /life and death/);
    assert.equal(response.data.episodes.length, 1);
    assert.equal(response.data.episodes[0].name, 'Reproducir');
    assert.ok(response.data.streams.some((stream) => stream.url === DIRECT_VAR && stream.language === 'Lat'));
    assert.ok(response.data.streams.some((stream) => stream.url === DIRECT_VOE && stream.source === 'Voe'));
    assert.ok(response.data.streams.some((stream) => stream.url === DIRECT_DOOD));
    assert.ok(!response.data.streams.some((stream) => stream.url.indexOf('skip') >= 0));
    assert.ok(calls.extract.some((call) => call.url === VOE_URL && call.referer === PLAYER_VOE));
  });

  test(label + ' ignores Cloudflare static assets when deciding to proxy HTML', async () => {
    const { sandbox, calls } = harnessFor(label, {
      html: Object.assign({}, HTTP, { [DETAIL_URL]: DETAIL_HTML_CLOUDFLARE_ASSET })
    });

    const response = await invoke(sandbox.load, [DETAIL_URL]);

    assert.equal(response.success, true);
    assert.equal(response.data.streams.length, 3);
    assert.deepEqual(calls.get.map((call) => call.url), [
      DETAIL_URL,
      PLAYER_VAR,
      PLAYER_VOE,
      DOWNLOAD_FILEMOON,
      PLAYER_BASE + 'download.php?h=skip'
    ]);
    assert.ok(calls.get.every((call) => call.url.indexOf('r.jina.ai') < 0));
  });

  test(label + ' load returns seasons and episodes for series pages', async () => {
    const { sandbox } = harnessFor(label);
    const series = await invoke(sandbox.load, [SERIES_DETAIL_URL]);

    assert.equal(series.success, true);
    assert.equal(series.data.type, 'series');
    assert.deepEqual(plain(series.data.episodes.map((item) => item.name)), ['Temporada 1', 'Temporada 2']);
    assert.equal(parseState(series.data.episodes[0].url).type, 'season');
    assert.equal(parseState(series.data.episodes[0].url).season, '1');

    const state = 'sky:season?url=' + encodeURIComponent(SERIES_DETAIL_URL) + '&season=1';
    const episodes = await invoke(sandbox.load, [state]);
    assert.equal(episodes.success, true);
    assert.deepEqual(plain(episodes.data.recommendations.map((item) => item.name)), ['1x1 Pilot', '1x2 Second']);
    assert.equal(parseState(episodes.data.recommendations[0].url).url, SERIES_DETAIL_URL + '/temporada/1/episodio/1');
    assert.equal(episodes.data.recommendations[0].season, 1);
    assert.equal(episodes.data.recommendations[0].episode, 1);
  });

  test(label + ' loadStreams resolves player var url and external extractor', async () => {
    const direct = await invoke(harnessFor(label).sandbox.loadStreams, [optionState(PLAYER_VAR)]);
    assert.equal(direct.success, true);
    assert.deepEqual(plain(direct.data.map((stream) => stream.url)), [DIRECT_VAR]);
    assert.equal(direct.data[0].headers.Referer, PLAYER_VAR);

    const extracted = await invoke(harnessFor(label).sandbox.loadStreams, [optionState(PLAYER_VOE, { source: 'doodstream' })]);
    assert.equal(extracted.success, true);
    assert.deepEqual(plain(extracted.data.map((stream) => stream.url)), [DIRECT_VOE]);
    assert.equal(extracted.data[0].source, 'Voe');
  });

  test(label + ' loadStreams resolves hidden data through r.php', async () => {
    const { sandbox, calls } = harnessFor(label);
    const response = await invoke(sandbox.loadStreams, [optionState(PLAYER_HIDDEN)]);

    assert.equal(response.success, true);
    assert.deepEqual(plain(response.data.map((stream) => stream.url)), [DIRECT_HIDDEN]);
    assert.deepEqual(calls.post.map((call) => [call.url, call.body]), [
      [BASE + 'r.php', 'data=hidden1'],
      [FS_BASE + 'r.php', 'h=index1']
    ]);
    for (const call of calls.post) {
      assert.equal(call.headers['Content-Type'], 'application/x-www-form-urlencoded');
      assert.equal(call.headers.Referer, PLAYER_HIDDEN);
    }
  });

  test(label + ' loadStreams resolves index.php h through fs r.php', async () => {
    const { sandbox, calls } = harnessFor(label);
    const response = await invoke(sandbox.loadStreams, [optionState(PLAYER_INDEX)]);

    assert.equal(response.success, true);
    assert.deepEqual(plain(response.data.map((stream) => stream.url)), [DIRECT_HIDDEN]);
    assert.deepEqual(calls.post.map((call) => call.body), ['h=index1']);
  });

  test(label + ' loadStreams falls back to fs api.php', async () => {
    const { sandbox, calls } = harnessFor(label);
    const response = await invoke(sandbox.loadStreams, [optionState(PLAYER_API)]);

    assert.equal(response.success, true);
    assert.deepEqual(plain(response.data.map((stream) => stream.url)), [DIRECT_API]);
    assert.deepEqual(calls.post.map((call) => [call.url, call.body]), [
      [FS_BASE + 'r.php', 'h=api1'],
      [FS_BASE + 'api.php', 'h=api1']
    ]);
  });

  test(label + ' loadStreams parses file and type hls payloads', async () => {
    const response = await invoke(harnessFor(label).sandbox.loadStreams, [optionState(PLAYER_FILE)]);
    assert.equal(response.success, true);
    assert.deepEqual(plain(response.data.map((stream) => stream.url)), [DIRECT_HLS]);
  });

  test(label + ' loadStreams bounds Poseidon r.php chains', async () => {
    const { sandbox, calls } = harnessFor(label, {
      html: Object.assign({}, HTTP, LOOP_HTML),
      post: Object.assign({}, POSTS, LOOP_POSTS)
    });
    const response = await invoke(sandbox.loadStreams, [optionState(PLAYER_LOOP)]);

    assert.equal(response.success, true);
    assert.deepEqual(plain(response.data.map((stream) => stream.url)), []);
    assert.ok(calls.post.length <= 8, 'r.php chain exceeded bound: ' + calls.post.length);
  });

  test(label + ' loadStreams resolves Poseidon sources array', async () => {
    const html = Object.assign({}, HTTP, {
      [PLAYER_SOURCES]: '"sources":[{"src":"https:\\/\\/cdn.example.com\\/sources.mp4","type":"mp4"}]'
    });
    const response = await invoke(harnessFor(label, { html }).sandbox.loadStreams, [optionState(PLAYER_SOURCES)]);

    assert.equal(response.success, true);
    assert.deepEqual(plain(response.data.map((stream) => stream.url)), [DIRECT_SOURCES]);
  });

  test(label + ' loadStreams accepts direct media and rejects unsafe URLs', async () => {
    const { sandbox, calls } = harnessFor(label);
    const direct = await invoke(sandbox.loadStreams, [DIRECT_VAR]);
    assert.equal(direct.success, true);
    assert.deepEqual(plain(direct.data.map((stream) => stream.url)), [DIRECT_VAR]);

    for (const url of ['javascript:alert(1)', 'https://poseidonhd2.co.evil.example/pelicula/1']) {
      const response = await invoke(sandbox.loadStreams, [url]);
      assert.equal(response.success, false);
      assert.equal(response.data, undefined);
    }
    assert.deepEqual(calls.get, []);
  });

  test(label + ' loadStreams drops control-character targets and extractor headers', async () => {
    const html = { [PLAYER_VAR]: 'var url = "https://cdn.example.com/e/a\r\nX-Injected: yes"' };
    const blocked = await invoke(harnessFor(label, { html }).sandbox.loadStreams, [optionState(PLAYER_VAR)]);
    assert.deepEqual(plain(blocked), { success: true, data: [] });

    const { sandbox } = harnessFor(label, {
      extractor: async () => [{
        url: DIRECT_VOE,
        source: 'Voe',
        headers: {
          Referer: 'ok\r\nX-Injected: yes',
          'X\r\nX-Injected': '1'
        }
      }]
    });
    const response = await invoke(sandbox.loadStreams, [optionState(PLAYER_VOE)]);
    assert.equal(response.success, true);
    assert.equal(response.data.length, 1);
    assert.ok(Object.keys(response.data[0].headers).every((key) => !/[\r\n\x00-\x1F\x7F]/.test(key)));
    assert.ok(Object.values(response.data[0].headers).every((value) => !/[\r\n\x00-\x1F\x7F]/.test(String(value))));
  });

  test(label + ' loadStreams drops unsafe extractor links', async () => {
    const { sandbox } = harnessFor(label, {
      extractor: async () => [
        { url: 'javascript:alert(1)', source: 'Bad' },
        { url: 'https://127.0.0.1/secret.mp4', source: 'Bad' },
        { url: 'https://youtube.com/watch?v=abc', source: 'YouTube' },
        { url: DIRECT_HLS, source: 'Clean' }
      ]
    });
    const response = await invoke(sandbox.loadStreams, [optionState(PLAYER_VOE)]);
    assert.equal(response.success, true);
    assert.deepEqual(plain(response.data.map((stream) => stream.url)), [DIRECT_HLS]);
    assert.equal(response.data[0].source, 'Clean');
  });

  test(label + ' rejects ports and userinfo on site URLs', async () => {
    const { sandbox, calls } = harnessFor(label);
    const urls = [
      'https://www.poseidonhd2.co:8443/pelicula/1',
      'https://user:pass@www.poseidonhd2.co/pelicula/1'
    ];
    for (const url of urls) {
      const response = await invoke(sandbox.load, [url]);
      assert.equal(response.success, false);
    }
    assert.deepEqual(calls.get, []);
  });

  test(label + ' search falls back to the HTML proxy when blocked', async () => {
    const target = BASE + 'search?q=proxy';
    const proxied = 'https://r.jina.ai/' + encodeURIComponent(target);
    const { sandbox, calls } = harnessFor(label, { html: { [proxied]: SEARCH_HTML } });
    const response = await invoke(sandbox.search, ['proxy', 1]);

    assert.equal(response.success, true);
    assert.equal(response.data.length, 2);
    assert.deepEqual(calls.get.map((call) => call.url), [target, proxied]);
    assert.equal(calls.get[1].headers['X-Respond-With'], 'html');
  });

  test(label + ' getHome keeps available sections when one request fails', async () => {
    const { sandbox } = harnessFor(label, {
      html: Object.assign({}, HTTP, { [CATALOG_URL]: { status: 403, body: 'Just a moment...' } })
    });
    const response = await invoke(sandbox.getHome, []);
    assert.equal(response.success, true);
    assert.equal(response.data['Películas'].length, 0);
    assert.equal(response.data['Series'].length, 1);
    assert.equal(response.data['Estrenos'].length, 1);
  });

  if (label === 'bundle') {
    test(label + ' contains expected plugin metadata', () => {
      assert.deepEqual(JSON.parse(readZipEntry(BUNDLE_PATH, 'plugin.json')), JSON.parse(fs.readFileSync(PLUGIN_JSON_PATH, 'utf8')));
    });
  }
}
