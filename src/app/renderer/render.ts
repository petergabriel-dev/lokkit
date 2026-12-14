// For tests only: lets `node --test` import the renderer's .tsx files and render them to HTML, with
// no browser. A load hook turns TSX into JavaScript through rolldown, the bundler Vite already
// installs, the same transform the app's build uses. Never imported by the app.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transformSync } from "rolldown/experimental";

registerHooks({
	load(url, context, next) {
		if (!url.startsWith("file:") || !url.endsWith(".tsx")) return next(url, context);
		const path = fileURLToPath(url);
		const { code, errors } = transformSync(path, readFileSync(path, "utf8"), { jsx: { runtime: "automatic" } });
		if (errors.length) throw new Error(`${path}: ${errors.map((e) => e.message).join("; ")}`);
		return { format: "module", source: code, shortCircuit: true };
	},
});

/** A component's first render as static HTML. */
export function render<P extends object>(component: FunctionComponent<P>, props: P): string {
	return renderToStaticMarkup(createElement(component, props));
}
