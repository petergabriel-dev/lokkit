# DmgWindow

The Finder window that opens from `Lokkit-darwin-arm64.dmg`: Lokkit on the left, an arrow, Applications on the right. Frozen in the DMG plan (`p-636740dc1aad`), task 1 (2026-12-31). The user picked this direction, Guided, over Quiet (no words) and Keystone (the icon's arch behind the icons).

- **File path:** `assets/dmg/background.svg` (the picture's source), `assets/dmg/background.tiff` (the picture that ships), `assets/dmg/layout.py` (the layout's settings, for `dmgbuild`, used only by hand) and `assets/dmg/DS_Store` (Finder's layout file that ships; no leading dot, because `.gitignore` ignores `.DS_Store`).
- **Base component:** new.
- **Design delta:** none before → a 640×480 pt picture behind a 640×428 pt Finder window, title bar included. The picture is taller than the window, so no edge shows.
- **Props/types:** none. The picture is static and holds no version number.
- **Variants:** one.
- **States:** default only. Finder owns hover, focus, selection and dragging. There is no loading, empty, disabled or error state.

## Picture

- **Field:** the app's own ([README](../README.md#direction-clear-glass)): `--ambient-base`, with `--ambient-pool-cool` from the top left and `--ambient-pool-glow` from the bottom right.
- **Title:** "Drag Lokkit to Applications", in `--ink`, 20 pt, weight 600 (`--type-heading`), centred, baseline at y 58.
- **Arrow:** `--ink-muted`, from left to right, centred at (320, 200), about 92 pt long, with a 6 pt round stroke.
- **Help line:** "If macOS blocks the first launch: System Settings, Privacy & Security, Open Anyway.", in `--ink-muted`, 13 pt, weight 400 (`--type-body`), centred, baseline at y 352.
- **Type:** the macOS system font.
- **Colour:** the tokens' light values. An SVG file can't read `tokens.css`, so it holds the hex values of their primitives, and a test checks that each one is in `tokens.css`.

**One light picture for both appearances.** A DMG holds one background picture, and Finder can't swap it when the Mac is dark. Finder's icon labels over a picture are black, so the picture under them has to be light. A dark picture would hide them. Black labels in dark appearance are reported, not yet seen here: checklist row DM2 checks it.

## Layout

- **Icons:** 128 pt. `Lokkit.app` is centred at (160, 200) and `Applications`, a link to `/Applications`, at (480, 200).
- **Labels:** 13 pt, under the icons, drawn by Finder.
- **Window:** icon view, with no toolbar, sidebar, status bar, path bar or tab bar.
- **Motion:** none.

## Accessibility

- Finder gives both icons their names and keyboard control.
- VoiceOver can't read a picture, so everything it says is also in the repository's `README.md` as text.
- **Contrast:** at least 4.5:1 for Finder's black labels, the title and the help line on the field, and 3:1 for the arrow. On the field's darkest colour, `--ambient-pool-cool`, `--ink` is 13.01:1 and `--ink-muted` 5.27:1 ([Contrast](../README.md#contrast)). Black is darker than `--ink`, so it passes too.

## Tokens and checks

- **Tokens:** `--ambient-base`, `--ambient-pool-cool`, `--ambient-pool-glow`, `--ink`, `--ink-muted`, `--type-heading` and `--type-body`. None is added or changed.
- **Verification viewports:** the one fixed 640×428 pt window, in light and in dark, on a Retina display. They replace 375, 768 and 1280.
