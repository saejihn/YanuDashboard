import { StudioShell } from "@/components/shell/studio-shell";
import { ConnectionsPanel } from "@/components/connections/connections-panel";

export default function ConnectionsPage() {
  return (
    <StudioShell
      title="Connections"
      subtitle="OAuth credentials and token health for your connected channels"
    >
      <ConnectionsPanel />
    </StudioShell>
  );
}
