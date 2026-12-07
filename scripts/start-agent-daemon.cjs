#!/usr/bin/env node
// ============================================================================
// CLI Entrypoint to start the Orvix Standalone Agent Daemon (Daemon 1)
// Usage: node scripts/start-agent-daemon.cjs [--port 49490]
// ============================================================================

const { createAgentDaemonServer, DEFAULT_PORT, DEFAULT_HOST } = require('../electron/agent/daemon.cjs');

const portArg = process.argv.indexOf('--port');
const port = portArg >= 0 && process.argv[portArg + 1] ? parseInt(process.argv[portArg + 1], 10) : DEFAULT_PORT;
const host = DEFAULT_HOST;

async function main() {
  console.log(`[Orvix Agent Daemon] Initializing on http://${host}:${port}...`);
  try {
    const daemon = createAgentDaemonServer({ port, host });
    await daemon.start();
    const activePort = daemon.actualPort || daemon.port;
    console.log(`[Orvix Agent Daemon] Online and listening at http://${host}:${activePort}`);
    console.log(`[Orvix Agent Daemon] Health probe: http://${host}:${activePort}/api/health`);
    console.log(`[Orvix Agent Daemon] Press Ctrl+C to stop.`);

    const shutdown = async () => {
      console.log('\n[Orvix Agent Daemon] Shutting down cleanly...');
      await daemon.stop();
      console.log('[Orvix Agent Daemon] Stopped.');
      process.exit(0);
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (error) {
    console.error('[Orvix Agent Daemon] Fatal startup error:', error);
    process.exit(1);
  }
}

if (require.main === module) {
  void main();
}
