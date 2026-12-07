# Orvix Agent WhatsApp Full-Control Integration Plan

> **Status:** Planning & Research Stage (No code modified yet)  
> **Objective:** Empower the Orvix Desktop Agent (Gemini / OpenCode) to fully control and operate WhatsApp — reading contacts, inspecting profiles/about info, reading chats, dispatching messages safely, and optionally running humanized 20-minute batch sweeps.

---

## 1. System Architecture Overview

```
┌────────────────────────────────────────────────────────┐
│                   USER (Voice / Text)                  │
│       "Orvix, check John's about info & reply to him"  │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│               ORVIX AGENT CORE (BRAIN)                 │
│              Gemini / OpenCode Engine                  │
│  • Tool Declarations: `shared/whatsapp-tools.json`     │
│  • Reasoning & Decision Loop                           │
└───────────────────────────┬────────────────────────────┘
                            │ (Calls Tools)
                            ▼
┌────────────────────────────────────────────────────────┐
│                 ELECTRON IPC BRIDGE                    │
│           `electron/preload.cjs` & `main.cjs`          │
│  • window.orvixDesktop.whatsappGetContacts()          │
│  • window.orvixDesktop.whatsappReadMessages()          │
│  • window.orvixDesktop.whatsappSendMessage()          │
└───────────────────────────┬────────────────────────────┘
                            │ (Local HTTP / Port 49495)
                            ▼
┌────────────────────────────────────────────────────────┐
│             WHATSAPP DAEMON (PORT 49495)               │
│               `whatsapp-server/dist`                   │
│  • GET  /api/contacts                                  │
│  • GET  /api/messages/:jid                             │
│  • POST /api/messages/send (with anti-ban queue)       │
└───────────────────────────┬────────────────────────────┘
                            │
                            ▼
┌────────────────────────────────────────────────────────┐
│                  WHATSAPP WEB SERVERS                  │
│               Encrypted Baileys Socket                 │
└────────────────────────────────────────────────────────┘
```

---

## 2. Current State vs. What Needs to Be Done

| Component | Current State | What Needs to Be Added |
| :--- | :--- | :--- |
| **Baileys Engine** | ✅ Fully compiled and operational | Ready (no changes needed) |
| **Anti-Ban Protections** | ✅ Gaussian jitter, typing delays, circuit breakers | Ready (no changes needed) |
| **Backend REST APIs** | ✅ Contacts, chats, send endpoints live | Ready (no changes needed) |
| **Agent Tool Declarations** | ❌ Missing | Define JSON schema in `shared/whatsapp-tools.json` |
| **Electron IPC Bridge** | ❌ Missing WhatsApp agent IPCs | Add handlers in `preload.cjs` and `main.cjs` |
| **Agent Tool Executors** | ❌ Missing in voice/text loops | Connect calls in `thinkingVoice.ts` & `fastVoice.ts` |
| **20-Min Sweep Scheduler** | ❌ Missing | Add background timer & triage loop |

---

## 3. The 5 WhatsApp Agent Tools to Expose to Orvix

### Tool 1: `whatsapp_get_contacts`
* **Purpose:** Search and inspect any contact's identity and details.
* **Input Parameters:**
  * `query` (optional string): Name, phone number, or JID.
  * `limit` (optional number): Max results (default: 20).
* **Information Returned to Agent:**
  * Contact display name & push name.
  * Real phone number and international prefix.
  * Bio / "About" text status.
  * Verification status & profile image URL.

### Tool 2: `whatsapp_list_recent_chats`
* **Purpose:** Give the agent an executive overview of active chats.
* **Input Parameters:**
  * `filter` (optional enum: `"all"`, `"unread_only"`, `"groups_only"`, `"direct_only"`).
  * `limit` (optional number, default 15).
* **Information Returned to Agent:**
  * Chat names, JIDs, and participant counts.
  * Unread message counts.
  * Last message timestamp and excerpt snippet.

### Tool 3: `whatsapp_read_messages`
* **Purpose:** Inspect conversation history or read unread messages in full detail.
* **Input Parameters:**
  * `chatJid` (string): The contact or group JID.
  * `limit` (optional number, default 10): Number of recent messages to fetch.
  * `unreadOnly` (optional boolean): Filter for only unread messages.
