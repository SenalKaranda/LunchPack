// Find a Capacitor native plugin by name. Returns null in a normal browser.
// capacitorExports comes from www/vendor/capacitor.js (Capacitor's standalone runtime).

const cache = new Map();

export function nativePlugin(name) {
  const cx = globalThis.capacitorExports;
  const cap = cx?.Capacitor || globalThis.Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  if (!cache.has(name)) {
    const register = cx?.registerPlugin || cap.registerPlugin;
    cache.set(name, register ? register(name) : cap.Plugins?.[name] || null);
  }
  return cache.get(name);
}
