import { useEffect, useState, useMemo } from "react";
import {
  Activity,
  CheckCircle2,
  AlertCircle,
  Clock,
  Cpu,
  FileCode2,
  FileText,
  Folder,
  Layers,
  MessageSquare,
  PieChart,
  RefreshCw,
  Search,
  Terminal,
  TrendingUp,
  Wrench,
  Zap,
  ExternalLink,
  ShieldCheck,
  X,
  Globe,
} from "lucide-react";
import type { AgentScorecard } from "../desktop";
import type { AgentTask } from "./agentTypes";
import { formatDateTime, formatShortDate } from "../dateFormat";
import "./insights-page.css";

export type TimeScope = "all" | "30d" | "7d" | "24h";

export interface ProjectInsight {
  id: string;
  name: string;
  createdAt: number;
}

export interface ConversationInsight {
  id: string;
  title: string;
  profile?: string;
  messages: Array<{ role: string; text?: string; createdAt?: number }>;
  createdAt?: number;
  updatedAt: number;
}

export type PageTarget = "home" | "dashboard" | "tiny-agents" | "tools" | "whatsapp" | "folders" | "recent" | "favorites" | "shared" | "reporting" | "settings" | "profile";

export interface InsightsPageProps {
  projects?: ProjectInsight[];
  conversations?: ConversationInsight[];
  onOpenConversation?: (id: string) => void;
  onNavigate?: (page: PageTarget) => void;
}

