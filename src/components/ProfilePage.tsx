import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, DragEvent, FormEvent, KeyboardEvent } from "react";
import {
  AlertCircle,
  Briefcase,
  Building2,
  Camera,
  Check,
  Clock,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  Languages,
  Mail,
  MapPin,
  Phone,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  User,
  X,
} from "lucide-react";
import { formatDateTime } from "../dateFormat";
import { savedUserProfile } from "../userProfileContext";
import {
  defaultProfile,
  emptyProfile,
  normalizeProfile,
  profileInitials,
  type ProfileConversationSummary,
  type UserProfile,
} from "../profileHelpers";
import "./profile-page.css";

export { defaultProfile, emptyProfile, normalizeProfile, profileInitials };
export type { ProfileConversationSummary, UserProfile };

const COMMON_TIMEZONES = [
  "UTC",
  "Asia/Dhaka",
  "America/New_York",
  "America/Los_Angeles",
  "America/Chicago",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Asia/Kolkata",
  "Australia/Sydney",
];

const COMMON_LANGUAGES = [
  "English",
  "Bangla",
  "Spanish",
  "French",
  "German",
  "Japanese",
  "Arabic",
  "Hindi",
  "Portuguese",
  "Chinese",
];

function isValidEmail(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

function isValidWebsite(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    return Boolean(url.hostname && url.hostname.includes("."));
  } catch {
    return false;
  }
}

function normalizeWebsiteHref(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function formatLocalTimeForZone(timezone: string): string | null {
  const tz = timezone.trim();
  if (!tz) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: tz,
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(new Date());
  } catch {
    return null;
  }
}

