export type UserProfile = {
  name: string;
  displayName: string;
  email: string;
  phone: string;
  occupation: string;
  company: string;
  website: string;
  location: string;
  timezone: string;
  language: string;
  interests: string;
  bio: string;
  avatar: string;
};

export type ProfileConversationSummary = {
  id: string;
  profile: "Fast" | "Thinking";
  updatedAt: number;
  messages: { role: "user" | "assistant" }[];
};

export const defaultProfile: UserProfile = {
  name: "mahdis",
  displayName: "Mahdis",
  email: "developer@orvix.local",
  phone: "+1 (555) 019-2834",
  occupation: "Designer, student",
  company: "Orvix Systems",
  website: "https://orvix.dev",
  location: "Global",
  timezone: "UTC",
  language: "English",
  interests: "research, coding, music, chess",
  bio: "",
  avatar: "",
};

export const emptyProfile: UserProfile = {
  name: "",
  displayName: "",
  email: "",
  phone: "",
  occupation: "",
  company: "",
  website: "",
  location: "",
  timezone: "",
  language: "",
  interests: "",
  bio: "",
  avatar: "",
};

export function normalizeProfile(value: unknown, fallback: UserProfile = defaultProfile): UserProfile {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const result = { ...fallback };
  for (const key of Object.keys(emptyProfile) as (keyof UserProfile)[]) {
    const raw = source[key];
    if (typeof raw !== "string") continue;
    if (key === "avatar") {
      result.avatar = /^data:image\/(png|jpeg|webp);base64,/i.test(raw) && raw.length < 800_000 ? raw : "";
    } else {
      result[key] = raw.trim().slice(0, key === "bio" ? 500 : key === "interests" ? 250 : 160);
    }
  }
  return result;
}

export function profileInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "O";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
