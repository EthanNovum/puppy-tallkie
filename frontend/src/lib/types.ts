export interface User {
  id: string;
  email: string;
}

export type Species = "cat" | "dog";

export interface Character {
  id: string;
  name: string;
  species: Species;
  personality: string;
  speaking_style: string;
  backstory: string;
  system_prompt: string;
  avatar: string;
}

export interface Session {
  id: string;
  character_id: string;
  character_name: string;
  character_avatar: string;
  character_species: Species;
  title: string;
  created_at: string;
  updated_at: string;
}

export type MessageRole = "user" | "assistant";
export type MessageSource = "llm" | "local" | null;

export interface Message {
  id: string;
  session_id: string;
  role: MessageRole;
  content: string;
  source: MessageSource;
  created_at: string;
}

/** Local-only UI extension for the streaming / failed assistant bubble. */
export interface UiMessage extends Message {
  pending?: "streaming" | "error";
}
