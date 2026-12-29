import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	Request,
	RequestInbox,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	type PagePerson,
	type TestServer,
	testModelProvider,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView } from "@earendil-works/pi-roam/v1/web";

/** A project in a folder of its own, whose sessions' agents run the script a test gives them. */
export class ScriptedProject {
	readonly folder: string;
	readonly workspace: WorkspaceId;
	/** The last session `run` made. */
	session: SessionId | undefined;
	readonly #server: TestServer;
	readonly #owner: PagePerson;

	private constructor(server: TestServer, owner: PagePerson, folder: string, workspace: WorkspaceId) {
		this.#server = server;
		this.#owner = owner;
		this.folder = folder;
		this.workspace = workspace;
	}

	static async make(server: TestServer, owner: PagePerson): Promise<ScriptedProject> {
		const folder = await mkdtemp(join(tmpdir(), "claude-artifacts-session-"));
		process.env.FAKE_CLAUDE_LOG = join(folder, "log");
		const by = { kind: "person", person: owner.person } as const;
		const workspace = await server.host.root(async (ctx: Ctx<PiRoamPrincipal>) => {
			const things = await ctx.get(Things, {});
			const pi = await things.pi({}, ctx);
			const input = { folder: ids.folder(folder) };
			return (await makeWorkspace(things, Project, { workspace: pi, name: "Reports", input, by }, ctx)).workspace;
		}, context);
		return new ScriptedProject(server, owner, folder, workspace);
	}

	async remove(): Promise<void> {
		delete process.env.FAKE_CLAUDE_LOG;
		await rm(this.folder, { recursive: true, force: true });
	}

	/** Runs `code` as a script of a new session's agent; what the agent read of its answer. */
	async run(code: string): Promise<string> {
		const provider = await testModelProvider(
			this.#server,
			{ workspace: this.workspace, by: this.#owner, script: [callAnswer("codemode", { code }), "Done."] },
			context,
		);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const by = { kind: "person", person: this.#owner.person } as const;
		const session = await this.asServer(async (ctx) => {
			const things = await ctx.get(Things, {});
			const make = { workspace: this.workspace, name: "Weekly report", input: { model }, by };
			return sessionOf((await makeWorkspace(things, SessionWorkspace, make, ctx)).workspace);
		});
		this.session = session;
		await this.asOwner(async (ctx) => {
			const send = withTicks(await mainOf(session, ctx), "send")!;
			await send.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
		});
		const view = (await this.asOwner(async (ctx) => {
			const read = withTicks(await mainOf(session, ctx), "read")!;
			return until(read.view, (now) => isAnswered(now as ConversationView | null), within("the answer", ctx));
		})) as ConversationView;
		const result = view.entries.filter(({ kind }) => kind === "pi.tool-result").at(-1)?.model?.[0];
		if (result?.role !== "toolResult") return "";
		return result.content.map((part) => (part.type === "text" ? part.text : "")).join("");
	}

	/** The request the owner is asked to answer. */
	asked() {
		return this.asOwner(async (ctx) => {
			const inbox = await ctx.get(RequestInbox, {});
			const watching = await inbox.revision.watch(ctx);
			try {
				for (;;) {
					const revision = inbox.revision.value;
					const [row] = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
					if (row !== undefined) return row.request;
					await until(inbox.revision, (now) => now !== revision, within("the approval request", ctx));
				}
			} finally {
				await watching.stop();
			}
		});
	}

	async answer(allow: boolean): Promise<void> {
		const request = await this.asked();
		await this.asOwner(async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { allow } }, ctx));
	}

	/** How often Claude was asked to call `tool`. */
	async turns(tool: string): Promise<number> {
		const log = join(this.folder, "log");
		if (!existsSync(log)) return 0;
		return (await readFile(log, "utf8")).split("\n").filter((line) => line.startsWith(`{"turn":"${tool}"`)).length;
	}

	asServer<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return this.#server.host.root(fn, context);
	}

	async asOwner<T>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
		return (await this.#server.client(this.#owner, context)).root(fn, context);
	}
}

async function mainOf(of: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace: of, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: of, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session: of, conversation: main });
}

function isAnswered(view: ConversationView | null): boolean {
	return (
		view?.entries.some(({ kind, model }) => {
			const message = kind === "pi.assistant" ? model?.[0] : undefined;
			return (
				message?.role === "assistant" &&
				message.content.some((part) => part.type === "text" && part.text === "Done.")
			);
		}) ?? false
	);
}
