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

/** A person has to answer `question` before the operation runs. Nothing ran. */
export class ApprovalNeeded extends Error {
	readonly question: string;
	/** What their answer also holds for in the same session. */
	readonly remember: string | undefined;

	constructor(question: string, remember?: string) {
		super(question);
		this.name = "ApprovalNeeded";
		this.question = question;
		this.remember = remember;
	}
}
