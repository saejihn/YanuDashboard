import { StudioShell } from "@/components/shell/studio-shell";
import { AiConnectorsPanel } from "@/components/connectors/ai-connectors-panel";

export default function ConnectorsPage() {
  return (
    <StudioShell
      title="AI connectors"
      subtitle="Connect Claude, Antigravity, or REST clients to publish Reels and reply to comments"
    >
      <AiConnectorsPanel />
    </StudioShell>
  );
}
