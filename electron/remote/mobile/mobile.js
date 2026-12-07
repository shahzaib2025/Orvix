(() => {
  const card = document.getElementById('status-card');
  const dot = document.getElementById('status-dot');
  const title = document.getElementById('status-title');
  const detail = document.getElementById('status-detail');
  const agentValue = document.getElementById('status-agent');
  const modeValue = document.getElementById('status-mode');
  const sessionValue = document.getElementById('session-value');
  const refresh = document.getElementById('refresh-status');
  const conversation = document.getElementById('conversation');
  const conversationMode = document.getElementById('conversation-mode');
  const composer = document.getElementById('composer');
  const message = document.getElementById('message');
  const sendButton = document.getElementById('send-button');
  const cancelButton = document.getElementById('cancel-button');
  const hint = document.getElementById('composer-hint');

  let paired = false;
  let connected = false;
  let sending = false;
  let pollTimer = null;
  let requestInFlight = false;
  let lastConversation = '';
  let agentState = null;

  function setDot(value) {
    if (dot) dot.className = `status-dot is-${value}`;
  }

  function setText(node, value) {
    if (node) node.textContent = value;
  }

  function formatExpiry(value) {
    const timestamp = Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= Date.now()) return 'Expired';
    return new Date(timestamp).toLocaleString();
  }

  function formatTime(value) {
    const timestamp = Number(value);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
    return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function phaseLabel(agent) {
    if (!agent?.bridge) return 'Unavailable';
    if (agent.multiple) return 'Multiple tasks';
    if (agent.fullAccess) return 'Full access';
    switch (agent.phase) {
      case 'starting': return 'Starting';
      case 'working': return 'Working';
      case 'waiting_approval': return 'Approval';
      case 'waiting_desktop': return 'Desktop input';
      case 'unavailable': return 'Unavailable';
      default: return 'Ready';
    }
  }

  function agentLabel(agent) {
    if (!agent?.bridge) return 'Not connected';
    if (agent.multiple) return 'Multiple tasks running';
    if (agent.fullAccess) return 'Full access';
    return phaseLabel(agent);
  }

  function conversationEmptyText() {
    if (!paired) return 'Pair this browser before using the Agent bridge.';
    if (!connected) return 'The local core is unavailable. Reopen Orvix on the desktop.';
    if (!agentState?.bridge) return 'The Agent bridge is unavailable.';
    return 'No messages yet. Ask the Agent below.';
  }

  function renderConversation(messages) {
    if (!conversation) return;
    const next = JSON.stringify(messages || []);
    if (next === lastConversation) return;
    const nearBottom = conversation.scrollHeight - conversation.scrollTop <= conversation.clientHeight + 80;
    lastConversation = next;
    conversation.replaceChildren();
    if (!Array.isArray(messages) || !messages.length) {
      const empty = document.createElement('div');
      empty.className = 'conversation-empty';
      empty.textContent = conversationEmptyText();
      conversation.appendChild(empty);
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const item of messages) {
      if (!item || typeof item.text !== 'string' || !item.text.trim()) continue;
      const bubble = document.createElement('div');
      const role = item.role === 'user' || item.role === 'assistant' || item.role === 'notice' ? item.role : 'assistant';
      bubble.className = `message is-${role}`;
      bubble.textContent = item.text;
      const time = formatTime(item.at);
      if (time && role !== 'notice') {
        const meta = document.createElement('span');
        meta.className = 'message-meta';
        meta.textContent = time;
        bubble.appendChild(meta);
      }
      fragment.appendChild(bubble);
    }
    conversation.appendChild(fragment);
    if (nearBottom) conversation.scrollTop = conversation.scrollHeight;
  }

  function setComposer(agent) {
    const bridge = Boolean(agent?.bridge);
    const canChat = Boolean(paired && connected && bridge && agent?.canChat);
    const canSteer = Boolean(paired && connected && bridge && agent?.canSteer);
    const canAct = canChat || canSteer;
    if (message) {
      message.disabled = sending || !canAct;
      message.maxLength = Number(agent?.messageLimit) > 0 ? Number(agent.messageLimit) : 8000;
      message.placeholder = canSteer ? 'Steer the running Agent…' : canChat ? 'Ask the Agent…' : 'Agent control is unavailable.';
    }
    if (sendButton) {
      sendButton.textContent = canSteer ? 'Steer' : 'Send';
      sendButton.disabled = sending || !canAct || !message?.value.trim();
    }
    if (cancelButton) {
      cancelButton.hidden = !(paired && connected && bridge && agent?.canCancel);
      cancelButton.disabled = sending;
    }
    if (hint) {
      if (!paired) hint.textContent = 'Pair this browser from Orvix on the desktop.';
      else if (!connected) hint.textContent = 'The local core is unavailable. Reopen Orvix on the desktop.';
      else if (!bridge) hint.textContent = 'The Agent bridge is not ready.';
      else if (agent?.fullAccess) hint.textContent = 'Full access is active. Remote control is disabled; use the desktop.';
      else if (agent?.multiple) hint.textContent = 'More than one Agent task is running. Use Orvix on the desktop.';
      else if (agent?.waitingForApproval) hint.textContent = 'This task is waiting for approval on the desktop. The phone cannot approve it.';
      else if (agent?.waitingForDesktop) hint.textContent = 'The Agent needs input on the desktop.';
      else if (canSteer) hint.textContent = 'Send a steer instruction to change the running task.';
      else if (canChat) hint.textContent = 'New remote tasks use Controlled mode. Approvals stay on the desktop.';
      else hint.textContent = 'Wait for the Agent to become ready.';
    }
  }

  function renderAgent(agent) {
    agentState = agent && typeof agent === 'object' ? agent : null;
    if (card) card.setAttribute('aria-busy', 'false');
    if (!paired) {
      setDot('unpaired');
      setText(title, 'This browser is not paired.');
      setText(detail, 'Open Orvix on the desktop, enable Mobile Access, and open a local pairing link.');
      setText(agentValue, 'Not paired');
      setText(modeValue, '—');
      setText(conversationMode, 'Unpaired');
      setComposer(null);
      return;
    }
    if (!connected) {
      setDot('offline');
      setText(title, 'Local core is unavailable.');
      setText(detail, 'Make sure Orvix is open on the desktop and local remote access is enabled.');
      setText(agentValue, 'Offline');
      setText(modeValue, '—');
      setText(conversationMode, 'Offline');
      setComposer(null);
      return;
    }
    if (!agentState?.bridge) {
      setDot('unavailable');
      setText(title, 'Agent bridge is unavailable.');
      setText(detail, agentState?.notice || 'The pairing session is valid, but the Agent bridge is not ready.');
      setText(agentValue, 'Unavailable');
      setText(modeValue, agentState?.mode || '—');
      setText(conversationMode, 'Unavailable');
      lastConversation = '';
      renderConversation([]);
      setComposer(agentState);
      return;
    }
    const phase = agentState.phase;
    if (phase === 'unavailable') setDot('unavailable');
    else if (phase === 'waiting_approval' || phase === 'waiting_desktop') setDot('waiting');
    else if (phase === 'working' || phase === 'starting') setDot('working');
    else setDot('connected');

    if (phase === 'unavailable') setText(title, 'Remote control is unavailable.');
    else if (phase === 'waiting_approval') setText(title, 'Waiting for desktop approval.');
    else if (phase === 'waiting_desktop') setText(title, 'Waiting for desktop input.');
    else if (phase === 'working' || phase === 'starting') setText(title, 'Agent is working.');
    else setText(title, 'Agent bridge is ready.');
    setText(detail, agentState.notice || 'Ready.');
    setText(agentValue, agentLabel(agentState));
    setText(modeValue, agentState.mode || '—');
    setText(conversationMode, phaseLabel(agentState));
    renderConversation(agentState.messages || []);
    setComposer(agentState);
  }

  function renderUnpaired() {
    agentState = null;
    if (card) card.setAttribute('aria-busy', 'false');
    setDot('unpaired');
    setText(title, 'This browser is not paired.');
    setText(detail, 'Open Orvix on the desktop, enable Mobile Access, and open a local pairing link.');
    setText(agentValue, 'Not paired');
    setText(modeValue, '—');
    setText(conversationMode, 'Unpaired');
    if (sessionValue) sessionValue.textContent = 'Not paired';
    lastConversation = '';
    renderConversation([]);
    setComposer(null);
  }

  function renderUnavailable() {
    if (card) card.setAttribute('aria-busy', 'false');
    setDot('offline');
    setText(title, 'Local core is unavailable.');
    setText(detail, 'Make sure Orvix is open on the desktop and local remote access is enabled.');
    setText(agentValue, 'Offline');
    setText(modeValue, '—');
    setText(conversationMode, 'Offline');
    lastConversation = '';
    renderConversation([]);
    setComposer(null);
  }

  function schedulePoll() {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
    if (!paired || document.hidden) return;
    pollTimer = setTimeout(() => { void load(); }, 2000);
  }

  async function load() {
    if (requestInFlight) return;
    requestInFlight = true;
    if (refresh) refresh.disabled = true;
    if (card) card.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch('/api/remote/status', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (response.status === 401) {
        paired = false;
        connected = true;
        renderUnpaired();
        return;
      }
      if (!response.ok) throw new Error(`Request failed (${response.status}).`);
      const data = await response.json();
      if (!data || data.ok !== true || data.phase !== 2) throw new Error('Unexpected status response.');
      paired = true;
      connected = true;
      if (sessionValue) sessionValue.textContent = formatExpiry(data.session && data.session.expiresAt);
      renderAgent(data.agent || { bridge: false });
    } catch (error) {
      connected = false;
      renderUnavailable();
      console.warn('[Orvix Remote] Status check failed:', error && error.message ? error.message : error);
    } finally {
      requestInFlight = false;
      if (refresh) refresh.disabled = false;
      schedulePoll();
    }
  }

  async function post(url, body) {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await response.json(); } catch { /* A safe error below. */ }
    if (response.status === 401) {
      paired = false;
      renderUnpaired();
      throw new Error('The local session expired. Pair this browser again.');
    }
    if (!response.ok) throw new Error(data?.message || 'The Agent could not accept that request.');
    return data;
  }

  async function sendMessage() {
    if (sending || !paired || !connected || !agentState?.bridge) return;
    const value = message?.value.trim() || '';
    if (!value) return;
    const canSteer = Boolean(agentState.canSteer);
    const canChat = Boolean(agentState.canChat);
    if (!canSteer && !canChat) return;
    sending = true;
    setComposer(agentState);
    try {
      const result = await post(canSteer ? '/api/remote/agent/steer' : '/api/remote/agent/chat', { message: value });
      if (message) message.value = '';
      if (result?.agent) renderAgent(result.agent);
      if (hint) hint.textContent = result?.message || (canSteer ? 'Steer instruction accepted.' : 'Agent request accepted.');
      schedulePoll();
    } catch (error) {
      if (hint) hint.textContent = error instanceof Error ? error.message : 'The Agent request failed.';
    } finally {
      sending = false;
      setComposer(agentState);
      if (message) message.focus();
    }
  }

  async function cancelTask() {
    if (sending || !paired || !connected || !agentState?.canCancel) return;
    if (!window.confirm('Cancel the running Agent task?')) return;
    sending = true;
    setComposer(agentState);
    try {
      const result = await post('/api/remote/agent/cancel');
      if (result?.agent) renderAgent(result.agent);
      if (hint) hint.textContent = result?.message || 'Cancel requested.';
      schedulePoll();
    } catch (error) {
      if (hint) hint.textContent = error instanceof Error ? error.message : 'The Agent could not be cancelled.';
    } finally {
      sending = false;
      setComposer(agentState);
    }
  }

  refresh?.addEventListener('click', () => { void load(); });
  composer?.addEventListener('submit', event => {
    event.preventDefault();
    void sendMessage();
  });
  cancelButton?.addEventListener('click', () => { void cancelTask(); });
  message?.addEventListener('input', () => setComposer(agentState));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && paired) void load();
    else if (document.hidden && pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  });
  void load();
})();
