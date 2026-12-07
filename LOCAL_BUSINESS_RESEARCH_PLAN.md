# 🔍 Orvix Local Business Research Engine — Technical Reference

> **What this is:** The technical specification for how Orvix's research skill operates under the hood. This is the **skill-level blueprint** — the exact logic, search patterns, verification steps, and output schema that Orvix follows when you ask it to research local businesses.

---

## How It Works (Internal Flow)

```mermaid
flowchart TD
    INPUT["🎯 User Input<br/>(Niche + Location + Filters)"]
    
    INPUT --> SEARCH["🔎 Phase A: Discovery Scanning"]
    
    SEARCH --> G1["Google Search<br/>Advanced Operators"]
    SEARCH --> G2["Google Maps<br/>Places API / Serper"]
    SEARCH --> G3["Social Platforms<br/>Facebook / Instagram"]
    
    G1 --> MERGE["📋 Merge & Deduplicate<br/>All Discovered Businesses"]
    G2 --> MERGE
    G3 --> MERGE
    
    MERGE --> AUDIT["🔬 Phase B: Online Presence Audit"]
    
    AUDIT --> C1["Check: Google Maps listing?"]
    AUDIT --> C2["Check: Website field filled?"]
    AUDIT --> C3["Check: Website actually loads?"]
    AUDIT --> C4["Check: Social media presence?"]
    
    C1 --> CLASSIFY["🏷️ Phase C: Classify & Score"]
    C2 --> CLASSIFY
    C3 --> CLASSIFY
    C4 --> CLASSIFY
    
    CLASSIFY --> TAG["Tag: 🔴 None / 🟡 Social-Only / ⚠️ Broken / 📍 Unlisted / 🟢 Active"]
    TAG --> SCORE["Score: 0-100 Lead Points"]
    SCORE --> OUTPUT["📊 Phase D: Structured Output<br/>(Table + Notes)"]
```

---

## Phase A: Discovery — Search Queries Used

### Google Search Operators

```
Primary Queries:
  "[NICHE]" "[CITY]" "phone" OR "contact" OR "address"
  "[NICHE]" "[CITY]" "menu" OR "price" OR "service"
  "[NICHE]" near "[CITY]" OR "[AREA]"

Social Discovery:
  site:facebook.com "[NICHE]" "[CITY]"
  site:instagram.com "[NICHE]" "[CITY]"

Negative Filter (find who already has websites):
  "[NICHE]" "[CITY]" -site:facebook.com -site:instagram.com -site:youtube.com

Directory Discovery:
  "[NICHE]" "[CITY]" site:yelp.com OR site:tripadvisor.com OR site:justdial.com
```

### Google Maps / Places Queries

```
Search Term:     "[NICHE] in [CITY]"
Fields Extracted:
  - name             → Business Name
  - address          → Physical Address
  - rating           → Star Rating (1.0 – 5.0)
  - reviewCount      → Total Reviews
  - website          → Website URL (or empty)
  - phone            → Phone Number
  - category         → Business Category
  - thumbnailUrl     → Primary Photo
  - cid              → Google Maps Customer ID
```

---

## Phase B: Audit — Verification Logic

For each discovered business, Orvix runs these checks in order:

```
CHECK 1: Google Maps Listing
├── Listed with claimed profile    → maps_status = "listed"
├── Listed but unclaimed           → maps_status = "unclaimed"
└── Not found on Maps              → maps_status = "unlisted"

CHECK 2: Website Field on Maps
├── Field is empty / blank         → website_field = "empty"
├── Contains facebook.com URL      → website_field = "facebook"
├── Contains instagram.com URL     → website_field = "instagram"
└── Contains other URL             → website_field = "url_present"

CHECK 3: Website Reachability (if URL present)
├── HTTP 200 OK                    → site_status = "alive"
├── HTTP 3xx Redirect to social    → site_status = "redirects_to_social"
├── HTTP 4xx / 5xx Error           → site_status = "broken"
├── DNS resolution failed          → site_status = "domain_dead"
├── SSL certificate error          → site_status = "ssl_error"
└── Connection timeout             → site_status = "unreachable"

CHECK 4: Social Media Activity
├── Facebook page found
│   ├── Last post within 30 days   → fb_status = "active"
│   └── Last post older than 30d   → fb_status = "inactive"
├── Instagram profile found
│   ├── Posts within 30 days       → ig_status = "active"
│   └── Posts older than 30 days   → ig_status = "inactive"
└── No social profiles found       → social_status = "none"
```

