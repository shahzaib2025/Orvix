import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  TIMELINE_LEVEL_ORDER,
  TIMELINE_PRESET_META,
  isTimelineCustomized,
  resetTimelinePreset,
  setTimelineLevel,
  updateTimelinePreference,
  useTimelinePreferences,
} from './timelinePreferences';
import type {
  CollapseAutoMode,
  ShowHideMode,
  ThinkingDisplayMode,
  ToolCallsDisplayMode,
} from './timelinePreferences';
import './timeline-settings.css';

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (next: T) => void;
}) {
  return (
    <div className="timeline-segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={`timeline-segmented-btn${active ? ' is-active' : ''}`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

const COLLAPSE_OPTIONS: readonly SegmentedOption<CollapseAutoMode>[] = [
  { value: 'collapsed', label: 'Collapsed' },
  { value: 'auto_expand', label: 'Auto-expand' },
];

const THINKING_OPTIONS: readonly SegmentedOption<ThinkingDisplayMode>[] = [
  { value: 'collapsed', label: 'Collapsed' },
  { value: 'auto_expand', label: 'Auto-expand' },
  { value: 'hidden', label: 'Hidden' },
];

const TOOL_CALL_OPTIONS: readonly SegmentedOption<ToolCallsDisplayMode>[] = [
  { value: 'grouped', label: 'Grouped' },
  { value: 'individual', label: 'Individual' },
  { value: 'hidden', label: 'Hidden' },
];

const SHOW_HIDE_OPTIONS: readonly SegmentedOption<ShowHideMode>[] = [
  { value: 'show', label: 'Show' },
  { value: 'hide', label: 'Hide' },
];

export default function TimelineSettings() {
  const prefs = useTimelinePreferences();
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const activeIndex = Math.max(0, TIMELINE_LEVEL_ORDER.indexOf(prefs.level));
  const fillPercent = (activeIndex / Math.max(1, TIMELINE_LEVEL_ORDER.length - 1)) * 100;
  const presetMeta = TIMELINE_PRESET_META[prefs.level];
  const customized = isTimelineCustomized(prefs);

  return (
    <section id="settings-timeline" className="settings-section" aria-labelledby="settings-timeline-title">
      <div className="settings-section-heading">
        <h2 id="settings-timeline-title">Timeline</h2>
        <p>Control how thinking, tool runs, and output summaries appear in each turn.</p>
      </div>

      <div className="timeline-detail-card">
        <div className="timeline-detail-header">
          <div className="timeline-detail-copy">
            <strong>Timeline detail</strong>
            <p>Choose how much detail appears in the session timeline.</p>
          </div>
          <div className="timeline-detail-meta">
            <span className={`timeline-detail-badge${customized ? ' is-custom' : ''}`}>
              {presetMeta.label}
              {customized ? ' · Custom' : ''}
            </span>
            {customized && (
              <button
                type="button"
                className="timeline-reset-btn"
                onClick={() => resetTimelinePreset()}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="timeline-slider-wrap">
          <div className="timeline-slider-track">
            <div className="timeline-slider-fill" style={{ width: `${fillPercent}%` }} />
          </div>
          <input
            type="range"
            className="timeline-slider-input"
            min={0}
            max={TIMELINE_LEVEL_ORDER.length - 1}
            step={1}
            value={activeIndex}
            aria-label="Timeline detail level"
            aria-valuetext={presetMeta.label}
            onChange={(event) => {
              const idx = Number(event.target.value);
              const nextLevel = TIMELINE_LEVEL_ORDER[idx];
              if (nextLevel) setTimelineLevel(nextLevel);
            }}
          />
          <div className="timeline-slider-stops">
            {TIMELINE_LEVEL_ORDER.map((level, idx) => {
              const isActive = idx === activeIndex;
              const isPassed = idx < activeIndex;
              return (
                <button
                  key={level}
                  type="button"
                  aria-label={`Set timeline detail to ${TIMELINE_PRESET_META[level].label}`}
                  className={`timeline-slider-stop${isActive ? ' is-active' : ''}${isPassed ? ' is-passed' : ''}`}
                  onClick={() => setTimelineLevel(level)}
                />
              );
            })}
          </div>
          <div className="timeline-slider-labels">
            {TIMELINE_LEVEL_ORDER.map((level) => (
              <button
                key={level}
                type="button"
                className={`timeline-slider-label-btn${prefs.level === level ? ' is-active' : ''}`}
                onClick={() => setTimelineLevel(level)}
              >
                {TIMELINE_PRESET_META[level].label}
              </button>
            ))}
          </div>
        </div>

        <p className="timeline-preset-summary">
          <strong>{presetMeta.label}:</strong> {presetMeta.description}
        </p>

        <button
          type="button"
          className="timeline-advanced-toggle"
          aria-expanded={advancedOpen}
          aria-controls="timeline-advanced-controls"
          onClick={() => setAdvancedOpen((prev) => !prev)}
        >
          <span>Advanced</span>
          <ChevronRight size={14} className="timeline-advanced-chevron" aria-hidden="true" />
        </button>

        {advancedOpen && (
          <div id="timeline-advanced-controls" className="timeline-advanced-panel">
            <div className="timeline-advanced-row">
              <div className="timeline-advanced-row-copy">
                <strong>Working timeline</strong>
                <p>Outer working status drawer while a turn is running. Always clickable to expand.</p>
              </div>
              <SegmentedControl
                label="Working timeline behavior"
                value={prefs.workingTimeline}
                options={COLLAPSE_OPTIONS}
                onChange={(next) => updateTimelinePreference('workingTimeline', next)}
              />
            </div>

            <div className="timeline-advanced-row">
              <div className="timeline-advanced-row-copy">
                <strong>Thinking &amp; reasoning</strong>
                <p>Keep internal thoughts in a closed pill until clicked, auto-expand while active, or hide.</p>
              </div>
              <SegmentedControl
                label="Thinking display mode"
                value={prefs.thinking}
                options={THINKING_OPTIONS}
                onChange={(next) => updateTimelinePreference('thinking', next)}
              />
            </div>

            <div className="timeline-advanced-row">
              <div className="timeline-advanced-row-copy">
                <strong>Tool calls (read, search, web)</strong>
                <p>Collapse consecutive background operations into one clean line, show each, or hide.</p>
              </div>
              <SegmentedControl
                label="Tool calls display mode"
                value={prefs.toolCalls}
                options={TOOL_CALL_OPTIONS}
                onChange={(next) => updateTimelinePreference('toolCalls', next)}
              />
            </div>

            <div className="timeline-advanced-row">
              <div className="timeline-advanced-row-copy">
                <strong>File edits &amp; inline diffs</strong>
                <p>Show file edits as a compact summary until clicked, or auto-expand while editing.</p>
              </div>
              <SegmentedControl
                label="File edits display mode"
                value={prefs.fileEdits}
                options={COLLAPSE_OPTIONS}
                onChange={(next) => updateTimelinePreference('fileEdits', next)}
              />
            </div>

            <div className="timeline-advanced-row">
              <div className="timeline-advanced-row-copy">
                <strong>Shell commands</strong>
                <p>Keep terminal output collapsed behind the command line or expand automatically while running.</p>
              </div>
              <SegmentedControl
                label="Shell commands display mode"
                value={prefs.shellCommands}
                options={COLLAPSE_OPTIONS}
                onChange={(next) => updateTimelinePreference('shellCommands', next)}
              />
            </div>

            <div className="timeline-advanced-row">
              <div className="timeline-advanced-row-copy">
                <strong>Live status &amp; updates</strong>
                <p>Show the waiting indicator and brief intermediate progress messages during execution.</p>
              </div>
              <SegmentedControl
                label="Live updates visibility"
                value={prefs.liveUpdates}
                options={SHOW_HIDE_OPTIONS}
                onChange={(next) => updateTimelinePreference('liveUpdates', next)}
              />
            </div>

            <div className="timeline-advanced-row">
              <div className="timeline-advanced-row-copy">
                <strong>Completion summary card</strong>
                <p>Display the changed-file count and verification summary card at the bottom of completed turns.</p>
              </div>
              <SegmentedControl
                label="Completion summary card visibility"
                value={prefs.completionCard}
                options={SHOW_HIDE_OPTIONS}
                onChange={(next) => updateTimelinePreference('completionCard', next)}
              />
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
