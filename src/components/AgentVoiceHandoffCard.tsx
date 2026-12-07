import { useEffect, useState } from "react";
import { Pencil, Send, X } from "lucide-react";
import type { VoiceHandoffDraft } from "./agentVoiceHandoff";
import "./agent-voice-handoff-card.css";

type Props = {
  handoff: VoiceHandoffDraft;
  sending?: boolean;
  error?: string;
  blockedReason?: string;
  onConfirm: () => void;
  onCancel: () => void;
  onRevise?: (goal: string) => void;
};

export function AgentVoiceHandoffCard({
  handoff,
  sending = false,
  error = "",
  blockedReason = "",
  onConfirm,
  onCancel,
  onRevise,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [goal, setGoal] = useState(handoff.goal);
  const cannotSend = sending || Boolean(blockedReason);

  useEffect(() => {
    setGoal(handoff.goal);
    setEditing(false);
  }, [handoff.id, handoff.goal]);

  const contextBits = [
    handoff.context.voiceTurns ? `${handoff.context.voiceTurns} voice ${handoff.context.voiceTurns === 1 ? "turn" : "turns"}` : "",
    handoff.context.taskTurns ? `${handoff.context.taskTurns} task ${handoff.context.taskTurns === 1 ? "turn" : "turns"}` : "",
    handoff.context.mode,
    handoff.context.workspace,
  ].filter(Boolean);

  return (
    <section className="agent-voice-handoff" aria-label="Confirm handoff to the Agent" aria-live="polite">
      <div className="avh-head">
        <span className="avh-kicker">Ready for the Agent</span>
        <span className="avh-badge">Voice</span>
      </div>

      {editing ? (
        <div className="avh-edit-wrap">
          <label className="avh-edit-label" htmlFor={`avh-goal-${handoff.id}`}>Revise the request</label>
          <textarea
            id={`avh-goal-${handoff.id}`}
            className="avh-edit"
            value={goal}
            rows={3}
            onChange={event => setGoal(event.target.value)}
            autoFocus
          />
          <div className="avh-actions">
            <button
              type="button"
              className="avh-send"
              disabled={sending || !goal.trim()}
              onClick={() => {
                const next = goal.trim();
                if (!next) return;
                onRevise?.(next);
                setEditing(false);
              }}
            >
              <Pencil size={13} aria-hidden="true" />
              Save changes
            </button>
            <button type="button" className="avh-cancel" onClick={() => { setGoal(handoff.goal); setEditing(false); }}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="avh-goal">{handoff.goal}</p>
          {handoff.constraints.length > 0 ? (
            <ul className="avh-constraints" aria-label="Constraints">
              {handoff.constraints.map((constraint, index) => <li key={`${index}-${constraint}`}>{constraint}</li>)}
            </ul>
          ) : null}
          {blockedReason ? <p className="avh-blocked" role="alert">{blockedReason}</p> : null}
          {error ? <p className="avh-error" role="alert">{error}</p> : null}
          {contextBits.length > 0 ? <p className="avh-meta">{contextBits.join(" · ")}</p> : null}
          <details className="avh-preview">
            <summary>Preview full handoff</summary>
            <pre>{handoff.prompt}</pre>
          </details>
          <div className="avh-actions">
            <button
              type="button"
              className="avh-send"
              onClick={onConfirm}
              disabled={cannotSend}
              aria-label="Send prepared request to the Agent"
            >
              <Send size={13} aria-hidden="true" />
              {sending ? "Sending…" : "Send to Agent"}
            </button>
            {onRevise ? (
              <button type="button" className="avh-cancel" onClick={() => setEditing(true)} disabled={sending}>
                <Pencil size={13} aria-hidden="true" />
                Revise
              </button>
            ) : null}
            <button type="button" className="avh-cancel" onClick={onCancel} disabled={sending} aria-label="Discard handoff">
              <X size={13} aria-hidden="true" />
              Discard
            </button>
          </div>
        </>
      )}
    </section>
  );
}
