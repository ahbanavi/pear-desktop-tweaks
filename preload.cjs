// Runs before the page, in three parts.
const { contextBridge, ipcRenderer, webFrame } = require('electron');
const { readFileSync } = require('node:fs');
const path = require('node:path');

// 1. Slow style rules. A style rule that starts with a whole-page element and :has(...) makes the
// browser restyle the entire app at every change: over 2 s per opened playlist instead of 0.04 s.
// An element stays slow once such a rule has touched it, so these must never load:
// - the In-App Menu plugin's rule that hides its title bar in full screen (hotkeys.js does it instead)
// - Better Lyrics' styles for another extension, ThemeSong, which is not installed here
// The theme's rule of this kind is replaced in loader.mjs.
contextBridge.executeInMainWorld({
  func: () => {
    const slowRule = /ytmusic-app:has\([^{}]*\{[^{}]*\}/g;
    const { set } = Object.getOwnPropertyDescriptor(CharacterData.prototype, 'data');
    const guardTitleBar = (text) => {
      let full = text.data;
      const write = () => set.call(text, full.replace(slowRule, ''));
      // The plugin reads the text back to see what it has added, so it gets the full version.
      Object.defineProperty(text, 'data', { get: () => full, set: (value) => { full = value; write(); } });
      write();
    };
    let titleBarDone = false;
    new MutationObserver(() => {
      const text = !titleBarDone && document.getElementById('_goober')?.firstChild; // the plugin's styles
      if (text) {
        titleBarDone = true;
        guardTitleBar(text);
      }
      for (const link of document.querySelectorAll('link[id^="blyrics-style"][href*="themesong"]')) {
        if (link.media !== 'not all') link.media = 'not all'; // it still loads, but never applies
      }
    }).observe(document, { childList: true, subtree: true });
  },
});

// 2. Faster pages. YouTube Music asks for a playlist again at every visit and then builds 100 rows of
// 200 elements at once. This remembers playlists and Home for a few minutes, or until something is
// liked or edited, and hands a playlist out in small parts through the page's own "load more when
// near" mechanism, so a row is built when you scroll towards it.
contextBridge.executeInMainWorld({
  func: () => {
    const FIRST_ROWS = 14; // a little more than fits on the screen
    const NEXT_ROWS = 10;
    const KEEP_MS = 5 * 60 * 1000;
    const realFetch = window.fetch;
    const pages = new Map(); // page -> { time, page: promise of { text } or { response } }
    const lists = new Map(); // our continuation token -> the songs still to hand out

    const json = (text, url) => {
      const response = new Response(text, { headers: { 'content-type': 'application/json; charset=UTF-8' } });
      return Object.defineProperty(response, 'url', { value: url });
    };
    const readBody = (request) => {
      const { body } = request.clone();
      const unzip = request.headers.get('content-encoding') === 'gzip';
      return new Response(unzip ? body.pipeThrough(new DecompressionStream('gzip')) : body).json();
    };
    const findShelf = (node) => {
      if (!node || typeof node !== 'object') return undefined;
      if (node.musicPlaylistShelfRenderer) return node.musicPlaylistShelfRenderer;
      for (const child of Object.values(node)) {
        const found = findShelf(child);
        if (found) return found;
      }
      return undefined;
    };
    // Takes the next songs off the list, and ends with the page's own "load more when near" item.
    const take = (songs, count, target) => {
      const rows = songs.slice(0, count);
      const left = songs.slice(count);
      if (left.length === 1 && left[0].continuationItemRenderer) rows.push(left[0]);
      else if (left.length) {
        const token = `pear-${crypto.randomUUID()}`;
        lists.set(token, { songs: left, target });
        if (lists.size > 200) lists.delete(lists.keys().next().value);
        rows.push({ continuationItemRenderer: {
          trigger: 'CONTINUATION_TRIGGER_ON_ITEM_PRESCAN_VISIBLE',
          continuationEndpoint: { continuationCommand: { token, request: 'CONTINUATION_REQUEST_TYPE_BROWSE' } },
        } });
      }
      return rows;
    };
    const prepare = (text) => {
      try {
        const data = JSON.parse(text);
        const shelf = findShelf(data.contents);
        if (!(shelf?.contents?.length > FIRST_ROWS + NEXT_ROWS)) return { text };
        const target = shelf.targetId ?? shelf.playlistId;
        return { data, shelf, songs: shelf.contents, target };
      } catch { return { text }; }
    };
    const load = async (request) => {
      const response = await realFetch(request);
      return response.ok ? prepare(await response.text()) : { response };
    };
    // The page's own next 100 songs, in small parts too.
    const loadMore = async (request) => {
      const response = await realFetch(request);
      if (!response.ok) return response;
      const text = await response.text();
      try {
        const data = JSON.parse(text);
        for (const { appendContinuationItemsAction: more } of data.onResponseReceivedActions ?? []) {
          if (more?.continuationItems?.[0]?.musicResponsiveListItemRenderer?.playlistItemData) {
            more.continuationItems = take(more.continuationItems, NEXT_ROWS, more.targetId);
          }
        }
        return json(JSON.stringify(data), request.url);
      } catch { return json(text, request.url); }
    };
    const remembered = (key) => {
      const entry = pages.get(key);
      return entry && Date.now() - entry.time < KEEP_MS ? entry.page : undefined;
    };
    const remember = (key, page) => {
      pages.set(key, { time: Date.now(), page });
      const forget = () => { if (pages.get(key)?.page === page) pages.delete(key); };
      page.then(({ response }) => { if (response) forget(); }, forget);
      return page;
    };
    // Both for hotkeys.js, whose requests go through the page's own function, not through window.fetch.
    window.pearForgetPages = () => pages.clear();
    window.pearPreload = (browseId, ask) => {
      const key = `${browseId} `;
      if (!remembered(key)) remember(key, ask().then((data) => prepare(JSON.stringify(data))));
    };
    const browse = async (request) => {
      let body;
      try { body = await readBody(request); } catch { return realFetch(request); }
      const list = lists.get(body.continuation);
      if (list) {
        await new Promise((resolve) => setTimeout(resolve, 30)); // let the rows before these appear first
        return json(JSON.stringify({ responseContext: {}, onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: take(list.songs, NEXT_ROWS, list.target), targetId: list.target } }] }), request.url);
      }
      if (body.continuation) return loadMore(request);
      if (!/^VL|^FEmusic_home$/.test(body.browseId) || /[?&](ctoken|continuation)=/.test(request.url)) return realFetch(request);
      const key = `${body.browseId} ${body.params ?? ''}`;
      // A failed preload must not fail the click.
      const page = await remembered(key)?.catch(() => undefined) ?? await remember(key, load(request));
      if (page.response) return page.response.clone();
      if (page.text) return json(page.text, request.url);
      for (const wait of [250, 600, 1200]) setTimeout(() => window.pearLoadAhead?.(), wait);
      page.shelf.contents = take(page.songs, FIRST_ROWS, page.target);
      return json(JSON.stringify(page.data), request.url);
    };
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input?.url ?? String(input);
      if (/\/youtubei\/v1\/(browse\/edit_playlist|like\/|playlist\/|feedback)/.test(url)) pages.clear();
      if (/\/youtubei\/v1\/browse(\?|$)/.test(url)) return browse(new Request(input, init));
      return realFetch.apply(this, arguments);
    };
  },
});

// 3. Casting: the bridge between cast-page.js in the page and cast.mjs in the app.
if (location.hostname === 'music.youtube.com') {
  let appId = '';
  const ask = (action, handle, request) => ipcRenderer.invoke('pear-cast', action, { handle, ...request });
  const unsupported = () => Promise.reject(new Error('Not supported')); // YouTube Music does not use these
  contextBridge.exposeInMainWorld('pearCast', {
    initialize: async (options) => { appId = options.appId; },
    requestSession: () => ask('connect', undefined, { appId }),
    sendMessage: (handle, namespace, data) => ask('send', handle, { namespace, data }),
    setVolume: (handle, level) => ask('volume', handle, { level }),
    setMuted: (handle, muted) => ask('mute', handle, { muted }),
    stop: (handle) => ask('stop', handle),
    leave: (handle) => ask('leave', handle),
    confirmStop: (handle) => ask('confirmStop', handle),
    loadMedia: unsupported,
    queueLoad: unsupported,
    onEvent: (listener) => { ipcRenderer.on('pear-cast-event', (_event, event) => listener(event)); },
  });
  webFrame.executeJavaScriptInIsolatedWorld(0, [{ code: readFileSync(path.join(__dirname, 'cast-page.js'), 'utf8') }]);
}
