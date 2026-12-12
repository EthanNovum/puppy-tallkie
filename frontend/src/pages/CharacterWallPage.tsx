import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import type { Character } from "../lib/types";
import { useAuth } from "../context/AuthContext";
import { CharacterCard } from "../components/CharacterCard";

export function CharacterWallPage() {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const { user } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    api
      .listCharacters()
      .then(setCharacters)
      .catch((e) =>
        setError(e instanceof Error ? e.message : "加载角色失败"),
      )
      .finally(() => setLoading(false));
  }, []);

  const startChat = useCallback(
    async (character: Character) => {
      if (!user) {
        navigate("/login", { state: { from: "/" } });
        return;
      }
      if (startingId) return;
      setStartingId(character.id);
      try {
        const session = await api.createSession(character.id);
        navigate(`/chat/${session.id}`);
      } catch (e) {
        setError(e instanceof Error ? e.message : "创建会话失败");
        setStartingId(null);
      }
    },
    [user, navigate, startingId],
  );

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <div className="text-center">
        <h1 className="text-3xl font-bold tracking-tight">
          今天想和谁聊聊天？🐾
        </h1>
        <p className="mt-2 text-muted-foreground">
          挑一只猫猫或狗狗，开始你的毛茸茸陪伴
        </p>
      </div>

      {loading ? (
        <div className="mt-16 flex justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      ) : error && characters.length === 0 ? (
        <p className="mt-16 text-center text-destructive">{error}</p>
      ) : (
        <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-3">
          {characters.map((c) => (
            <CharacterCard
              key={c.id}
              character={c}
              onStartChat={startChat}
            />
          ))}
        </div>
      )}

      {error && characters.length > 0 && (
        <p className="mt-4 text-center text-sm text-destructive">{error}</p>
      )}
    </div>
  );
}
