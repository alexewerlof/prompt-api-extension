/**
 * The one name this app gives itself.
 *
 * `/proc/version` and `uname` both report it, so a model that reads one and runs the other gets
 * the same word. The manifest's `name` is the source of that string, but the manifest is not
 * importable from `src/core` (it is read through `chrome.runtime.getManifest`), so the spelling
 * lives here once and `manifest.test.ts` is what keeps the two honest.
 */
export const SYSTEM_NAME = 'Local Browser AI'
