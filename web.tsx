import { agentTool, defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, PublicIcon, requestForm } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { cardOf } from "./cards.tsx";
import { ARTIFACT_TOOLS } from "./catalog.ts";
import { ARTIFACT_SWITCHES, ArtifactApproval, ArtifactToolsKind } from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	requestForm(self, ArtifactApproval);
	switchesPage(self, ArtifactToolsKind, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: PublicIcon,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		switches: ARTIFACT_SWITCHES,
		labels: {
			read: { label: messages.message("switchRead"), line: messages.message("switchReadLine") },
			publish: { label: messages.message("switchPublish"), line: messages.message("switchPublishLine") },
			data: { label: messages.message("switchData"), line: messages.message("switchDataLine") },
			comments: { label: messages.message("switchComments") },
			delete: { label: messages.message("switchDelete"), line: messages.message("switchDeleteLine") },
		},
	});
	for (const { name, words } of ARTIFACT_TOOLS)
		toolCard(self, agentTool(ArtifactToolsKind.name, name.replaceAll("_", "-")), cardOf(words));
});
