# 📍 Google Maps Research Engine: User Guide & Operator Manual

The **Google Maps Research Engine** is built directly into Orvix. It uses your computer's local Google Chrome browser to extract deep business data, contact numbers, website statuses, and real location photos with **zero quotas, zero API keys, and zero fees**.

---

## 🚀 Two Ways to Run Research

### Method 1: Instant Terminal Command (CLI)
You can run a research scan directly from your terminal anytime:

```bash
# Syntax: node scripts/maps_research.cjs "<Search Query>" <Number of Results>

# Example 1: Plant nurseries in Austin, Texas (10 shops)
node scripts/maps_research.cjs "plant nursery in Austin Texas" 10

# Example 2: Restaurants in Miami (5 shops)
node scripts/maps_research.cjs "restaurants in Miami" 5

# Example 3: Bakeries in London (8 shops)
node scripts/maps_research.cjs "bakeries in London" 8
```

---

### Method 2: Ask the Orvix Agent in Chat
Because the `google_maps_research` tool is registered directly in Orvix, you can simply type in chat:

> *"Orvix, research plant nurseries in Miami on Google Maps and show me who has no website."*  
> *"Orvix, find Italian restaurants in Brooklyn and extract their phone numbers and photos."*

Orvix will autonomously call the engine and present the structured table and photos directly in your chat.

---

## 📊 What Information is Extracted

For every single business found, the engine automatically extracts:

| Data Field | Description |
| :--- | :--- |
| **🏢 Business Name** | Official name displayed on Google Maps. |
| **⭐ Rating & Reviews** | Real-time star rating (e.g. `4.8★`) and total review count (e.g. `377 reviews`). |
| **📞 Phone / WhatsApp** | Direct contact phone number (formatted with country code). |
| **📍 Physical Address** | Complete street, neighborhood, city, and zip code. |
| **🌐 Website Status** | Identifies if they have: <br>• **NONE** (No website button listed) <br>• **Facebook Link Only** (Uses FB profile in website slot) <br>• **Instagram Link Only** <br>• **Active Website** |
| **🔥 Lead Priority** | Automatically labeled as: <br>• `🔥 HOT LEAD`: Good rating, but no website or FB only. <br>• `⚡ WARM LEAD`: Social only or low presence. <br>• `Skip`: Already has an active custom website. |
| **📸 Location Photos** | High-resolution image URLs of the storefront, interior, and products. |
| **🗺️ Google Maps URL** | Clickable link directly to their Google Maps place card. |

---

## 📁 Where the Results are Saved

Every time a search finishes, two files are automatically generated in the `output/` folder:

1. **Structured JSON File:**  
   `output/maps_[query_name].json`  
   *Contains raw data ready for automated pipelines, databases, or CRM imports.*

2. **Formatted Markdown Report:**  
   `output/maps_[query_name].md`  
   *A clean, ready-to-read document containing summary tables, full contact details, and embedded photos.*

---

## 🛡️ Anti-Bot & CAPTCHA Safety

Google Maps blocks scrapers that click too fast. This engine includes built-in safety features:
* **Stealth Fingerprint:** Disables automation flags and uses realistic Chrome browser headers.
* **Human-like Delays:** Pauses 1.5 to 3 seconds naturally between place cards.
* **Local Session:** Uses your actual Chrome engine on Windows, so Google sees it as normal human browsing.
