// cache.js: short-term memory. Chrome stops an idle service worker after about
// half a minute, so anything worth remembering goes to chrome.storage.session,
// which stays in memory and is emptied when the browser closes.

function makeCache(area, name, ttlMs, max = 300) {
  const prefix = 'cache:' + name + ':';
  return {
    async get(key) {
      if (!key) return null;
      const k = prefix + key;
      const hit = (await area.get(k))[k];
      return hit && Date.now() - hit.at < ttlMs ? hit.value : null;
    },
    async set(key, value) {
      if (!key) return;
      await area.set({ [prefix + key]: { value, at: Date.now() } });
      const all = Object.entries(await area.get(null)).filter(([k]) => k.startsWith(prefix));
      if (all.length <= max) return;
      all.sort((a, b) => a[1].at - b[1].at);
      await area.remove(all.slice(0, all.length - max).map(([k]) => k));
    },
  };
}

// The same interface without a browser, for the sample page and the tests.
function memoryArea() {
  const data = {};
  return {
    async get(k) { return k === null ? { ...data } : { [k]: data[k] }; },
    async set(o) { Object.assign(data, o); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
    async clear() { for (const k of Object.keys(data)) delete data[k]; },
  };
}

export { makeCache, memoryArea };
