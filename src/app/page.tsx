import { StudioShell } from "@/components/shell/studio-shell";
import { ReelComposer } from "@/components/compose/reel-composer";

export default function ComposePage() {
  return (
    <StudioShell
      title="Compose Reel"
      subtitle="Upload once, verify 9:16 previews, and publish across your connected channels"
    >
      <ReelComposer />
    </StudioShell>
  );
}
