import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, posix, win32 } from "node:path";
import { isRecord, type JsonRecord } from "./json.ts";
import { ClaudeProblem } from "./problem.ts";

/** The files of the machine the agent works on, which need not be the one Claude Code runs on. */
export type MachineFiles = {
	size(path: string): Promise<number>;
	read(path: string): Promise<Uint8Array>;
	/** Writes `path` below `folder`, with the folders it needs; answers its full path. */
	write(folder: string, path: string, bytes: Uint8Array): Promise<string>;
};

/** Where a tool's input names local files: the paths under `field` of each entry of its `files`. */
export type FileField = "path" | "file_path";

export type HandedOver = { readonly input: JsonRecord; discard(): Promise<void> };

const FILE_BYTES = 32 * 1024 * 1024;
const CALL_BYTES = 64 * 1024 * 1024;

/** Copies the files `input` names into `folder`, where Claude Code may read them, and points the input at the copies. */
export async function handOver(
	input: JsonRecord,
	field: FileField,
	files: Pick<MachineFiles, "size" | "read">,
	folder: string,
): Promise<HandedOver> {
	const entries = Array.isArray(input.files) ? input.files : [];
	const own = join(folder, randomUUID());
	const discard = () => rm(own, { recursive: true, force: true });
	let total = 0;
	try {
		const copied: unknown[] = [];
		for (const [index, entry] of entries.entries()) {
			const path = isRecord(entry) ? entry[field] : undefined;
			if (!isRecord(entry) || typeof path !== "string" || path === "")
				throw new ClaudeProblem(
					"failed",
					`files[${index}] needs \`${field}\`, the path of a file on your machine.`,
				);
			const size = await files.size(path);
			total += size;
			if (size > FILE_BYTES)
				throw new ClaudeProblem("failed", `${path} is over 32 MiB, the most one file may hold.`);
			if (total > CALL_BYTES)
				throw new ClaudeProblem("failed", "These files are over 64 MiB together: send them in several calls.");
			const target = join(own, String(index));
			await mkdir(target, { recursive: true, mode: 0o700 });
			const copy = join(target, win32.basename(posix.basename(path)));
			await writeFile(copy, await files.read(path), { mode: 0o600 });
			copied.push({ ...entry, [field]: copy });
		}
		return { input: { ...input, files: copied }, discard };
	} catch (error) {
		await discard();
		throw error;
	}
}
