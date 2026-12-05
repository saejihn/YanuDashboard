import { StudioShell } from "@/components/shell/studio-shell";
import { MetricsDashboardView } from "@/components/metrics/metrics-dashboard";

export default function MetricsPage() {
  return (
    <StudioShell
      title="Metrics"
      subtitle="Views, likes and comments across your channels and videos"
    >
      <MetricsDashboardView />
    </StudioShell>
  );
}
