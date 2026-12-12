import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Menu,
  MessageCircle,
  Pencil,
  Plus,
  Send,
  Trash2,
  X,
} from "lucide-react";
import { api, newRequestId, streamChat } from "../lib/api";
import type { Session, UiMessage } from "../lib/types";
import { emojiFor } from "../lib/characters";
import { useAuth } from "../context/AuthContext";
import { Avatar } from "../components/Avatar";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { Dialog } from "../components/ui/dialog";
import { cn } from "../lib/utils";

function formatTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (sameDay) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

export function ChatPage() {
  const { sessionId } = useParams<{ sessionId?: string }>();
  const activeId = sessionId ?? null;
  const navigate = useNavigate();
  const { user } = useAuth();

  const [sessions, setSessions] = useState<Session[]>([]);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<Session | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Session | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [busy, setBusy] = useState(false);
  const pendingRequestIdRef = useRef<string | null>(null);
  const sendingRef = useRef(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeId) ?? null,
    [sessions, activeId],
  );

  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await api.listSessions());
    } catch {
      /* non-fatal */
    }
  }, []);

  useEffect(() => {
    refreshSessions();
  }, [refreshSessions]);

  useEffect(() => {
    if (!activeId) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setLoadingMessages(true);
    setMessages([]);
    api
      .getMessages(activeId)
      .then((ms) => {
        if (!cancelled) setMessages(ms);
      })
      .catch(() => {
        if (!cancelled) setMessages([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const lastUserContent = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") return messages[i].content;
    }
    return "";
  }, [messages]);

  const streamReply = useCallback(
    async (sessionId: string, content: string, requestId: string) => {
      sendingRef.current = true;
      const placeholderId = `assistant-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2)}`;
      setMessages((prev) => [
        ...prev,
        {
          id: placeholderId,
          session_id: sessionId,
          role: "assistant",
          content: "",
          source: null,
          created_at: new Date().toISOString(),
          pending: "streaming",
        },
      ]);
      setStreaming(true);
      try {
        await streamChat(
          { session_id: sessionId, content, request_id: requestId },
          {
            onDelta: (d) =>
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === placeholderId ? { ...m, content: m.content + d } : m,
                ),
              ),
            onDone: (evt) =>
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === placeholderId
                    ? {
                        ...m,
                        id: evt.message_id,
                        source: evt.source,
                        pending: undefined,
                      }
                    : m,
                ),
              ),
            onError: () =>
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === placeholderId ? { ...m, pending: "error" } : m,
                ),
              ),
          },
        );
      } catch {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === placeholderId ? { ...m, pending: "error" } : m,
          ),
        );
      } finally {
        sendingRef.current = false;
        setStreaming(false);
        refreshSessions();
      }
    },
    [refreshSessions],
  );

  const send = useCallback(() => {
    const content = input.trim();
    if (!content || streaming || sendingRef.current || !activeId) return;
    setInput("");
    const requestId = newRequestId();
    pendingRequestIdRef.current = requestId;
    setMessages((prev) => [
      ...prev,
      {
        id: `user-${Date.now()}`,
        session_id: activeId,
        role: "user",
        content,
        source: null,
        created_at: new Date().toISOString(),
      },
    ]);
    streamReply(activeId, content, requestId);
  }, [input, streaming, activeId, streamReply]);

  const retry = useCallback(() => {
    if (!activeId || streaming || sendingRef.current) return;
    const content = lastUserContent;
    if (!content) return;
    // Reuse the same idempotency key so the backend replays/regenerates
    // without duplicating the user message or deleting a completed reply.
    const requestId = pendingRequestIdRef.current ?? newRequestId();
    pendingRequestIdRef.current = requestId;
    setMessages((prev) =>
      prev.filter((m) => !(m.role === "assistant" && m.pending)),
    );
    streamReply(activeId, content, requestId);
  }, [activeId, streaming, lastUserContent, streamReply]);

  const startNewChat = useCallback(() => {
    setDrawerOpen(false);
    navigate("/");
  }, [navigate]);

  const openRename = useCallback((s: Session) => {
    setRenameTarget(s);
    setRenameValue(s.title);
  }, []);

  const confirmRename = useCallback(async () => {
    if (!renameTarget) return;
    const title = renameValue.trim();
    if (!title) return;
    setBusy(true);
    try {
      await api.renameSession(renameTarget.id, title);
      setRenameTarget(null);
      refreshSessions();
    } finally {
      setBusy(false);
    }
  }, [renameTarget, renameValue, refreshSessions]);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api.deleteSession(deleteTarget.id);
      if (activeId === deleteTarget.id) navigate("/chat");
      setDeleteTarget(null);
      refreshSessions();
    } finally {
      setBusy(false);
    }
  }, [deleteTarget, activeId, navigate, refreshSessions]);

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between p-4 pb-2">
        <h2 className="font-semibold">会话</h2>
        <Button size="icon" variant="ghost" onClick={startNewChat} title="新聊天">
          <Plus className="h-4 w-4" />
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto scrollbar-thin px-2 pb-2">
        {sessions.length === 0 ? (
          <p className="px-3 py-8 text-center text-sm text-muted-foreground">
            还没有会话，去角色墙挑一只毛孩子吧 🐾
          </p>
        ) : (
          sessions.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                setDrawerOpen(false);
                navigate(`/chat/${s.id}`);
              }}
              className={cn(
                "mb-1 flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors",
                s.id === activeId
                  ? "bg-primary/10 text-foreground"
                  : "hover:bg-accent",
              )}
            >
              <Avatar
                src={s.character_avatar}
                alt={s.character_name}
                emoji={emojiFor({
                  id: s.character_id,
                  species: s.character_species,
                })}
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">
                    {s.title}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatTime(s.updated_at)}
                  </span>
                </div>
                <span className="block truncate text-xs text-muted-foreground">
                  {s.character_name}
                </span>
              </div>
            </button>
          ))
        )}
      </div>
    </div>
  );

  return (
    <div className="flex h-[calc(100dvh-4rem)]">
      {/* Desktop sidebar */}
      <aside className="hidden w-72 shrink-0 border-r bg-card/40 md:block">
        {sidebar}
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85%] bg-card shadow-xl animate-pop-in">
            <button
              className="absolute right-3 top-3 rounded-full p-1 text-muted-foreground"
              onClick={() => setDrawerOpen(false)}
              aria-label="关闭会话列表"
            >
              <X className="h-5 w-5" />
            </button>
            {sidebar}
          </div>
        </div>
      )}

      {/* Main chat column */}
      <main className="flex min-w-0 flex-1 flex-col">
        {/* Chat header */}
        <div className="flex h-14 shrink-0 items-center gap-2 border-b px-3">
          <button
            className="rounded-full p-1 text-muted-foreground hover:bg-accent md:hidden"
            onClick={() => setDrawerOpen(true)}
            aria-label="打开会话列表"
          >
            <Menu className="h-5 w-5" />
          </button>
          {activeSession ? (
            <>
              <Avatar
                src={activeSession.character_avatar}
                alt={activeSession.character_name}
                emoji={emojiFor({
                  id: activeSession.character_id,
                  species: activeSession.character_species,
                })}
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">
                  {activeSession.title}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {activeSession.character_name}
                </div>
              </div>
              <Button
                size="icon"
                variant="ghost"
                onClick={() => openRename(activeSession)}
                title="重命名"
              >
                <Pencil className="h-4 w-4" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => setDeleteTarget(activeSession)}
                title="删除会话"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-between">
              <span className="text-sm font-semibold">聊天</span>
              <Button size="sm" variant="ghost" onClick={startNewChat}>
                <Plus className="h-4 w-4" />
                新聊天
              </Button>
            </div>
          )}
        </div>

        {/* Messages */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto scrollbar-thin px-3 py-4"
        >
          {!user ? null : loadingMessages ? (
            <div className="flex h-full items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            </div>
          ) : messages.length === 0 ? (
            <EmptyChat
              hasSession={!!activeSession}
              onStart={startNewChat}
            />
          ) : (
            <div className="mx-auto flex max-w-2xl flex-col gap-3">
              {messages.map((m) => (
                <MessageBubble key={m.id} message={m} onRetry={retry} />
              ))}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Input */}
        {activeId && (
          <div className="shrink-0 border-t bg-card/40 p-3">
            <div className="mx-auto flex max-w-2xl items-end gap-2">
              <Textarea
                autoResize
                rows={1}
                value={input}
                placeholder={
                  streaming ? "对方正在回复…" : "说点什么吧，Enter 发送"
                }
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    send();
                  }
                }}
                disabled={streaming}
                className="max-h-40"
              />
              <Button
                size="icon"
                onClick={send}
                disabled={streaming || !input.trim()}
                aria-label="发送"
                className="h-11 w-11 shrink-0"
              >
                <Send className="h-4 w-4" />
              </Button>
            </div>
            <p className="mx-auto mt-1 max-w-2xl text-center text-[11px] text-muted-foreground/60">
              Enter 发送 · Shift+Enter 换行
            </p>
          </div>
        )}
      </main>

      {/* Rename dialog */}
      <Dialog
        open={!!renameTarget}
        onClose={() => setRenameTarget(null)}
        title="重命名会话"
      >
        <Input
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          maxLength={120}
          autoFocus
          onKeyDown={(e) => {
            if (e.key === "Enter") confirmRename();
          }}
        />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setRenameTarget(null)}>
            取消
          </Button>
          <Button onClick={confirmRename} disabled={busy || !renameValue.trim()}>
            保存
          </Button>
        </div>
      </Dialog>

      {/* Delete confirm dialog */}
      <Dialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        title="删除会话？"
        description="删除后聊天记录将无法恢复，请确认。"
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
            取消
          </Button>
          <Button variant="destructive" onClick={confirmDelete} disabled={busy}>
            确认删除
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

