import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { useServerFn } from "@tanstack/react-start";
import { createThread, listThreads } from "@/lib/chat.functions";
import { useQuery } from "@tanstack/react-query";
import { Plus, MessageSquare } from "lucide-react";

export const Route = createFileRoute("/_authenticated/chat/")({
  component: ChatIndex,
});

function ChatIndex() {
  const navigate = useNavigate();
  const list = useServerFn(listThreads);
  const create = useServerFn(createThread);
  const { data: threads, refetch, isLoading } = useQuery({
    queryKey: ["threads"], queryFn: () => list(),
  });

  // Auto-create + navigate when user has no threads yet
  useEffect(() => {
    if (!isLoading && threads && threads.length === 0) {
      create().then((t) => navigate({ to: "/chat/$threadId", params: { threadId: t.id } }));
    }
  }, [isLoading, threads, create, navigate]);

  async function newThread() {
    const t = await create();
    await refetch();
    navigate({ to: "/chat/$threadId", params: { threadId: t.id } });
  }

  return (
    <div className="min-h-screen bg-background text-foreground p-6">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-semibold tracking-tight">Governance Copilot</h1>
          <button onClick={newThread} className="inline-flex items-center gap-2 bg-cyber text-cyber-foreground rounded-md px-3 py-2 text-sm font-medium">
            <Plus className="h-4 w-4" /> New conversation
          </button>
        </div>
        <div className="space-y-2">
          {threads?.map((t) => (
            <button key={t.id} onClick={() => navigate({ to: "/chat/$threadId", params: { threadId: t.id } })}
              className="w-full text-left glass rounded-lg px-4 py-3 hover:bg-accent/40 flex items-center gap-3">
              <MessageSquare className="h-4 w-4 text-cyber" />
              <div className="flex-1">
                <div className="text-sm font-medium">{t.title}</div>
                <div className="text-xs text-muted-foreground">{new Date(t.updated_at).toLocaleString()}</div>
              </div>
            </button>
          ))}
          {threads?.length === 0 && !isLoading && (
            <div className="text-sm text-muted-foreground">Creating your first conversation…</div>
          )}
        </div>
      </div>
    </div>
  );
}
