import { isRecord, type JsonRecord } from "./json.ts";

export const SYSTEM_PROMPT =
	"You connect Pi, a workspace where a person works with an agent, to that person's claude.ai artifacts. The person " +
	"signed in to Claude Code on this machine, and Pi's agent asks for one artifact operation per message on their " +
	"behalf. Each message names one tool and its input as JSON. Long texts and lists in it are shortened with an " +
	"ellipsis; Pi restores them before the tool runs. Call that tool once with that input and nothing else. When an " +
	"operation cannot be undone or reaches other people, the message says that the person approved it in Pi; without " +
	"that line, do not run it. If you do not run an operation, say why in one sentence.";

const TEXT_SHOWN = 160;
const ITEMS_SHOWN = 3;

/** The message that asks for one operation, with what the person approved when they were asked. */
export function operationMessage(tool: string, input: JsonRecord, approved: string | undefined): string {
	const lines = [`Tool: ${tool}`, `Input: ${JSON.stringify(shortened(input))}`];
	if (approved !== undefined) lines.push(`The person approved this in Pi: ${approved}`);
	return lines.join("\n");
}

function shortened(value: unknown): unknown {
	if (typeof value === "string") return value.length > TEXT_SHOWN ? `${value.slice(0, TEXT_SHOWN)}…` : value;
	if (Array.isArray(value)) return value.slice(0, ITEMS_SHOWN).map(shortened);
	if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, shortened(each)]));
	return value;
}
