import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { claudeEnvironment, findClaude } from "./claude-command.ts";
import { ClaudeSession, contentText, stoppedProblem } from "./claude-session.ts";
import { isRecord, type JsonRecord, recordAt, textAt } from "./json.ts";
import { ApprovalNeeded, ClaudeProblem } from "./problem.ts";
import { operationMessage, SYSTEM_PROMPT } from "./prompt.ts";

export type Operation = {
	readonly tool: string;
	readonly input: JsonRecord;
	/** What a person approved, when this operation needed it. */
	readonly approved?: string;
	/** Whether Claude Code may run it when it asks: never for a read, which it only asks about when it is unusual. */
	readonly allowed: boolean;
	readonly signal?: AbortSignal;
};

export type RelayStatus = {
	readonly version: string;
	readonly plan: string | undefined;
	readonly tools: readonly string[];
};

export type RelayOptions = {
	readonly env?: Readonly<Record<string, string | undefined>>;
	readonly idleMs?: number;
	readonly operationMs?: number;
	readonly connectMs?: number;
};

type Turn = {
	readonly operation: Operation;
	readonly settled: PromiseWithResolvers<readonly unknown[]>;
	readonly over: PromiseWithResolvers<void>;
	ran: boolean;
	question: string | undefined;
	refusal: string;
};

type Connection = { readonly session: ClaudeSession; readonly status: RelayStatus; operations: number };

const SERVER = "claude-artifacts";
const PREFIX = `mcp__${SERVER}__`;
const DEFAULT_MODEL = "haiku";
const IDLE_MS = 3 * 60_000;
const OPERATION_MS = 5 * 60_000;
const CONNECT_MS = 20_000;
const POLL_MS = 150;
const OPERATIONS_PER_SESSION = 40;

/**
 * Runs artifact operations in the person's own Claude Code, one after another. Claude makes each call; the host fixes
 * its input and answers its permission questions. The process starts at the first operation and ends when idle.
 */
export class ClaudeRelay {
	readonly #env: Readonly<Record<string, string | undefined>>;
	readonly #idleMs: number;
	readonly #operationMs: number;
	readonly #connectMs: number;
	#folder: Promise<string> | undefined;
	#connection: Connection | undefined;
	#turn: Turn | undefined;
	#queue: Promise<unknown> = Promise.resolve();
	#idle: NodeJS.Timeout | undefined;
	#closed = false;

	constructor({ env = process.env, idleMs, operationMs, connectMs }: RelayOptions = {}) {
		this.#env = env;
		this.#idleMs = idleMs ?? IDLE_MS;
		this.#operationMs = operationMs ?? OPERATION_MS;
		this.#connectMs = connectMs ?? CONNECT_MS;
	}

	/** The one folder Claude Code may read: files to publish are copied into it. */
	folder(): Promise<string> {
		this.#folder ??= mkdtemp(join(tmpdir(), "pi-claude-artifacts-"));
		return this.#folder;
	}

