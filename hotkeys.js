// Runs inside the music.youtube.com page of Pear Desktop. After editing, run "Install hotkeys.cmd".
(() => {
  // From playlists.json. Alt + key adds the current song to the playlist and likes it. The sidebar
  // shows these playlists in this order, right under Liked Music.
  const PLAYLISTS = window.pearPlaylists ?? [];
  // Alt + this key opens the normal "Save to playlist" window for the current song.
  const SAVE_KEY = 'KeyP';

  if (window.pearHotkeys) return 'already loaded';
  window.pearHotkeys = true;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const waitFor = async (find, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
      const found = find();
      if (found) return found;
    }
    return null;
  };

  let toastTimer;
  const toast = (text) => {
    let box = document.getElementById('pear-hotkeys-toast');
    if (!box) {
      box = document.createElement('div');
      box.id = 'pear-hotkeys-toast';
      Object.assign(box.style, {
        position: 'fixed', left: '50%', bottom: '96px', transform: 'translateX(-50%)', zIndex: 99999,
        padding: '12px 20px', borderRadius: '8px', background: '#fff', color: '#0f0f0f',
        font: '500 14px Roboto, sans-serif', boxShadow: '0 4px 16px rgba(0, 0, 0, .5)', pointerEvents: 'none',
      });
      document.body.append(box);
    }
    box.textContent = text;
    box.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.style.display = 'none'; }, 3000);
  };

  const request = (path, body) => document.querySelector('ytmusic-app').networkManager.fetch(path, body);

  const addTo = async (playlist, videoId) => {
    const response = await request('/browse/edit_playlist', {
      playlistId: playlist.id,
      actions: [{ action: 'ACTION_ADD_VIDEO', addedVideoId: videoId, dedupeOption: 'DEDUPE_OPTION_CHECK' }],
    });
    if (response?.status === 'STATUS_SUCCEEDED') return `Added to ${playlist.name}`;
    // With the check on, YouTube Music refuses a song the playlist already has.
    if (/duplicate|already/i.test(JSON.stringify(response ?? ''))) return `Already in ${playlist.name}`;
    throw new Error(response?.status ?? 'no answer');
  };

  const like = async (videoId) => {
    const button = document.querySelector('ytmusic-player-bar ytmusic-like-button-renderer');
    if (button?.data?.target?.videoId !== videoId) {
      await request('/like/like', { target: { videoId } }); // the song changed in the meantime
      return 'liked';
    }
    if (button.getAttribute('like-status') === 'LIKE') return 'already liked';
    button.updateLikeStatus('LIKE');
    return 'liked';
  };

  let busy = false;
  const save = async (playlist) => {
    if (busy) return;
    const videoId = document.querySelector('#movie_player')?.getVideoData?.().video_id;
    if (!videoId) return toast('No song is playing');
    busy = true;
    const [added, liked] = await Promise.allSettled([addTo(playlist, videoId), like(videoId)]);
    busy = false;
    for (const { reason } of [added, liked]) if (reason) console.warn('[pear-hotkeys]', reason);
    toast([
      added.status === 'fulfilled' ? added.value : `Could not add to ${playlist.name} (${added.reason?.message ?? added.reason})`,
      liked.status === 'fulfilled' ? liked.value : 'could not like it',
    ].join(', '));
  };

  const openSaveWindow = async () => {
    document.querySelector('ytmusic-player-bar ytmusic-menu-renderer button')?.click();
    const item = await waitFor(() => [...document.querySelectorAll('ytmusic-menu-popup-renderer ytmusic-menu-navigation-item-renderer')]
      .find((entry) => entry.data?.navigationEndpoint?.addToPlaylistEndpoint && entry.offsetParent), 2000);
    if (item) (item.querySelector('a') ?? item).click();
    else toast('Could not open "Save to playlist"');
  };

  window.addEventListener('keydown', (event) => {
    if (!event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
    const playlist = PLAYLISTS.find(({ key }) => key === event.code);
    if (!playlist && event.code !== SAVE_KEY) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (playlist) save(playlist);
    else openSaveWindow();
  }, true);

  // The In-App Menu plugin resets the page's dark scrollbars, which leaves wide white ones in the song
  // menus. Hide them; the mouse wheel still scrolls.
  const menuStyle = new CSSStyleSheet();
  menuStyle.replaceSync(`
    tp-yt-iron-dropdown:has(ytmusic-menu-popup-renderer),
    tp-yt-iron-dropdown:has(ytmusic-menu-popup-renderer) * { scrollbar-width: none !important; }
  `);
  document.adoptedStyleSheets.push(menuStyle);

  // Hides the In-App Menu title bar in full screen, in place of the slow rule preload.cjs removes.
  const barStyle = new CSSStyleSheet();
  barStyle.replaceSync(`
    nav[data-ytmd-main-panel][pear-fullscreen]:not([data-show='true']) { transform: translateY(calc(-1 * var(--menu-bar-height, 32px))); }
  `);
  document.adoptedStyleSheets.push(barStyle);
  waitFor(() => document.querySelector('ytmusic-player'), 30000).then((player) => {
    if (!player) return;
    const updateBar = () => document.querySelector('nav[data-ytmd-main-panel]')
      ?.toggleAttribute('pear-fullscreen', player.getAttribute('player-ui-state') === 'FULLSCREEN');
    new MutationObserver(updateBar).observe(player, { attributes: true, attributeFilter: ['player-ui-state'] });
    updateBar();
  });

  waitFor(() => document.querySelector('ytmusic-search-box'), 30000).then((box) => {
    if (!box) return;
    new MutationObserver(() => {
      document.querySelector('ytmusic-app-layout')?.toggleAttribute('pear-search-open', box.hasAttribute('opened'));
    }).observe(box, { attributes: true, attributeFilter: ['opened'] });
  });

  // Themes can show the current cover with var(--song-cover); Pear Desktop has nothing for that.
  let cover = '';
  const updateCover = () => {
    const small = document.querySelector('ytmusic-player-bar .thumbnail-image-wrapper img')?.src;
    if (!small?.startsWith('https://')) return;
    const url = small.replace(/=w\d+-h\d+/, '=w544-h544');
    if (url === cover) return;
    cover = url;
    const image = new Image();
    image.onload = () => {
      if (url === cover) document.documentElement.style.setProperty('--song-cover', `url("${url}")`);
    };
    image.src = url;
  };
  waitFor(() => document.querySelector('ytmusic-player-bar'), 30000).then((bar) => {
    if (!bar) return;
    new MutationObserver(updateCover).observe(bar, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
    updateCover();
  });

  // Playlist covers in the sidebar, read from the library's playlist page. A focused row uses the same
  // ::before as a faint layer over the whole row, hence the !important ones.
  const coverStyle = new CSSStyleSheet();
  coverStyle.replaceSync(`
    #guide-renderer ytmusic-guide-entry-renderer[pear-cover] tp-yt-paper-item#item::before {
      content: '';
      flex: none;
      position: static !important;
      opacity: 1 !important;
      border: 0 !important;
      width: 40px;
      height: 40px;
      margin-right: 12px;
      border-radius: 6px;
      background: #ffffff1a var(--pear-cover, none) center / cover;
    }
    #guide-renderer ytmusic-guide-entry-renderer[pear-cover] tp-yt-paper-item#item { padding-left: 10px; }
    #guide-renderer ytmusic-guide-entry-renderer[pear-cover] tp-yt-paper-item#item:focus-visible { outline: 2px solid #fff; outline-offset: -2px; }
    #guide-renderer ytmusic-guide-entry-renderer[pear-cover] .title-column { flex: 1 1 0; width: 0; min-width: 0; }
    #guide-renderer ytmusic-guide-entry-renderer[pear-cover] .title-column * { max-width: 100%; }
  `);
  document.adoptedStyleSheets.push(coverStyle);

  const findAll = (node, key, found = []) => {
    if (node && typeof node === 'object') {
      if (key in node) found.push(node[key]);
      Object.values(node).forEach((child) => findAll(child, key, found));
    }
    return found;
  };
  const covers = new Map(); // browse id -> picture, or '' when the library has none
  let coversAsked = 0;
  const loadCovers = async (missing) => {
    if (Date.now() - coversAsked < 60000) return;
    coversAsked = Date.now();
    let page = await request('/browse', { browseId: 'FEmusic_liked_playlists' });
    for (let pages = 0; page && pages < 10; pages += 1) {
      for (const item of findAll(page, 'musicTwoRowItemRenderer')) {
        const id = item.navigationEndpoint?.browseEndpoint?.browseId;
        const picture = findAll(item.thumbnailRenderer, 'thumbnails')[0]?.[0]?.url;
        if (id && picture) covers.set(id, picture);
      }
      const next = encodeURIComponent(findAll(page, 'nextContinuationData')[0]?.continuation ?? '');
      page = next && await request(`/browse?ctoken=${next}&continuation=${next}&type=next`, {});
    }
    for (const id of missing) if (!covers.has(id)) covers.set(id, '');
    sortSidebar();
  };

  const sidebarOrder = ['VLLM', ...PLAYLISTS.map(({ id }) => `VL${id}`)];
  const sortSidebar = () => {
    let placed = 0;
    const missing = [];
    for (const entry of document.querySelectorAll('#guide-renderer ytmusic-guide-entry-renderer')) {
      const id = entry.data?.navigationEndpoint?.browseEndpoint?.browseId;
      const isPlaylist = !!id?.startsWith('VL');
      entry.toggleAttribute('pear-cover', isPlaylist);
      if (isPlaylist && !covers.has(id)) missing.push(id);
      if (covers.get(id)) entry.style.setProperty('--pear-cover', `url("${covers.get(id)}")`);
      else entry.style.removeProperty('--pear-cover');

      const place = sidebarOrder.indexOf(id);
      entry.style.order = place < 0 ? '' : String(place - sidebarOrder.length);
      if (place < 0) continue;
      placed += 1;
      Object.assign(entry.parentElement.style, { display: 'flex', flexDirection: 'column' });
    }
    if (missing.length) loadCovers(missing).catch((error) => console.warn('[pear-hotkeys] covers', error));
    return placed;
  };

  return (async () => {
    const guide = await waitFor(() => document.querySelector('#guide-renderer'), 30000);
    if (!guide) return 'keys ready, sidebar not found';
    // The page reuses its rows when the list changes, so the order is set again each time.
    let timer;
    new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(sortSidebar, 100);
    }).observe(guide, { childList: true, subtree: true, characterData: true });
    const placed = await waitFor(() => sortSidebar() === sidebarOrder.length && sidebarOrder.length, 15000);
    return `keys ready, sidebar ${placed ?? sortSidebar()}/${sidebarOrder.length} placed`;
  })();
})();
