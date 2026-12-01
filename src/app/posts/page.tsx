import { StudioShell } from "@/components/shell/studio-shell";
import { PostsWorkspace } from "@/components/posts/posts-workspace";

export default function PostsPage() {
  return (
    <StudioShell
      title="Posts and comments"
      subtitle="Inspect published Reels, live channel posts, and reply across platforms"
    >
      <PostsWorkspace />
    </StudioShell>
  );
}