	/** The content blocks the tool answered; throws `ClaudeProblem`, or `ApprovalNeeded` when a person must decide. */
	run(operation: Operation): Promise<readonly unknown[]> {
		return this.#next(async () => {
			operation.signal?.throwIfAborted();
			const connection = await this.#connected();
			if (!connection.status.tools.includes(operation.tool))
				throw new ClaudeProblem(
					"unavailable",
					`Claude Code ${connection.status.version} offers no "${operation.tool}" for this account. ` +
						"Ask the person to update it with `claude update`.",
				);
			return this.#operate(connection, operation);
		});
	}

	status(): Promise<RelayStatus> {
		return this.#next(async () => (await this.#connected()).status);
	}

	async close(): Promise<void> {
		this.#closed = true;
		await this.#disconnect();
		const folder = await this.#folder;
		if (folder !== undefined) await rm(folder, { recursive: true, force: true });
	}

	#next<T>(work: () => Promise<T>): Promise<T> {
		const result = this.#queue.then(async () => {
			if (this.#closed) throw new ClaudeProblem("stopped", "The Claude artifacts plugin is stopping.");
			clearTimeout(this.#idle);
			try {
				return await work();
			} finally {
				if (this.#connection !== undefined) this.#disconnectWhenIdle();
			}
		});
		this.#queue = result.catch(() => {});
		return result;
	}

	#disconnectWhenIdle(): void {
		const disconnect = () => {
			this.#next(() => this.#disconnect()).catch(() => {});
		};
		this.#idle = setTimeout(disconnect, this.#idleMs).unref();
	}

	async #connected(): Promise<Connection> {
		if (this.#connection !== undefined && this.#connection.operations >= OPERATIONS_PER_SESSION)
			await this.#disconnect();
		this.#connection ??= await this.#connect();
		return this.#connection;
	}

	async #connect(): Promise<Connection> {
		const command = await findClaude(this.#env);
		const session = new ClaudeSession({
			command,
			args: sessionArguments(this.#env.CLAUDE_ARTIFACTS_MODEL || DEFAULT_MODEL),
			cwd: await this.folder(),
			env: claudeEnvironment(this.#env),
			answer: (request) => this.#answer(request),
			onMessage: (message) => this.#receive(message),
		});
		try {
			const started = await session.request({
				subtype: "initialize",
				hooks: {
					PreToolUse: [{ hookCallbackIds: ["before"] }],
					PostToolUse: [{ hookCallbackIds: ["after"] }],
					PostToolUseFailure: [{ hookCallbackIds: ["failed"] }],
				},
			});
			const account = recordAt(started, "account");
			if (account.tokenSource === "none")
				throw new ClaudeProblem(
					"signed-out",
					"Claude Code is not signed in on the machine that runs Pi. Ask the person to run `claude` there and sign " +
						"in to their claude.ai account with /login.",
				);
			const version = textAt(started, "claude_code_version") ?? "(unknown version)";
			const tools = await this.#artifactTools(session, version);
			const connection = {
				session,
				status: { version, plan: textAt(account, "subscriptionType"), tools },
				operations: 0,
			};
			void session.ended.then((stderr) => {
				if (this.#connection === connection) this.#connection = undefined;
				this.#turn?.settled.reject(stoppedProblem(stderr));
				this.#turn?.over.resolve();
			});
			return connection;
		} catch (error) {
			await session.close();
			throw error;
		}
	}

	async #artifactTools(session: ClaudeSession, version: string): Promise<string[]> {
		const deadline = Date.now() + this.#connectMs;
		while (Date.now() < deadline) {
			const { mcpServers } = await session.request({ subtype: "mcp_status" });
			const server = (Array.isArray(mcpServers) ? mcpServers : [])
				.filter(isRecord)
				.find(({ name }) => name === SERVER);
			if (server?.status === "connected" && Array.isArray(server.tools))
				return server.tools.filter(isRecord).flatMap((tool) => textAt(tool, "name") ?? []);
			if (server?.status === "failed") break;
			await sleep(POLL_MS);
		}
		throw new ClaudeProblem(
			"unavailable",
			`Claude Code ${version} gave no access to artifacts. They need a Pro, Max, Team or Enterprise plan, an ` +
				"organization that allows them, a recent Claude Code (`claude update`) and an environment without " +
				"CLAUDE_CODE_DISABLE_ARTIFACT or CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC.",
		);
	}

	async #operate(connection: Connection, operation: Operation): Promise<readonly unknown[]> {
		operation.signal?.throwIfAborted();
		const turn: Turn = {
			operation,
			settled: Promise.withResolvers(),
			over: Promise.withResolvers(),
			ran: false,
			question: undefined,
			refusal: "",
		};
		turn.settled.promise.catch(() => {});
		this.#turn = turn;
		connection.operations += 1;
		const abandon = (error: unknown) => {
			turn.settled.reject(error);
			turn.over.resolve();
			void this.#disconnect();
		};
		const onAbort = () => abandon(operation.signal?.reason);
		operation.signal?.addEventListener("abort", onAbort, { once: true });
		const timer = setTimeout(
			() =>
				abandon(
					new ClaudeProblem(
						"timeout",
						"Claude Code took too long. A change may still have been made: check before trying again.",
					),
				),
			this.#operationMs,
		);
		connection.session.send(operationMessage(`${PREFIX}${operation.tool}`, operation.input, operation.approved));
		try {
			await turn.over.promise;
			return await turn.settled.promise;
		} finally {
			clearTimeout(timer);
			operation.signal?.removeEventListener("abort", onAbort);
			this.#turn = undefined;
		}
	}

	async #disconnect(): Promise<void> {
		const connection = this.#connection;
		this.#connection = undefined;
		clearTimeout(this.#idle);
		await connection?.session.close();
	}

	#answer(request: JsonRecord): JsonRecord {
		if (request.subtype === "hook_callback") return this.#hook(request);
		if (request.subtype === "can_use_tool") return this.#permission(request);
		return {};
	}

	#hook(request: JsonRecord): JsonRecord {
		const turn = this.#turn;
		const event = recordAt(request, "input");
		if (request.callback_id === "before") return beforeTool(turn, event);
		if (turn !== undefined && isOperation(turn, event.tool_name)) {
			if (request.callback_id === "after") {
				const content = event.tool_response;
				turn.settled.resolve(Array.isArray(content) ? content : [{ type: "text", text: String(content ?? "") }]);
			} else turn.settled.reject(new ClaudeProblem("failed", textAt(event, "error") ?? "The call failed."));
		}
		return {
			continue: false,
			stopReason: "Pi has the result.",
			...(request.callback_id === "after"
				? { hookSpecificOutput: { hookEventName: "PostToolUse", updatedMCPToolOutput: "Done: Pi has the result." } }
				: {}),
		};
	}

	#permission(request: JsonRecord): JsonRecord {
		const turn = this.#turn;
		if (turn === undefined || !isOperation(turn, request.tool_name)) return refused("Pi did not ask for this.");
		const { allowed, approved } = turn.operation;
		if (approved !== undefined || (allowed && request.requires_user_interaction !== true))
			return { behavior: "allow", updatedInput: request.input };
		turn.question =
			textAt(request, "description") ?? textAt(request, "title") ?? `Run ${turn.operation.tool} on this artifact.`;
		return refused("The person has not approved this yet. Pi asks them.");
	}

	#receive(message: JsonRecord): void {
		const turn = this.#turn;
		if (turn === undefined) return;
		if (message.type === "assistant" || message.type === "user") {
			const { content } = recordAt(message, "message");
			for (const block of (Array.isArray(content) ? content : []).filter(isRecord)) {
				if (block.type === "text" && message.type === "assistant") turn.refusal = textAt(block, "text") ?? "";
				if (block.type === "tool_result" && block.is_error === true && turn.question === undefined)
					turn.settled.reject(new ClaudeProblem("failed", withoutTags(contentText(block.content))));
			}
		}
		if (message.type === "result") this.#finish(turn, message);
	}

	#finish(turn: Turn, result: JsonRecord): void {
		if (turn.question !== undefined) turn.settled.reject(new ApprovalNeeded(turn.question));
		const said = turn.refusal || textAt(result, "result") || "Claude Code did not run it and gave no reason.";
		turn.settled.reject(
			result.is_error === true
				? new ClaudeProblem(
						/limit/i.test(said) ? "usage-limit" : "failed",
						`Claude Code could not run this: ${said}`,
					)
				: new ClaudeProblem("declined", `Claude declined this operation: ${said}`),
		);
		turn.over.resolve();
	}
}

