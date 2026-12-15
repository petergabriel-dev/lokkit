// O3/O7 harness: loads the built page in a hidden sandboxed window, clicks the card's button, prints a report.
const { app, BrowserWindow, session } = require("electron");
const path = require("node:path");
app.whenReady().then(async () => {
	const requests = [];
	session.defaultSession.webRequest.onBeforeRequest((details, cb) => { requests.push(details.url); cb({}); });
	const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
	const console_ = [];
	win.webContents.on("console-message", (_e, level, message) => console_.push(`${level}: ${message}`));
	await win.loadFile(path.join(__dirname, "dist", "index.html"));
	await new Promise((r) => setTimeout(r, 1500));
	const page = await win.webContents.executeJavaScript(`(() => {
		const before = { buttons: document.querySelectorAll("button").length, html: document.getElementById("root").innerHTML };
		document.querySelector("button")?.click();
		return new Promise((r) => setTimeout(() => r({
			...before,
			report: window.__report,
			styleAttrs: [...document.querySelectorAll("[style]")].map((e) => e.tagName + ":" + e.getAttribute("style")),
			styleTags: document.querySelectorAll("style").length,
			scripts: [...document.scripts].map((s) => s.src.replace(/^.*\\/dist\\//, "dist/")),
		}), 300));
	})()`);
	console.log(JSON.stringify({ page, requests: requests.map((u) => u.replace(/^file:\/\/.*\/dist\//, "file:dist/")), console: console_ }, null, 2));
	app.quit();
});
