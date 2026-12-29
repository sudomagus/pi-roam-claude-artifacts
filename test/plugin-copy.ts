import { cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const LEFT_OUT = new Set(["node_modules", "test", ".git", ".github", "docs"]);

/** A copy of the plugin outside its repository: Pi Roam builds no plugin whose own `node_modules` holds Pi Roam. */
export async function pluginCopy(): Promise<{ readonly path: string; remove(): Promise<void> }> {
	const parent = await mkdtemp(join(tmpdir(), "claude-artifacts-plugin-"));
	const path = join(parent, "claude-artifacts");
	for (const name of await readdir(ROOT))
		if (!LEFT_OUT.has(name)) await cp(join(ROOT, name), join(path, name), { recursive: true });
	return { path, remove: () => rm(parent, { recursive: true, force: true }) };
}
