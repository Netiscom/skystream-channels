"use strict";

var siteUrl = "https://www.poseidonhd2.co/";
var playerHost = "https://player.poseidonhd2.co/";
var fsHost = "https://fs.www.poseidonhd2.co/";
var MAX_R_HOPS = 7;
var proxyHost = "https://r.jina.ai/";
var HEADER_CONTROL = /[\r\n\x00-\x1F\x7F]/;
var SKIP_SERVERS = ["plustream", "1fichier"];
var SITE_HOSTS = ["www.poseidonhd2.co", "poseidonhd2.co", "www.poseidonhd2.com"];
var PLAYER_HOSTS = SITE_HOSTS.concat(["player.poseidonhd2.co", "fs.www.poseidonhd2.co"]);
var MEDIA_EXTENSION = /\.(m3u8|mp4|mkv|mov|avi|webm|m4v|ts|mp3|m4a)(\?|$)/i;

function manifestBase() {
  var configured = typeof manifest !== "undefined" && manifest && manifest.baseUrl ? manifest.baseUrl : siteUrl;
  return String(configured || siteUrl).replace(/\/+$/, "") + "/";
}

function decodeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/&#x2f;/gi, "/")
    .replace(/&#13;/gi, "\r")
    .replace(/&#10;/gi, "\n")
    .replace(/&#(\d+);/g, function (all, code) {
      var number = Number(code);
      return number > 31 && number < 127 ? String.fromCharCode(number) : "";
    });
}

