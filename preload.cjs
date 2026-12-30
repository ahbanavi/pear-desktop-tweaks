// Runs before the page. A style rule that starts with a whole-page element and :has(...) makes the
// browser restyle the entire app at every change: over 2 s per opened playlist instead of 0.04 s.
// An element stays slow once such a rule has touched it, so these must never load:
// - the In-App Menu plugin's rule that hides its title bar in full screen (hotkeys.js does it instead)
// - Better Lyrics' styles for another extension, ThemeSong, which is not installed here
// The theme's rule of this kind is replaced in loader.mjs.
const { contextBridge } = require('electron');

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
