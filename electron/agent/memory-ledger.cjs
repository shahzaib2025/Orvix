const MAX_ENTRIES_PER_CATEGORY = 50;

class MemoryLedger {
  constructor(taskId, restored = {}) {
    this.taskId = taskId;
    this.decisions = Array.isArray(restored.decisions) ? restored.decisions.slice(-MAX_ENTRIES_PER_CATEGORY) : [];
    this.discoveries = Array.isArray(restored.discoveries) ? restored.discoveries.slice(-MAX_ENTRIES_PER_CATEGORY) : [];
    this.failedHypotheses = Array.isArray(restored.failedHypotheses) ? restored.failedHypotheses.slice(-MAX_ENTRIES_PER_CATEGORY) : [];
    this.verifiedFacts = Array.isArray(restored.verifiedFacts) ? restored.verifiedFacts.slice(-MAX_ENTRIES_PER_CATEGORY) : [];
    this.checkpoints = Array.isArray(restored.checkpoints) ? restored.checkpoints.slice(-20) : [];
  }

  recordDecision(summary, details = '') {
    if (!summary || typeof summary !== 'string') return;
    const clean = summary.trim();
    if (this.decisions.some(d => d.summary.toLowerCase() === clean.toLowerCase())) return;
    this.decisions.push({ summary: clean, details: details ? String(details).trim() : '', timestamp: Date.now() });
    if (this.decisions.length > MAX_ENTRIES_PER_CATEGORY) this.decisions.shift();
  }

  recordDiscovery(summary, details = '') {
    if (!summary || typeof summary !== 'string') return;
    const clean = summary.trim();
    if (this.discoveries.some(d => d.summary.toLowerCase() === clean.toLowerCase())) return;
    this.discoveries.push({ summary: clean, details: details ? String(details).trim() : '', timestamp: Date.now() });
    if (this.discoveries.length > MAX_ENTRIES_PER_CATEGORY) this.discoveries.shift();
  }

  recordFailedHypothesis(summary, details = '') {
    if (!summary || typeof summary !== 'string') return;
    const clean = summary.trim();
    if (this.failedHypotheses.some(d => d.summary.toLowerCase() === clean.toLowerCase())) return;
    this.failedHypotheses.push({ summary: clean, details: details ? String(details).trim() : '', timestamp: Date.now() });
    if (this.failedHypotheses.length > MAX_ENTRIES_PER_CATEGORY) this.failedHypotheses.shift();
  }

  recordVerifiedFact(summary, details = '') {
    if (!summary || typeof summary !== 'string') return;
    const clean = summary.trim();
    if (this.verifiedFacts.some(d => d.summary.toLowerCase() === clean.toLowerCase())) return;
    this.verifiedFacts.push({ summary: clean, details: details ? String(details).trim() : '', timestamp: Date.now() });
    if (this.verifiedFacts.length > MAX_ENTRIES_PER_CATEGORY) this.verifiedFacts.shift();
  }

  recordCheckpoint(id, label) {
    if (!id) return;
    if (this.checkpoints.some(c => c.id === id)) return;
    this.checkpoints.push({ id, label: label || 'checkpoint', timestamp: Date.now() });
    if (this.checkpoints.length > 20) this.checkpoints.shift();
  }

  recordManual(category, summary, details = '') {
    switch (category) {
      case 'decision': this.recordDecision(summary, details); break;
      case 'discovery': this.recordDiscovery(summary, details); break;
      case 'failed_hypothesis':
      case 'failed_approach': this.recordFailedHypothesis(summary, details); break;
      case 'verified_fact':
      case 'fact': this.recordVerifiedFact(summary, details); break;
      default: this.recordDiscovery(summary, details);
    }
  }

