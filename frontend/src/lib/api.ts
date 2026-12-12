import { supabase } from "./supabase";
import type {
  Character,
  Message,
  MessageSource,
  Session,
  Species,
} from "./types";

interface JoinedCharacter {
  name: string;
  avatar: string | null;
  species: Species;
}

interface SessionRow {
  id: string;
  character_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  characters: JoinedCharacter | JoinedCharacter[] | null;
}

interface MessageRow {
  id: string;
  session_id: string;
  role: "user" | "assistant";
  content: string;
  source: MessageSource;
  created_at: string;
}

function fail(error: { message: string } | null, fallback: string): never {
  throw new Error(error?.message || fallback);
}

function toSession(row: SessionRow): Session {
  const joined = Array.isArray(row.characters)
    ? row.characters[0]
    : row.characters;
  return {
    id: row.id,
    character_id: row.character_id,
    character_name: joined?.name ?? "未知角色",
    character_avatar: joined?.avatar ?? "",
    character_species: joined?.species ?? "cat",
    title: row.title,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function newRequestId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function requireUser() {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error("登录已过期，请重新登录");
  return data.user;
}

async function handleStreamError(res: Response): Promise<never> {
  let detail = `请求失败（HTTP ${res.status}）`;
  try {
    const body = await res.json();
    if (typeof body.error === "string") detail = body.error;
    else if (typeof body.message === "string") detail = body.message;
    else if (typeof body.detail === "string") detail = body.detail;
  } catch {
    /* ignore non-JSON error body */
  }
  throw new Error(detail);
}

export const api = {
  async listCharacters(): Promise<Character[]> {
    const { data, error } = await supabase
      .from("characters")
      .select(
        "id, name, species, avatar, personality, speaking_style, backstory, system_prompt",
      )
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (error) fail(error, "加载角色失败");
    return (data ?? []).map((row) => ({
      ...row,
      avatar: row.avatar ?? "",
      species: row.species as Species,
    })) as Character[];
  },

  async getCharacter(id: string): Promise<Character> {
    const { data, error } = await supabase
      .from("characters")
      .select(
        "id, name, species, avatar, personality, speaking_style, backstory, system_prompt",
      )
      .eq("id", id)
      .maybeSingle();

    if (error) fail(error, "加载角色失败");
    if (!data) throw new Error("角色不存在");
    return {
      ...data,
      avatar: data.avatar ?? "",
      species: data.species as Species,
    } as Character;
  },

  async listSessions(): Promise<Session[]> {
    const { data, error } = await supabase
      .from("chat_sessions")
      .select(
        "id, character_id, title, created_at, updated_at, characters(name, avatar, species)",
      )
      .order("updated_at", { ascending: false });

    if (error) fail(error, "加载会话失败");
    return ((data ?? []) as unknown as SessionRow[]).map(toSession);
  },

  async createSession(character_id: string): Promise<Session> {
    const user = await requireUser();
    const { data, error } = await supabase
      .from("chat_sessions")
      .insert({ user_id: user.id, character_id })
      .select(
        "id, character_id, title, created_at, updated_at, characters(name, avatar, species)",
      )
      .single();

    if (error) {
      if (error.code === "23503") throw new Error("角色不存在");
      if (error.code === "42501") throw new Error("没有权限创建会话");
      fail(error, "创建会话失败");
    }
    return toSession(data as unknown as SessionRow);
  },

  /** Pull every page of history, preserving oldest→newest order. */
  async getMessages(sessionId: string): Promise<Message[]> {
    const { data: session, error: sessionError } = await supabase
      .from("chat_sessions")
      .select("id")
      .eq("id", sessionId)
      .maybeSingle();

    if (sessionError) fail(sessionError, "加载会话失败");
    if (!session) throw new Error("会话不存在");

    const limit = 200;
    let offset = 0;
    let all: Message[] = [];

    for (;;) {
      const { data, error } = await supabase
        .from("messages")
        .select("id, session_id, role, content, source, created_at")
        .eq("session_id", sessionId)
        .order("seq", { ascending: true })
        .range(offset, offset + limit - 1);

      if (error) fail(error, "加载聊天记录失败");
      const page = (data ?? []) as MessageRow[];
      all = all.concat(page);
      if (page.length < limit) break;
      offset += limit;
    }

    return all;
  },

  async renameSession(sessionId: string, title: string): Promise<Session> {
    const { data, error } = await supabase
      .from("chat_sessions")
      .update({ title })
      .eq("id", sessionId)
      .select(
        "id, character_id, title, created_at, updated_at, characters(name, avatar, species)",
      )
      .single();

    if (error) {
      if (error.code === "PGRST116") throw new Error("会话不存在");
      fail(error, "重命名失败");
    }
    return toSession(data as unknown as SessionRow);
  },

  async deleteSession(sessionId: string): Promise<{ ok: boolean }> {
    const { error } = await supabase
      .from("chat_sessions")
      .delete()
      .eq("id", sessionId);

    if (error) fail(error, "删除失败");
    return { ok: true };
  },
};

export interface StreamHandlers {
  onDelta: (content: string) => void;
  onDone: (event: {
    message_id: string;
    source: MessageSource;
  }) => void;
  onError: (message: string) => void;
}

/**
 * POST /functions/v1/chat and parse its SSE stream.
 *
 * The Edge Function verifies the Supabase JWT, loads RLS-protected history,
 * proxies the LLM stream and persists the assistant reply only after a
 * complete upstream response.
 */
export async function streamChat(
  body: { session_id: string; content: string; request_id: string },
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const { data: authData, error: authError } =
    await supabase.auth.getSession();
  if (authError || !authData.session) {
    throw new Error("登录已过期，请重新登录");
  }

  const baseUrl = import.meta.env.VITE_SUPABASE_URL.replace(/\/+$/, "");
  const res = await fetch(`${baseUrl}/functions/v1/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
      Authorization: `Bearer ${authData.session.access_token}`,
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) await handleStreamError(res);
  if (!res.body) throw new Error("浏览器不支持流式响应");

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let receivedDone = false;
  let receivedError = false;

  const dispatch = (raw: string) => {
    const dataLines = raw
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .join("\n");
    if (!dataLines) return;
    let evt: any;
    try {
      evt = JSON.parse(dataLines);
    } catch {
      return;
    }
    if (evt.type === "delta") handlers.onDelta(evt.content ?? "");
    else if (evt.type === "done") {
      receivedDone = true;
      handlers.onDone(evt);
    } else if (evt.type === "error") {
      receivedError = true;
      handlers.onError(evt.message ?? "回复失败");
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n\n")) !== -1) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      dispatch(chunk);
    }
  }
  const tail = buffer.trim();
  if (tail) dispatch(tail);

  // A stream that ended without a `done` or `error` frame is a failure.
  if (!receivedDone && !receivedError) {
    handlers.onError("回复被中断，请重试");
  }
}
