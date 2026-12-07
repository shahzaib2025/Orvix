import { Sparkles, Target, AlertCircle, HelpCircle, Activity, ListChecks, Check, Clock } from "lucide-react";
import type { AgentTaskMemory } from "../desktop";
import "./agent-task-memory.css";

export default function AgentTaskMemoryPanel({ memory }: { memory: AgentTaskMemory }) {
  const hasContract = Boolean(memory.contract && (
    memory.contract.acceptance.length > 0 ||
    memory.contract.constraints.length > 0 ||
    memory.contract.openQuestions.length > 0
  ));

  return (
    <div className="agent-task-memory-container" role="region" aria-label="Task memory and context">
      <header className="agent-task-memory-header">
        <div className="agent-task-memory-header-left">
          <div className="agent-task-memory-icon-wrap">
            <Sparkles size={16} />
          </div>
          <div>
            <h3>Task Memory</h3>
            <p>Saved context, requirements & state for this agent task</p>
          </div>
        </div>
        {memory.status && (
          <span className={`agent-task-memory-status-badge is-${memory.status}`}>
            {memory.status}
          </span>
        )}
      </header>

      <div className="agent-task-memory-body">
        {/* Goal Card */}
        {memory.goal && (
          <div className="agent-task-memory-card is-goal">
            <div className="agent-task-memory-card-head">
              <Target size={14} />
              <strong>Task Goal</strong>
            </div>
            <p className="agent-task-memory-goal-text">{memory.goal}</p>
          </div>
        )}

        {/* Contract / Acceptance Criteria */}
        {hasContract && memory.contract && (
          <div className="agent-task-memory-card is-contract">
            <div className="agent-task-memory-card-head">
              <ListChecks size={14} />
              <strong>Acceptance Criteria & Checks</strong>
              <span className="agent-task-memory-count-badge">
                {memory.contract.acceptance.length} {memory.contract.acceptance.length === 1 ? "check" : "checks"}
              </span>
            </div>

            {memory.contract.acceptance.length > 0 && (
              <ul className="agent-task-memory-criteria-list">
                {memory.contract.acceptance.map((check, index) => (
                  <li key={index}>
                    <Check size={13} className="agent-task-memory-check-icon" />
                    <span>{check}</span>
                  </li>
                ))}
              </ul>
            )}

            {memory.contract.constraints.length > 0 && (
              <div className="agent-task-memory-subgroup">
                <span className="agent-task-memory-sublabel">
                  <AlertCircle size={12} /> Constraints
                </span>
                <div className="agent-task-memory-tag-wrap">
                  {memory.contract.constraints.map((constraint, index) => (
                    <span key={index} className="agent-task-memory-tag">{constraint}</span>
                  ))}
                </div>
              </div>
            )}

            {memory.contract.openQuestions.length > 0 && (
              <div className="agent-task-memory-subgroup">
                <span className="agent-task-memory-sublabel">
                  <HelpCircle size={12} /> Open Questions
                </span>
                <ul className="agent-task-memory-questions-list">
                  {memory.contract.openQuestions.map((q, index) => (
                    <li key={index}>{q}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Progress & Plan */}
        {memory.plan && (
          <div className="agent-task-memory-card">
            <div className="agent-task-memory-card-head">
              <Activity size={14} />
              <strong>Last Recorded Progress</strong>
            </div>
            <div className="agent-task-memory-plan-text">{memory.plan}</div>
          </div>
        )}

        {/* Why Stopped */}
        {memory.stopReason && (
          <div className="agent-task-memory-card is-stop">
            <div className="agent-task-memory-card-head">
              <AlertCircle size={14} />
              <strong>Why It Stopped</strong>
            </div>
            <p className="agent-task-memory-stop-text">{memory.stopReason}</p>
          </div>
        )}

        {/* Recent Actions */}
        {memory.recentActions && memory.recentActions.length > 0 && (
          <div className="agent-task-memory-card">
            <div className="agent-task-memory-card-head">
              <Clock size={14} />
              <strong>Latest Actions</strong>
              <span className="agent-task-memory-count-badge">
                {memory.recentActions.length}
              </span>
            </div>
            <ul className="agent-task-memory-actions-list">
              {memory.recentActions.map((action, index) => (
                <li key={index}>
                  <code>{action}</code>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