  autoExtractFromObservation(name, args, output) {
    const outputStr = String(output ?? '');
    const isError = outputStr.startsWith('Error:') ||
      outputStr.startsWith('[Steering Constraint Violation]') ||
      /^Exit [1-9]\d*/.test(outputStr) ||
      outputStr.includes('[Command was cancelled by user') ||
      outputStr.includes('FAILED');

    // 1. Tool failures (failed hypotheses to avoid repeat loops)
    if (isError) {
      if (name === 'shell' || name === 'run_command' || name === 'bash') {
        const cmd = args?.command || args?.CommandLine || '';
        const exitMatch = /^Exit (\d+)/.exec(outputStr);
        const exitCode = exitMatch ? exitMatch[1] : 'error';
        const lines = outputStr.split('\n').map(l => l.trim()).filter(Boolean);
        const failureReason = lines[1] || outputStr.slice(0, 180);
        this.recordFailedHypothesis(`Command failed (exit ${exitCode}): "${cmd.slice(0, 70)}"`, failureReason.slice(0, 200));
      } else if (name === 'edit' || name === 'apply_edit' || name === 'edit_file' || name === 'apply_patch') {
        const file = args?.path || args?.file || '';
        this.recordFailedHypothesis(`File edit failed on "${file}"`, outputStr.slice(0, 200));
      } else if (name === 'test_page' || name === 'test_workflow') {
        try {
          const res = JSON.parse(outputStr);
          if (res.status === 'failed') {
            this.recordFailedHypothesis(`Assertion failed: ${res.summary}`, res.steps?.find(s => s.status === 'failed')?.error || '');
          }
        } catch {}
      }
    }

    // 2. Discoveries (ports, frameworks, tools)
    const portMatches = [...outputStr.matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1):(\d{2,5})/gi)];
    for (const match of portMatches) {
      this.recordDiscovery(`Local service active at ${match[0]} (port ${match[1]})`);
    }

    if (name === 'project_setup' || ((name === 'read' || name === 'read_file') && (String(args?.file || args?.path).endsWith('package.json')))) {
      if (outputStr.includes('"tailwindcss"') || outputStr.includes('@tailwindcss')) {
        this.recordDiscovery('Project configured with Tailwind CSS');
      }
      if (outputStr.includes('"gsap"')) {
        this.recordDiscovery('Project configured with GSAP animations');
      }
      if (outputStr.includes('"vite"')) {
        this.recordDiscovery('Project configured with Vite bundler');
      }
    }

    // 3. Verified facts
    if (name === 'test_page' || name === 'test_workflow') {
      try {
        const res = JSON.parse(outputStr);
        if (res.status === 'passed') {
          this.recordVerifiedFact(`DOM interaction and assertions passed (${res.assertionCount} assertions verified)`);
        }
      } catch {}
    }
    if (name === 'verify' || name === 'verify_work') {
      try {
        const res = JSON.parse(outputStr);
        if (res.status === 'passed') {
          this.recordVerifiedFact(`Verification check "${res.label}" passed successfully`);
        }
      } catch {}
    }

    // 4. Checkpoints
    if (name === 'create_checkpoint') {
      const match = /checkpoint "([^"]+)" \(ID: ([^)]+)\)/.exec(outputStr);
      if (match) {
        this.recordCheckpoint(match[2], match[1]);
      }
    }
    if (name === 'rollback_checkpoint') {
      const match = /checkpoint "([^"]+)" \(ID: ([^)]+)\)/.exec(outputStr);
      if (match) {
        this.recordDiscovery(`Workspace rolled back to checkpoint "${match[1]}" (${match[2]})`);
      }
    }
  }

  getManifest({ maxEntries = 8 } = {}) {
    const sections = [];
    if (this.decisions.length) {
      sections.push(`**Key Architectural Decisions:**\n` + this.decisions.slice(-maxEntries).map(d => `- ${d.summary}${d.details ? ` (${d.details})` : ''}`).join('\n'));
    }
    if (this.discoveries.length) {
      sections.push(`**Workspace Discoveries:**\n` + this.discoveries.slice(-maxEntries).map(d => `- ${d.summary}${d.details ? ` (${d.details})` : ''}`).join('\n'));
    }
    if (this.failedHypotheses.length) {
      sections.push(`**Failed Hypotheses (CRITICAL: DO NOT REPEAT):**\n` + this.failedHypotheses.slice(-maxEntries).map(d => `- ${d.summary}${d.details ? `: ${d.details}` : ''}`).join('\n'));
    }
    if (this.verifiedFacts.length) {
      sections.push(`**Verified Facts:**\n` + this.verifiedFacts.slice(-maxEntries).map(d => `- ${d.summary}`).join('\n'));
    }
    if (this.checkpoints.length) {
      sections.push(`**Saved Checkpoints:**\n` + this.checkpoints.slice(-4).map(c => `- Checkpoint "${c.label}" [${c.id}]`).join('\n'));
    }

    if (!sections.length) return '';
    return `### LOSSLESS MEMORY LEDGER (Persistent Across Compactions & Pruning)\n${sections.join('\n\n')}`;
  }

  listEntries(category = 'all') {
    if (category === 'decision') return this.decisions;
    if (category === 'discovery') return this.discoveries;
    if (category === 'failed_hypothesis' || category === 'failed_approach') return this.failedHypotheses;
    if (category === 'verified_fact' || category === 'fact') return this.verifiedFacts;
    if (category === 'checkpoint') return this.checkpoints;
    return {
      decisions: this.decisions,
      discoveries: this.discoveries,
      failedHypotheses: this.failedHypotheses,
      verifiedFacts: this.verifiedFacts,
      checkpoints: this.checkpoints
    };
  }

  snapshot() {
    return {
      decisions: [...this.decisions],
      discoveries: [...this.discoveries],
      failedHypotheses: [...this.failedHypotheses],
      verifiedFacts: [...this.verifiedFacts],
      checkpoints: [...this.checkpoints]
    };
  }
}

function createMemoryLedger(taskId, restored) {
  return new MemoryLedger(taskId, restored);
}

module.exports = {
  createMemoryLedger,
  MemoryLedger
};
