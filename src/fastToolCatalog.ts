import { Behavior, Type } from "@google/genai";
import type { FunctionDeclaration, Schema } from "@google/genai";

export type FastToolCatalogOptions = {
  desktopEnabled?: boolean;
};

const s = (description?: string): Schema => (description ? { type: Type.STRING, description } : { type: Type.STRING });
const i = (description?: string): Schema => (description ? { type: Type.INTEGER, description } : { type: Type.INTEGER });
const n = (description?: string): Schema => (description ? { type: Type.NUMBER, description } : { type: Type.NUMBER });
const b = (description?: string): Schema => (description ? { type: Type.BOOLEAN, description } : { type: Type.BOOLEAN });
const en = (values: string[], description?: string): Schema => ({ type: Type.STRING, enum: values, ...(description ? { description } : {}) });
const arr = (items: Schema, description?: string): Schema => ({ type: Type.ARRAY, items, ...(description ? { description } : {}) });
const obj = (properties: Record<string, Schema>, required?: string[], description?: string): Schema => ({
  type: Type.OBJECT,
  properties,
  ...(required?.length ? { required } : {}),
  ...(description ? { description } : {}),
});

const fn = (name: string, description: string, properties: Record<string, Schema>, required: string[] = []): FunctionDeclaration => ({
  name,
  description,
  behavior: Behavior.NON_BLOCKING,
  parameters: obj(properties, required),
});

const WINDOW_ACTIONS = ["focus", "minimize", "maximize", "restore", "close"];
const WINDOW_LAYOUTS = ["maximized", "minimized", "normal", "focus", "left", "right", "top_left", "top_right", "bottom_left", "bottom_right"];
const TILE_LAYOUTS = ["left", "right", "top_left", "top_right", "bottom_left", "bottom_right"];

const BROWSER_ACTIONS = [
  "tab_open", "tab_activate", "tab_close", "tab_duplicate", "tab_move", "tab_pin", "tab_mute", "tab_restore",
  "navigate", "search", "back", "forward", "reload", "zoom",
  "window_create", "window_focus", "window_minimize", "window_maximize", "window_restore", "window_resize", "window_close",
  "group_create", "group_add", "group_remove", "group_update", "group_move",
  "click", "type", "key", "scroll", "select", "check", "drag", "wait", "upload",
  "media_play", "media_pause", "media_seek", "media_mute", "media_volume",
  "youtube_search", "youtube_select", "youtube_pause", "youtube_resume",
  "bookmark_create", "bookmark_update", "bookmark_delete", "history_delete",
  "download_start", "download_pause", "download_resume", "download_cancel",
];

const DESKTOP_ACTIONS = [
  "launch", "focus", "minimize", "maximize", "restore", "close",
  "invoke", "click", "type", "key", "select", "check", "scroll",
];

const SYSTEM_ACTIONS = [
  "volume_get", "volume_set", "volume_change", "volume_mute", "volume_unmute", "volume_toggle_mute",
  "brightness_get", "brightness_set", "brightness_change",
  "media_play_pause", "media_next", "media_previous", "media_stop",
  "open_settings", "system_vitals",
  "lock_screen", "sleep", "restart", "shutdown",
];

const TINY_SIGNALS = [
  "battery_percent", "on_ac", "charging", "window_state", "active_app", "idle_seconds",
  "browser_tab", "browser_video", "media_session", "volume_percent", "muted", "brightness_percent",
  "always", "active_seconds", "app_active_seconds", "fullscreen", "browser_download",
  "file_exists", "folder_new_file", "network_online", "cpu_percent", "memory_percent", "disk_free_percent",
];

const WATCH_SIGNALS = [
  "brightness_percent", "volume_percent", "muted", "battery_percent", "charging", "on_ac",
  "network_online", "fullscreen", "active_app", "cpu_percent", "memory_percent", "disk_free_percent", "file_exists",
];

const TINY_ACTION_TYPES = ["notify", "shutdown", "open_url", "open_path", "focus_app", "minimize_app"];

