// Puppy Talkie — streaming chat Edge Function
// ============================================================================
// Responsibilities:
//   1. Verify the caller's Supabase JWT.
//   2. Load the session (RLS-scoped) and its character system prompt.
//   3. Enforce a per-user daily message limit.
//   4. Proxy the LLM SSE stream back to the browser.
//   5. Persist the assistant reply only after a complete upstream response.
//
// Secrets (Project Settings → Edge Functions → Secrets):
//   LLM_API_KEY, LLM_BASE_URL, LLM_MODEL
//   ALLOWED_ORIGINS (comma separated, e.g. https://puppytalkie.netlify.app)
//   DAILY_MESSAGE_LIMIT (optional, default 100)
//
// SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are injected
// automatically by the Supabase Edge Runtime.

import {
  createClient,
  type SupabaseClient,
} from "npm:@supabase/supabase-js@2.120.0";

type Role = "user" | "assistant";

interface ChatBody {
  session_id?: string;
  content?: string;
  request_id?: string;
}

interface CharacterRow {
  id: string;
  name: string;
  system_prompt: string;
}

interface SessionRow {
  id: string;
  user_id: string;
  character_id: string;
  title: string;
  characters: CharacterRow | CharacterRow[] | null;
}

interface MessageRow {
  id: string;
  role: Role;
  content: string;
  seq: number;
  request_id: string | null;
}

interface StoredReply {
  id: string;
  content: string;
  source: string | null;
}

const MAX_CONTENT_LENGTH = 4000;
const MAX_BODY_BYTES = 100_000;
const DEFAULT_CONTEXT_MESSAGES = 20;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function splitOrigins(value: string | undefined): string[] {
  return (value ?? "*")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return true;
  const allowed = splitOrigins(Deno.env.get("ALLOWED_ORIGINS"));
  return allowed.includes("*") || allowed.includes(origin);
}

