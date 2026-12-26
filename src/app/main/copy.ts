// The commands Lokkit shows to run in Terminal, by name. It shows and copies them, and never runs them. The page
// shows this same text and asks for a copy by name (`copy:command`), so it can't put other text on the clipboard.
// It imports nothing: the page loads this file too.
//
// Install sources: Claude Code, https://code.claude.com/docs/en/setup.md (read 2026-12-26); Codex,
// https://github.com/openai/codex (README, copy from 2026-11-08).
export const COMMANDS = {
	"claude-install": "curl -fsSL https://claude.ai/install.sh | bash",
	"codex-install": "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
	// As auth.ts's loginCommand says them; copy.test.ts keeps them the same.
	"claude-login": "claude auth login",
	"codex-login": "codex login",
	"claude-version": "claude --version",
	"codex-version": "codex --version",
	"git-init": "git init",
	"git-identity": 'git config --global user.name "Your Name"\ngit config --global user.email "you@example.com"',
	"git-install": "xcode-select --install",
} as const;
export type CommandName = keyof typeof COMMANDS;

/** `copy:command`: the text for exactly `{ command: <name> }`, or null. */
export function parseCopy(value: unknown): string | null {
	if (typeof value !== "object" || value === null || Object.keys(value).join() !== "command") return null;
	const { command } = value as { command: unknown };
	return typeof command === "string" && Object.hasOwn(COMMANDS, command) ? COMMANDS[command as CommandName] : null;
}
