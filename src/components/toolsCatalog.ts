import skillRegistry from "../../electron/agent/skills/registry.json";

export type ToolScope = "agent" | "skill" | "fast" | "custom";

export type ToolCategory =
  | "Code & Files"
  | "Workspace & Shell"
  | "Browser & Visuals"
  | "Web & Research"
  | "Communication"
  | "Subagents & Memory"
  | "Desktop & System"
  | "Automation & Study"
  | "Design & Motion"
  | "Engineering & QA"
  | "Custom";

export interface CatalogToolItem {
  id: string;
  key: string;
  name: string;
  description: string;
  prompt: string;
  scope: ToolScope;
  category: ToolCategory;
  badge?: string;
  searchText: string;
  custom?: boolean;
}

export interface CustomToolRecord {
  id: string;
  name: string;
  description: string;
  prompt: string;
  category?: ToolCategory;
}

type RawSkillEntry = {
  id: string;
  name: string;
  description: string;
  file: string;
  designProfile?: string;
  forDesignProfile?: string;
};

type AgentToolSeed = Omit<CatalogToolItem, "scope" | "searchText">;
type FastToolSeed = Omit<CatalogToolItem, "scope" | "searchText">;

function makeSearchText(parts: Array<string | undefined>): string {
  return parts.filter(Boolean).join(" ").toLowerCase();
}

function skillCategory(skill: RawSkillEntry): ToolCategory {
  if (
    ["website_design", "website_design_medium", "website_design_max", "website_layout_options", "website_full_architecture", "website_motion_max", "design_language", "app_design_max", "visual_composition", "svg_authoring", "gsap", "scrolltrigger", "lenis", "gsap_svg", "gsap_text", "threejs", "gltf_assets"].includes(
      skill.id,
    )
  ) {
    return "Design & Motion";
  }
  if (["bug_repair", "browser_verification", "change_review", "project_testing", "refactor", "task_planning"].includes(skill.id)) {
    return "Engineering & QA";
  }
  return "Web & Research";
}

function skillBadge(skill: RawSkillEntry): string {
  const profile = skill.designProfile ?? skill.forDesignProfile;
  if (!profile) return "Core";
  if (profile === "max") return "MAX";
  if (profile === "app") return "App";
  if (profile === "medium") return "Medium";
  if (profile === "normal") return "Default";
  return profile;
}

