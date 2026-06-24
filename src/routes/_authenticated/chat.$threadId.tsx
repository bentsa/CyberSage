import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { getMessages, listThreads, createThread, deleteThread } from "@/lib/chat.functions";
import { supabase } from "@/integrations/supabase/client";
import ReactMarkdown from "react-markdown";
import { Send, Plus, Trash2, ArrowLeft, Shield, Loader2 } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/chat/$threadId")({
  component: ChatThread,
});

function ChatThread() {
  const { threadId } = Route.useParams();
  const navigate = useNavigate();
  const listFn = useServerFn(listThreads);
  const createFn = useServerFn(createThread);
  const deleteFn = useServerFn(deleteThread);
  const getMsgsFn = useServerFn(getMessages);

  const { data: threads, refetch: refetchThreads } = useQuery({
    queryKey: ["threads"], queryFn: () => listFn(),
  });
  const { data: initialMessages, isLoading: loadingHistory } = useQuery({
    queryKey: ["messages", threadId], queryFn: () => getMsgsFn({ data: { threadId } }),
  });

  const initial: UIMessage[] = useMemo(
    () =>
      (initialMessages ?? []).map((m) => ({
        id: m.id,
        role: m.role as "user" | "assistant",
        parts: [{ type: "text" as const, text: m.content }],
      })),
    [initialMessages],
  );

  // Transport: attach bearer token + threadId on every request
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        fetch: async (input, init) => {
          const { data } = await supabase.auth.getSession();
          const token = data.session?.access_token;
          const headers = new Headers(init?.headers);
          if (token) headers.set("Authorization", `Bearer ${token}`);
          headers.set("Content-Type", "application/json");
          // Merge threadId into body
          let body = init?.body;
          if (typeof body === "string") {
            try { body = JSON.stringify({ ...JSON.parse(body), threadId }); } catch { /* */ }
          }
          return fetch(input, { ...init, headers, body });
        },
      }),
    [threadId],
  );

  const { messages, sendMessage, status } = useChat({
    id: threadId,
    messages: initial,
    transport,
    onError: (e) => toast.error(e.message),
  });

  const [input, setInput] = useState("");
  const taRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages.length, status]);
  useEffect(() => { taRef.current?.focus(); }, [threadId, status]);

  const busy = status === "submitted" || status === "streaming";

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput("");
    await sendMessage({ text });
    refetchThreads();
  }

  async function newThread() {
    const t = await createFn();
    navigate({ to: "/chat/$threadId", params: { threadId: t.id } });
  }
  async function removeThread(id: string) {
    if (!confirm("Delete this conversation?")) return;
    await deleteFn({ data: { id } });
    const rest = (threads ?? []).filter((t) => t.id !== id);
    if (id === threadId) {
      if (rest[0]) navigate({ to: "/chat/$threadId", params: { threadId: rest[0].id } });
      else navigate({ to: "/chat" });
    } else {
      refetchThreads();
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex">
      {/* Sidebar */}
      <aside className="hidden md:flex w-64 border-r border-border flex-col">
        <div className="p-3 flex items-center justify-between">
          <Link to="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" /> Dashboard
          </Link>
          <button onClick={newThread} title="New conversation" className="p-1.5 rounded-md hover:bg-accent">
            <Plus className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-2 space-y-1">
          {threads?.map((t) => (
            <div key={t.id} className={`group flex items-center rounded-md ${t.id === threadId ? "bg-accent" : "hover:bg-accent/40"}`}>
              <button onClick={() => navigate({ to: "/chat/$threadId", params: { threadId: t.id } })}
                className="flex-1 text-left px-3 py-2 text-sm truncate">
                {t.title}
              </button>
              <button onClick={() => removeThread(t.id)} className="opacity-0 group-hover:opacity-100 p-1 mr-1 hover:text-destructive">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </aside>

      {/* Conversation */}
      <main className="flex-1 flex flex-col max-w-3xl mx-auto w-full">
        <div className="border-b border-border p-4 flex items-center gap-2">
          <Shield className="h-5 w-5 text-cyber" />
          <div>
            <div className="font-semibold">Governance Copilot</div>
            <div className="text-xs text-muted-foreground">Ask about tenders, MFMA, fraud signals, or audit memos</div>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {loadingHistory && <div className="text-sm text-muted-foreground">Loading history…</div>}
          {messages.length === 0 && !loadingHistory && (
            <div className="text-sm text-muted-foreground text-center mt-12">
              Try: <span className="text-foreground">"Show high-risk tenders this week"</span> or
              <span className="text-foreground"> "Draft an SIU referral memo for invoice INV-2031"</span>
            </div>
          )}
          {messages.map((m) => {
            const text = m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");
            return (
              <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${m.role === "user" ? "bg-cyber text-cyber-foreground" : "glass"}`}>
                  {m.role === "assistant" ? (
                    <div className="prose prose-sm prose-invert max-w-none">
                      <ReactMarkdown>{text || "…"}</ReactMarkdown>
                    </div>
                  ) : (
                    <span className="whitespace-pre-wrap">{text}</span>
                  )}
                </div>
              </div>
            );
          })}
          {status === "submitted" && (
            <div className="flex justify-start"><div className="glass rounded-2xl px-4 py-2.5 text-sm inline-flex items-center gap-2 text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Thinking…</div></div>
          )}
          <div ref={endRef} />
        </div>
        <form onSubmit={onSubmit} className="border-t border-border p-3 flex gap-2">
          <textarea
            ref={taRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onSubmit(e); } }}
            rows={2}
            placeholder="Ask the Governance Copilot…"
            className="flex-1 bg-input rounded-md px-3 py-2 text-sm resize-none focus:outline-none"
          />
          <button disabled={busy || !input.trim()} className="bg-cyber text-cyber-foreground rounded-md px-4 disabled:opacity-50">
            <Send className="h-4 w-4" />
          </button>
        </form>
      </main>
    </div>
  );
}
