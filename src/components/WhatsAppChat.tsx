import { useState, useRef, useEffect } from "react";
import {
  Bot, CheckCheck, Image, LayoutDashboard, Lock, MessageCircle, MessageSquarePlus,
  Mic, MoreVertical, Paperclip, Phone, Pin, Play, Pause, Search, Send,
  Smile, Sparkles, Video, Volume2, X
} from "lucide-react";
import {
  fetchChats,
  fetchMessages,
  sendWhatsAppMessage,
  getWhatsAppSocket,
} from "../services/whatsappApi";
import "./whatsapp-chat.css";

export interface ChatMessage {
  id: string;
  sender: "contact" | "me";
  text: string;
  time: string;
  status: "sent" | "delivered" | "read";
  type?: "text" | "voice" | "image";
  voiceDuration?: string;
  imageCaption?: string;
  aiReplied?: boolean;
}

export interface WhatsAppContact {
  id: string;
  name: string;
  phone: string;
  avatarColor: string;
  role: "lead" | "vip" | "customer" | "team";
  online: boolean;
  lastSeen: string;
  unreadCount: number;
  pinned?: boolean;
  messages: ChatMessage[];
}

export interface WhatsAppChatProps {
  onNavigateTab?: (tab: "dashboard" | "chat" | "mode" | "settings") => void;
}