* **Information Returned to Agent:**
  * Sender name and phone number.
  * Exact message text or media caption.
  * Quoted message context (replies).
  * Timestamp and delivery/read state.

### Tool 4: `whatsapp_send_message`
* **Purpose:** Transmit a message safely on behalf of the user.
* **Input Parameters:**
  * `to` (string): Target contact name, phone number, or JID.
  * `message` (string): Exact message content to send.
  * `quotedMessageId` (optional string): Reply to a specific quoted message.
* **Safety Mechanism:**
  * Automatically routed through the backend's Gaussian reading delay and typing duration simulation so it looks 100% human.

### Tool 5: `whatsapp_search_history`
* **Purpose:** Semantic and keyword search across past messages.
* **Input Parameters:**
  * `query` (string): Search term (e.g., "address", "invoice", "meeting").
  * `chatJid` (optional string): Restrict search to a specific conversation.
* **Information Returned to Agent:**
  * Matching messages with timestamps and surrounding context.

---

## 4. Workflows Enabled by This Integration

### Workflow A: On-Demand Voice/Text Commands
* **User:** *"Orvix, check if Sarah texted me and what she said."*
  * **Agent:** Calls `whatsapp_read_messages(name="Sarah")` $\rightarrow$ *"Sarah messaged 15 minutes ago asking if the meeting is still at 4 PM."*
* **User:** *"What does her WhatsApp About say?"*
  * **Agent:** Calls `whatsapp_get_contacts(query="Sarah")` $\rightarrow$ *"Her status says: 'Building cool things 🚀' and her number is +1 (555) 234-5678."*
* **User:** *"Reply saying yes, 4 PM works."*
  * **Agent:** Calls `whatsapp_send_message(to="Sarah", message="Yes, 4 PM works perfectly.")` $\rightarrow$ Message sends with natural typing simulation.

### Workflow B: The 20-Minute Humanized Batch Sweep
* **Behavior:** Every 15–25 minutes (randomized to prevent bot patterns), Orvix runs a quiet sweep.
* **Triage Logic:**
  1. Gathers all unread messages across all chats.
  2. Ranks priority: VIP contacts > Direct messages > Mentions in groups > Muted groups.
  3. Formulates natural responses based on conversation history.
  4. Either executes autonomously or prepares a **Quick Approval Card** inside Orvix Desktop for one-click confirmation.
* **Anti-Ban Advantage:**
  * No 2-second bot responses.
  * Realistic typing delays matching word count (e.g., 8–15 seconds).
  * Random pauses between sending multiple replies.

---

## 5. Step-by-Step Implementation Roadmap

When you are ready to proceed, here is the exact sequence we will follow:

### Step 1: Define Tool Declarations (`shared/whatsapp-tools.json`)
* Add the standardized Gemini function declarations matching the 5 tools above.

### Step 2: Wire Preload & IPC Bridge (`electron/preload.cjs` & `electron/main.cjs`)
* Expose `window.orvixDesktop.whatsappGetContacts`, `whatsappReadMessages`, `whatsappSendMessage`, etc.
* In `main.cjs`, proxy these requests to `http://127.0.0.1:49495/api/...`.

### Step 3: Register Handlers in Agent Core (`src/thinkingVoice.ts` & `src/fastVoice.ts`)
* Register the new tools in Orvix's agent loop so the model can invoke them during conversation.
* Add natural speech/text progress feedback (e.g., *"Checking WhatsApp messages..."*).

### Step 4: Build the 20-Minute Sweep Scheduler
* Implement a toggleable periodic runner in Orvix Desktop with randomized jitter.
* Support an "Autonomous" vs. "Require My Confirmation" mode toggle.

### Step 5: End-to-End Testing & Verification
* Run live tests:
  1. Ask Orvix for contact details / About bio.
  2. Ask Orvix to read incoming messages.
  3. Send a test message and observe the anti-ban typing delay.
  4. Test 20-minute sweep summary generation.

---

> [!NOTE]
> This plan is strictly for review. No code will be modified until you give the go-ahead!
