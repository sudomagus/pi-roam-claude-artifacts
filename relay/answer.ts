import { readFile } from "node:fs/promises";
import { isRecord, type JsonRecord, parseRecord, recordAt, textAt } from "./json.ts";

export type BinaryAnswer = { readonly name: string; readonly mimeType: string; readonly bytes: Uint8Array };

export type Answer = {
	/** The answer's JSON summary: slug, version, url, rows. */
	readonly data: JsonRecord;
	/** Every other text: a document's content, instructions, notes. */
	readonly text: string;
	readonly binaries: readonly BinaryAnswer[];
};

const RESOURCE = /^\[Resource from \S+ at \S+?([^/\s\]]+)\]/;
const SAVED = /\[Resource from \S+ at \S+?([^/\s\]]+)\] Binary content \(([^),;]+)[^)]*\) saved to (\S.*)$/m;

/** Sorts a tool result's content blocks into what a program reads, what a model reads, and files. */
export async function readAnswer(content: readonly unknown[]): Promise<Answer> {
	let data: JsonRecord | undefined;
	let resource = "file";
	const texts: string[] = [];
	const binaries: BinaryAnswer[] = [];
	for (const block of content.filter(isRecord)) {
		if (block.type === "image") {
			const image = imageOf(block);
			binaries.push({ name: resource, mimeType: image.mimeType, bytes: Buffer.from(image.data, "base64") });
			continue;
		}
		const text = textAt(block, "text") ?? "";
		const saved = SAVED.exec(text);
		if (saved !== null) {
			const [, name = "file", mimeType = "application/octet-stream", path = ""] = saved;
			binaries.push({ name, mimeType, bytes: await readFile(path.trim()) });
			continue;
		}
		const named = RESOURCE.exec(text);
		if (named !== null) {
			resource = named[1] ?? resource;
			continue;
		}
		const record = data === undefined ? parseRecord(text) : undefined;
		if (record !== undefined) data = record;
		else if (text.trim() !== "") texts.push(text);
	}
	return { data: data ?? {}, text: texts.join("\n\n"), binaries };
}

function imageOf(block: JsonRecord): { readonly mimeType: string; readonly data: string } {
	const source = recordAt(block, "source");
	return {
		mimeType: textAt(source, "media_type") ?? textAt(block, "mimeType") ?? "application/octet-stream",
		data: textAt(source, "data") ?? textAt(block, "data") ?? "",
	};
}
