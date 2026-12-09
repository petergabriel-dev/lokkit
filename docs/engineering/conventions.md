## Conventions

Verified from the M1 code on 2026-12-09. The M0 spike (`spike/m0/`) came first: it's plain `.mjs` with two-space indents and isn't held to this page.

### Language and runtime

- **TypeScript, erasable syntax only** (`erasableSyntaxOnly` in `tsconfig.json`): no enums, namespaces or parameter properties. Node runs the `.ts` files directly by stripping the types. There's no build step until packaging in M6.
- **Imports:**
  - Relative imports name the `.ts` file: `import { check } from "./docs.ts"`.
  - Type-only imports are marked `type` (`verbatimModuleSyntax`).
- **Node 22.18 or newer** (`engines` in `package.json`). Node 22.17 can't run the `.ts` files; 25.8.2 can ([traps](traps.md)).
- **No runtime dependencies:** use Node's standard library. The only dev dependencies are `typescript` and `@types/node`, for `npm run typecheck`.
- **Indents:** tabs in `src/`, `test/` and `scripts/`.

### Layout

- `src/docs/format.ts`: the engineering-docs format as pure functions, with no filesystem access. It's ported from `pi-docs` and must keep its output byte-identical ([ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md)). Any change from `pi-docs`' logic is called out in the commit.
- `src/docs/docs.ts`: init, update and check on a repository. The CLI uses it, and the app's main process will ([ADR-0009](decisions/ADR-0009-engineering-docs-module-and-cli.md)).
- `src/cli/lokkit.ts`: the CLI, a thin layer over `docs.ts`.
- `scripts/`: dev-only scripts, run by hand. They aren't shipped and aren't type-checked.
- Nothing in `src/docs/` starts processes, opens network connections or runs git.

### Tests

- `node:test` with `node:assert/strict`.
- Unit tests sit next to the code as `*.test.ts`. `test/` holds the golden tests and their frozen `test/fixtures/`.
- Tests work in temp folders made with `mkdtemp` and removed in `t.after`. Restore changed permissions in `finally`, not in `t.after` ([traps](traps.md)).
- CLI tests run `process.execPath` on `src/cli/lokkit.ts`.
- Nothing in a test imports or reads Pi ([invariant 8](invariants.md)). Only `scripts/pi-docs-goldens.ts` touches `pi-docs`, by hand.

### Writing files

- **Overwrites go through a temp file in the same folder, then a rename**, so a failed write never truncates a file. `writeAtomic` in `src/docs/docs.ts` does this.
- **New files are created with the `wx` flag**, so an existing file is never overwritten.
- **Paths in results and messages are repository-relative.**

### CLI output

- **Exit codes:** 0 for no errors (warnings allowed), 1 for errors or a failed write, 2 for usage.
- **Findings** print as `error <path>: <message>` or `warning <path>: <message>`, with a fix hint where there is one.
- **Failures** print `lokkit: ` plus the path and error code, with no stack trace.