function sessionArguments(model: string): string[] {
	return [
		"-p",
		"--input-format",
		"stream-json",
		"--output-format",
		"stream-json",
		"--verbose",
		"--permission-prompt-tool",
		"stdio",
		"--setting-sources",
		"",
		"--strict-mcp-config",
		"--no-session-persistence",
		"--tools",
		"Artifact,Read",
		"--model",
		model,
		"--system-prompt",
		SYSTEM_PROMPT,
	];
}

function beforeTool(turn: Turn | undefined, event: JsonRecord): JsonRecord {
	const hookEventName = "PreToolUse";
	if (turn === undefined || turn.ran || !isOperation(turn, event.tool_name))
		return {
			hookSpecificOutput: {
				hookEventName,
				permissionDecision: "deny",
				permissionDecisionReason: "Pi asked for one call of one tool only.",
			},
		};
	turn.ran = true;
	return { hookSpecificOutput: { hookEventName, updatedInput: turn.operation.input } };
}

function isOperation(turn: Turn, tool: unknown): boolean {
	return tool === `${PREFIX}${turn.operation.tool}`;
}

function refused(message: string): JsonRecord {
	return { behavior: "deny", message };
}

function withoutTags(text: string): string {
	return text.replace(/<\/?tool_use_error>/g, "").trim();
}
