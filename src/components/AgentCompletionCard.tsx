import { ChevronDown, FileCode2 } from "lucide-react";
import type { TaskPresentation } from "./agentTaskPresentation";
import { completionCardVisible, completionDetailsAvailable, completionEvidence } from "./agentTaskPresentation";
import AgentTurnFacts from "./AgentTurnFacts";
import { useTimelinePreferences } from "./timelinePreferences";
import type { TimelinePreferences } from "./timelinePreferences";

export default function AgentCompletionCard({ turn, onOpenFile, preferences }: {
  turn: TaskPresentation; onOpenFile: (file?: string) => void; preferences?: TimelinePreferences;
}) {
  const globalPrefs = useTimelinePreferences();
  const prefs = preferences ?? globalPrefs;
  if (prefs.completionCard === "hide") return null;
  if (!turn.status || turn.status === "pending") return null;
  if (!completionCardVisible(turn)) return null;
  const result = completionEvidence(turn);

  const hasEvidence = completionDetailsAvailable(turn);
  return <section className={`agent-completion-card is-${result.tone}`} aria-label="Task completion summary">

    {hasEvidence ? <details className="agent-completion-evidence">
      <summary className="agent-completion-stats">
        <span><FileCode2 size={13} />{result.files.length > 0 ? `${result.files.length} file${result.files.length === 1 ? "" : "s"} changed` : "No file changes"}</span>
        {result.files.length > 0 && <span className="agent-completion-lines" title={result.limited ? "Known line counts; some comparisons are unavailable" : "Line changes in this turn"}><b>+{result.added}</b><i>−{result.deleted}</i>{result.limited && <small>known</small>}</span>}
        {result.failed > 0 && <span className="agent-completion-failed">{result.failed} failed</span>}
        <ChevronDown size={13} className="agent-completion-chevron" />
      </summary>
      <AgentVerificationResult result={result.verification} />
      <AgentTurnFacts report={result.report} onOpen={onOpenFile} embedded />
    </details> : <div className="agent-completion-stats">
      <span><FileCode2 size={13} />{result.files.length > 0 ? `${result.files.length} file${result.files.length === 1 ? "" : "s"} changed` : "No file changes"}</span>
      {result.files.length > 0 && <span className="agent-completion-lines" title={result.limited ? "Known line counts; some comparisons are unavailable" : "Line changes in this turn"}><b>+{result.added}</b><i>−{result.deleted}</i>{result.limited && <small>known</small>}</span>}
      {result.failed > 0 && <span className="agent-completion-failed">{result.failed} failed</span>}
    </div>}
  </section>;
}
