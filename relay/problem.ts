export type ClaudeProblemCode =
	| "not-installed"
	| "signed-out"
	| "unavailable"
	| "usage-limit"
	| "stopped"
	| "timeout"
	| "declined"
	| "failed";

/** Why an artifact call gave no result, in words an agent can act on. */
export class ClaudeProblem extends Error {
	readonly code: ClaudeProblemCode;

	constructor(code: ClaudeProblemCode, message: string) {
		super(message);
		this.name = "ClaudeProblem";
		this.code = code;
	}
}

/** Claude Code wants a person's answer to `question` before it runs the operation. Nothing ran. */
export class ApprovalNeeded extends Error {
	readonly question: string;

	constructor(question: string) {
		super(question);
		this.name = "ApprovalNeeded";
		this.question = question;
	}
}
