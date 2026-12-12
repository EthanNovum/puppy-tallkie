import { Link } from "react-router-dom";
import { MessageCircle } from "lucide-react";
import type { Character } from "../lib/types";
import { emojiFor, speciesLabel } from "../lib/characters";
import { Avatar } from "./Avatar";
import { Button } from "./ui/button";
import { cn } from "../lib/utils";

interface CharacterCardProps {
  character: Character;
  onStartChat?: (character: Character) => void;
}

export function CharacterCard({ character, onStartChat }: CharacterCardProps) {
  return (
    <div className="flex flex-col rounded-3xl border bg-card p-5 shadow-sm transition-all duration-200 hover:-translate-y-1 hover:shadow-lg">
      <div className="flex items-start justify-between">
        <Avatar
          src={character.avatar}
          alt={character.name}
          emoji={emojiFor(character)}
          size="lg"
          className="shadow-sm"
        />
        <span
          className={cn(
            "rounded-full px-2.5 py-1 text-xs font-medium",
            character.species === "cat"
              ? "bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300"
              : "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
          )}
        >
          {speciesLabel(character.species)}
        </span>
      </div>

      <div className="mt-4">
        <h3 className="text-lg font-bold">{character.name}</h3>
        <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
          {character.personality}
        </p>
      </div>

      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <Button
          size="sm"
          className="flex-auto"
          onClick={() => onStartChat?.(character)}
        >
          <MessageCircle className="h-4 w-4" />
          开始聊天
        </Button>
        <Link
          to={`/characters/${character.id}`}
          aria-label={`查看 ${character.name} 的详情`}
          className="inline-flex h-8 flex-auto items-center justify-center whitespace-nowrap rounded-full bg-secondary px-3 text-xs font-medium text-secondary-foreground transition-colors hover:bg-secondary/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          查看人设
        </Link>
      </div>
    </div>
  );
}
