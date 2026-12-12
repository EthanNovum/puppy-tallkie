import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, MessageCircle } from "lucide-react";
import { api } from "../lib/api";
import type { Character } from "../lib/types";
import { emojiFor, speciesLabel } from "../lib/characters";
import { useAuth } from "../context/AuthContext";
import { Avatar } from "../components/Avatar";
import { Button } from "../components/ui/button";

export function CharacterDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [character, setCharacter] = useState<Character | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { user } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    api
      .getCharacter(id)
      .then(setCharacter)
      .catch((e) => setError(e instanceof Error ? e.message : "加载失败"))
      .finally(() => setLoading(false));
  }, [id]);

  const startChat = async () => {
    if (!character) return;
    if (!user) {
      navigate("/login", { state: { from: `/characters/${character.id}` } });
      return;
    }
    const session = await api.createSession(character.id);
    navigate(`/chat/${session.id}`);
  };

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  if (error || !character) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <p className="text-destructive">{error ?? "角色不存在"}</p>
        <Link to="/" className="mt-4 inline-block text-sm underline">
          返回角色墙
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <Link
        to="/"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> 返回角色墙
      </Link>

      <div className="mt-5 flex items-center gap-4">
        <Avatar
          src={character.avatar}
          alt={character.name}
          emoji={emojiFor(character)}
          size="xl"
        />
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-3xl font-bold">{character.name}</h1>
            <span className="rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-foreground">
              {speciesLabel(character.species)}
            </span>
          </div>
          <p className="mt-1 text-muted-foreground">{character.personality}</p>
        </div>
      </div>

      <Button className="mt-6 w-full" size="lg" onClick={startChat}>
        <MessageCircle className="h-5 w-5" />
        {user ? "开始聊天" : "登录后开始聊天"}
      </Button>

      <section className="mt-8 space-y-5">
        <InfoBlock title="说话风格" content={character.speaking_style} />
        <InfoBlock title="背景故事" content={character.backstory} />
        <InfoBlock title="完整提示词" content={character.system_prompt} mono />
      </section>
    </div>
  );
}

function InfoBlock({
  title,
  content,
  mono,
}: {
  title: string;
  content: string;
  mono?: boolean;
}) {
  return (
    <div className="rounded-3xl border bg-card p-5">
      <h2 className="text-sm font-semibold text-muted-foreground">{title}</h2>
      <div
        className={
          mono
            ? "mt-2 whitespace-pre-wrap break-words rounded-2xl bg-muted p-4 font-mono text-xs leading-relaxed text-foreground/90"
            : "mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed"
        }
      >
        {content}
      </div>
    </div>
  );
}
