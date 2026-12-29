import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { isRecord, type JsonRecord, parseRecord, recordAt, textAt } from "./json.ts";
import { ClaudeProblem } from "./problem.ts";

export type ClaudeSessionOptions = {
	readonly command: string;
	readonly args: readonly string[];
	readonly cwd: string;
	readonly env: Record<string, string>;
	/** Answers a question Claude Code asks its host: a hook's callback or a permission. */
	readonly answer: (request: JsonRecord) => JsonRecord;
	/** Every other message, in order. */
	readonly onMessage: (message: JsonRecord) => void;
};

const REQUEST_MS = 30_000;
const EXIT_MS = 2_000;
const STDERR_KEPT = 2_000;

/** One `claude -p` process spoken to over its stream-json control protocol, as the Claude Agent SDK does. */
export class ClaudeSession {
	/** Resolves once the process ended, with the last thing it wrote to its error output. */
	readonly ended: Promise<string>;
	readonly #child: ChildProcessWithoutNullStreams;
	readonly #waiting = new Map<string, (response: JsonRecord) => void>();
	#requests = 0;

	constructor({ command, args, cwd, env, answer, onMessage }: ClaudeSessionOptions) {
		const child = spawn(command, args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
		this.#child = child;
		let stderr = "";
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			stderr = (stderr + chunk).slice(-STDERR_KEPT);
		});
		child.stdin.on("error", () => {});
		this.ended = new Promise((resolve) => {
			child.once("error", (error) => resolve(error.message));
			child.once("close", () => resolve(stderr.trim()));
		});
		createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY }).on("line", (line) => {
			const message = parseRecord(line);
			if (message === undefined) return;
			if (message.type === "control_response") this.#settle(recordAt(message, "response"));
			else if (message.type === "control_request") {
				const response = answer(recordAt(message, "request"));
				this.#write({
					type: "control_response",
					response: { subtype: "success", request_id: message.request_id, response },
				});
			} else onMessage(message);
		});
	}

	/** Asks Claude Code itself for something (`initialize`, `mcp_status`): no model runs. */
	async request(request: JsonRecord): Promise<JsonRecord> {
		const id = `pi-${++this.#requests}`;
		const answered = Promise.withResolvers<JsonRecord>();
		this.#waiting.set(id, answered.resolve);
		const timer = setTimeout(
			() => answered.reject(new ClaudeProblem("timeout", "Claude Code did not answer in time.")),
			REQUEST_MS,
		);
		this.#write({ type: "control_request", request_id: id, request });
		try {
			const response = await Promise.race([
				answered.promise,
				this.ended.then((stderr): never => {
					throw stoppedProblem(stderr);
				}),
			]);
			if (response.subtype !== "success")
				throw new ClaudeProblem("failed", textAt(response, "error") ?? "Claude Code refused a request.");
			return recordAt(response, "response");
		} finally {
			clearTimeout(timer);
			this.#waiting.delete(id);
		}
	}

	/** Starts a turn. */
	send(text: string): void {
		this.#write({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null });
	}

	/** Ends the process: asked first, killed when it does not. */
	async close(): Promise<void> {
		this.#child.stdin.end();
		this.#child.kill("SIGTERM");
		const timer = setTimeout(() => this.#child.kill("SIGKILL"), EXIT_MS);
		await this.ended;
		clearTimeout(timer);
	}

	#settle(response: JsonRecord): void {
		const id = response.request_id;
		if (typeof id === "string") this.#waiting.get(id)?.(response);
	}

	#write(message: JsonRecord): void {
		if (this.#child.stdin.writable) this.#child.stdin.write(`${JSON.stringify(message)}\n`);
	}
}

export function stoppedProblem(stderr: string): ClaudeProblem {
	return new ClaudeProblem("stopped", `Claude Code stopped unexpectedly${stderr === "" ? "." : `: ${stderr}`}`);
}

/** The text of a tool result's content, which is a text or a list of blocks. */
export function contentText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.map((block) => (isRecord(block) ? (textAt(block, "text") ?? "") : "")).join("\n");
}
