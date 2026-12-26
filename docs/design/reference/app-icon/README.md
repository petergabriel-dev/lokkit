# Handoff: Lokkit's app icon

Gives the packaged Lokkit app the Keystone icon in place of Electron's default. Peter approved the logo and its blue colours on 2026-12-26.
Written against `main` at `2fabb0c`. The repo itself was not touched.

- **`check-icon.sh`:** draws and compiles the icon on a Mac. It passed on Peter's. Run it again after any change to the icon.
- **`icon.patch`:** the whole change: the icon files, `scripts/package.ts` and its tests. It doesn't include the docs (section 4).
- **`assets/`:** the same icon files, to look at.
- **`svg/`:** the logo as SVG, with and without its background, in light and dark. The app doesn't use these yet.
- **`images/layers-flat.png`:** the icon's layers drawn flat. macOS adds its own glass effects, so the real icon will look a little different.
- **Canvas:** <https://claude.ai/artifact/KKsnxbQRxsijnLvWbwV1b9#page-logo> (private to Peter).

## 1. What is tested, and what isn't

| Check | Result |
|---|---|
| The patch applies to the packaging files from `2fabb0c`, and `test/package.test.ts` passes (5 of 5) | Passed, on Linux |
| Packaging a stand-in app with `@electron/packager` 20.3.1 puts the `.icns` in it | Passed, on Linux |
| `check-icon.sh`: Icon Composer draws all six macOS looks, and Xcode compiles `Lokkit.icon` | Passed on 2026-12-26 on Peter's Mac (macOS 26.6.2, Xcode 26.4) |
| **The full `npm run package`, and the icon in the Dock** | **Not tested** |

## 2. Steps

1. Optional: `bash check-icon.sh` in this folder, from Terminal.app. It writes only to a new temp folder, must end with `PASS`, and opens a folder with six pictures. A warning that `AccentColor` is not present is harmless.
2. In the repo: `git apply --check <this folder>/icon.patch`, then `git apply <this folder>/icon.patch`.
3. Run `npm test` and `npm run typecheck`.
4. From Terminal.app: `npm run package`.
5. Check the app, from the repo:
   - `ls dist/Lokkit-darwin-arm64/Lokkit.app/Contents/Resources/Assets.car` finds the file;
   - `plutil -extract CFBundleIconName raw dist/Lokkit-darwin-arm64/Lokkit.app/Contents/Info.plist` prints `Icon`;
   - `codesign -v --deep dist/Lokkit-darwin-arm64/Lokkit.app` prints nothing, as before.
6. Quit any other Lokkit, open the new app, and look at the Dock in light and in dark (System Settings → Appearance).

If the Dock still shows the old icon, macOS has probably cached it. Move the app to another folder, or restart the Mac, before looking for a bug.

**If step 4 fails on `Lokkit.icon`,** such as on a Mac without Xcode: remove `"assets/icon/Lokkit.icon"` from `ICONS` in `scripts/package.ts`, and change the new test to match. The app then ships the light icon only, from the `.icns`, and packaging no longer needs Xcode.

## 3. The change

- **Two icon files, both needed.** `Lokkit.icon` holds the light and dark versions and is used by macOS 26 and newer. `Lokkit-legacy.icns` is the light icon for older versions; the app's minimum is macOS 13.
- **`packagerOptions` gets `icon`,** from the new `ICONS` list. Packager compiles the `.icon` into `Assets.car` and sets `CFBundleIconName`. The fuse step then signs the app again, as it does today.
- **New requirement:** `npm run package` now needs macOS 26 and Xcode 26 or newer, selected with `xcode-select`. Without them packager stops with an error. Peter's Mac has both.
- **Trap, file names:** packager also looks for a file with the same name and the other extension. If the two were both called `Lokkit`, leaving the `.icon` out of the list would not turn it off.
- **Trap, the icon's format:** Xcode 26.4 rejects `"color-space-for-untagged-svg-colors": "srgb"` in `icon.json`, although a community-made schema allows it. Don't add it.
- **Not shipped as loose files:** `ignorePath` already drops `assets/`. The test now covers it.
- **`npm start` keeps Electron's icon.** Only the packaged app changes, which also helps tell the two apart.

### Colours

| | Light | Dark | One colour (clear and tinted) |
|---|---|---|---|
| Keystone | `#1558c9` | `#9fd1ff` | white |
| Arch | `#0e1621` | `#f2f5f8` | 80% grey |
| Background | `#d3dbe5` to `#f7f9fb` | `#1a2333` to `#0d1015` | set by macOS |

These are Clear Glass tokens. Two details are mine, not yet confirmed by Peter:

- **The background** is a plain gradient from top to bottom. The approved SVGs fade from corner to corner, and the dark one also has a very faint warm glow in the bottom right. Xcode 26.4 ignored a diagonal direction in the file.
- **The one-colour greys** keep the keystone the brightest part, because it stands for Peter's approval. At 60% the legs were too dim in the dark tinted look (about 1.5:1 against the background, now 1.8:1). The cost is that the keystone stands out less from the legs in the clear and tinted looks (1.2 to 1.45:1), where its shape and the gaps set it apart. Small sizes of those looks were not checked.

To adjust the glass, open `Lokkit.icon` in Icon Composer (Xcode → Open Developer Tool). Shadow is at 30% and translucency is off, so the blue stays true.

## 4. Docs to update

- `docs/engineering/decisions/ADR-0020-…md`: it says "there's no dmg, icon or version bump". Add a dated amendment: the app now has an icon, and packaging needs macOS 26 and Xcode 26.
- `docs/engineering/dev-workflow.md`, "Packaging (M6)": the new requirement, and the first two checks from step 5.
- `docs/engineering/architecture.md`, item 4 "Packaging": mention the icon.
- `docs/engineering/conventions.md`: add `assets/icon/` to the list of folders.
- `README.md`, "Build the two files yourself": the new requirement.

Then run `lokkit docs check`.

## 5. Left out

- **The logo inside the app's window.** The approved screens don't have it. `svg/lokkit-mark-*.svg` is ready if Peter wants it, but colours must come from `tokens.css`.
- **A trademark check.** Do one before Lokkit is published. US application 99028486 (KEYSTONE) covers software and draws a keystone arch as its O.

## Sources

- Packager's icon option: `node_modules/@electron/packager/dist/types.d.ts` and `icon-composer.js` (20.3.1).
- [Apple: Creating your app icon using Icon Composer](https://developer.apple.com/documentation/xcode/creating-your-app-icon-using-icon-composer.md)
- [The `.icon` schema used for the check](https://github.com/giginet/apple-icon-composer-skill)
