import { createFileRoute } from "@tanstack/react-router";
import { convertToModelMessages, streamText, type UIMessage, tool, stepCountIs } from "ai";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { createGroqProvider } from "@/lib/ai-gateway.server";
import type { Database } from "@/integrations/supabase/types";

const SYSTEM_PROMPT = `You are the CyberSage Governance Copilot for South African municipalities.

You help municipal officers, auditors, and administrators with:
- Anti-corruption, MFMA, PFMA, PPPFA and procurement-fraud questions
- Detecting tender irregularities, ghost employees, conflicts of interest
- Cybersecurity hygiene and insider-threat triage
- Drafting audit findings, SIU referral memos, and PAIA responses
- Explaining why the CyberSage Integrity Gate blocked or approved a transaction

Use the provided tools to look up real data from this user's CyberSage tenant
when they ask about "my", "our", "this week", "recent", or specific entities.
Be concise, cite section numbers when quoting the MFMA. If asked to draft a
memo, output formal headed text. Never invent ID numbers or company registration
numbers — only quote what the user supplied or what the tools returned.`;

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const key = process.env.GROQ_API_KEY;
        if (!key) return new Response("Missing GROQ_API_KEY", { status: 500 });

        const authHeader = request.headers.get("authorization") ?? "";
        const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        if (!token) return new Response("Unauthorized", { status: 401 });

        const supabaseUrl = process.env.SUPABASE_URL!;
        const publishable = process.env.SUPABASE_PUBLISHABLE_KEY!;
        const sb = createClient<Database>(supabaseUrl, publishable, {
          global: { headers: { Authorization: `Bearer ${token}` } },
          auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
        });
        const { data: claims, error: claimErr } = await sb.auth.getClaims(token);
        if (claimErr || !claims?.claims?.sub) return new Response("Unauthorized", { status: 401 });
        const userId = claims.claims.sub;

        const body = (await request.json()) as { messages?: UIMessage[]; threadId?: string };
        const messages = body.messages;
        const threadId = body.threadId;
        if (!Array.isArray(messages)) return new Response("messages required", { status: 400 });
        if (!threadId) return new Response("threadId required", { status: 400 });

        const lastUser = [...messages].reverse().find((m) => m.role === "user");
        if (lastUser) {
          const text = lastUser.parts
            .map((p) => (p.type === "text" ? p.text : ""))
            .join("")
            .trim();
          if (text) {
            await sb.from("chat_messages").insert({
              thread_id: threadId, user_id: userId, role: "user", content: text,
            });
            const { count } = await sb
              .from("chat_messages")
              .select("id", { count: "exact", head: true })
              .eq("thread_id", threadId);
            if ((count ?? 0) <= 1) {
              await sb.from("chat_threads")
                .update({ title: text.slice(0, 60), updated_at: new Date().toISOString() })
                .eq("id", threadId).eq("user_id", userId);
            }
          }
        }

        const gateway = createGroqProvider(key);
        const model = gateway("llama-3.3-70b-versatile");

        const tools = {
          getHighRiskTenders: tool({
            description: "Return the top-N recent vendor verifications with the highest risk scores for this tenant.",
            inputSchema: z.object({ limit: z.number().int().min(1).max(20).default(5) }),
            execute: async ({ limit }) => {
              const { data } = await sb.from("vendor_verifications").select("company_name, registration_number, risk_score, outcome, reasons, amount, created_at").order("risk_score", { ascending: false }).limit(limit);
              return data ?? [];
            },
          }),
          getRecentIdentityFlags: tool({
            description: "Return recent identity verification checks that were flagged or blocked.",
            inputSchema: z.object({ limit: z.number().int().min(1).max(20).default(10) }),
            execute: async ({ limit }) => {
              const { data } = await sb.from("identity_verifications").select("id_number, claimed_name, risk_score, outcome, reasons, created_at").neq("outcome", "approved").order("created_at", { ascending: false }).limit(limit);
              return data ?? [];
            },
          }),
          getRecentInvoices: tool({
            description: "Return recent invoice verifications and their status.",
            inputSchema: z.object({ limit: z.number().int().min(1).max(20).default(10) }),
            execute: async ({ limit }) => {
              const { data } = await sb.from("invoice_verifications").select("invoice_number, vendor_name, amount, outcome, risk_score, reasons, created_at").order("created_at", { ascending: false }).limit(limit);
              return data ?? [];
            },
          }),
          explainIntegrityDecision: tool({
            description: "Look up the most recent audit log entry for a given entity ID (invoice number, ID number, company name, tender ref) and explain why CyberSage approved or blocked it.",
            inputSchema: z.object({ entityId: z.string() }),
            execute: async ({ entityId }) => {
              const { data } = await sb.from("integrity_audit_log").select("*").eq("entity_id", entityId).order("created_at", { ascending: false }).limit(1).maybeSingle();
              return data ?? { found: false };
            },
          }),
        };

        const result = streamText({
          model,
          system: SYSTEM_PROMPT,
          messages: await convertToModelMessages(messages),
          tools,
          stopWhen: stepCountIs(50),
        });

        return result.toUIMessageStreamResponse({
          originalMessages: messages,
          onFinish: async ({ messages: finalMessages }) => {
            const last = finalMessages[finalMessages.length - 1];
            if (last?.role === "assistant") {
              const text = last.parts.map((p) => (p.type === "text" ? p.text : "")).join("").trim();
              if (text) {
                await sb.from("chat_messages").insert({
                  thread_id: threadId, user_id: userId, role: "assistant", content: text,
                });
                await sb.from("chat_threads")
                  .update({ updated_at: new Date().toISOString() })
                  .eq("id", threadId).eq("user_id", userId);
              }
            }
          },
        });
      },
    },
  },
});