export function buildFastToolDeclarations(options: FastToolCatalogOptions = {}): FunctionDeclaration[] {
  const declarations: FunctionDeclaration[] = [
    // Information & search
    fn("get_weather", "Get current weather and short forecast for one named city.", {
      location: s("City name and country/region."),
    }, ["location"]),

    fn("web_search", "Search the web in English for current facts, biographies, recent news, curriculum details, or official docs. Dynamically pick distinct sub-angles needed (e.g. background, major works, recent updates) and batch 2-3 complementary queries in parallel, then follow with read_web_page on key returned URLs.", {
      query: s("Concise English search query."),
      refresh: b("Bypass short cache for fresh results."),
    }, ["query"]),

    fn("read_web_page", "Read full readable text (including JS-rendered pages) from a public HTTPS URL. Batch 2-4 authoritative open article/doc URLs in parallel after web_search to verify details, background, and recent developments before giving a final answer.", {
      url: s("Exact HTTPS URL to read."),
      offset: i("Character offset for continuing long pages."),
      query: s("Optional heading/term to jump near."),
    }, ["url"]),

    fn("recall_companion_memories", "Recall explicitly saved user preferences or past personal notes (read-only).", {
      query: s("Short topic to recall."),
    }, ["query"]),

    // System hardware & OS controls
    fn("system_control", "Control Windows volume, brightness, global media playback, Settings pages, PC vitals, or approval-gated power actions.", {
      action: en(SYSTEM_ACTIONS, "Control operation. lock_screen/sleep/restart/shutdown require approval."),
      level: i("Target 0-100 percentage for volume_set or brightness_set."),
      delta: i("Relative percentage change (e.g. 10 or -15) for volume_change/brightness_change."),
      page: s("Settings section for open_settings: wifi, bluetooth, display, sound, battery, power, apps, storage, windowsupdate, privacy, notifications."),
    }, ["action"]),

    fn("get_pc_status", "Read live active window, open apps, battery, volume, brightness, and media state.", {}),

    // Long/heavy async background delegation
    fn("delegate_background_task", "Hand off heavy/long coding, deep research, or multi-step workflows to Orvix Agent in the background while keeping voice responsive.", {
      goal: s("Complete, unambiguous goal for the background runner."),
      kind: en(["coding", "research", "pc_workflow"], "Task category."),
      context: s("Relevant context, URLs, or constraints from voice chat."),
      workspace: s("Optional project directory path for coding/file tasks."),
    }, ["goal", "kind"]),

    fn("manage_background_task", "Check status, steer, or cancel a running background task.", {
      action: en(["status", "steer", "cancel"]),
      jobId: s("Optional jobId or taskId (defaults to latest active job)."),
      instruction: s("New steering guidance when action is steer."),
    }, ["action"]),

    // Browser control
    fn("browser_observe", "Inspect Chrome tabs, windows, page controls/links, bookmarks, history, or downloads.", {
      scope: en(["browser", "page", "bookmarks", "history", "downloads", "sessions"]),
      target: s("Optional tab or window ref."),
      query: s("Filter query for history/bookmarks/page."),
      cursor: s("Pagination cursor."),
      screenshot: b("Include visible screenshot if needed."),
    }, ["scope"]),

    fn("browser_act", "Execute a structured Chrome action using fresh refs/candidateIds from browser_observe.", {
      action: en(BROWSER_ACTIONS),
      target: s("Tab ref or 'focused'."),
      args: obj({
        ref: s(), destinationRef: s(), url: s(), query: s(), text: s(), replace: b(),
        key: s(), value: s(), enabled: b(), x: n(), y: n(), seconds: n(), volume: n(),
        index: i(), windowRef: s(), tabRefs: arr(s()), groupRef: s(), title: s(),
        color: en(["grey", "blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"]),
        collapsed: b(), width: i(), height: i(), left: i(), top: i(), factor: n(),
        candidateId: s(), targetTitle: s(), tabPolicy: en(["reuse", "new"]),
        parentRef: s(), timeoutMs: i(), files: arr(s()),
      }),
      expect: obj({
        kind: en(["url", "search_query", "text", "value", "checked", "visible", "download", "media_state"]),
        value: s(),
        ref: s(),
      }, ["kind"]),
    }, ["action"]),

    // Window & local file/clipboard tools
    fn("manage_window", "Focus, minimize, maximize, restore, or close an open desktop app window.", {
      action: s(`One of: ${WINDOW_ACTIONS.join(", ")}. Defaults to focus.`),
      appName: s("Application name (e.g. Chrome, Code, Notepad)."),
      title: s("Optional window title filter."),
      handle: i("Exact window handle when known."),
    }, ["appName"]),

    fn("list_directory", "List files and folders inside a local directory.", {
      directory: s("Directory path (or Desktop/Downloads/Documents shortcut)."),
    }, ["directory"]),

    fn("search_files", "Find local files matching a filename/glob query.", {
      query: s(),
      directory: s(),
    }, ["query"]),

    fn("search_content", "Search text content inside approved local workspace files.", {
      query: s(),
    }, ["query"]),

    fn("read_file", "Read text content of a local file.", {
      path: s(),
    }, ["path"]),

    fn("write_file", "Write or update a local text file (approval-gated).", {
      path: s(),
      content: s(),
    }, ["path", "content"]),

    fn("manage_clipboard", "Read or copy text to the Windows clipboard.", {
      action: s("read or write"),
      text: s("Text to write when action is write."),
    }, ["action"]),

    // Textbooks
    fn("search_class10_textbook", "Search Bangladesh NCTB Class 9-10 Bangla science textbooks by bookId (e.g. physics, chemistry, biology, mathematics, higher-mathematics, ict, bangladesh-global-studies). First run on a book indexes the official PDF; combine with web_search/read_web_page if curriculum updates are needed.", {
      bookId: s("Textbook ID: physics, chemistry, biology, mathematics, higher-mathematics, ict, bangladesh-global-studies, bangla-literature, bangla-grammar, english-for-today, english-grammar, islamic-studies, career-education, physical-education, bangla-supplementary."),
      query: s("Short Bangla/Banglish or topic phrase (e.g. chapter title or key term)."),
    }, ["bookId", "query"]),

    fn("read_class10_textbook_pages", "Read OCR text for 1-based PDF page numbers returned by search_class10_textbook.", {
      bookId: s("Matching textbook bookId."),
      pages: arr(i("1-based PDF page numbers to read.")),
    }, ["bookId", "pages"]),

    // Tiny Agents & Workflows
    fn("draft_tiny_agent", "Draft or update a reviewable Tiny Agent automation rule (requires user approval to activate).", {
      id: s(),
      name: s(),
      match: en(["all", "any"]),
      conditions: arr(obj({
        signal: en(TINY_SIGNALS),
        comparator: en(["eq", "neq", "lt", "lte", "gt", "gte", "contains"]),
        value_number: n(),
        value_boolean: b(),
        value_text: s(),
        target: s(),
        scope: en(["any", "all"]),
        field: s(),
      }, ["signal", "comparator"])),
      hold_seconds: i(),
      repeat_seconds: i(),
      action_type: en(TINY_ACTION_TYPES),
      notification_text: s(),
      action_target: s(),
      actions: arr(obj({ type: en(TINY_ACTION_TYPES), target: s(), message: s() }, ["type"])),
      schedule: obj({
        mode: en(["always", "daily", "window", "once"]),
        timezone: s(),
        start: s(),
        end: s(),
        days: arr(i()),
        at: n(),
        missed: en(["skip", "catch_up"]),
      }, ["mode"]),
      policy: obj({
        maxPerDay: i(),
        cooldownSeconds: i(),
        deferFullscreen: b(),
        expiresAfterSeconds: i(),
        discardRecovered: b(),
        quietHours: obj({ enabled: b(), start: s(), end: s() }, ["enabled"]),
      }),
      fire_on_approval: b(),
      trigger: obj({
        type: en(["change"]),
        settleSeconds: n(),
        watches: arr(obj({
          signal: en(WATCH_SIGNALS),
          target: s(),
          minDelta: n(),
          direction: en(["any", "increase", "decrease"]),
          evaluation: en(["settled", "window"]),
          windowSeconds: n(),
        }, ["signal"])),
      }, ["type", "watches"]),
      condition_json: s(),
      district: en(["workshop", "garden", "library", "harbor"]),
      incident_json: s(),
    }, ["name", "match"]),

    fn("manage_tiny_agent", "List, inspect, review, pause, resume, snooze, or manage Tiny Agent rules.", {
      action: en(["list", "approve", "pause", "resume", "delete", "cancel_shutdown", "snooze", "clear_snooze", "duplicate", "preview", "inspect", "review", "stop_all"]),
      id: s(),
      seconds: i(),
    }, ["action"]),

    fn("tiny_workflow_capabilities", "Inspect supported step types and tools for Tiny Workflows.", {}),

    fn("draft_tiny_workflow", "Draft or update a reviewable multi-step Tiny Workflow JSON.", {
      definition_json: s(),
      id: s(),
      revision: i(),
      request_id: s(),
    }, ["definition_json", "request_id"]),

    fn("inspect_tiny_workflow", "Inspect Tiny Workflow definitions, runs, and step outputs.", {
      id: s(),
      run_id: s(),
      after: i(),
    }),

    fn("manage_tiny_workflow", "Approve, start, pause, resume, cancel, answer, or manage a Tiny Workflow.", {
      action: en(["approve", "start", "pause", "resume", "cancel", "retry", "duplicate", "disable", "review", "answer", "resolve", "repair", "update_run"]),
      id: s(),
      run_id: s(),
      revision: i(),
      request_id: s(),
      question_id: s(),
      step_id: s(),
      accepted: b(),
      answer: s(),
      new_revision: i(),
    }, ["action", "revision", "request_id"]),
  ];

  if (options.desktopEnabled) {
    declarations.push(
      fn("open_in_explorer", "Open a folder or reveal a file in Windows File Explorer.", {
        path: s(),
        mode: en(["open", "reveal"]),
      }, ["path"]),

      fn("open_local_file", "Open a local file in its default Windows app and optionally position its window.", {
        path: s(),
        windowState: en(WINDOW_LAYOUTS),
        handle: i(),
      }, ["path"]),

      fn("position_window", "Snap/position a previously opened file window to a screen layout.", {
        handle: i(),
        layout: en(TILE_LAYOUTS),
      }, ["handle", "layout"]),

      fn("desktop_observe", "Inspect desktop UI elements, apps, or open windows.", {
        scope: en(["apps", "windows", "page"]),
        target: s(),
        query: s(),
        screenshot: b(),
      }, ["scope"]),

      fn("desktop_act", "Launch or interact with desktop applications and controls.", {
        action: en(DESKTOP_ACTIONS),
        target: s(),
        appName: s(),
        executablePath: s(),
        args: obj({
          ref: s(),
          text: s(),
          replace: b(),
          enabled: b(),
          key: s(),
          direction: en(["up", "down"]),
          x: n(),
          y: n(),
          generation: i(),
        }),
        expect: obj({
          kind: en(["value", "text", "checked", "visible", "window_title"]),
          ref: s(),
          value: s(),
        }, ["kind", "value"]),
      }, ["action"]),
    );
  }

  return declarations;
}
