// M8c task 8 visual check: the built card page in a hidden sandboxed window, light and dark, at the
// spec's four viewports. Saves one PNG each to the folder given, and prints CSP violations, errors,
// network requests and inline styles. Run: node spike/openui/card/build.ts && CARD_OUT=<out-dir> electron spike/openui/card/main.cjs
const { app, BrowserWindow, nativeTheme, session } = require("electron");
const { writeFileSync } = require("node:fs");
const path = require("node:path");
// The output folder comes in CARD_OUT: an extra argument would reach Chromium as a URL to open.
const out = process.env.CARD_OUT;
const VIEWPORTS = [[900, 600], [1200, 800], [1280, 800], [1680, 1050]];
app.whenReady().then(async () => {
	const requests = [];
	// Logged without blocking: every request the page makes, the page's own files included.
	session.defaultSession.webRequest.onCompleted((details) => requests.push(details.url.replace(/^file:\/\/.*\/dist\//, "file:dist/")));
	session.defaultSession.webRequest.onErrorOccurred((details) => requests.push(`${details.url} (${details.error})`));
	const results = [];
	// One window for every capture, resized and reloaded each time.
	const win = new BrowserWindow({ show: false, width: 900, height: 600, useContentSize: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
	win.webContents.on("did-fail-load", (_e, code, description, url) => console.error(`load failed: ${code} ${description} ${url}`));
	win.webContents.on("will-navigate", (_e, url) => console.error(`navigates: ${url}`));
	for (const theme of ["light", "dark"]) {
		nativeTheme.themeSource = theme;
		for (const [width, height] of VIEWPORTS) {
			win.setContentSize(width, height);
			await win.loadFile(path.join(__dirname, "dist", "index.html"));
			await new Promise((r) => setTimeout(r, 800));
			const page = await win.webContents.executeJavaScript(`(() => {
				const first = [...document.querySelectorAll(".chat-proposal button")][0];
				first?.click();
				return new Promise((r) => setTimeout(() => r({
					report: window.__report,
					cards: document.querySelectorAll(".chat-proposal").length,
					buttons: [...document.querySelectorAll(".chat-proposal button")].map((b) => b.textContent + (b.disabled ? " (disabled)" : "")),
					styleAttrs: [...new Set([...document.querySelectorAll("[style]")].map((e) => e.getAttribute("style")))],
					overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
				}), 300));
			})()`);
			const image = await win.webContents.capturePage();
			const file = path.join(out, `card-${theme}-${width}x${height}.png`);
			writeFileSync(file, image.toPNG());
			results.push({ theme, viewport: `${width}x${height}`, file: path.basename(file), ...page });
		}
	}
	console.log(JSON.stringify({ results, requests: [...new Set(requests)] }, null, 1));
	app.quit();
});
