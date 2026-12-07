// ============================================================================
// Orvix WhatsApp API & Real-Time Socket Service
// Connects UI components to the local Baileys automation engine (Port 3001)
// ============================================================================

import { io, Socket } from 'socket.io-client';

const API_BASE = 'http://localhost:3001';

let socketInstance: Socket | null = null;

export function getWhatsAppSocket(): Socket {
  if (!socketInstance) {
    socketInstance = io(API_BASE, {
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 15,
      reconnectionDelay: 1000,
      timeout: 5000,
    });

    socketInstance.on('connect', () => {
      console.log('[WhatsAppApi] Socket connected to Baileys engine');
    });

    socketInstance.on('disconnect', (reason) => {
      console.log('[WhatsAppApi] Socket disconnected:', reason);
    });

    socketInstance.on('connect_error', (err) => {
      // Quietly log without spamming UI
      console.debug('[WhatsAppApi] Connect error (engine might be starting):', err.message);
    });
  } else if (!socketInstance.connected) {
    socketInstance.connect();
  }
  return socketInstance;
}

export function disconnectWhatsAppSocket(): void {
  if (socketInstance) {
    try {
      socketInstance.disconnect();
    } catch {}
    socketInstance = null;
  }
}

export function isWhatsAppSocketConnected(): boolean {
  return Boolean(socketInstance && socketInstance.connected);
}

export interface WhatsAppStatusResponse {
  status: 'connected' | 'pairing' | 'connecting' | 'disconnected';
  globalMode: 'active' | 'silent';
  isAutomationActive: boolean;
  activeModesCount: number;
  activeModes: string[];
  totalMessages: number;
  totalContacts: number;
  userJid: string | null;
  uptime: number;
}

export async function fetchWhatsAppHealth(): Promise<{ ok: boolean; data?: any }> {
  try {
    const res = await fetch(`${API_BASE}/api/health`, { method: 'GET' });
    if (!res.ok) return { ok: false };
    const data = await res.json();
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

export async function fetchWhatsAppStatus(): Promise<WhatsAppStatusResponse | null> {
  try {
    const res = await fetch(`${API_BASE}/api/status`, { method: 'GET' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function fetchGlobalMode(): Promise<{ globalMode: string; isAutomationActive: boolean }> {
  try {
    const res = await fetch(`${API_BASE}/api/settings/global-mode`, { method: 'GET' });
    if (!res.ok) throw new Error('Failed to fetch global mode');
    return await res.json();
  } catch {
    const saved = localStorage.getItem('orvix_wa_automation_active');
    const isAutomationActive = saved !== null ? saved === 'true' : true;
    return { globalMode: isAutomationActive ? 'active' : 'silent', isAutomationActive };
  }
}

export async function setGlobalMode(enabled: boolean): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/settings/global-mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: enabled ? 'active' : 'silent', enabled }),
    });
    return res.ok;
  } catch (e) {
    console.warn('[WhatsAppApi] setGlobalMode offline fallback:', e);
    return false;
  }
}

export async function requestPairingCode(phoneNumber: string): Promise<string> {
  const cleanPhone = phoneNumber.replace(/[^0-9]/g, '');
  const res = await fetch(`${API_BASE}/api/connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phoneNumber: cleanPhone }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Failed to request pairing code');
  return data.pairingCode || '';
}

export async function fetchChats(): Promise<any[]> {
  try {
    const res = await fetch(`${API_BASE}/api/chats`, { method: 'GET' });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export async function fetchMessages(jid: string, limit = 50): Promise<any[]> {
  try {
    const res = await fetch(`${API_BASE}/api/messages/${encodeURIComponent(jid)}?limit=${limit}`, { method: 'GET' });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export async function sendWhatsAppMessage(jid: string, text: string): Promise<{ success: boolean; id?: string }> {
  const res = await fetch(`${API_BASE}/api/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jid, text }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Send failed');
  return data;
}

export async function fetchModes(): Promise<any[]> {
  try {
    const res = await fetch(`${API_BASE}/api/modes`, { method: 'GET' });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export async function updateModeState(id: string, enabled: boolean, config?: Record<string, any>): Promise<any> {
  try {
    const res = await fetch(`${API_BASE}/api/modes/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled, config }),
    });
    return await res.json();
  } catch (e: any) {
    console.error(`[WhatsAppApi] Failed to update mode ${id}:`, e);
    return null;
  }
}

export async function fetchContacts(): Promise<any[]> {
  try {
    const res = await fetch(`${API_BASE}/api/contacts`, { method: 'GET' });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export async function fetchGroups(): Promise<any[]> {
  try {
    const res = await fetch(`${API_BASE}/api/groups`, { method: 'GET' });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

export async function fetchMyJid(): Promise<{ jid: string | null; lidJid: string | null }> {
  try {
    const res = await fetch(`${API_BASE}/api/me`, { method: 'GET' });
    if (!res.ok) return { jid: null, lidJid: null };
    return await res.json();
  } catch {
    return { jid: null, lidJid: null };
  }
}