function stripTags(value) {
  return decodeHtml(String(value == null ? "" : value).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
}

function decodeApiUrl(value) {
  return String(value == null ? "" : value).replace(/\\\//g, "/");
}

function decodeImageUrl(value) {
  try {
    return decodeURIComponent(value);
  } catch (error) {
    return value;
  }
}

function imageFromSrcSet(value) {
  var candidate = String(value == null ? "" : value).split(",")[0].trim().split(/\s+/)[0];
  var encoded = /[?&]url=([^&]+)/i.exec(candidate);
  return encoded ? decodeImageUrl(encoded[1]) : candidate;
}

function isPrivateIpv4(hostname) {
  var parts = String(hostname || "").split(".").map(Number);
  if (parts.length !== 4 || parts.some(function (part) { return !isFinite(part) || part < 0 || part > 255; })) return false;
  if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return false;
}

function parsedUrl(raw) {
  var value = String(raw == null ? "" : raw).trim();
  if (!value || HEADER_CONTROL.test(value)) return null;
  try {
    return new URL(value);
  } catch (error) {
    return null;
  }
}

function isUnsafeUrl(raw) {
  var parsed = parsedUrl(raw);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return true;
  if (parsed.username || parsed.password || parsed.port) return true;
  var host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || isPrivateIpv4(host)) return true;
  return false;
}

function isAllowedHost(raw, hosts) {
  var parsed = parsedUrl(raw);
  if (!parsed || isUnsafeUrl(raw)) return false;
  return hosts.indexOf(parsed.hostname.toLowerCase()) >= 0;
}

function isAllowedSiteUrl(raw) {
  return isAllowedHost(raw, SITE_HOSTS);
}

function isAllowedPlayerUrl(raw) {
  return isAllowedHost(raw, PLAYER_HOSTS);
}

function normalizeSiteUrl(raw) {
  var parsed = parsedUrl(raw);
  if (!parsed || !isAllowedSiteUrl(raw)) return String(raw == null ? "" : raw);
  var host = parsed.hostname.toLowerCase();
  if (host === "poseidonhd2.co" || host === "www.poseidonhd2.com") parsed.hostname = "www.poseidonhd2.co";
  parsed.protocol = "https:";
  return parsed.href;
}

function absoluteUrl(raw, base) {
  var value = decodeApiUrl(decodeHtml(raw)).trim();
  if (!value) return "";
  if (value.indexOf("//") === 0) value = "https:" + value;
  try {
    return new URL(value, base || manifestBase()).href;
  } catch (error) {
    return value;
  }
}

function isMediaUrl(raw) {
  var parsed = parsedUrl(raw);
  if (!parsed) return false;
  return MEDIA_EXTENSION.test(parsed.pathname) || MEDIA_EXTENSION.test(parsed.href);
}

function makeStateUrl(type, payload) {
  var query = Object.keys(payload || {})
    .filter(function (key) { return payload[key] !== null && payload[key] !== undefined && payload[key] !== ""; })
    .map(function (key) { return encodeURIComponent(key) + "=" + encodeURIComponent(payload[key]); })
    .join("&");
  return "sky:" + type + (query ? "?" + query : "");
}

function parseState(raw) {
  var value = String(raw == null ? "" : raw);
  if (value.indexOf("sky:") !== 0) return null;
  var chunks = value.slice(4).split("?");
  var payload = {};
  (chunks[1] || "").split("&").forEach(function (pair) {
    if (!pair) return;
    var index = pair.indexOf("=");
    if (index < 0) return;
    payload[decodeURIComponent(pair.slice(0, index))] = decodeURIComponent(pair.slice(index + 1));
  });
  payload.type = chunks[0];
  return payload;
}

function makeItem(data) {
  return typeof MultimediaItem === "function" ? new MultimediaItem(data) : Object.assign({}, data);
}

function makeEpisode(data) {
  return typeof Episode === "function" ? new Episode(data) : Object.assign({}, data);
}

function makeStream(data) {
  return typeof StreamResult === "function" ? new StreamResult(data) : Object.assign({}, data);
}

function sanitizeHeaders(headers) {
  var allowed = { referer: "Referer", origin: "Origin", "user-agent": "User-Agent", "content-type": "Content-Type" };
  var cleaned = {};
  Object.keys(headers || {}).forEach(function (key) {
    var name = allowed[String(key).toLowerCase()];
    var value = headers[key];
    if (!name || value === null || value === undefined) return;
    if (HEADER_CONTROL.test(String(key)) || HEADER_CONTROL.test(String(value))) return;
    cleaned[name] = String(value);
  });
  return cleaned;
}

function postHeaders(referer) {
  return sanitizeHeaders({
    Referer: referer || manifestBase(),
    "Content-Type": "application/x-www-form-urlencoded"
  });
}

function shouldProxy(response) {
  var status = Number(response && response.status || 0);
  var body = String(response && response.body || "");
  return status >= 400 || /just a moment|captcha|cf-browser-verification|checking your browser|access denied|attention required|error 1020|error 1015/i.test(body);
}

async function getPage(url, extraHeaders) {
  var headers = Object.assign({ Referer: manifestBase() }, extraHeaders || {});
  var response = typeof http_get === "function"
    ? await http_get(url, headers)
    : { status: 200, body: "", headers: {} };
  if (shouldProxy(response)) {
    var proxyUrl = proxyHost + encodeURIComponent(url);
    var proxyHeaders = Object.assign({ Referer: manifestBase(), "X-Respond-With": "html" }, extraHeaders || {});
    var proxied = typeof http_get === "function"
      ? await http_get(proxyUrl, proxyHeaders)
      : { status: 200, body: "", headers: {} };
    return proxied.body || "";
  }
  return response.body || "";
}

function parseListing(html, listTitle) {
  var items = [];
  var blockRegex = /<li class="TPostMv"[\s\S]*?(?=<li class="TPostMv"|<nav\b|<\/body>|<\/html>|$)/gi;
  var match;
  while ((match = blockRegex.exec(String(html || ""))) !== null) {
    var block = match[0];
    var href = /href=["']([^"']+)["']/i.exec(block);
    if (!href) continue;
    var url = absoluteUrl(href[1], manifestBase());
    if (!isAllowedSiteUrl(url)) continue;
    var titleMatch = /<span class="Title block">([\s\S]*?)<\/span>/i.exec(block)
      || /<div class="Title">([\s\S]*?)<\/div>/i.exec(block)
      || /alt=["']([^"']+)["']/i.exec(block);
    var yearMatch = /<span class="Year">(\d{4})<\/span>/i.exec(block);
    var posterMatch = /srcSet=["']([^"']+)["']/i.exec(block) || /src=["']([^"']+)["']/i.exec(block);
    var descriptionMatch = /<div class="Description">[\s\S]*?<p>([\s\S]*?)<\/p>/i.exec(block);
    var type = /\/serie\//i.test(url) ? "series" : "movie";
    items.push(makeItem({
      type: type,
      title: stripTags(titleMatch && titleMatch[1]) || listTitle || "PoseidonHD",
      name: stripTags(titleMatch && titleMatch[1]) || listTitle || "PoseidonHD",
      year: yearMatch ? Number(yearMatch[1]) : 0,
      posterUrl: posterMatch ? imageFromSrcSet(posterMatch[1]) : "",
      description: descriptionMatch ? stripTags(descriptionMatch[1]) : "",
      url: makeStateUrl("detail", { url: url })
    }));
  }
  return items;
}

function parseNext(html, listTitle) {
  var nav = /<nav[^>]*class=["'][^"']*pagination[^"']*["'][^>]*>([\s\S]*?)<\/nav>/i.exec(String(html || ""));
  if (!nav) return null;
  var current = /class=["'][^"']*current[^"']*["'][^>]*>([^<]+)/i.exec(nav[1]);
  var currentNumber = current ? Number(stripTags(current[1])) || 1 : 1;
  var anchors = nav[1].match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || [];
  for (var index = 0; index < anchors.length; index++) {
    var anchor = anchors[index];
    var attrs = /<a\b([^>]*)>/i.exec(anchor);
    if (!attrs || !/page-link/i.test(attrs[1])) continue;
    var href = /href=["']([^"']+)["']/i.exec(attrs[1]);
    var label = />([^<]*)<\/a>/i.exec(anchor);
    var number = label ? Number(stripTags(label[1])) : NaN;
    if (!href || !(number > currentNumber)) continue;
    var url = absoluteUrl(href[1], manifestBase());
    if (!isAllowedSiteUrl(url)) continue;
    return makeItem({
      type: "list",
      title: "Siguientes ...",
      name: "Siguientes ...",
      url: makeStateUrl("list", { url: url, title: listTitle || "Siguientes ..." })
    });
  }
  return null;
}

function parseGenres(html) {
  var source = String(html || "");
  var start = source.indexOf(">Generos");
  if (start < 0) return [];
  var chunk = source.slice(start, start + 4000);
  var anchors = chunk.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || [];
  var items = [];
  anchors.forEach(function (anchor) {
    var attrs = /<a\b([^>]*)>/i.exec(anchor);
    if (!attrs) return;
    var href = /href=["']([^"']+)["']/i.exec(attrs[1]);
    if (!href) return;
    var title = stripTags(anchor.replace(/<[^>]*>/g, ""));
    var url = absoluteUrl(href[1], manifestBase());
    if (!title || !isAllowedSiteUrl(url)) return;
    items.push(makeItem({
      type: "list",
      title: title,
      name: title,
      url: makeStateUrl("list", { url: url, title: title })
    }));
  });
  return items;
}

function parseSeasons(html) {
  var seasons = [];
  var optionRegex = /<option[^>]*value=["'](\d+)["'][^>]*>[\s\S]*?<\/option>/gi;
  var match;
  while ((match = optionRegex.exec(String(html || ""))) !== null) {
    var season = Number(match[1]);
    if (season > 0 && seasons.indexOf(season) < 0) seasons.push(season);
  }
  return seasons;
}

function parseSeasonEpisodes(html, season) {
  var pattern = new RegExp("\\{\"number\"\\s*:\\s*" + Number(season) + "[\\s\\S]*?\"episodes\"\\s*:\\s*\\[([\\s\\S]*?)\\]", "i");
  var block = pattern.exec(String(html || ""));
  if (!block) return [];
  var episodes = [];
  var episodeRegex = /\{[^{}]*"title"\s*:\s*"([^"]+)"[\s\S]*?"number"\s*:\s*(\d+)[\s\S]*?"image"\s*:\s*"([^"]+)"[^{}]*\}/gi;
  var match;
  while ((match = episodeRegex.exec(block[1])) !== null) {
    episodes.push({
      title: decodeApiUrl(match[1]),
      number: Number(match[2]),
      image: decodeApiUrl(match[3])
    });
  }
  return episodes;
}

function parseDetail(html, url) {
  var source = String(html || "");
  var title = /<h1 class="Title">([\s\S]*?)<\/h1>/i.exec(source)
    || /property=["']og:title["']\s+content=["']([^"']+)["']/i.exec(source)
    || /content=["']([^"']+)["']\s+property=["']og:title["']/i.exec(source);
  var poster = /property=["']og:image["']\s+content=["']([^"']+)["']/i.exec(source)
    || /content=["']([^"']+)["']\s+property=["']og:image["']/i.exec(source);
  var year = /<span class="(?:Year|Date)">(\d{4})<\/span>/i.exec(source);
  var description = /<div class="Description">[\s\S]*?<p>([\s\S]*?)<\/p>/i.exec(source);
  return {
    title: stripTags(title && title[1]) || "PoseidonHD",
    posterUrl: poster ? decodeHtml(poster[1]) : "",
    year: year ? Number(year[1]) : 0,
    description: description ? stripTags(description[1]) : ""
  };
}

function mapLanguage(value) {
  var label = stripTags(value);
  var normalized = label.toLowerCase();
  if (/lat/.test(normalized)) return "Lat";
  if (/subtitulado|vose/.test(normalized)) return "VOSE";
  if (/espa/.test(normalized)) return "Esp";
  return label;
}

function mapSource(server) {
  var value = stripTags(server).toLowerCase();
  if (/voe/.test(value)) return "Voe";
  if (/dood/.test(value)) return "DoodStream";
  if (/filemoon/.test(value)) return "Filemoon";
  if (/streamwish/.test(value)) return "StreamWish";
  if (/vidhide/.test(value)) return "VidHide";
  if (/filelions/.test(value)) return "FileLions";
  return stripTags(server) || "Auto";
}

function parsePlayerOptions(html, detailUrl) {
  var source = String(html || "");
  var options = [];
  var regex = /data-tr=["']([^"']+)["']/gi;
  var match;
  while ((match = regex.exec(source)) !== null) {
    var url = absoluteUrl(match[1], playerHost);
    if (!isAllowedPlayerUrl(url)) continue;
    var start = source.lastIndexOf('<li class="open_submenu', match.index);
    var scope = start >= 0 ? source.slice(start, match.index) : "";
    var spanMatches = scope.match(/<span>([\s\S]*?)<\/span>/gi) || [];
    var labels = spanMatches.map(function (span) { return stripTags(span.replace(/<\/?span[^>]*>/gi, "")); }).filter(Boolean);
    var after = source.slice(match.index, match.index + 1600);
    var serverMatch = /<!-- -->\.\s*<!-- -->([^<]+?)<!-- -->/i.exec(after)
      || /<!-- -->\.\s*<!-- -->\s*([A-Za-z0-9_-]+)/i.exec(after);
    var server = serverMatch ? stripTags(serverMatch[1]) : "Auto";
    if (SKIP_SERVERS.indexOf(server.toLowerCase()) >= 0) continue;
    options.push({
      url: url,
      source: mapSource(server),
      language: mapLanguage(labels[0] || ""),
      quality: labels[1] || "",
      referer: detailUrl
    });
  }
  return options;
}

function parseDownloads(html, detailUrl) {
  var source = String(html || "");
  var options = [];
  var regex = /<span class="Num">#([\s\S]*?)<\/tr>/gi;
  var match;
  while ((match = regex.exec(source)) !== null) {
    var block = match[0];
    var cells = [];
    var cellRegex = /<td>([\s\S]*?)<\/td>/gi;
    var cell;
    while ((cell = cellRegex.exec(block)) !== null) cells.push(stripTags(cell[1]));
    var href = /href=["']([^"']+)["']/i.exec(block);
    if (!href) continue;
    var server = (cells[0] || "").replace(/^#\d+\s*/, "").trim();
    if (SKIP_SERVERS.indexOf(server.toLowerCase()) >= 0) continue;
    var url = absoluteUrl(href[1], playerHost);
    if (!isAllowedPlayerUrl(url)) continue;
    options.push({
      url: url,
      source: mapSource(server),
      language: mapLanguage(cells[1] || ""),
      quality: cells[2] || "",
      referer: detailUrl
    });
  }
  return options;
}

function streamFor(url, option, referer) {
  return makeStream({
    url: url,
    source: option && option.source ? option.source : "Auto",
    language: option && option.language ? option.language : "",
    quality: option && option.quality ? option.quality : "",
    headers: sanitizeHeaders({ Referer: referer || manifestBase() })
  });
}

function normalizeExtracted(items, option, referer) {
  var streams = [];
  var list = Array.isArray(items) ? items : [];
  list.forEach(function (item) {
    if (!item || !item.url) return;
    var url = absoluteUrl(item.url, referer);
    if (isUnsafeUrl(url) || !isMediaUrl(url)) return;
    streams.push(makeStream({
      url: url,
      source: item.source || option && option.source || "Auto",
      language: item.language || option && option.language || "",
      quality: item.quality || option && option.quality || "",
      headers: sanitizeHeaders(Object.assign({ Referer: referer || manifestBase() }, item.headers || {}))
    }));
  });
  return streams;
}

async function resolveTarget(target, option, referer) {
  var url = absoluteUrl(target, referer);
  if (isUnsafeUrl(url)) return [];
  if (isMediaUrl(url)) return [streamFor(url, option, referer)];
  if (isAllowedPlayerUrl(url)) return resolvePlayer(url, referer, option);
  if (typeof loadExtractor === "function") {
    try {
      var extracted = await loadExtractor(url, referer);
      return normalizeExtracted(extracted, option, referer);
    } catch (error) {
      return [];
    }
  }
  return [];
}

function responseLocationOrBody(response) {
  var headers = response && response.headers || {};
  return headers.location || headers.Location || response && response.body || "";
}

async function postH(hash, referer) {
  var headers = postHeaders(referer);
  var body = "h=" + encodeURIComponent(hash);
  var first = typeof http_post === "function"
    ? await http_post(fsHost + "r.php", headers, body)
    : { status: 404, body: "", headers: {} };
  var status = Number(first && first.status || 0);
  if (status >= 200 && status < 300) {
    var final = responseLocationOrBody(first);
    if (final) return final;
  }
  var fallback = typeof http_post === "function"
    ? await http_post(fsHost + "api.php", headers, body)
    : { status: 404, body: "", headers: {} };
  return responseLocationOrBody(fallback);
}

function sourceValues(value) {
  var text = String(value == null ? "" : value);
  var values = [];
  var sources = /["']?sources["']?\s*:\s*\[([\s\S]*?)\]/i.exec(text);
  if (sources) {
    var sourceMatch = /["']?src["']?\s*:\s*["']([^"']+)["']/gi;
    var match;
    while ((match = sourceMatch.exec(sources[1])) !== null) values.push(decodeApiUrl(match[1]));
  }
  var singles = /["']?(?:url|file|src)["']?\s*:\s*["']([^"']+)["']/gi;
  var single;
  while ((single = singles.exec(text)) !== null) values.push(decodeApiUrl(single[1]));
  var unique = [];
  for (var i = 0; i < values.length; i++) {
    if (values[i] && unique.indexOf(values[i]) < 0) unique.push(values[i]);
  }
  return unique;
}

async function resolveFinal(value, option, referer, depth) {
  var hops = Number(depth) || 0;
  if (hops >= MAX_R_HOPS) return [];
  var text = String(value == null ? "" : value).trim();
  if (!text) return [];
  var sources = sourceValues(text);
  if (sources.length) {
    var resolvedSources = [];
    for (var i = 0; i < sources.length; i++) {
      var sourceStreams = await resolveFinal(sources[i], option, referer, hops + 1);
      for (var j = 0; j < sourceStreams.length; j++) resolvedSources.push(sourceStreams[j]);
    }
    return resolvedSources;
  }
  var firstHttp = /(https?:\/\/[^\s<>"']+)/i.exec(text);
  if (firstHttp) text = firstHttp[1];
  var playerH = isAllowedPlayerUrl(text) ? /[?&]h=([^&"'\s<>]+)/i.exec(text) : null;
  if (playerH) return resolveFinal(await postH(playerH[1], referer), option, referer, hops + 1);
  var indexMatch = /\/index\.php[^"'\s<>]*[?&]h=([^"'\s&<>]+)/i.exec(text);
  if (indexMatch) return resolveFinal(await postH(indexMatch[1], referer), option, referer, hops + 1);
  text = stripTags(text).trim();
  if (!text) return [];
  return resolveTarget(absoluteUrl(text, referer), option, referer);
}

async function resolvePlayer(playerUrl, referer, option) {
  if (!isAllowedPlayerUrl(playerUrl)) return [];
  var response = typeof http_get === "function"
    ? await http_get(playerUrl, sanitizeHeaders({ Referer: referer || manifestBase() }))
    : { status: 200, body: "", headers: {} };
  var body = String(response && response.body || "");
  var varMatch = /var\s+url\s*=\s*["']([^"']+)["']/i.exec(body)
    || /let\s+url\s*=\s*["']([^"']+)["']/i.exec(body);
  if (varMatch) return resolveTarget(absoluteUrl(varMatch[1], playerUrl), option, playerUrl);
  var bodySources = sourceValues(body);
  if (bodySources.length) {
    var sourceStreams = [];
    for (var sourceIndex = 0; sourceIndex < bodySources.length; sourceIndex++) {
      var streams = await resolveTarget(absoluteUrl(bodySources[sourceIndex], playerUrl), option, playerUrl);
      for (var streamIndex = 0; streamIndex < streams.length; streamIndex++) sourceStreams.push(streams[streamIndex]);
    }
    if (sourceStreams.length) return sourceStreams;
  }
  var fileMatch = /"file"\s*:\s*"([^"]+)"[\s\S]{0,180}?"type"\s*:\s*"(?:hls|mp4|m3u8|application\/x-mpegurl)"/i.exec(body)
    || /"file"\s*:\s*"([^"]+)"/i.exec(body);
  if (fileMatch) return resolveTarget(absoluteUrl(fileMatch[1], playerUrl), option, playerUrl);
  var indexMatch = /\/index\.php[^"'\s<>]*[?&]h=([^"'\s&<>]+)/i.exec(body);
  if (indexMatch) return resolveFinal(await postH(indexMatch[1], playerUrl), option, playerUrl);
  var hidden = /<input[^>]*name=["']data["'][^>]*value=["']([^"']+)["']/i.exec(body)
    || /<input[^>]*value=["']([^"']+)["'][^>]*name=["']data["']/i.exec(body);
  if (hidden) {
    var posted = typeof http_post === "function"
      ? await http_post(manifestBase() + "r.php", postHeaders(playerUrl), "data=" + encodeURIComponent(hidden[1]))
      : { status: 404, body: "", headers: {} };
    return resolveFinal(responseLocationOrBody(posted), option, playerUrl);
  }
  return [];
}

async function resolveOption(option) {
  var target = option.player || option.url;
  var referer = option.referer || manifestBase();
  if (isAllowedPlayerUrl(target)) return resolvePlayer(target, referer, option);
  return resolveTarget(target, option, referer);
}

async function collectStreams(html, detailUrl) {
  var options = parsePlayerOptions(html, detailUrl).concat(parseDownloads(html, detailUrl));
  var streams = [];
  for (var index = 0; index < options.length; index++) {
    var found = await resolveOption(options[index]);
    streams = streams.concat(found);
  }
  return streams;
}

async function loadList(url, title) {
  if (!isAllowedSiteUrl(url)) throw new Error("Invalid URL");
  var html = await getPage(url);
  var recommendations = parseListing(html, title || "PoseidonHD");
  var next = parseNext(html, title || "PoseidonHD");
  if (next) recommendations.push(next);
  return { type: "list", title: title || "PoseidonHD", recommendations: recommendations };
}

async function loadSeason(url, season) {
  if (!isAllowedSiteUrl(url)) throw new Error("Invalid URL");
  var html = await getPage(url);
  var detail = parseDetail(html, url);
  var recommendations = parseSeasonEpisodes(html, season).map(function (episode) {
    var episodeUrl = url.replace(/\/+$/, "") + "/temporada/" + season + "/episodio/" + episode.number;
    return makeItem({
      type: "series",
      name: season + "x" + episode.number + " " + episode.title,
      title: season + "x" + episode.number + " " + episode.title,
      season: Number(season),
      episode: episode.number,
      posterUrl: episode.image,
      url: makeStateUrl("detail", { url: episodeUrl })
    });
  });
  return Object.assign({ type: "series", recommendations: recommendations }, detail);
}

async function loadUrl(rawUrl) {
  if (!isAllowedSiteUrl(rawUrl)) throw new Error("Invalid URL");
  var url = normalizeSiteUrl(rawUrl);
  var html = await getPage(url);
  var detail = parseDetail(html, url);
  var pathname = parsedUrl(url).pathname;
  var episodeMatch = /\/temporada\/(\d+)\/episodio\/(\d+)/i.exec(pathname);
  if (episodeMatch) {
    var streams = await collectStreams(html, url);
    var episode = makeEpisode({
      name: episodeMatch[1] + "x" + episodeMatch[2],
      season: Number(episodeMatch[1]),
      episode: Number(episodeMatch[2]),
      streams: streams
    });
    return Object.assign({ type: "series", streams: streams, episodes: [episode] }, detail);
  }
  var seasons = parseSeasons(html);
  if (/\/serie\//i.test(pathname) || seasons.length > 0) {
    var seasonItems = seasons.map(function (season) {
      return makeItem({
        type: "series",
        name: "Temporada " + season,
        title: "Temporada " + season,
        season: season,
        url: makeStateUrl("season", { url: url, season: season })
      });
    });
    return Object.assign({ type: "series", streams: [], episodes: seasonItems }, detail);
  }
  var movieStreams = await collectStreams(html, url);
  var playable = makeEpisode({
    name: "Reproducir",
    season: 0,
    episode: 0,
    streams: []
  });
  return Object.assign({ type: "movie", streams: movieStreams, episodes: [playable] }, detail);
}

async function loadDetailStreams(rawUrl) {
  if (!isAllowedSiteUrl(rawUrl)) throw new Error("Invalid URL");
  var url = normalizeSiteUrl(rawUrl);
  var html = await getPage(url);
  return collectStreams(html, url);
}

async function getHomeData() {
  var root = manifestBase();
  var urls = [root, root + "peliculas", root + "series", root + "peliculas/estrenos"];
  var pages = await Promise.all(urls.map(function (url) { return getPage(url).catch(function () { return ""; }); }));
  var movies = parseListing(pages[1], "Películas");
  var series = parseListing(pages[2], "Series");
  var premieres = parseListing(pages[3], "Estrenos");
  return {
    "Películas": movies,
    "Series": series,
    "Estrenos": premieres,
    "Géneros": parseGenres(pages[0])
  };
}

async function searchData(text, page) {
  var query = String(text == null ? "" : text).trim().replace(/\s+/g, "+");
  if (!query) return [];
  var url = manifestBase() + "search?q=" + query;
  var pageNumber = Number(page) || 1;
  if (pageNumber > 1) url += "&page=" + pageNumber;
  var html = await getPage(url);
  var items = parseListing(html, "Resultados");
  var next = parseNext(html, "Resultados");
  if (next) items.push(next);
  return items;
}

async function loadData(url) {
  var state = parseState(url);
  if (state && state.type === "list") return loadList(state.url, state.title);
  if (state && state.type === "season") return loadSeason(state.url, state.season);
  if (state && state.type === "detail") return loadUrl(state.url);
  return loadUrl(url);
}

async function loadStreamsData(url) {
  var state = parseState(url);
  if (state && state.type === "option") {
    return resolveOption({
      url: state.url,
      player: state.player,
      source: state.source,
      language: state.language,
      quality: state.quality,
      referer: state.referer || state.url || manifestBase()
    });
  }
  if (state && state.type === "detail") return loadDetailStreams(state.url);
  if (isMediaUrl(url)) return isUnsafeUrl(url) ? [] : [streamFor(url, {}, manifestBase())];
  if (isAllowedPlayerUrl(url)) return resolvePlayer(url, manifestBase(), {});
  if (isAllowedSiteUrl(url)) return loadDetailStreams(url);
  throw new Error("Invalid URL");
}

function wrap(worker, done) {
  Promise.resolve()
    .then(worker)
    .then(function (data) {
      done({ success: true, data: data });
    })
    .catch(function (error) {
      done({ success: false, error: String(error && error.message || error) });
    });
}

function getHome(done) { wrap(getHomeData, done); }
function search(text, page, done) { wrap(function () { return searchData(text, page); }, done); }
function load(url, done) { wrap(function () { return loadData(url); }, done); }
function loadStreams(url, done) { wrap(function () { return loadStreamsData(url); }, done); }

globalThis.getHome = getHome;
globalThis.search = search;
globalThis.load = load;
globalThis.loadStreams = loadStreams;