function corsHeaders(origin: string | null): Record<string, string> {
  const allowed = splitOrigins(Deno.env.get("ALLOWED_ORIGINS"));
  return {
    "Access-Control-Allow-Origin": allowed.includes("*")
      ? "*"
      : origin ?? "",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(
  body: unknown,
  status: number,
  origin: string | null,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(origin),
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

function sseHeaders(origin: string | null): Record<string, string> {
  return {
    ...corsHeaders(origin),
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  };
}

function sseFrame(payload: unknown): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`);
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function closeQuietly(
  controller: ReadableStreamDefaultController<Uint8Array>,
): void {
  try {
    controller.close();
  } catch {
    /* already closed or cancelled */
  }
}

function joinedCharacter(
  value: CharacterRow | CharacterRow[] | null,
): CharacterRow | null {
  return Array.isArray(value) ? value[0] ?? null : value;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get("origin");

  if (!isOriginAllowed(origin)) {
    return new Response("Forbidden", { status: 403 });
  }

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders(origin) });
  }

  if (req.method !== "POST") {
    return json({ error: "Method Not Allowed" }, 405, origin);
  }

  const contentLength = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return json({ error: "请求体过大" }, 413, origin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return json({ error: "服务端 Supabase 环境变量未配置" }, 500, origin);
  }

  const authorization = req.headers.get("Authorization") ?? "";
  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return json({ error: "未登录" }, 401, origin);
  }

  const userClient: SupabaseClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } =
    await userClient.auth.getUser(token);
  if (userError || !userData.user) {
    return json({ error: "登录已过期，请重新登录" }, 401, origin);
  }

  let body: ChatBody;
  try {
    const raw = await req.json();
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return json({ error: "请求格式错误" }, 400, origin);
    }
    body = raw as ChatBody;
  } catch {
    return json({ error: "请求格式错误" }, 400, origin);
  }

  const sessionId =
    typeof body.session_id === "string" ? body.session_id.trim() : "";
  const content = typeof body.content === "string" ? body.content.trim() : "";
  const clientRequestId =
    typeof body.request_id === "string" ? body.request_id.trim() : "";

  if (!sessionId) return json({ error: "缺少会话 ID" }, 400, origin);
  if (!UUID_RE.test(sessionId)) {
    return json({ error: "会话 ID 格式错误" }, 400, origin);
  }
  if (!content) return json({ error: "消息不能为空" }, 400, origin);
  if (content.length > MAX_CONTENT_LENGTH) {
    return json(
      { error: `消息不能超过 ${MAX_CONTENT_LENGTH} 字` },
      400,
      origin,
    );
  }

  // ── Session + character (RLS guarantees ownership) ───────────────────────
  const { data: sessionData, error: sessionError } = await userClient
    .from("chat_sessions")
    .select(
      "id, user_id, character_id, title, characters(id, name, system_prompt)",
    )
    .eq("id", sessionId)
    .maybeSingle();

  if (sessionError) {
    console.error("load session failed", sessionError.message);
    return json({ error: "加载会话失败" }, 500, origin);
  }
  if (!sessionData) {
    return json({ error: "会话不存在" }, 404, origin);
  }

  const session = sessionData as unknown as SessionRow;
  const character = joinedCharacter(session.characters);
  if (!character) {
    return json({ error: "角色不存在" }, 404, origin);
  }

  const requestId = clientRequestId || crypto.randomUUID();
  const admin: SupabaseClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // ── Idempotency: reuse the exact user message for a retry ────────────────
  let userMessage: MessageRow | null = null;

  if (clientRequestId) {
    const { data: existing, error: existingError } = await userClient
      .from("messages")
      .select("id, role, content, seq, request_id")
      .eq("session_id", sessionId)
      .eq("request_id", requestId)
      .eq("role", "user")
      .maybeSingle();

    if (existingError) {
      console.error("idempotency lookup failed", existingError.message);
      return json({ error: "检查重试状态失败" }, 500, origin);
    }
    if (existing) {
      if (existing.content !== content) {
        return json({ error: "同一请求使用了不同内容" }, 409, origin);
      }
      userMessage = existing as MessageRow;
    }
  }

  if (!userMessage) {
    // Only new messages count towards the daily limit; retries replay free.
    const dailyLimit = Number(
      Deno.env.get("DAILY_MESSAGE_LIMIT") ?? "100",
    );
    if (Number.isFinite(dailyLimit) && dailyLimit > 0) {
      const { data: used, error: usageError } = await userClient.rpc(
        "count_user_messages_last_24h",
      );
      if (!usageError && typeof used === "number" && used >= dailyLimit) {
        return json(
          {
            error: `今天已经聊了 ${used} 条，先休息一下，明天再来吧 🐾`,
          },
          429,
          origin,
        );
      }
    }

    // Messages are server-written only; authenticated users have SELECT only.
    const { data: inserted, error: insertError } = await admin
      .from("messages")
      .insert({
        session_id: sessionId,
        role: "user",
        content,
        request_id: requestId,
      })
      .select("id, role, content, seq, request_id")
      .single();

    if (insertError) {
      if (insertError.code === "23505") {
        // A concurrent retry inserted the same key first. Reuse that row.
        const { data: existing } = await userClient
          .from("messages")
          .select("id, role, content, seq, request_id")
          .eq("session_id", sessionId)
          .eq("request_id", requestId)
          .eq("role", "user")
          .maybeSingle();
        if (existing && existing.content === content) {
          userMessage = existing as MessageRow;
        } else {
          return json({ error: "同一请求使用了不同内容" }, 409, origin);
        }
      } else {
        console.error("insert user message failed", insertError.message);
        return json({ error: "保存消息失败" }, 500, origin);
      }
    } else {
      userMessage = inserted as MessageRow;
    }

    if (session.title === "新对话") {
      await userClient
        .from("chat_sessions")
        .update({ title: content.slice(0, 20) })
        .eq("id", sessionId);
    }
  }

  if (!userMessage) {
    return json({ error: "保存消息失败" }, 500, origin);
  }

  // ── Completed reply already exists: replay it ───────────────────────────
  const { data: completed, error: completedError } = await userClient
    .from("messages")
    .select("id, content, source")
    .eq("session_id", sessionId)
    .eq("request_id", requestId)
    .eq("role", "assistant")
    .maybeSingle();

  if (completedError) {
    console.error("replay lookup failed", completedError.message);
    return json({ error: "检查回复状态失败" }, 500, origin);
  }

  if (completed) {
    const reply = completed as StoredReply;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          sseFrame({ type: "delta", content: reply.content }),
        );
        controller.enqueue(
          sseFrame({
            type: "done",
            message_id: reply.id,
            source: reply.source ?? "llm",
          }),
        );
        closeQuietly(controller);
      },
    });
    return new Response(stream, { headers: sseHeaders(origin) });
  }

  // ── Context: last N messages up to the current user message ─────────────
  const configuredContext = Number(
    Deno.env.get("MAX_CONTEXT_MESSAGES") ?? DEFAULT_CONTEXT_MESSAGES,
  );
  const maxContext = Number.isFinite(configuredContext)
    ? Math.min(Math.max(Math.trunc(configuredContext), 1), 40)
    : DEFAULT_CONTEXT_MESSAGES;

  const { data: historyData, error: historyError } = await userClient
    .from("messages")
    .select("role, content, seq")
    .eq("session_id", sessionId)
    .lte("seq", userMessage.seq)
    .order("seq", { ascending: false })
    .limit(maxContext);

  if (historyError) {
    console.error("load history failed", historyError.message);
    return json({ error: "加载历史消息失败" }, 500, origin);
  }

  const history = (historyData ?? []).reverse();
  const llmMessages = [
    { role: "system", content: character.system_prompt },
    ...history.map((row) => ({
      role: row.role as Role,
      content: row.content as string,
    })),
  ];

  // ── LLM configuration ────────────────────────────────────────────────────
  const llmKey = Deno.env.get("LLM_API_KEY") ?? "";
  if (!llmKey) {
    return json(
      { error: "服务端未配置 LLM_API_KEY，请联系管理员" },
      503,
      origin,
    );
  }

  const llmBase = (
    Deno.env.get("LLM_BASE_URL") ?? "https://api.deepseek.com/v1"
  ).replace(/\/+$/, "");
  const llmModel = Deno.env.get("LLM_MODEL") ?? "deepseek-chat";
  const configuredTimeout = Number(
    Deno.env.get("LLM_TIMEOUT_MS") ?? "90000",
  );
  const upstreamTimeoutMs =
    Number.isFinite(configuredTimeout) && configuredTimeout > 0
      ? configuredTimeout
      : 90000;

  // Abort the upstream request when the browser disconnects.
  const abort = new AbortController();
  if (req.signal.aborted) abort.abort();
  else req.signal.addEventListener("abort", () => abort.abort(), { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (payload: unknown): boolean => {
        try {
          controller.enqueue(sseFrame(payload));
          return true;
        } catch {
          abort.abort();
          return false;
        }
      };

      let upstream: Response;
      try {
        upstream = await fetch(`${llmBase}/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${llmKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: llmModel,
            messages: llmMessages,
            stream: true,
          }),
          signal: abort.signal,
        });
      } catch (error) {
        if (!isAbortError(error)) {
          send({ type: "error", message: "LLM 请求失败，请重试" });
        }
        closeQuietly(controller);
        return;
      }

      if (!upstream.ok || !upstream.body) {
        send({
          type: "error",
          message: `LLM 请求失败（HTTP ${upstream.status}）`,
        });
        closeQuietly(controller);
        return;
      }

      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let full = "";
      let terminated = false;
      const timeout = setTimeout(() => abort.abort(), upstreamTimeoutMs);

      try {
        while (!terminated) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const separator = /\r?\n\r?\n/;
          let match: RegExpExecArray | null;
          while ((match = separator.exec(buffer)) !== null) {
            const rawEvent = buffer.slice(0, match.index);
            buffer = buffer.slice(match.index + match[0].length);

            const data = rawEvent
              .split(/\r?\n/)
              .filter((line) => line.startsWith("data:"))
              .map((line) => line.slice(5).trim())
              .join("\n");

            if (!data) continue;
            if (data === "[DONE]") {
              terminated = true;
              break;
            }

            try {
              const chunk = JSON.parse(data);
              const choice = chunk?.choices?.[0];
              const delta = choice?.delta?.content;
              if (typeof delta === "string" && delta.length > 0) {
                full += delta;
                if (!send({ type: "delta", content: delta })) {
                  closeQuietly(controller);
                  return;
                }
              }
              if (choice?.finish_reason) terminated = true;
            } catch {
              /* Ignore malformed keep-alive or usage frames. */
            }
          }
        }
      } catch (error) {
        if (!isAbortError(error)) {
          send({ type: "error", message: "回复被中断，请重试" });
        }
        closeQuietly(controller);
        return;
      } finally {
        clearTimeout(timeout);
      }

      // Some providers end with a final frame that has no trailing blank line.
      if (!terminated && buffer.trim()) {
        const data = buffer
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
          .join("\n");
        if (data === "[DONE]") {
          terminated = true;
        } else if (data) {
          try {
            const chunk = JSON.parse(data);
            const choice = chunk?.choices?.[0];
            const delta = choice?.delta?.content;
            if (typeof delta === "string" && delta.length > 0) {
              full += delta;
              if (!send({ type: "delta", content: delta })) {
                closeQuietly(controller);
                return;
              }
            }
            if (choice?.finish_reason) terminated = true;
          } catch {
            /* Ignore trailing keep-alive or usage frames. */
          }
        }
      }

      if (!terminated) {
        send({ type: "error", message: "回复被中断，请重试" });
        closeQuietly(controller);
        return;
      }

      const replyText = full.trim();
      if (!replyText) {
        send({ type: "error", message: "没有收到回复内容" });
        closeQuietly(controller);
        return;
      }

      // The user may have deleted the session while the model was streaming.
      const { data: stillExists } = await admin
        .from("chat_sessions")
        .select("id")
        .eq("id", sessionId)
        .maybeSingle();
      if (!stillExists) {
        send({ type: "error", message: "会话已被删除" });
        closeQuietly(controller);
        return;
      }

      const { data: assistant, error: saveError } = await admin
        .from("messages")
        .insert({
          session_id: sessionId,
          role: "assistant",
          content: replyText,
          source: "llm",
          request_id: requestId,
        })
        .select("id")
        .single();

      if (saveError || !assistant) {
        if (saveError?.code === "23505") {
          const { data: existing } = await admin
            .from("messages")
            .select("id")
            .eq("session_id", sessionId)
            .eq("request_id", requestId)
            .eq("role", "assistant")
            .maybeSingle();
          if (existing) {
            send({
              type: "done",
              message_id: existing.id,
              source: "llm",
            });
            closeQuietly(controller);
            return;
          }
        }
        console.error(
          "save assistant message failed",
          saveError?.message ?? "empty insert result",
        );
        send({ type: "error", message: "回复保存失败，请重试" });
        closeQuietly(controller);
        return;
      }

      await admin
        .from("chat_sessions")
        .update({ updated_at: new Date().toISOString() })
        .eq("id", sessionId);

      send({ type: "done", message_id: assistant.id, source: "llm" });
      closeQuietly(controller);
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, { headers: sseHeaders(origin) });
});