function parseInterestList(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildMarkdownBio(profile: UserProfile): string {
  const name = profile.displayName.trim() || profile.name.trim() || "Orvix User";
  const lines: string[] = [`# ${name}`];
  const roleLine = [profile.occupation.trim(), profile.company.trim()].filter(Boolean).join(" · ");
  if (roleLine) lines.push(`**${roleLine}**`);
  if (profile.bio.trim()) lines.push("", profile.bio.trim());
  const meta: string[] = [];
  if (profile.location.trim()) meta.push(`- **Location:** ${profile.location.trim()}`);
  if (profile.timezone.trim()) meta.push(`- **Time zone:** ${profile.timezone.trim()}`);
  if (profile.language.trim()) meta.push(`- **Language:** ${profile.language.trim()}`);
  if (profile.website.trim()) meta.push(`- **Website:** ${normalizeWebsiteHref(profile.website)}`);
  if (profile.email.trim()) meta.push(`- **Email:** ${profile.email.trim()}`);
  if (meta.length) lines.push("", ...meta);
  const interests = parseInterestList(profile.interests);
  if (interests.length) {
    lines.push("", `**Skills & Interests:** ${interests.map((item) => `\`${item}\``).join(" · ")}`);
  }
  return lines.join("\n");
}

function buildPublishableHtml(profile: UserProfile): string {
  const name = escapeHtml(profile.displayName.trim() || profile.name.trim() || "Orvix User");
  const role = escapeHtml([profile.occupation.trim(), profile.company.trim()].filter(Boolean).join(" · "));
  const bio = escapeHtml(profile.bio.trim() || "Personal workspace profile.");
  const interests = parseInterestList(profile.interests);
  const chipsHtml = interests.map((item) => `<span class="chip">${escapeHtml(item)}</span>`).join("");
  const websiteHref = profile.website.trim() ? escapeHtml(normalizeWebsiteHref(profile.website)) : "";
  const avatarHtml = profile.avatar
    ? `<img src="${profile.avatar}" alt="${name}" />`
    : `<span>${escapeHtml(profileInitials(profile.displayName || profile.name))}</span>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${name} — Profile</title>
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;padding:32px 16px;background:#0b0c10;color:#eef0f6;font-family:Inter,system-ui,-apple-system,sans-serif}
  .card{width:min(100%,680px);padding:36px;border-radius:24px;background:linear-gradient(160deg,#1a1b22,#121318);border:1px solid rgba(255,255,255,.1);box-shadow:0 24px 60px rgba(0,0,0,.5)}
  .head{display:flex;align-items:center;gap:20px;padding-bottom:24px;border-bottom:1px solid rgba(255,255,255,.08)}
  .avatar{width:80px;height:80px;border-radius:20px;overflow:hidden;display:grid;place-items:center;background:#2a2d3d;font-size:26px;font-weight:800;flex:none}
  .avatar img{width:100%;height:100%;object-fit:cover}
  h1{margin:0;font-size:26px;letter-spacing:-.03em}
  .role{margin:6px 0 0;color:#aeb3c2;font-size:14px}
  .bio{margin:22px 0;color:#d6d9e3;font-size:15px;line-height:1.7;white-space:pre-wrap}
  .chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
  .chip{padding:5px 12px;border-radius:999px;background:rgba(135,147,255,.12);border:1px solid rgba(135,147,255,.25);color:#d6deff;font-size:12px}
  .meta{display:flex;flex-wrap:wrap;gap:14px;margin-top:24px;padding-top:18px;border-top:1px solid rgba(255,255,255,.08);color:#989dab;font-size:13px}
  a{color:#9cb8ff;text-decoration:none}
</style>
</head>
<body>
  <article class="card">
    <div class="head">
      <div class="avatar">${avatarHtml}</div>
      <div><h1>${name}</h1>${role ? `<p class="role">${role}</p>` : ""}</div>
    </div>
    <p class="bio">${bio}</p>
    ${chipsHtml ? `<div class="chips">${chipsHtml}</div>` : ""}
    <div class="meta">
      ${profile.location.trim() ? `<span>📍 ${escapeHtml(profile.location.trim())}</span>` : ""}
      ${profile.timezone.trim() ? `<span>🕒 ${escapeHtml(profile.timezone.trim())}</span>` : ""}
      ${profile.language.trim() ? `<span>🌐 ${escapeHtml(profile.language.trim())}</span>` : ""}
      ${websiteHref ? `<a href="${websiteHref}" target="_blank" rel="noreferrer">🔗 ${escapeHtml(profile.website.trim())}</a>` : ""}
      ${profile.email.trim() ? `<a href="mailto:${escapeHtml(profile.email.trim())}">✉️ ${escapeHtml(profile.email.trim())}</a>` : ""}
    </div>
  </article>
</body>
</html>`;
}

export default function ProfilePage({
  profile,
  conversations,
  projectCount,
  onSave,
}: {
  profile: UserProfile;
  conversations: ProfileConversationSummary[];
  projectCount: number;
  onSave: (value: UserProfile) => void;
}) {
  const [draft, setDraft] = useState<UserProfile>(profile);
  const [viewMode, setViewMode] = useState<"edit" | "preview">("edit");
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [copiedKey, setCopiedKey] = useState<"markdown" | "json" | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [isDraggingPhoto, setIsDraggingPhoto] = useState(false);
  const [newInterest, setNewInterest] = useState("");
  const photoRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(profile);
  }, [profile]);

  const update = (field: keyof UserProfile, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setNotice(null);
    setConfirmReset(false);
  };

  const fields = Object.keys(emptyProfile) as (keyof UserProfile)[];
  const dirty = fields.some((field) => draft[field] !== profile[field]);
  const filledCount = fields.filter((field) => draft[field].trim().length > 0).length;
  const completenessPercent = Math.round((filledCount / fields.length) * 100);

  const emailValid = isValidEmail(draft.email);
  const websiteValid = isValidWebsite(draft.website);
  const nameValid = draft.name.trim().length > 0;
  const formValid = nameValid && emailValid && websiteValid;

  const displayLabel = draft.displayName.trim() || draft.name.trim() || "Your identity";
  const handleSlug = (draft.name.trim() || draft.displayName.trim() || "orvix")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  const deviceTimezone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    []
  );
  const activeLocalTime = formatLocalTimeForZone(draft.timezone || deviceTimezone);

  const stats = useMemo(() => {
    let fastChats = 0;
    let thinkingChats = 0;
    let userPrompts = 0;
    let assistantReplies = 0;
    let latestActivity: number | null = null;
    for (const c of conversations) {
      if (c.profile === "Fast") fastChats++;
      else thinkingChats++;
      if (latestActivity === null || c.updatedAt > latestActivity) latestActivity = c.updatedAt;
      for (const m of c.messages) {
        if (m.role === "user") userPrompts++;
        else assistantReplies++;
      }
    }
    return {
      totalChats: conversations.length,
      fastChats,
      thinkingChats,
      userPrompts,
      assistantReplies,
      latestActivity,
    };
  }, [conversations]);

  const checklist = [
    { id: "section-identity", label: "Identity", done: Boolean(draft.name.trim() && draft.displayName.trim()) },
    { id: "section-contact", label: "Contact", done: Boolean(draft.email.trim() || draft.website.trim() || draft.location.trim()) },
    { id: "section-work", label: "Work & Bio", done: Boolean(draft.occupation.trim() && draft.bio.trim()) },
    { id: "section-prefs", label: "Preferences", done: Boolean(draft.timezone.trim() && draft.language.trim()) },
    { id: "photo-upload", label: "Photo", done: Boolean(draft.avatar) },
  ];

  const interestChips = useMemo(() => parseInterestList(draft.interests), [draft.interests]);

  const addInterestChip = () => {
    const clean = newInterest.trim().replace(/,/g, "");
    if (!clean) return;
    if (interestChips.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setNewInterest("");
      return;
    }
    const next = [...interestChips, clean].join(", ").slice(0, 250);
    update("interests", next);
    setNewInterest("");
  };

  const removeInterestChip = (chipToRemove: string) => {
    const next = interestChips.filter((c) => c !== chipToRemove).join(", ");
    update("interests", next);
  };

  const handleInterestKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addInterestChip();
    }
  };

  const processPhotoFile = (file?: File) => {
    if (!file) return;
    if (!/image\/(png|jpeg|webp)/.test(file.type) || file.size > 5_000_000) {
      setNotice({ text: "Choose a PNG, JPG, or WebP image under 5 MB.", error: true });
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 256;
        canvas.height = 256;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Image processing unavailable");
        const side = Math.min(image.naturalWidth, image.naturalHeight);
        context.drawImage(
          image,
          (image.naturalWidth - side) / 2,
          (image.naturalHeight - side) / 2,
          side,
          side,
          0,
          0,
          256,
          256
        );
        update("avatar", canvas.toDataURL("image/webp", 0.86));
        setNotice({ text: "Photo ready. Save changes to keep it." });
      } catch {
        setNotice({ text: "The photo could not be processed.", error: true });
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setNotice({ text: "The photo could not be opened.", error: true });
    };
    image.src = url;
  };

  const uploadPhoto = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    processPhotoFile(file);
  };

  const handlePhotoDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDraggingPhoto(false);
    processPhotoFile(event.dataTransfer.files?.[0]);
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!formValid) {
      setNotice({ text: "Please fix the highlighted fields before saving.", error: true });
      return;
    }
    const clean = normalizeProfile(draft, emptyProfile);
    onSave(clean);
    setDraft(clean);
    setNotice({ text: "Profile saved on this device." });
  };

  const exportProfileJson = () => {
    const blob = new Blob([JSON.stringify(profile, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `orvix-profile-${handleSlug || "user"}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice({ text: "Profile JSON exported." });
  };

  const exportPublishableCardHtml = () => {
    const html = buildPublishableHtml(draft);
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${handleSlug || "orvix"}-profile-card.html`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice({ text: "Publishable HTML profile card downloaded." });
  };

  const copyToClipboard = async (kind: "markdown" | "json") => {
    const text = kind === "markdown" ? buildMarkdownBio(draft) : JSON.stringify(savedUserProfile(draft), null, 2);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setNotice({ text: "Could not copy to clipboard.", error: true });
    }
  };

  const importProfile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 1_000_000) {
      setNotice({ text: "Profile files must be under 1 MB.", error: true });
      return;
    }
    try {
      const imported = normalizeProfile(JSON.parse(await file.text()), emptyProfile);
      if (!imported.name) throw new Error("Missing name");
      setDraft(imported);
      setConfirmReset(false);
      setNotice({ text: "Profile loaded. Review it and save changes." });
    } catch {
      setNotice({ text: "This is not a valid Orvix profile file.", error: true });
    }
  };

  const resetProfile = () => {
    onSave({ ...emptyProfile });
    setDraft({ ...emptyProfile });
    setConfirmReset(false);
    setNotice({ text: "Profile details cleared from this device." });
  };

  const jumpToSection = (id: string) => {
    if (id === "photo-upload") {
      photoRef.current?.click();
      return;
    }
    setViewMode("edit");
    window.requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const contextSnapshot = useMemo(() => JSON.stringify(savedUserProfile(draft), null, 2), [draft]);

  return (
    <div className="profile-shell">
      <div className="page-header">
        <div>
          <div className="page-eyebrow">
            <span />
            IDENTITY &amp; WORKSPACE
          </div>
          <h1>Your profile</h1>
          <p>
            Manage your personal details, workspace preferences, and publishable bio card. Everything stays stored locally on this device.
          </p>
        </div>
        <div className="profile-top-actions">
          <div className="profile-tab-switch" role="tablist" aria-label="Profile view mode">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "edit"}
              className={viewMode === "edit" ? "is-active" : ""}
              onClick={() => setViewMode("edit")}
            >
              <Edit3 size={13} /> Edit Profile
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "preview"}
              className={viewMode === "preview" ? "is-active" : ""}
              onClick={() => setViewMode("preview")}
            >
              <Eye size={13} /> Publishable Card
            </button>
          </div>
        </div>
      </div>

      {/* Hero Card */}
      <section className="profile-hero-card" aria-label="Profile summary">
        <div className="profile-hero-banner">
          <div className="profile-hero-banner-badges">
            <span className="profile-pill-badge is-live">
              <span className="profile-pill-badge-dot" /> Local-First
            </span>
            <span className="profile-pill-badge">{completenessPercent}% Complete</span>
          </div>
        </div>
        <div className="profile-hero-body">
          <div className="profile-hero-identity">
            <div
              className={`profile-avatar-dropzone${isDraggingPhoto ? " is-dragging" : ""}`}
              role="button"
              tabIndex={0}
              aria-label="Upload or change profile photo"
              onClick={() => photoRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  photoRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingPhoto(true);
              }}
              onDragLeave={() => setIsDraggingPhoto(false)}
              onDrop={handlePhotoDrop}
            >
              <div className="profile-avatar-inner">
                {draft.avatar ? <img src={draft.avatar} alt={displayLabel} /> : profileInitials(displayLabel)}
                <div className="profile-avatar-overlay">
                  <Camera size={16} />
                  <span>{draft.avatar ? "Change" : "Upload"}</span>
                </div>
              </div>
            </div>

            <div className="profile-hero-copy">
              <div className="profile-hero-name-row">
                <h2>{displayLabel}</h2>
                {handleSlug && <span className="profile-hero-handle">@{handleSlug}</span>}
              </div>
              <p className="profile-hero-role">
                {[draft.occupation.trim(), draft.company.trim()].filter(Boolean).join(" · ") ||
                  "Add your role and organization to personalize your workspace"}
              </p>
              <div className="profile-hero-meta">
                {draft.location.trim() && (
                  <span className="profile-meta-chip">
                    <MapPin size={12} /> {draft.location.trim()}
                  </span>
                )}
                {activeLocalTime && (
                  <span className="profile-meta-chip">
                    <Clock size={12} /> {activeLocalTime} ({draft.timezone.trim() || deviceTimezone})
                  </span>
                )}
                {draft.language.trim() && (
                  <span className="profile-meta-chip">
                    <Languages size={12} /> {draft.language.trim()}
                  </span>
                )}
                {draft.website.trim() && websiteValid && (
                  <a
                    className="profile-meta-chip"
                    href={normalizeWebsiteHref(draft.website)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Globe size={12} /> {draft.website.trim()} <ExternalLink size={10} />
                  </a>
                )}
              </div>
            </div>
          </div>

          <div className="profile-hero-photo-controls">
            <input
              ref={photoRef}
              hidden
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={uploadPhoto}
            />
            <button type="button" className="profile-btn-quiet" onClick={() => photoRef.current?.click()}>
              <Camera size={14} /> {draft.avatar ? "Change photo" : "Add photo"}
            </button>
            {draft.avatar && (
              <button type="button" className="profile-btn-quiet" onClick={() => update("avatar", "")}>
                <Trash2 size={14} /> Remove
              </button>
            )}
          </div>
        </div>
      </section>

      {viewMode === "preview" ? (
        <section className="profile-publish-card" aria-label="Publishable profile card preview">
          <div className="profile-publish-header">
            <div className="profile-publish-avatar">
              {draft.avatar ? <img src={draft.avatar} alt={displayLabel} /> : profileInitials(displayLabel)}
            </div>
            <div className="profile-publish-title">
              <h2>{displayLabel}</h2>
              <p>
                {[draft.occupation.trim(), draft.company.trim()].filter(Boolean).join(" · ") ||
                  "Orvix Workspace Member"}
              </p>
            </div>
          </div>

          <p className="profile-publish-bio">
            {draft.bio.trim() ||
              "No bio added yet. Switch to Edit Profile to write a short introduction about your work, focus, and interests."}
          </p>

          {interestChips.length > 0 && (
            <div className="profile-chips-container">
              {interestChips.map((chip) => (
                <span key={chip} className="profile-chip">
                  {chip}
                </span>
              ))}
            </div>
          )}

          <div className="profile-publish-grid">
            {draft.location.trim() && (
              <div className="profile-publish-detail">
                <MapPin size={14} />
                <span>{draft.location.trim()}</span>
              </div>
            )}
            {draft.timezone.trim() && (
              <div className="profile-publish-detail">
                <Clock size={14} />
                <span>
                  {draft.timezone.trim()}
                  {activeLocalTime ? ` · ${activeLocalTime}` : ""}
                </span>
              </div>
            )}
            {draft.email.trim() && (
              <div className="profile-publish-detail">
                <Mail size={14} />
                <span>{draft.email.trim()}</span>
              </div>
            )}
            {draft.website.trim() && (
              <div className="profile-publish-detail">
                <Globe size={14} />
                <span>{draft.website.trim()}</span>
              </div>
            )}
            {draft.language.trim() && (
              <div className="profile-publish-detail">
                <Languages size={14} />
                <span>{draft.language.trim()}</span>
              </div>
            )}
            {draft.phone.trim() && (
              <div className="profile-publish-detail">
                <Phone size={14} />
                <span>{draft.phone.trim()}</span>
              </div>
            )}
          </div>

          <div className="profile-publish-actions">
            <button type="button" className="profile-btn-primary" onClick={exportPublishableCardHtml}>
              <Download size={14} /> Download Publishable Card (.html)
            </button>
            <button type="button" className="profile-btn-quiet" onClick={() => void copyToClipboard("markdown")}>
              {copiedKey === "markdown" ? <Check size={14} /> : <FileText size={14} />}
              {copiedKey === "markdown" ? "Copied Markdown" : "Copy Markdown Bio"}
            </button>
            <button type="button" className="profile-btn-quiet" onClick={() => void copyToClipboard("json")}>
              {copiedKey === "json" ? <Check size={14} /> : <Copy size={14} />}
              {copiedKey === "json" ? "Copied JSON" : "Copy Profile JSON"}
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Bento Overview */}
          <section className="profile-bento-grid" aria-label="Profile completeness and workspace stats">
            <div className="profile-bento-card">
              <div className="profile-bento-header">
                <h3>Profile completeness</h3>
                <span>
                  {filledCount} of {fields.length} fields · {completenessPercent}%
                </span>
              </div>
              <div className="profile-strength-track" aria-hidden="true">
                <div className="profile-strength-fill" style={{ width: `${completenessPercent}%` }} />
              </div>
              <div className="profile-checklist">
                {checklist.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`profile-check-pill${item.done ? " is-done" : ""}`}
                    onClick={() => jumpToSection(item.id)}
                  >
                    {item.done ? <Check size={11} /> : <Plus size={11} />}
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="profile-bento-card">
              <div className="profile-bento-header">
                <h3>Workspace activity</h3>
                <span>{stats.latestActivity ? `Active ${formatDateTime(stats.latestActivity)}` : "No chats yet"}</span>
              </div>
              <div className="profile-stats-grid">
                <div className="profile-stat-box">
                  <strong>{stats.totalChats}</strong>
                  <span>Conversations</span>
                  <small>
                    {stats.fastChats} Fast · {stats.thinkingChats} Thinking
                  </small>
                </div>
                <div className="profile-stat-box">
                  <strong>{projectCount}</strong>
                  <span>Projects</span>
                  <small>Local workspaces</small>
                </div>
                <div className="profile-stat-box">
                  <strong>{stats.userPrompts}</strong>
                  <span>Prompts sent</span>
                  <small>{stats.assistantReplies} replies</small>
                </div>
                <div className="profile-stat-box">
                  <strong>{interestChips.length}</strong>
                  <span>Topics &amp; skills</span>
                  <small>Used for context</small>
                </div>
              </div>
            </div>
          </section>

          {/* Main Form */}
          <form className="profile-form-card" onSubmit={save} noValidate>
            <div className="profile-form-grid">
              <div id="section-identity" className="profile-section-divider is-first">
                <div>
                  <h3>Identity</h3>
                  <p>How your name appears in the sidebar, greetings, and publishable card.</p>
                </div>
              </div>

              <div className="profile-input-group">
                <label htmlFor="profile-name">
                  Full name <span className="is-required">*</span>
                </label>
                <div className="profile-input-wrap">
                  <span className="profile-input-icon">
                    <User size={14} />
                  </span>
                  <input
                    id="profile-name"
                    autoComplete="name"
                    required
                    maxLength={80}
                    className={!nameValid ? "has-error" : ""}
                    value={draft.name}
                    onChange={(e) => update("name", e.target.value)}
                    placeholder="Your full name"
                  />
                </div>
                {!nameValid && (
                  <span className="profile-field-hint is-error">Full name is required.</span>
                )}
              </div>

              <div className="profile-input-group">
                <label htmlFor="profile-display-name">Display name</label>
                <div className="profile-input-wrap">
                  <span className="profile-input-icon">
                    <Sparkles size={14} />
                  </span>
                  <input
                    id="profile-display-name"
                    maxLength={80}
                    value={draft.displayName}
                    onChange={(e) => update("displayName", e.target.value)}
                    placeholder="Preferred short name or greeting"
                  />
                </div>
                <span className="profile-field-hint">Shown in greetings and your sidebar badge.</span>
              </div>

              <div id="section-contact" className="profile-section-divider">
                <div>
                  <h3>Contact &amp; presence</h3>
                  <p>Reference details for your local profile and optional shareable card.</p>
                </div>
              </div>

              <div className="profile-input-group">
                <label htmlFor="profile-email">Email address</label>
                <div className="profile-input-wrap">
                  <span className="profile-input-icon">
                    <Mail size={14} />
                  </span>
                  <input
                    id="profile-email"
                    type="email"
                    autoComplete="email"
                    maxLength={160}
                    className={!emailValid ? "has-error" : ""}
                    value={draft.email}
                    onChange={(e) => update("email", e.target.value)}
                    placeholder="you@example.com"
                  />
                </div>
                {!emailValid && (
                  <span className="profile-field-hint is-error">Enter a valid email address.</span>
                )}
              </div>

              <div className="profile-input-group">
                <label htmlFor="profile-phone">Phone number</label>
                <div className="profile-input-wrap">
                  <span className="profile-input-icon">
                    <Phone size={14} />
                  </span>
                  <input
                    id="profile-phone"
                    type="tel"
                    autoComplete="tel"
                    maxLength={40}
                    value={draft.phone}
                    onChange={(e) => update("phone", e.target.value)}
                    placeholder="+1 (555) 000-0000"
                  />
                </div>
              </div>

              <div className="profile-input-group">
                <label htmlFor="profile-location">Location</label>
                <div className="profile-input-wrap">
                  <span className="profile-input-icon">
                    <MapPin size={14} />
                  </span>
                  <input
                    id="profile-location"
                    autoComplete="address-level2"
                    maxLength={100}
                    value={draft.location}
                    onChange={(e) => update("location", e.target.value)}
                    placeholder="City, Country"
                  />
                </div>
              </div>

              <div className="profile-input-group">
                <div className="profile-input-label-row">
                  <label htmlFor="profile-website">Website or portfolio</label>
                  {draft.website.trim() && websiteValid && (
                    <a
                      className="profile-inline-action"
                      href={normalizeWebsiteHref(draft.website)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open link
                    </a>
                  )}
                </div>
                <div className="profile-input-wrap">
                  <span className="profile-input-icon">
                    <Globe size={14} />
                  </span>
                  <input
                    id="profile-website"
                    type="url"
                    autoComplete="url"
                    maxLength={160}
                    className={!websiteValid ? "has-error" : ""}
                    value={draft.website}
                    onChange={(e) => update("website", e.target.value)}
                    placeholder="https://your-site.com"
                  />
                </div>
                {!websiteValid && (
                  <span className="profile-field-hint is-error">Enter a valid domain or URL.</span>
                )}
              </div>

              <div id="section-work" className="profile-section-divider">
                <div>
                  <h3>Work, skills &amp; bio</h3>
                  <p>Context about what you build, research, and care about.</p>
                </div>
              </div>

              <div className="profile-input-group">
                <label htmlFor="profile-occupation">Role or occupation</label>
                <div className="profile-input-wrap">
                  <span className="profile-input-icon">
                    <Briefcase size={14} />
                  </span>
                  <input
                    id="profile-occupation"
                    autoComplete="organization-title"
                    maxLength={100}
                    value={draft.occupation}
                    onChange={(e) => update("occupation", e.target.value)}
                    placeholder="Designer, developer, researcher..."
                  />
                </div>
              </div>

              <div className="profile-input-group">
                <label htmlFor="profile-company">Organization</label>
                <div className="profile-input-wrap">
                  <span className="profile-input-icon">
                    <Building2 size={14} />
                  </span>
                  <input
                    id="profile-company"
                    autoComplete="organization"
                    maxLength={100}
                    value={draft.company}
                    onChange={(e) => update("company", e.target.value)}
                    placeholder="Company, studio, or team"
                  />
                </div>
              </div>

              <div className="profile-input-group is-full">
                <label htmlFor="profile-interest-add">Skills &amp; interests</label>
                {interestChips.length > 0 && (
                  <div className="profile-chips-container" aria-label="Selected skills and interests">
                    {interestChips.map((chip) => (
                      <span key={chip} className="profile-chip">
                        {chip}
                        <button
                          type="button"
                          aria-label={`Remove ${chip}`}
                          onClick={() => removeInterestChip(chip)}
                        >
                          <X size={10} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <div className="profile-chip-add-row">
                  <input
                    id="profile-interest-add"
                    maxLength={60}
                    value={newInterest}
                    onChange={(e) => setNewInterest(e.target.value)}
                    onKeyDown={handleInterestKeyDown}
                    placeholder="Add a skill or topic and press Enter (e.g. TypeScript, AI, Design)"
                  />
                  <button
                    type="button"
                    className="profile-btn-quiet"
                    onClick={addInterestChip}
                    disabled={!newInterest.trim()}
                  >
                    <Plus size={14} /> Add
                  </button>
                </div>
                <span className="profile-field-hint">
                  Stored as comma-separated tags ({draft.interests.length}/250 characters).
                </span>
              </div>

              <div className="profile-input-group is-full">
                <label htmlFor="profile-bio">About you</label>
                <textarea
                  id="profile-bio"
                  maxLength={500}
                  value={draft.bio}
                  onChange={(e) => update("bio", e.target.value)}
                  placeholder="Write a short bio about what you are working on, your goals, or how Orvix should tailor responses."
                />
                <span className="profile-field-hint">
                  <span>Used for your publishable card and assistant context.</span>
                  <span>{draft.bio.length}/500</span>
                </span>
              </div>

              <div id="section-prefs" className="profile-section-divider">
                <div>
                  <h3>Regional preferences</h3>
                  <p>Time zone and language context for dates, scheduling, and voice sessions.</p>
                </div>
              </div>

              <div className="profile-input-group">
                <div className="profile-input-label-row">
                  <label htmlFor="profile-timezone">Time zone</label>
                  <button
                    type="button"
                    className="profile-inline-action"
                    onClick={() => update("timezone", deviceTimezone)}
                  >
                    Use device ({deviceTimezone})
                  </button>
                </div>
                <div className="profile-input-wrap">
                  <span className="profile-input-icon">
                    <Clock size={14} />
                  </span>
                  <input
                    id="profile-timezone"
                    list="orvix-timezone-list"
                    maxLength={100}
                    value={draft.timezone}
                    onChange={(e) => update("timezone", e.target.value)}
                    placeholder={deviceTimezone}
                  />
                  <datalist id="orvix-timezone-list">
                    {COMMON_TIMEZONES.map((tz) => (
                      <option key={tz} value={tz} />
                    ))}
                  </datalist>
                </div>
                <span className="profile-field-hint">
                  {activeLocalTime ? `Local time: ${activeLocalTime}` : "Enter an IANA time zone like Asia/Dhaka or UTC."}
                </span>
              </div>

              <div className="profile-input-group">
                <label htmlFor="profile-language">Preferred language</label>
                <div className="profile-input-wrap">
                  <span className="profile-input-icon">
                    <Languages size={14} />
                  </span>
                  <input
                    id="profile-language"
                    list="orvix-language-list"
                    maxLength={80}
                    value={draft.language}
                    onChange={(e) => update("language", e.target.value)}
                    placeholder="e.g. English"
                  />
                  <datalist id="orvix-language-list">
                    {COMMON_LANGUAGES.map((lang) => (
                      <option key={lang} value={lang} />
                    ))}
                  </datalist>
                </div>
              </div>

              {/* Save Bar */}
              <div className={`profile-save-bar${dirty ? " is-dirty" : ""}`}>
                <span
                  className={`profile-save-message${notice?.error ? " is-error" : dirty ? " is-dirty" : ""}`}
                  aria-live="polite"
                >
                  {notice?.error && <AlertCircle size={14} />}
                  {notice?.text || (dirty ? "You have unsaved changes." : "")}
                </span>
                <button
                  type="button"
                  className="profile-btn-quiet"
                  disabled={!dirty}
                  onClick={() => {
                    setDraft(profile);
                    setNotice(null);
                  }}
                >
                  Discard
                </button>
                <button
                  type="submit"
                  className="profile-btn-primary"
                  disabled={!dirty || !formValid}
                >
                  <Check size={15} /> Save changes
                </button>
              </div>
            </div>
          </form>
        </>
      )}

      {/* AI Context Preview & Data Portability */}
      <section className="profile-secondary-grid" aria-label="AI context and data management">
        <div className="profile-utility-card">
          <h3>
            <ShieldCheck size={15} /> How Orvix sees your profile
          </h3>
          <p>
            Voice and agent sessions receive only the non-empty fields below as local reference context. Nothing leaves your device unless you export it.
          </p>
          <pre className="profile-context-preview">{contextSnapshot}</pre>
        </div>

        <div className="profile-utility-card">
          <h3>
            <Download size={15} /> Backup, export &amp; portability
          </h3>
          <p>
            Export your profile as JSON to back it up or move it between devices, or download a standalone HTML profile card ready to publish.
          </p>
          <div className="profile-utility-actions">
            <input
              ref={importRef}
              hidden
              type="file"
              accept="application/json,.json"
              onChange={importProfile}
            />
            <button type="button" className="profile-btn-quiet" onClick={exportProfileJson}>
              <Download size={14} /> Export JSON
            </button>
            <button type="button" className="profile-btn-quiet" onClick={() => importRef.current?.click()}>
              <Upload size={14} /> Import JSON
            </button>
            <button type="button" className="profile-btn-quiet" onClick={exportPublishableCardHtml}>
              <FileText size={14} /> Export HTML Card
            </button>
          </div>
        </div>
      </section>

      {/* Danger Zone */}
      <section className="profile-danger-zone" aria-label="Reset profile">
        <div>
          <strong>Clear local profile</strong>
          <p>Remove all saved personal details and your profile photo from this device.</p>
        </div>
        <div className="profile-top-actions">
          {confirmReset ? (
            <>
              <button type="button" className="profile-btn-quiet" onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
              <button type="button" className="profile-btn-danger" onClick={resetProfile}>
                <Trash2 size={14} /> Confirm clear
              </button>
            </>
          ) : (
            <button type="button" className="profile-btn-danger" onClick={() => setConfirmReset(true)}>
              Clear profile details
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
