import { subscribeLocale, t } from "../lib/i18n";
import { registerCommands } from "../shell/commands";
import { toast } from "../shell/toasts";
import { useProject } from "../state/project";
import { openNameGenerator } from "./NameGeneratorDialog";

const hasProject = () => useProject.getState().status.open;

async function copyName(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const box = document.createElement("textarea");
    box.value = text;
    box.style.position = "fixed";
    box.style.opacity = "0";
    document.body.append(box);
    box.select();
    if (typeof document.execCommand === "function") document.execCommand("copy");
    box.remove();
  }
}

export async function runNameGeneratorCommand(): Promise<void> {
  const pick = await openNameGenerator({ action: "copy" });
  if (!pick) return;
  await copyName(pick.full);
  toast(t("Copied “{name}”.", { name: pick.full }), "success");
}

function registerNameCommands() {
  registerCommands([
    {
      id: "names.open",
      title: t("Name generator…"),
      when: hasProject,
      keywords: "name generator character first last given surname country culture place random",
      run: runNameGeneratorCommand,
    },
  ]);
}

export function registerNames() {
  registerNameCommands();
  subscribeLocale(registerNameCommands);
}
