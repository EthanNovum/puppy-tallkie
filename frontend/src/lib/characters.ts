import type { Character, Species } from "./types";

export const SPECIES_EMOJI: Record<Species, string> = {
  cat: "🐱",
  dog: "🐶",
};

export const CHARACTER_EMOJI: Record<string, string> = {
  mijang: "🐱",
  dango: "🐈",
  boss: "🐈‍⬛",
  wangcai: "🐕",
  doudou: "🐶",
  general: "🦮",
};

export function emojiFor(character: { id: string; species: Species }): string {
  return (
    CHARACTER_EMOJI[character.id] ??
    SPECIES_EMOJI[character.species] ??
    "🐾"
  );
}

export const SPECIES_LABEL: Record<Species, string> = {
  cat: "猫猫",
  dog: "狗狗",
};

export function speciesLabel(species: Species): string {
  return SPECIES_LABEL[species] ?? species;
}