const AGENT_TOOL_SEEDS: AgentToolSeed[] = [
  // Code & Files
  { id: "tool-read", key: "read", name: "Read file", description: "Read UTF-8 workspace files with exact line ranges and hashes.", prompt: "Read and explain the structure of ", category: "Code & Files" },
  { id: "tool-read-ranges", key: "read_file_ranges", name: "Read file ranges", description: "Batch-read multiple focused line ranges across files in one call.", prompt: "Inspect these file line ranges together: ", category: "Code & Files" },
  { id: "tool-edit", key: "edit", name: "Surgical edit", description: "Edit existing text files cleanly using exact matching context.", prompt: "Edit this file to ", category: "Code & Files" },
  { id: "tool-write", key: "write", name: "Write file", description: "Create or overwrite UTF-8 files cleanly by path.", prompt: "Create or update this file: ", category: "Code & Files" },
  { id: "tool-delete-file", key: "delete_file", name: "Delete file", description: "Remove obsolete workspace files safely with restore checkpoints.", prompt: "Safely delete the unused file ", category: "Code & Files" },
  { id: "tool-apply-patch-batch", key: "apply_patch_batch", name: "Patch batch", description: "Apply multiple reviewed file mutations together under one approval.", prompt: "Apply a multi-file patch for ", category: "Code & Files" },
  { id: "tool-semantic-rename", key: "semantic_rename", name: "Semantic rename", description: "Rename a TypeScript/JavaScript symbol safely across its project.", prompt: "Semantically rename symbol ", category: "Code & Files" },
  { id: "tool-glob", key: "glob", name: "Find files (glob)", description: "Locate workspace files and paths rapidly using native ripgrep.", prompt: "Find all files matching ", category: "Code & Files" },
  { id: "tool-grep", key: "grep", name: "Search code (grep)", description: "Search patterns and exact line numbers across workspace files.", prompt: "Search the codebase for ", category: "Code & Files" },
  { id: "tool-find-symbol", key: "find_symbol", name: "Find symbol", description: "Resolve declarations and references for an identifier.", prompt: "Find where this symbol is declared and used: ", category: "Code & Files" },
  { id: "tool-semantic-code", key: "semantic_code", name: "Semantic inspect", description: "Inspect definitions, types, and compiler-resolved references.", prompt: "Inspect compiler types and references for ", category: "Code & Files" },
  { id: "tool-create-folder", key: "create_folder", name: "Create folder", description: "Create new directories along an explicit path.", prompt: "Create project folder ", category: "Code & Files" },

  // Workspace & Shell
  { id: "tool-open-workspace", key: "open_workspace", name: "Open workspace", description: "Mount and index a project folder for agent analysis and edits.", prompt: "Open the project workspace at ", category: "Workspace & Shell" },
  { id: "tool-list-roots", key: "list_roots", name: "List local roots", description: "List project directories, desktop folders, and accessible drives.", prompt: "List available project folders on this computer.", category: "Workspace & Shell" },
  { id: "tool-project-brief", key: "project_brief", name: "Project brief", description: "Read manifests, READMEs, and project instructions.", prompt: "Read the project brief and manifests for this workspace.", category: "Workspace & Shell" },
  { id: "tool-project-map", key: "project_map", name: "Project map", description: "Build and query file structure, imports, and caller graphs.", prompt: "Generate a structural project map of the workspace.", category: "Workspace & Shell" },
  { id: "tool-project-setup", key: "project_setup", name: "Project setup", description: "Inspect package scripts, runtime versions, and build commands.", prompt: "Inspect scripts and runtime setup for this project.", category: "Workspace & Shell" },
  { id: "tool-get-context", key: "get_context", name: "Ranked context", description: "Fetch ranked source excerpts, callers, tests, and evidence for a goal.", prompt: "Gather ranked source context for ", category: "Workspace & Shell" },
  { id: "tool-shell", key: "shell", name: "Shell & background terminal", description: "Run terminal commands with real-time streaming in the Terminal Artifact panel.", prompt: "Run terminal command ", category: "Workspace & Shell" },
  { id: "tool-verify", key: "verify", name: "Verify check", description: "Execute build, test, or lint checks and record pass/fail evidence.", prompt: "Run verification checks for ", category: "Workspace & Shell" },
  { id: "tool-verify-native", key: "verify_native", name: "Native verify", description: "Verify Windows system sensors and desktop notification delivery.", prompt: "Verify native desktop workflow ", category: "Workspace & Shell" },
  { id: "tool-git-status", key: "git_status", name: "Git status", description: "Inspect repository branch, tracked changes, and working tree state.", prompt: "Check git status and summarize uncommitted changes.", category: "Workspace & Shell" },
  { id: "tool-create-checkpoint", key: "create_checkpoint", name: "Save checkpoint", description: "Snapshot modified workspace files before risky refactors.", prompt: "Create a named workspace checkpoint before editing.", category: "Workspace & Shell" },
  { id: "tool-rollback-checkpoint", key: "rollback_checkpoint", name: "Rollback checkpoint", description: "Restore workspace files back to a saved checkpoint.", prompt: "Roll back to the latest checkpoint.", category: "Workspace & Shell" },
  { id: "tool-list-checkpoints", key: "list_checkpoints", name: "List checkpoints", description: "Review saved turn checkpoints and modified file counts.", prompt: "List saved workspace checkpoints.", category: "Workspace & Shell" },

  // Browser & Visuals
  { id: "tool-browser", key: "browser", name: "Orvix browser", description: "Open URLs or local apps in the built-in browser pane, click, fill, and read DOM snapshots.", prompt: "Open and test in the Orvix browser: ", category: "Browser & Visuals" },
  { id: "tool-preview-server", key: "preview_server", name: "Preview server", description: "Start and track a managed local dev or static preview server.", prompt: "Start a local preview server for ", category: "Browser & Visuals" },
  { id: "tool-preview", key: "preview", name: "Viewport preview", description: "Measure desktop/mobile layout, console errors, LCP/CLS, and screenshots.", prompt: "Preview the running site across desktop and mobile viewports: ", category: "Browser & Visuals" },
  { id: "tool-test-page", key: "test_page", name: "Headless page test", description: "Run headless Playwright flow steps and state assertions on a local site.", prompt: "Run a Playwright user-flow test for ", category: "Browser & Visuals" },
  { id: "tool-design-brief", key: "design_brief", name: "Design brief", description: "Define subject-specific layout, typography, and visual direction before coding.", prompt: "Create a visual design brief for ", category: "Browser & Visuals" },
  { id: "tool-find-images", key: "find_images", name: "Find images", description: "Search curated web photography and visual image candidates.", prompt: "Find clean high-resolution images for ", category: "Browser & Visuals" },
  { id: "tool-read-image", key: "read_image", name: "Inspect image", description: "Analyze workspace PNG/JPEG/WebP screenshots or visual assets.", prompt: "Inspect and critique the image at ", category: "Browser & Visuals" },

  // Web & Research
  { id: "tool-web-search", key: "web_search", name: "Web search", description: "Search live docs, package releases, APIs, and technical references.", prompt: "Search the web for documentation and examples on ", category: "Web & Research" },
  { id: "tool-fetch-webpage", key: "fetch_webpage", name: "Fetch webpage", description: "Extract clean readable text or Markdown from an HTTP/HTTPS URL.", prompt: "Fetch and summarize key technical details from ", category: "Web & Research" },
  { id: "tool-google-maps", key: "google_maps_research", name: "Google Maps research", description: "Extract local businesses, ratings, hours, websites, and lead scores.", prompt: "Research businesses on Google Maps for ", category: "Web & Research" },

  // Communication
  { id: "tool-send-email", key: "send_email", name: "Send email", description: "Draft and send Gmail messages with optional CC, BCC, and attachments.", prompt: "Draft and send an email to ", category: "Communication" },
  { id: "tool-check-inbox", key: "check_inbox", name: "Check inbox", description: "List recent or unread Gmail messages and UIDs via IMAP.", prompt: "Check my recent unread Gmail messages.", category: "Communication" },
  { id: "tool-read-email", key: "read_email", name: "Read email", description: "Read full body content and metadata for an email message UID.", prompt: "Read email UID ", category: "Communication" },
  { id: "tool-wa-contacts", key: "whatsapp_get_contacts", name: "WhatsApp contacts", description: "Search connected WhatsApp contacts, phone numbers, and statuses.", prompt: "Search WhatsApp contacts for ", category: "Communication" },
  { id: "tool-wa-chats", key: "whatsapp_list_chats", name: "WhatsApp chats", description: "List recent WhatsApp chats and unread message counts.", prompt: "List my recent active WhatsApp chats.", category: "Communication" },
  { id: "tool-wa-read", key: "whatsapp_read_messages", name: "WhatsApp messages", description: "Read conversation history from a WhatsApp contact or group.", prompt: "Read recent WhatsApp messages with ", category: "Communication" },
  { id: "tool-wa-send", key: "whatsapp_send_message", name: "WhatsApp send", description: "Send a WhatsApp message via the rate-limited companion queue.", prompt: "Send a WhatsApp message to ", category: "Communication" },
  { id: "tool-wa-search", key: "whatsapp_search_history", name: "WhatsApp search", description: "Search past WhatsApp conversations for keywords or links.", prompt: "Search WhatsApp history for ", category: "Communication" },

  // Subagents & Memory
  { id: "tool-subagent", key: "subagent", name: "Delegate subagent", description: "Run bounded parallel subagents in shared or isolated staging workspaces.", prompt: "Launch a subagent to ", category: "Subagents & Memory" },
  { id: "tool-merge-subagent", key: "merge_subagent", name: "Merge subagent", description: "Merge changes cleanly from a staging subagent back into the workspace.", prompt: "Review and merge subagent session ", category: "Subagents & Memory" },
  { id: "tool-list-sessions", key: "list_sessions", name: "List sessions", description: "List past Agent tasks and Home conversations with timestamps.", prompt: "List my recent Orvix sessions.", category: "Subagents & Memory" },
  { id: "tool-query-session", key: "query_session", name: "Query session", description: "Extract past answers, decisions, or findings from another session.", prompt: "Query prior session for details on ", category: "Subagents & Memory" },
  { id: "tool-record-finding", key: "record_finding", name: "Record finding", description: "Save verified facts, decisions, or failed hypotheses to the task ledger.", prompt: "Record key architectural decision: ", category: "Subagents & Memory" },
  { id: "tool-read-ledger", key: "read_ledger", name: "Read memory ledger", description: "Inspect recorded decisions, discoveries, and checkpoints for this turn.", prompt: "Inspect the current task memory ledger.", category: "Subagents & Memory" },
  { id: "tool-list-evidence", key: "list_evidence", name: "List evidence", description: "Browse archived tool results, file snapshots, and logs.", prompt: "List recorded execution evidence for this turn.", category: "Subagents & Memory" },
  { id: "tool-read-evidence", key: "read_evidence", name: "Read evidence", description: "Retrieve full paginated output for an archived evidence ID.", prompt: "Read full output for evidence ", category: "Subagents & Memory" },
  { id: "tool-list-skills", key: "list_skills", name: "List skills", description: "Query registered bundled Orvix workflows available for this profile.", prompt: "List available Orvix skills for this task.", category: "Subagents & Memory" },
  { id: "tool-read-skill", key: "read_skill", name: "Read skill", description: "Load the full specialized SKILL.md guide before execution.", prompt: "Read and follow skill ", category: "Subagents & Memory" },

  // Desktop & System
  { id: "tool-desktop-observe", key: "desktop_observe", name: "Desktop observe", description: "Inspect open Windows apps and UI Automation element trees.", prompt: "Inspect open Windows desktop applications and windows.", category: "Desktop & System" },
  { id: "tool-desktop-act", key: "desktop_act", name: "Desktop act", description: "Launch, focus, click, or type inside native Windows applications.", prompt: "Interact with desktop app ", category: "Desktop & System" },
  { id: "tool-device-status", key: "device_status", name: "Device status", description: "Read CPU, memory, disk, display, and system environment info.", prompt: "Check local Windows system vitals and resources.", category: "Desktop & System" },
  { id: "tool-runtime-inspect", key: "runtime_inspect", name: "Runtime inspect", description: "Inspect listening ports, running processes, and browser targets.", prompt: "Inspect running processes and active local ports.", category: "Desktop & System" },
  { id: "tool-inspect-storage", key: "inspect_storage", name: "Inspect storage", description: "Measure and rank folder sizes across a local directory.", prompt: "Measure folder disk usage inside ", category: "Desktop & System" },
  { id: "tool-computer-cmd", key: "run_computer_command", name: "Computer command", description: "Run an explicit host command outside project workspace boundaries.", prompt: "Run computer command: ", category: "Desktop & System" },
];

