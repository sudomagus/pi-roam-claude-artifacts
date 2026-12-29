import { defineFacet } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { ARTIFACT_SWITCHES, ArtifactApproval, ArtifactToolsKind } from "./contract.ts";
import { claudeArtifactsPlugin } from "./plugin.ts";

const Switches = claudeArtifactsPlugin.thingValue(ArtifactToolsKind, "switches", switchesValue(ARTIFACT_SWITCHES));

export default defineFacet((host, self) => {
	serveRequestTypes(self, [ArtifactApproval]);
	serveToolSwitches(host, ArtifactToolsKind, ARTIFACT_SWITCHES, Switches);
});
