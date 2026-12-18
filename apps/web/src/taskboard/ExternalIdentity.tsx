import geminiLogo from "~/components/mcp/logos/gemini.png";
import claudeLogo from "~/components/mcp/logos/claude.png";
import chatgptLogo from "~/components/mcp/logos/chatgpt.png";
import { useGT } from "gt-react";
import type { OrchestrationV2Subagent } from "@t3tools/contracts";
type Identity = Pick<OrchestrationV2Subagent, "external" | "executedModel">;
export function externalModelLogo(task: Identity) {
  const model = (task.executedModel ?? task.external?.requestedModel ?? "").toLowerCase();
  const provider = task.external?.provider?.toLowerCase();
  if (
    /^gemini(?:$|[- .])/.test(model) ||
    (["google", "gemini"].includes(provider ?? "") && ["neon", "carbon", ""].includes(model))
  )
    return geminiLogo;
  if (/^claude(?:$|[- .])/.test(model)) return claudeLogo;
  if (/^(gpt|chatgpt)(?:$|[- .])/.test(model)) return chatgptLogo;
  return undefined;
}

export function ExternalIdentity({ task }: { task: Identity }) {
  const gt = useGT();
  const info = task.external;
  if (!info) return null;
  return (
    <span className="block break-words text-2xs text-muted-foreground">
      {info.provider ?? gt("Unknown")} · {info.tool}
      {info.requestedModel ? (
        <span className="block">
          {gt("Requested model {model}", { model: info.requestedModel })}
        </span>
      ) : null}
      <span className="block">
        {task.executedModel
          ? gt("Confirmed model {model}", { model: task.executedModel })
          : gt("Model unconfirmed")}
      </span>
    </span>
  );
}