const FAST_TOOL_SEEDS: FastToolSeed[] = [
  { id: "fast-browser-control", key: "browser_act / browser_observe", name: "Chrome browser control", description: "Manage tabs and windows, inspect pages, YouTube search/playback, bookmarks, and downloads.", prompt: "Use Chrome browser control in Fast mode to: ", category: "Browser & Visuals" },
  { id: "fast-web-search", key: "web_search / read_web_page", name: "Live web lookup", description: "Run parallel web searches and read JS-rendered public URLs cleanly.", prompt: "Search the web and summarize current information about ", category: "Web & Research" },
  { id: "fast-weather", key: "get_weather", name: "Weather forecast", description: "Fetch current conditions and short forecast for any city.", prompt: "What is the current weather and forecast in ", category: "Web & Research" },
  { id: "fast-memories", key: "recall_companion_memories", name: "Companion memory recall", description: "Recall saved user preferences and personal notes across chats.", prompt: "Recall what I previously saved about ", category: "Subagents & Memory" },
  { id: "fast-system-control", key: "system_control", name: "Windows volume, brightness & media", description: "Adjust audio/brightness, control media keys, open Settings pages, or run gated power actions.", prompt: "Adjust Windows settings: ", category: "Desktop & System" },
  { id: "fast-pc-status", key: "get_pc_status", name: "Live PC status", description: "Check foreground window, battery, volume, brightness, and media state.", prompt: "Check my current PC status and active window.", category: "Desktop & System" },
  { id: "fast-manage-window", key: "manage_window / position_window", name: "Window layout & tiling", description: "Focus, snap left/right/quadrant, minimize, maximize, or close app windows.", prompt: "Arrange open desktop windows: ", category: "Desktop & System" },
  { id: "fast-files-clipboard", key: "list_directory / manage_clipboard", name: "Quick files & clipboard", description: "Browse local folders, search files, open in Explorer, and read/copy clipboard text.", prompt: "Inspect local folder or clipboard for ", category: "Desktop & System" },
  { id: "fast-delegate-bg", key: "delegate_background_task", name: "Background agent handoff", description: "Delegate long coding, research, or PC workflows in the background while keeping Fast/Voice free.", prompt: "Run a background task to ", category: "Automation & Study" },
  { id: "fast-tiny-agents", key: "draft_tiny_agent / manage_tiny_agent", name: "Tiny Agents watcher", description: "Draft, inspect, pause, or trigger rule-based system and app watchers.", prompt: "Create a Tiny Agent rule that ", category: "Automation & Study" },
  { id: "fast-tiny-workflows", key: "draft_tiny_workflow / manage_tiny_workflow", name: "Tiny Workflows", description: "Author and run multi-step automated desktop and browser workflows.", prompt: "Build a multi-step Tiny Workflow to ", category: "Automation & Study" },
  { id: "fast-textbook", key: "search_class10_textbook", name: "NCTB Class 9–10 textbooks", description: "Search indexed Bangladesh Class 9–10 science and general textbooks by topic.", prompt: "Look up in Class 9-10 textbooks: ", category: "Automation & Study" },
];