---

## Phase C: Classification Tags

Based on audit results, each business receives exactly **one** primary tag:

| Priority | Tag | Condition | Meaning |
|:--------:|:---:|:----------|:--------|
| 1 | 🔴 | `website_field = "empty"` AND `social_status = "none"` | No website, no social media. Completely offline. |
| 2 | 🔴 | `website_field = "empty"` AND `social_status != "none"` | No website but has some social presence. |
| 3 | 🟡 | `website_field = "facebook"` OR `website_field = "instagram"` | Using social media URL as their "website". |
| 4 | ⚠️ | `site_status = "broken"` OR `site_status = "domain_dead"` | Had a website, but it's dead or broken now. |
| 5 | 📍 | `maps_status = "unlisted"` AND `social_status = "active"` | Active on social but invisible on Google Maps. |
| 6 | 🟢 | `site_status = "alive"` | Has a working website. Skip as a lead. |

---

## Phase C (cont.): Lead Scoring Formula

```
SCORE = 0

IF website_field = "empty"                    → SCORE += 30
ELIF website_field in ["facebook","instagram"] → SCORE += 20
ELIF site_status in ["broken","domain_dead"]   → SCORE += 20

IF rating >= 4.0                               → SCORE += 15
IF reviewCount >= 50                           → SCORE += 15
IF fb_status = "active" OR ig_status = "active"→ SCORE += 10
IF phone is not empty                          → SCORE += 5
IF area is "commercial" or "high_traffic"      → SCORE += 5

TIER:
  80-100 → 🔥 Platinum
  60-79  → 🟠 Gold
  40-59  → 🟡 Silver
  0-39   → ⚪ Bronze
```

---

## Phase D: Output Schema

Orvix delivers the final report as a **structured table** with these exact columns:

| Column | Type | Description |
|:-------|:-----|:-----------|
| `#` | Integer | Row number |
| `Business Name` | String | Official or public business name |
| `Niche` | String | Industry category (Restaurant, Nursery, Salon, etc.) |
| `Area / Address` | String | Physical street address and neighborhood |
| `Phone / WhatsApp` | String | Primary contact number |
| `Maps Rating` | String | Star rating + review count (e.g., "⭐ 4.6 (120)") |
| `Website Status` | Enum | 🔴 NONE / 🟡 Social-Only / ⚠️ Broken / 📍 Unlisted / 🟢 Active |
| `Social Media` | String | Links to Facebook/Instagram profiles |
| `Lead Score` | Integer | 0–100 score with tier emoji |
| `Notes` | String | Operational observations and pitch-relevant intel |

---

## Data Quality Rules

1. **Deduplication:** If the same business appears in Google Search AND Google Maps AND Facebook, merge into a single row. Use the Google Maps name as the canonical name.
2. **Phone Formatting:** Always include country code. Format as `+880 1XXXXXXXXX` (Bangladesh) or `+1 XXX-XXX-XXXX` (US).
3. **Verification:** Every website URL must be actually visited/checked. Never assume a URL works just because it's listed.
4. **Recency:** Social media activity is only counted as "active" if there's a post within the last 30 days.
5. **Completeness:** If a field can't be found, mark it as `—` (em dash), never leave it blank or put "N/A".

---

## Example Orvix Prompt That Triggers This Workflow

```
Research local restaurants in Rangpur, Bangladesh.

For each restaurant found:
- Check if they have a website on Google Maps
- Check if they only have a Facebook or Instagram page
- Check if their website link is broken or dead
- Extract their phone number, address, rating, and review count
- Check their social media activity
- Score each one as a lead (0-100)

Deliver the results as a structured table sorted by lead score (highest first).
Only include businesses that do NOT have a working website.
```

---

> **This document is the technical reference.** For the full business strategy (pitching, pricing, demo creation, closing deals), see [LOCAL_BUSINESS_WEB_AGENCY_PLAN.md](file:///c:/Users/HP/Desktop/Orvix-Project-v2/LOCAL_BUSINESS_WEB_AGENCY_PLAN.md).