function EmptyChat({
  hasSession,
  onStart,
}: {
  hasSession: boolean;
  onStart: () => void;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center text-center">
      <div className="text-5xl animate-bounce-soft">🐾</div>
      <p className="mt-4 text-muted-foreground">
        {hasSession ? "还没有消息，打个招呼吧" : "选择一个会话，或开始一段新对话"}
      </p>
      {!hasSession && (
        <Button className="mt-4" onClick={onStart}>
          <MessageCircle className="h-4 w-4" />
          去挑一只毛孩子
        </Button>
      )}
    </div>
  );
}

function MessageBubble({
  message,
  onRetry,
}: {
  message: UiMessage;
  onRetry: () => void;
}) {
  const isUser = message.role === "user";
  const failed = message.pending === "error";
  const streaming = message.pending === "streaming";

  if (isUser) {
    return (
      <div className="flex justify-end animate-pop-in">
        <div className="bubble-tail-right max-w-[80%] rounded-2xl rounded-br-sm bg-primary px-4 py-2.5 text-sm text-primary-foreground shadow-sm">
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2.5 animate-pop-in">
      <div className="flex flex-col">
        <div
          className={cn(
            "bubble-tail-left max-w-[80%] rounded-2xl rounded-bl-sm bg-card px-4 py-2.5 text-sm shadow-sm border",
            failed && "border-destructive/40",
          )}
        >
          {streaming && !message.content ? (
            <span className="inline-flex gap-1">
              <Dot delay="0ms" />
              <Dot delay="150ms" />
              <Dot delay="300ms" />
            </span>
          ) : (
            <p className="whitespace-pre-wrap break-words">
              {message.content}
              {streaming && <span className="ml-0.5 animate-pulse">▍</span>}
            </p>
          )}
        </div>

        {message.source === "local" && !streaming && !failed && (
          <span className="mt-1 ml-1 self-start rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
            本地演示
          </span>
        )}

        {failed && (
          <button
            onClick={onRetry}
            className="mt-1 ml-1 self-start text-xs font-medium text-destructive underline-offset-2 hover:underline"
          >
            回复失败，点击重试
          </button>
        )}
      </div>
    </div>
  );
}

function Dot({ delay }: { delay: string }) {
  return (
    <span
      className="h-1.5 w-1.5 rounded-full bg-muted-foreground"
      style={{ animation: `typing-bounce 1s ${delay} infinite` }}
    />
  );
}