export default function WhatsAppChat({ onNavigateTab }: WhatsAppChatProps = {}) {
  const [contacts, setContacts] = useState<WhatsAppContact[]>([]);
  const [activeContactId, setActiveContactId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterPill, setFilterPill] = useState<"all" | "unread" | "leads" | "groups">("all");
  const [inputText, setInputText] = useState("");
  const [isPlayingVoice, setIsPlayingVoice] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Active contact object
  const activeContact = contacts.find((c) => c.id === activeContactId) || null;

  // Auto-scroll messages to bottom when active conversation changes or new message is sent
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [activeContactId, activeContact?.messages.length]);

  // Fetch real chats from Baileys daemon on mount
  useEffect(() => {
    let mounted = true;
    fetchChats()
      .then((serverChats) => {
        if (!mounted || !Array.isArray(serverChats) || serverChats.length === 0) return;
        const mapped: WhatsAppContact[] = serverChats.map((sc, idx) => ({
          id: sc.id || sc.jid || `c-${idx}`,
          name: sc.name || sc.pushName || sc.id?.split("@")[0] || "WhatsApp Contact",
          phone: sc.id ? sc.id.split("@")[0] : "",
          avatarColor: "#262626",
          role: "lead",
          online: false,
          lastSeen: "Synced from WhatsApp",
          unreadCount: sc.unreadCount || 0,
          messages: [],
        }));
        setContacts(mapped);
        setActiveContactId(mapped[0].id);
      })
      .catch(() => {});

    return () => {
      mounted = false;
    };
  }, []);

  // Listen to real-time incoming messages via socket
  useEffect(() => {
    const socket = getWhatsAppSocket();
    const handleIncoming = (msg: any) => {
      if (!msg) return;
      const jid = msg.jid || msg.remoteJid || msg.from;
      if (!jid) return;

      const senderText = msg.text || msg.body || "";
      const newChatMsg: ChatMessage = {
        id: msg.id || `m-${Date.now()}`,
        sender: msg.fromMe ? "me" : "contact",
        text: senderText,
        time: "Just now",
        status: "read",
        type: "text",
        aiReplied: Boolean(msg.aiReplied),
      };

      setContacts((prev) => {
        const existing = prev.find((c) => c.id === jid || c.phone === jid.split("@")[0]);
        if (existing) {
          return prev.map((c) => {
            if (c.id === existing.id) {
              return {
                ...c,
                messages: [...c.messages, newChatMsg],
                unreadCount: c.id === activeContactId ? 0 : c.unreadCount + 1,
              };
            }
            return c;
          });
        } else {
          const newContact: WhatsAppContact = {
            id: jid,
            name: msg.pushName || msg.sender || jid.split("@")[0],
            phone: jid.split("@")[0],
            avatarColor: "#262626",
            role: "lead",
            online: true,
            lastSeen: "online",
            unreadCount: 1,
            messages: [newChatMsg],
          };
          return [newContact, ...prev];
        }
      });
    };

    socket.on("message", handleIncoming);
    return () => {
      socket.off("message", handleIncoming);
    };
  }, [activeContactId]);

  // Mark unread as read when clicking a chat and fetch messages if needed
  const handleSelectContact = (id: string) => {
    setActiveContactId(id);
    setContacts((prev) =>
      prev.map((c) => (c.id === id ? { ...c, unreadCount: 0 } : c))
    );

    // Fetch conversation history from engine
    fetchMessages(id)
      .then((msgs) => {
        if (Array.isArray(msgs) && msgs.length > 0) {
          setContacts((prev) =>
            prev.map((c) => {
              if (c.id === id) {
                const mappedMsgs: ChatMessage[] = msgs.map((m: any) => ({
                  id: m.id || `m-${Date.now()}`,
                  sender: m.fromMe ? "me" : "contact",
                  text: m.text || m.body || "",
                  time: m.timestamp
                    ? new Date(m.timestamp * 1000).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "Recently",
                  status: "read",
                  type: "text",
                  aiReplied: Boolean(m.aiReplied),
                }));
                return { ...c, messages: mappedMsgs };
              }
              return c;
            })
          );
        }
      })
      .catch(() => {});
  };

  // Filtered contacts list
  const filteredContacts = contacts.filter((c) => {
    const matchesSearch =
      c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.messages.some((m) => m.text.toLowerCase().includes(searchQuery.toLowerCase()));

    if (!matchesSearch) return false;
    if (filterPill === "unread") return c.unreadCount > 0;
    if (filterPill === "leads") return c.role === "lead" || c.role === "vip";
    if (filterPill === "groups") return c.role === "team";
    return true;
  });

  // Send real message
  const handleSendMessage = (customText?: string) => {
    const textToSend = (customText || inputText).trim();
    if (!textToSend || !activeContact) return;

    const newMsgId = `m-${Date.now()}`;
    const newMsg: ChatMessage = {
      id: newMsgId,
      sender: "me",
      text: textToSend,
      time: "Just now",
      status: "sent",
      type: "text",
      aiReplied: false,
    };

    // Update active contact messages
    setContacts((prev) =>
      prev.map((c) => {
        if (c.id === activeContact.id) {
          return {
            ...c,
            messages: [...c.messages, newMsg],
          };
        }
        return c;
      })
    );

    if (!customText) setInputText("");

    // Send through real backend API
    sendWhatsAppMessage(activeContact.id, textToSend).catch((e) => {
      console.debug("Failed to send message via WhatsAppApi:", e.message);
    });
  };

  return (
    <div className="wa-chat-layout">
      {/* ====================================================================
          LEFT COLUMN: Chat List Sidebar
          ==================================================================== */}
      <aside className="wa-chat-sidebar" aria-label="WhatsApp Chats List">
        {/* Sidebar Header */}
        <div className="wa-sidebar-header">
          <div className="wa-my-profile">
            <div className="wa-my-avatar">
              <span>OV</span>
              <span className="wa-my-avatar-status" />
            </div>
            <div className="wa-my-info">
              <strong>Orvix Agent</strong>
              <span>Gateway Connected</span>
            </div>
          </div>

          <div className="wa-sidebar-actions">
            {onNavigateTab && (
              <button
                type="button"
                className="wa-icon-btn"
                title="WhatsApp Dashboard"
                aria-label="Back to Dashboard"
                onClick={() => onNavigateTab("dashboard")}
              >
                <LayoutDashboard size={17} />
              </button>
            )}
            <button
              type="button"
              className="wa-icon-btn"
              title="New Chat"
              onClick={() => handleSelectContact("c-7")}
            >
              <MessageSquarePlus size={17} />
            </button>
            <button
              type="button"
              className="wa-icon-btn"
              title="Menu"
              onClick={() => {}}
            >
              <MoreVertical size={17} />
            </button>
          </div>
        </div>

        {/* Search & Filter Bar */}
        <div className="wa-sidebar-search-wrap">
          <div className="wa-search-box">
            <Search size={15} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search or start new chat"
              aria-label="Search chats"
            />
            {searchQuery && (
              <button
                type="button"
                className="wa-icon-btn"
                style={{ width: 22, height: 22 }}
                onClick={() => setSearchQuery("")}
              >
                <X size={13} />
              </button>
            )}
          </div>

          {/* Filter Pills */}
          <div className="wa-chat-filter-pills" role="tablist">
            <button
              type="button"
              className={`wa-chat-pill ${filterPill === "all" ? "active" : ""}`}
              onClick={() => setFilterPill("all")}
            >
              All
            </button>
            <button
              type="button"
              className={`wa-chat-pill ${filterPill === "unread" ? "active" : ""}`}
              onClick={() => setFilterPill("unread")}
            >
              Unread ({contacts.filter((c) => c.unreadCount > 0).length})
            </button>
            <button
              type="button"
              className={`wa-chat-pill ${filterPill === "leads" ? "active" : ""}`}
              onClick={() => setFilterPill("leads")}
            >
              Leads
            </button>
            <button
              type="button"
              className={`wa-chat-pill ${filterPill === "groups" ? "active" : ""}`}
              onClick={() => setFilterPill("groups")}
            >
              Teams
            </button>
          </div>
        </div>

        {/* Scrollable Chat Items List */}
        <div className="wa-chat-items-list" role="list">
          {filteredContacts.length === 0 ? (
            <div style={{ padding: "48px 16px", textAlign: "center", color: "#64748b" }}>
              <MessageCircle size={32} style={{ margin: "0 auto 8px", opacity: 0.35, display: "block" }} />
              <strong style={{ display: "block", color: "#cbd5e1", fontSize: 13, marginBottom: 4 }}>No Conversations</strong>
              <p style={{ margin: 0, fontSize: 12, color: "#94a3b8" }}>
                Active WhatsApp chats from your linked phone will appear here automatically.
              </p>
            </div>
          ) : (
            filteredContacts.map((contact) => {
              const lastMsg = contact.messages[contact.messages.length - 1];
              const isSelected = contact.id === activeContactId;

              return (
                <div
                  key={contact.id}
                  role="listitem"
                  className={`wa-chat-item ${isSelected ? "active" : ""}`}
                  onClick={() => handleSelectContact(contact.id)}
                >
                <div
                  className="wa-chat-item-avatar"
                  style={{ background: contact.avatarColor }}
                >
                  {contact.name.slice(0, 2).toUpperCase()}
                  {contact.online && <span className="wa-online-dot" />}
                </div>

                <div className="wa-chat-item-body">
                  <div className="wa-chat-item-top">
                    <strong className="wa-chat-item-name">{contact.name}</strong>
                    <span className="wa-chat-item-time">{lastMsg?.time || "Recently"}</span>
                  </div>

                  <div className="wa-chat-item-bottom">
                    <span className="wa-chat-item-snippet">
                      {lastMsg?.sender === "me" && (
                        <CheckCheck size={13} style={{ color: "#8e8e8e", flexShrink: 0 }} />
                      )}
                      {lastMsg?.type === "voice" && (
                        <Volume2 size={13} style={{ color: "#8e8e8e", flexShrink: 0 }} />
                      )}
                      {lastMsg?.type === "image" && (
                        <Image size={13} style={{ color: "#8e8e8e", flexShrink: 0 }} />
                      )}
                      <span>{lastMsg?.text || "No messages"}</span>
                    </span>

                    {contact.unreadCount > 0 ? (
                      <span className="wa-chat-unread-badge">{contact.unreadCount}</span>
                    ) : contact.pinned ? (
                      <Pin size={12} style={{ color: "#777777", transform: "rotate(45deg)" }} />
                    ) : null}
                  </div>
                </div>
              </div>
            );
          }))}
        </div>
      </aside>

      {/* ====================================================================
          RIGHT COLUMN: Active Conversation View ("chats")
          ==================================================================== */}
      <main className="wa-chat-main" aria-label="Active Conversation">
        {activeContact ? (
          <>
            {/* Active Contact Header */}
            <div className="wa-active-header">
              <div className="wa-active-contact-info">
                <div
                  className="wa-active-avatar"
                  style={{ background: activeContact.avatarColor }}
                >
                  {activeContact.name.slice(0, 2).toUpperCase()}
                  {activeContact.online && <span className="wa-online-dot" />}
                </div>

                <div className="wa-active-details">
                  <div className="wa-active-name-row">
                    <strong className="wa-active-name">{activeContact.name}</strong>
                    <span className={`wa-active-tag ${activeContact.role}`}>
                      {activeContact.role}
                    </span>
                  </div>
                  <span className="wa-active-status">
                    {activeContact.online ? "online" : activeContact.lastSeen}
                  </span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="wa-active-actions">
                <div className="wa-ai-copilot-badge" title="Orvix AI Agent is monitoring and ready to auto-respond">
                  <Bot size={13} />
                  <span>AI Co-Pilot Active</span>
                </div>

                <button type="button" className="wa-icon-btn" title="Voice Call">
                  <Phone size={17} />
                </button>
                <button type="button" className="wa-icon-btn" title="Video Call">
                  <Video size={17} />
                </button>
                <button type="button" className="wa-icon-btn" title="Search in chat">
                  <Search size={17} />
                </button>
                <button type="button" className="wa-icon-btn" title="More options">
                  <MoreVertical size={17} />
                </button>
              </div>
            </div>

            {/* Messages Canvas */}
            <div className="wa-messages-canvas">
              {/* E2EE Notice */}
              <div className="wa-encryption-banner">
                <Lock size={13} style={{ flexShrink: 0 }} />
                <span>
                  Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp or Orvix, can read or listen to them.
                </span>
              </div>

              {/* Date Divider */}
              <div className="wa-date-divider">Today</div>

              {activeContact.messages.length === 0 && (
                <div style={{ padding: "40px 16px", textAlign: "center", color: "#64748b" }}>
                  <span style={{ fontSize: 13, color: "#94a3b8" }}>No messages in this chat yet. Type a message below to start chatting.</span>
                </div>
              )}

              {/* Bubbles */}
              {activeContact.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`wa-bubble-wrap ${msg.sender === "me" ? "outgoing" : "incoming"}`}
                >
                  <div className={`wa-bubble ${msg.sender === "me" ? "outgoing" : "incoming"}`}>
                    {/* Voice Message Bubble */}
                    {msg.type === "voice" ? (
                      <div className="wa-voice-bubble">
                        <button
                          type="button"
                          className="wa-voice-play-btn"
                          onClick={() => setIsPlayingVoice(!isPlayingVoice)}
                          aria-label={isPlayingVoice ? "Pause voice note" : "Play voice note"}
                        >
                          {isPlayingVoice ? <Pause size={15} /> : <Play size={15} fill="currentColor" />}
                        </button>

                        <div className="wa-voice-waveform">
                          {[14, 20, 10, 24, 18, 12, 22, 16, 26, 12, 18, 22, 14, 8, 20, 16].map(
                            (height, i) => (
                              <span
                                key={i}
                                className={`wa-wave-bar ${i < 6 && isPlayingVoice ? "played" : ""}`}
                                style={{ height }}
                              />
                            )
                          )}
                        </div>

                        <span className="wa-voice-duration">
                          {msg.voiceDuration || "0:24"}
                        </span>
                      </div>
                    ) : msg.type === "image" ? (
                      /* Image Attachment Bubble */
                      <div className="wa-image-attachment">
                        <div className="wa-image-preview-box">
                          <Image size={32} />
                          <span style={{ fontSize: 11 }}>Image Attachment Preview</span>
                        </div>
                        {msg.imageCaption && (
                          <div className="wa-image-caption">{msg.imageCaption}</div>
                        )}
                      </div>
                    ) : (
                      /* Standard Text Content */
                      <div className="wa-bubble-content">{msg.text}</div>
                    )}

                    {/* Metadata line */}
                    <div className="wa-bubble-meta">
                      {msg.aiReplied && (
                        <span className="wa-bubble-ai-tag">
                          <Sparkles size={9} /> Auto-Replied
                        </span>
                      )}
                      <span>{msg.time}</span>
                      {msg.sender === "me" && (
                        <span className="wa-check-blue">
                          <CheckCheck size={14} />
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              <div ref={messagesEndRef} />
            </div>

            {/* Bottom Input Composer */}
            <form
              className="wa-chat-composer"
              onSubmit={(e) => {
                e.preventDefault();
                handleSendMessage();
              }}
            >
              <button
                type="button"
                className="wa-icon-btn"
                title="Emojis"
                onClick={() => setInputText((prev) => prev + " 👍")}
              >
                <Smile size={19} />
              </button>

              <div style={{ position: "relative" }}>
                <button
                  type="button"
                  className="wa-icon-btn"
                  title="Attach file or photo"
                  onClick={() => setShowAttachMenu(!showAttachMenu)}
                >
                  <Paperclip size={19} />
                </button>
              </div>

              <input
                type="text"
                className="wa-chat-input-field"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Type a message"
                aria-label="Type a message"
              />

              {inputText.trim() ? (
                <button
                  type="submit"
                  className="wa-chat-action-btn"
                  title="Send message"
                  aria-label="Send message"
                >
                  <Send size={16} />
                </button>
              ) : (
                <button
                  type="button"
                  className="wa-chat-action-btn mic"
                  title="Record voice note"
                  onClick={() => handleSendMessage("🎤 Voice note recorded (0:08)")}
                >
                  <Mic size={18} />
                </button>
              )}
            </form>
          </>
        ) : (
          /* Empty State when no chat is selected */
          <div className="wa-no-chat-selected">
            <div className="wa-welcome-hero-icon">
              <MessageCircle size={38} />
            </div>
            <h3>WhatsApp for Orvix Desktop</h3>
            <p>
              Send and receive messages with autonomous AI co-pilot and multi-device sync.
              Select a conversation from the left to start chatting.
            </p>
            <div className="wa-lock-footer">
              <Lock size={12} />
              <span>End-to-end encrypted</span>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
