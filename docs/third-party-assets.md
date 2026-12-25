# Third-party visual assets

## Bramble toolbar icon

Bramble's toolbar icon ships inside the staged Bramble extension itself
(`poc/fishkit/extensions/bramble`, fetched by `tools/get-bramble.ts`); the app reads it through
the native extension-icon hook, so the icon stays upstream's own file. It is an unchanged copy of
Bramble's official dark-toolbar icon, selected from the upstream extension repository:

- Upstream revision: `e334625e7fef95c1e1dfbe9b9e46097023bd21e6`
- Source path: `packages/platform-extension/public/icons/icon-32-dark.png`
- License: GNU General Public License, version 3 (GPL-3.0)

The upstream license text is included at [`licenses/GPL-3.0-Bramble-icon.txt`](licenses/GPL-3.0-Bramble-icon.txt). The icon is used as a toolbar image; the Bramble extension's behavior and shortcut remain unchanged.

## New Tab fallback photos

`poc/fishkit/resources/forest-lake.webp` and `tranquil-mountain-lake.webp` are WebP copies of CC0 1.0 files from Wikimedia Commons ([Landscape-nature-forest-lake](<https://commons.wikimedia.org/wiki/File:Landscape-nature-forest-lake_(24300004076).jpg>), Pixel.la Free Stock Photos; [Tranquil mountain lake](<https://commons.wikimedia.org/wiki/File:Tranquil_mountain_lake_(Unsplash).jpg>), Andrew Spencer). `lab.sh` copies them into the app bundle as New Tab fallback photos. CC0 needs no attribution; the New Tab shows credits anyway. Photos fetched at runtime are limited to CC0 or attribution-only CC BY files and credited on screen.

## App icon

`poc/fishkit/resources/icons/Surffish.icns` (and the PNG sizes next to it) is the app icon: the
bundle's `Surffish.icns` at dist time, the README's header image at docs time.

## The archived app's assets

The Electron app carried more third-party assets — PDF signature fonts (Great Vibes, Allura, OFL
1.1), the Maple Mono testing font (OFL 1.1), minified jsQR (Apache 2.0) and the downloaded Read Aloud
voice model (Apache 2.0). They ship with the archived build on the `electron-archive` branch; the
jsQR license text stays in [`licenses/Apache-2.0-jsQR.txt`](licenses/Apache-2.0-jsQR.txt) while the
repo-side Bramble QR check still uses jsQR.