function formatDuration(ms: number | null | undefined): string {
  if (ms == null || isNaN(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  return `${(ms / 60000).toFixed(1)}m`;
}

function formatRelativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  return formatShortDate(timestamp);
}

function getToolIcon(name: string) {
  const lower = name.toLowerCase();
  if (lower.includes("command") || lower.includes("bash") || lower.includes("terminal") || lower.includes("exec")) {
    return <Terminal size={13} />;
  }
  if (lower.includes("write") || lower.includes("edit") || lower.includes("patch") || lower.includes("create")) {
    return <FileCode2 size={13} />;
  }
  if (lower.includes("read") || lower.includes("file") || lower.includes("cat") || lower.includes("view")) {
    return <FileText size={13} />;
  }
  if (lower.includes("browser") || lower.includes("web") || lower.includes("url") || lower.includes("search")) {
    return <Globe size={13} />;
  }
  if (lower.includes("ask") || lower.includes("question") || lower.includes("clarif")) {
    return <MessageSquare size={13} />;
  }
  return <Wrench size={13} />;
}

export default function InsightsPage({
  projects = [],
  conversations = [],
  onOpenConversation,
  onNavigate,
}: InsightsPageProps) {
  const [tasks, setTasks] = useState<AgentTask[]>([]);
  const [scorecard, setScorecard] = useState<AgentScorecard | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [timeScope, setTimeScope] = useState<TimeScope>("all");
  const [taskSearch, setTaskSearch] = useState("");
  const [taskStatusFilter, setTaskStatusFilter] = useState<"all" | "done" | "working" | "failed">("all");

  const loadData = async (isManual = false) => {
    if (isManual) setRefreshing(true);

    // 1. Load Agent Tasks
    try {
      let loadedTasks: AgentTask[] = [];
      if (window.orvixDesktop?.readAgentTasks) {
        const disk = await window.orvixDesktop.readAgentTasks();
        if (Array.isArray(disk) && disk.length) {
          loadedTasks = disk as AgentTask[];
        }
      }
      if (!loadedTasks.length) {
        const local = localStorage.getItem("orvix.agentTasks.v2") || localStorage.getItem("orvix.agentTasks");
        if (local) {
          try {
            const parsed = JSON.parse(local);
            if (Array.isArray(parsed)) loadedTasks = parsed;
          } catch {
            // ignore JSON error
          }
        }
      }
      setTasks(loadedTasks);
    } catch (err) {
      console.warn("Could not load agent tasks for insights:", err);
    }

    // 2. Load Agent Scorecard
    try {
      if (window.orvixDesktop?.getAgentScorecard) {
        const sc = await window.orvixDesktop.getAgentScorecard();
        if (sc) setScorecard(sc);
      }
    } catch (err) {
      console.warn("Could not load scorecard for insights:", err);
    }

    if (isManual) {
      setTimeout(() => setRefreshing(false), 400);
    }
  };

  useEffect(() => {
    void loadData();
    let debounceTimer: number | null = null;
    const unsubscribe = window.orvixDesktop?.onAgentEvent?.(event => {
      if (event.type === "execution" || (event.type === "run_state" && event.run?.status !== "running")) {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = window.setTimeout(() => {
          void loadData();
        }, 800);
      }
    });
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubscribe?.();
    };
  }, []);

  // Filter tasks based on selected Time Scope
  const scopedTasks = useMemo(() => {
    if (timeScope === "all") return tasks;
    const now = Date.now();
    const windowMs =
      timeScope === "24h"
        ? 24 * 60 * 60 * 1000
        : timeScope === "7d"
        ? 7 * 24 * 60 * 60 * 1000
        : 30 * 24 * 60 * 60 * 1000;
    return tasks.filter(t => (t.updatedAt || t.createdAt || now) >= now - windowMs);
  }, [tasks, timeScope]);

  // Scoped Conversations
  const scopedConversations = useMemo(() => {
    if (timeScope === "all") return conversations;
    const now = Date.now();
    const windowMs =
      timeScope === "24h"
        ? 24 * 60 * 60 * 1000
        : timeScope === "7d"
        ? 7 * 24 * 60 * 60 * 1000
        : 30 * 24 * 60 * 60 * 1000;
    return conversations.filter(c => (c.updatedAt || c.createdAt || now) >= now - windowMs);
  }, [conversations, timeScope]);

  // Aggregate Metrics
  const metrics = useMemo(() => {
    let completedTasks = 0;
    let workingTasks = 0;
    let failedTasks = 0;
    let readyTasks = 0;
    let totalTurns = 0;
    let filesTouchedCount = 0;
    const modelUsageMap = new Map<string, number>();

    for (const task of scopedTasks) {
      totalTurns += task.turns.length;

      const lastTurn = task.turns.at(-1);
      const stat = lastTurn?.status;
      if (stat === "done") completedTasks++;
      else if (stat === "pending") workingTasks++;
      else if (stat === "error") failedTasks++;
      else readyTasks++;

      // Count files touched from reports
      for (const turn of task.turns) {
        if (turn.turnReport?.changes?.length) {
          filesTouchedCount += turn.turnReport.changes.length;
        }
        const m = turn.modelId || task.modelId || "Default";
        const shortName = m.split("/").pop() || m;
        modelUsageMap.set(shortName, (modelUsageMap.get(shortName) || 0) + 1);
      }
    }

    const promptCount = scopedConversations.reduce(
      (sum, c) => sum + c.messages.filter(m => m.role === "user").length,
      0
    );

    const totalDecided = completedTasks + failedTasks;
    const successRate = totalDecided > 0 ? Math.round((completedTasks / totalDecided) * 100) : 100;

    // Model distribution array sorted
    const modelBreakdown = Array.from(modelUsageMap.entries())
      .map(([name, count]) => ({
        name,
        count,
        percent: totalTurns > 0 ? Math.round((count / totalTurns) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    return {
      completedTasks,
      workingTasks,
      failedTasks,
      readyTasks,
      totalTurns,
      filesTouchedCount,
      promptCount,
      successRate,
      modelBreakdown,
    };
  }, [scopedTasks, scopedConversations]);

  // Filtered task list for the scrollable card
  const filteredTasks = useMemo(() => {
    return scopedTasks.filter(task => {
      const lastTurn = task.turns.at(-1);
      const isDone = lastTurn?.status === "done";
      const isWorking = lastTurn?.status === "pending";
      const isFailed = lastTurn?.status === "error";

      if (taskStatusFilter === "done" && !isDone) return false;
      if (taskStatusFilter === "working" && !isWorking) return false;
      if (taskStatusFilter === "failed" && !isFailed) return false;

      if (taskSearch.trim()) {
        const q = taskSearch.toLowerCase();
        const titleMatch = task.title.toLowerCase().includes(q);
        const modelMatch = (task.modelId || "").toLowerCase().includes(q);
        const turnMatch = task.turns.some(t => t.prompt.toLowerCase().includes(q));
        if (!titleMatch && !modelMatch && !turnMatch) return false;
      }
      return true;
    });
  }, [scopedTasks, taskSearch, taskStatusFilter]);

  const handleOpenTask = (taskId: string) => {
    try {
      localStorage.setItem("orvix.activeAgentTask", taskId);
    } catch {
      // ignore
    }
    if (onNavigate) {
      onNavigate("dashboard");
    }
  };

  const paletteGradients = [
    "linear-gradient(90deg, #6366f1, #818cf8)",
    "linear-gradient(90deg, #3b82f6, #60a5fa)",
    "linear-gradient(90deg, #10b981, #34d399)",
    "linear-gradient(90deg, #f59e0b, #fbbf24)",
    "linear-gradient(90deg, #ec4899, #f472b6)",
    "linear-gradient(90deg, #8b5cf6, #a78bfa)",
  ];

  return (
    <div className="insights-page-view" role="main" aria-label="Workspace Insights">
      <div className="insights-page-content">
        {/* Header Section */}
        <header className="insights-header">
          <div className="insights-header-main">
            <div className="insights-eyebrow">
              <span className="insights-eyebrow-dot" />
              WORKSPACE INTELLIGENCE & TELEMETRY
            </div>
            <h1 className="insights-title">Insights & Activity</h1>
            <p className="insights-description">
              Live operational metrics, agent task completion rates, tool performance timings, and workspace statistics.
              Everything is processed and persisted securely on this device.
            </p>
          </div>

          <div className="insights-header-actions">
            <div className="insights-scope-bar" role="group" aria-label="Time scope filter">
              <button
                type="button"
                className={`insights-scope-btn${timeScope === "all" ? " is-active" : ""}`}
                onClick={() => setTimeScope("all")}
              >
                All time
              </button>
              <button
                type="button"
                className={`insights-scope-btn${timeScope === "30d" ? " is-active" : ""}`}
                onClick={() => setTimeScope("30d")}
              >
                30 days
              </button>
              <button
                type="button"
                className={`insights-scope-btn${timeScope === "7d" ? " is-active" : ""}`}
                onClick={() => setTimeScope("7d")}
              >
                7 days
              </button>
              <button
                type="button"
                className={`insights-scope-btn${timeScope === "24h" ? " is-active" : ""}`}
                onClick={() => setTimeScope("24h")}
              >
                24 hours
              </button>
            </div>

            <button
              type="button"
              className={`insights-refresh-btn${refreshing ? " is-spinning" : ""}`}
              onClick={() => void loadData(true)}
              title="Refresh telemetry"
              aria-label="Refresh workspace insights"
            >
              <RefreshCw size={13} />
              <span>{refreshing ? "Syncing…" : "Refresh"}</span>
            </button>
          </div>
        </header>

        {/* Bento KPI Top Row */}
        <section className="insights-kpi-grid" aria-label="Key workspace metrics">
          {/* Card 1: Agent Tasks */}
          <div className="insights-kpi-card">
            <div className="insights-kpi-top">
              <span className="insights-kpi-label">Agent Tasks</span>
              <span className="insights-kpi-icon is-purple">
                <Layers size={16} />
              </span>
            </div>
            <div>
              <div className="insights-kpi-number">{scopedTasks.length}</div>
              <div className="insights-kpi-sub">
                <strong>{metrics.completedTasks} completed</strong> · {metrics.failedTasks} failed
              </div>
            </div>
          </div>

          {/* Card 2: Success Rate */}
          <div className="insights-kpi-card">
            <div className="insights-kpi-top">
              <span className="insights-kpi-label">Task Success Rate</span>
              <span className="insights-kpi-icon is-emerald">
                <CheckCircle2 size={16} />
              </span>
            </div>
            <div>
              <div className="insights-kpi-number">{metrics.successRate}%</div>
              <div className="insights-kpi-sub">
                Based on {metrics.completedTasks + metrics.failedTasks} finished runs
              </div>
            </div>
          </div>

          {/* Card 3: Total Turns & Invocations */}
          <div className="insights-kpi-card">
            <div className="insights-kpi-top">
              <span className="insights-kpi-label">Execution Turns</span>
              <span className="insights-kpi-icon is-blue">
                <Zap size={16} />
              </span>
            </div>
            <div>
              <div className="insights-kpi-number">{metrics.totalTurns}</div>
              <div className="insights-kpi-sub">
                {scopedTasks.length > 0 ? (metrics.totalTurns / scopedTasks.length).toFixed(1) : 0} avg turns / task
              </div>
            </div>
          </div>

          {/* Card 4: Prompts & Conversations */}
          <div className="insights-kpi-card">
            <div className="insights-kpi-top">
              <span className="insights-kpi-label">Prompts & Chats</span>
              <span className="insights-kpi-icon is-amber">
                <MessageSquare size={16} />
              </span>
            </div>
            <div>
              <div className="insights-kpi-number">{metrics.promptCount}</div>
              <div className="insights-kpi-sub">
                Across {scopedConversations.length} active conversation threads
              </div>
            </div>
          </div>
        </section>

        {/* Asymmetric Split Grid: Tasks History + Model Intelligence */}
        <section className="insights-split-grid">
          {/* Scrollable Section 1: Agent Tasks Executions (No Data Stuck) */}
          <div className="insights-card">
            <div className="insights-card-head">
              <div className="insights-card-head-title">
                <Activity size={16} />
                <h2>Agent Task History</h2>
                <span className="insights-card-count" title={`${filteredTasks.length} visible tasks`}>
                  {filteredTasks.length}
                </span>
              </div>
            </div>

            {/* Toolbar for Search & Status Filters */}
            <div className="insights-toolbar">
              <div className="insights-search-box">
                <Search size={13} className="insights-search-icon" />
                <input
                  type="text"
                  className="insights-search-input"
                  placeholder="Filter tasks by prompt, title, model…"
                  value={taskSearch}
                  onChange={e => setTaskSearch(e.target.value)}
                  aria-label="Filter tasks"
                />
                {taskSearch && (
                  <button
                    type="button"
                    className="insights-search-clear"
                    onClick={() => setTaskSearch("")}
                    aria-label="Clear search"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <div className="insights-filter-pills" role="tablist" aria-label="Task status filter">
                <button
                  type="button"
                  className={`insights-filter-pill${taskStatusFilter === "all" ? " is-active" : ""}`}
                  onClick={() => setTaskStatusFilter("all")}
                >
                  All ({scopedTasks.length})
                </button>
                <button
                  type="button"
                  className={`insights-filter-pill${taskStatusFilter === "done" ? " is-active" : ""}`}
                  onClick={() => setTaskStatusFilter("done")}
                >
                  Completed ({metrics.completedTasks})
                </button>
                {metrics.workingTasks > 0 && (
                  <button
                    type="button"
                    className={`insights-filter-pill${taskStatusFilter === "working" ? " is-active" : ""}`}
                    onClick={() => setTaskStatusFilter("working")}
                  >
                    Active ({metrics.workingTasks})
                  </button>
                )}
                {metrics.failedTasks > 0 && (
                  <button
                    type="button"
                    className={`insights-filter-pill${taskStatusFilter === "failed" ? " is-active" : ""}`}
                    onClick={() => setTaskStatusFilter("failed")}
                  >
                    Failed ({metrics.failedTasks})
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Container with Smooth Scrollbar */}
            <div className="insights-scroll-list" role="feed" aria-label="Agent tasks list">
              {filteredTasks.length === 0 ? (
                <div className="insights-empty-state">
                  <Folder size={32} strokeWidth={1.5} />
                  <strong>No agent tasks found</strong>
                  <p>
                    {taskSearch || taskStatusFilter !== "all"
                      ? "Try adjusting your search query or status filter."
                      : "Start a task in the Agent workspace to track real-time telemetry here."}
                  </p>
                </div>
              ) : (
                filteredTasks.map(task => {
                  const lastTurn = task.turns.at(-1);
                  const isDone = lastTurn?.status === "done";
                  const isWorking = lastTurn?.status === "pending";
                  const isFailed = lastTurn?.status === "error";

                  const badgeClass = isDone
                    ? "is-done"
                    : isWorking
                    ? "is-working"
                    : isFailed
                    ? "is-failed"
                    : "is-ready";

                  const statusLabel = isDone
                    ? "Completed"
                    : isWorking
                    ? "Working"
                    : isFailed
                    ? "Failed"
                    : "Ready";

                  const modelId = lastTurn?.modelId || task.modelId || "Auto Model";
                  const modelShort = modelId.split("/").pop() || modelId;

                  return (
                    <article className="insights-task-item" key={task.id}>
                      <div className="insights-task-row-top">
                        <div className="insights-task-title-group">
                          <h3 className="insights-task-title" title={task.title}>
                            {task.title}
                          </h3>
                        </div>
                        <time className="insights-task-time" title={formatDateTime(task.updatedAt)}>
                          {formatRelativeTime(task.updatedAt)}
                        </time>
                      </div>

                      <div className="insights-task-row-bottom">
                        <div className="insights-task-badges">
                          <span className={`insights-badge ${badgeClass}`}>
                            {isDone ? (
                              <CheckCircle2 size={11} />
                            ) : isWorking ? (
                              <RefreshCw size={11} className="insights-spin" />
                            ) : isFailed ? (
                              <AlertCircle size={11} />
                            ) : (
                              <Clock size={11} />
                            )}
                            {statusLabel}
                          </span>
                          <span className="insights-model-pill" title={modelId}>
                            <Cpu size={10} />
                            {modelShort}
                          </span>
                        </div>

                        <div className="insights-task-meta-stats">
                          <span>
                            <Zap size={11} />
                            {task.turns.length} {task.turns.length === 1 ? "turn" : "turns"}
                          </span>
                          <button
                            type="button"
                            className="insights-jump-task-btn"
                            onClick={() => handleOpenTask(task.id)}
                            title="Open task in Agent workspace"
                          >
                            <span>Open</span>
                            <ExternalLink size={10} />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Column: Model Intelligence & Scorecard Overview */}
          <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
            {/* Model Usage Breakdown Card */}
            <div className="insights-card">
              <div className="insights-card-head">
                <div className="insights-card-head-title">
                  <PieChart size={16} />
                  <h2>Model Intelligence</h2>
                </div>
              </div>

              <div className="insights-distribution-list">
                {metrics.modelBreakdown.length === 0 ? (
                  <div className="insights-empty-state" style={{ padding: "24px 10px" }}>
                    <Cpu size={24} />
                    <p>No model executions recorded in this window.</p>
                  </div>
                ) : (
                  metrics.modelBreakdown.map((item, idx) => (
                    <div className="insights-distribution-row" key={item.name}>
                      <div className="insights-distribution-meta">
                        <span className="insights-distribution-name">{item.name}</span>
                        <span className="insights-distribution-val">
                          {item.count} {item.count === 1 ? "turn" : "turns"} ({item.percent}%)
                        </span>
                      </div>
                      <div className="insights-distribution-bar">
                        <div
                          className="insights-distribution-fill"
                          style={{
                            width: `${Math.max(4, item.percent)}%`,
                            background: paletteGradients[idx % paletteGradients.length],
                          }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Run Verification Quality Cards (Scorecard) */}
            <div className="insights-card">
              <div className="insights-card-head">
                <div className="insights-card-head-title">
                  <TrendingUp size={16} />
                  <h2>Verification Quality</h2>
                </div>
              </div>

              <div className="insights-metric-cards-grid">
                <div className="insights-metric-item">
                  <span>First Attempt Verified</span>
                  <strong>
                    {scorecard?.firstAttempt?.rate != null
                      ? `${Math.round(scorecard.firstAttempt.rate * 100)}%`
                      : "100%"}
                  </strong>
                  <small>Zero-shot reliability</small>
                </div>
                <div className="insights-metric-item">
                  <span>Resumed Run Success</span>
                  <strong>
                    {scorecard?.recovery?.rate != null
                      ? `${Math.round(scorecard.recovery.rate * 100)}%`
                      : "100%"}
                  </strong>
                  <small>Continuity verification</small>
                </div>
                <div className="insights-metric-item">
                  <span>Observed Regressions</span>
                  <strong>
                    {scorecard?.regressions?.rate != null
                      ? `${Math.round(scorecard.regressions.rate * 100)}%`
                      : "0%"}
                  </strong>
                  <small>Clean code safety</small>
                </div>
                <div className="insights-metric-item">
                  <span>Claims Safeguarded</span>
                  <strong>{scorecard?.unsupportedClaimsBlocked ?? 0}</strong>
                  <small>Blocked before execution</small>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Scrollable Section 2: Tool Execution Telemetry & Latencies (No Data Stuck) */}
        <section className="insights-card insights-table-card">
          <div className="insights-card-head">
            <div className="insights-card-head-title">
              <Wrench size={16} />
              <h2>Tool Execution Telemetry & Latencies</h2>
              <span className="insights-card-count">
                {scorecard?.tools?.length ?? 0} observed tools
              </span>
            </div>
          </div>

          <div className="insights-table-scroll" tabIndex={0} aria-label="Tool execution table">
            <table className="insights-table">
              {/* Fixed width per column: the tool name takes the flexible share,
                  the three numeric columns stay narrow and equal, and the two
                  composite columns get enough room for their bar and text. */}
              <colgroup>
                <col className="insights-col-tool" />
                <col className="insights-col-count" />
                <col className="insights-col-latency" />
                <col className="insights-col-latency" />
                <col className="insights-col-failures" />
                <col className="insights-col-reliability" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Tool Capability</th>
                  <th scope="col">Invocations</th>
                  <th scope="col">Average Latency</th>
                  <th scope="col">Peak Duration</th>
                  <th scope="col">Failures / Interrupts</th>
                  <th scope="col">Reliability</th>
                </tr>
              </thead>
              <tbody>
                {!scorecard?.tools?.length ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: "center", padding: "36px", color: "#727581" }}>
                      No tool executions recorded yet. Run a prompt in the Agent workspace to measure latency.
                    </td>
                  </tr>
                ) : (
                  scorecard.tools.map(tool => {
                    const failRate = tool.count > 0 ? (tool.failed + tool.interrupted) / tool.count : 0;
                    const successPct = Math.max(0, Math.min(100, Math.round((1 - failRate) * 100)));
                    const reliabilityColor =
                      successPct >= 95 ? "#10b981" : successPct >= 75 ? "#f59e0b" : "#ef4444";

                    return (
                      <tr key={tool.name}>
                        <td className="insights-tool-cell">
                          <span className="insights-tool-cell-inner">
                            <span className="insights-tool-icon">{getToolIcon(tool.name)}</span>
                            <span className="insights-tool-name">{tool.name}</span>
                          </span>
                        </td>
                        <td className="insights-cell-number">
                          <strong>{tool.count.toLocaleString()}</strong> calls
                        </td>
                        <td className="insights-cell-number">{formatDuration(tool.averageMs)}</td>
                        <td className="insights-cell-number">{formatDuration(tool.measured ? tool.maxMs : null)}</td>
                        <td>
                          {tool.failed > 0 || tool.interrupted > 0 ? (
                            <span className="insights-cell-truncate" style={{ color: "#f87171", fontWeight: 600 }}>
                              {tool.failed} failed / {tool.interrupted} interrupted
                            </span>
                          ) : (
                            <span style={{ color: "#727581" }}>0 issues</span>
                          )}
                        </td>
                        <td>
                          <div className="insights-reliability-bar">
                            <div className="insights-mini-track">
                              <div
                                className="insights-mini-fill"
                                style={{ width: `${successPct}%`, background: reliabilityColor }}
                              />
                            </div>
                            <span style={{ color: reliabilityColor, fontWeight: 600 }}>
                              {successPct}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Scrollable Section 3: Conversations & Local Projects Activity */}
        <section className="insights-split-grid">
          {/* Scrollable Conversations List */}
          <div className="insights-card">
            <div className="insights-card-head">
              <div className="insights-card-head-title">
                <MessageSquare size={16} />
                <h2>Chat Session Threads</h2>
                <span className="insights-card-count">{scopedConversations.length}</span>
              </div>
            </div>

            <div className="insights-conv-scroll" role="feed" aria-label="Conversations list">
              {scopedConversations.length === 0 ? (
                <div className="insights-empty-state" style={{ padding: "30px 10px" }}>
                  <MessageSquare size={24} />
                  <p>No chat conversations recorded in this window.</p>
                </div>
              ) : (
                scopedConversations.map(conv => (
                  <div
                    className="insights-conv-item"
                    key={conv.id}
                    onClick={() => {
                      if (onOpenConversation) {
                        onOpenConversation(conv.id);
                        if (onNavigate) onNavigate("home");
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={e => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenConversation?.(conv.id);
                        onNavigate?.("home");
                      }
                    }}
                    title={`Open conversation: ${conv.title}`}
                  >
                    <div className="insights-conv-left">
                      <span className="insights-conv-icon">
                        <MessageSquare size={13} />
                      </span>
                      <div className="insights-conv-info">
                        <span className="insights-conv-title">{conv.title}</span>
                        <span className="insights-conv-meta">
                          {conv.messages.length} messages · {conv.profile || "Chat"} mode
                        </span>
                      </div>
                    </div>
                    <time className="insights-task-time">{formatRelativeTime(conv.updatedAt)}</time>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Local Projects & Workspace Footprint */}
          <div className="insights-card">
            <div className="insights-card-head">
              <div className="insights-card-head-title">
                <Folder size={16} />
                <h2>Projects & Workspaces</h2>
                <span className="insights-card-count">{projects.length}</span>
              </div>
            </div>

            <div className="insights-conv-scroll" role="feed" aria-label="Projects list">
              {projects.length === 0 ? (
                <div className="insights-empty-state" style={{ padding: "30px 10px" }}>
                  <Folder size={24} />
                  <p>No external projects configured yet.</p>
                </div>
              ) : (
                projects.map(proj => (
                  <div className="insights-conv-item" key={proj.id}>
                    <div className="insights-conv-left">
                      <span className="insights-conv-icon">
                        <Folder size={13} />
                      </span>
                      <div className="insights-conv-info">
                        <span className="insights-conv-title">{proj.name}</span>
                        <span className="insights-conv-meta">
                          Created {formatRelativeTime(proj.createdAt)}
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>

        {/* Local Privacy Guarantee Banner */}
        <footer className="insights-privacy-card">
          <div className="insights-privacy-left">
            <span className="insights-privacy-icon">
              <ShieldCheck size={18} />
            </span>
            <div className="insights-privacy-text">
              <strong>100% Client-Side Privacy Guarantee</strong>
              <span>
                All performance timings, tool telemetry, task histories, and prompt counters reside strictly on your local disk. Zero usage data is uploaded.
              </span>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
