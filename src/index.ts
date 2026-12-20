import { ExtensionContext } from "@foxglove/extension";

import { initGimbalControlPanel } from "./GimbalControlPanel";

export function activate(extensionContext: ExtensionContext): void {
  extensionContext.registerPanel({ name: "Gimbal Control", initPanel: initGimbalControlPanel });
}