const BUILT_IN_AGENT_TOOLS: CatalogToolItem[] = AGENT_TOOL_SEEDS.map(seed => ({
  ...seed,
  scope: "agent",
  badge: "Agent",
  searchText: makeSearchText([seed.key, seed.name, seed.description, seed.category, "agent"]),
}));

const BUNDLED_SKILLS: CatalogToolItem[] = (skillRegistry as RawSkillEntry[]).map(skill => {
  const category = skillCategory(skill);
  const badge = skillBadge(skill);
  return {
    id: `skill-${skill.id}`,
    key: skill.id,
    name: skill.name,
    description: skill.description,
    prompt: `Load and follow the ${skill.id} skill for: `,
    scope: "skill",
    category,
    badge,
    searchText: makeSearchText([skill.id, skill.name, skill.description, category, badge, "skill"]),
  };
});

const FAST_TOOLS: CatalogToolItem[] = FAST_TOOL_SEEDS.map(seed => ({
  ...seed,
  scope: "fast",
  badge: "Fast",
  searchText: makeSearchText([seed.key, seed.name, seed.description, seed.category, "fast", "voice"]),
}));

export const BUILT_IN_CATALOG: CatalogToolItem[] = [
  ...BUILT_IN_AGENT_TOOLS,
  ...BUNDLED_SKILLS,
  ...FAST_TOOLS,
];

export const TOOL_CATEGORIES: ToolCategory[] = [
  "Code & Files",
  "Workspace & Shell",
  "Browser & Visuals",
  "Design & Motion",
  "Engineering & QA",
  "Web & Research",
  "Communication",
  "Subagents & Memory",
  "Desktop & System",
  "Automation & Study",
  "Custom",
];

export function buildCustomCatalogItem(custom: CustomToolRecord): CatalogToolItem {
  const category = custom.category ?? "Custom";
  return {
    id: custom.id,
    key: "custom",
    name: custom.name,
    description: custom.description || "Custom prompt template stored on this device.",
    prompt: custom.prompt,
    scope: "custom",
    category,
    badge: "Custom",
    custom: true,
    searchText: makeSearchText([custom.name, custom.description, custom.prompt, category, "custom"]),
  };
}
