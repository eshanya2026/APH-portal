# Adhiparasakthi Hospitals & Research Institute (APH) Intranet Portal — Full System Architecture

> Comprehensive architectural specification covering the frontend hubs, Python multithreaded backend, Hybrid AI Search & Knowledge Index, RBAC security layer, Portal CMS (with 4 Hospital Forms & PDF upload), and Docker deployment.

---

## 1. High-Level System Architecture

The APH Intranet Portal is a zero-framework, container-ready web application powered by a multithreaded Python 3 HTTP server (`server.py`), JSON-backed content stores (`data/`), an SQLite FTS5/passage knowledge index (`data/aph_knowledge_index.db`), and vanilla HTML/CSS/JS frontend hubs.

```mermaid
flowchart TB
    subgraph Client["Hospital LAN Clients (Staff / Clinical / Management)"]
        Browser["Web Browser\n(index.html, hubs, admin.html)"]
    end

    subgraph Runtime["Container / Host Runtime (server.py :1111)"]
        HTTP["ThreadingHTTPServer\n(server.py)"]
        Auth["RBAC & Auth Layer\n(security_auth.py)"]
        Search["Hybrid AI Search Engine\n(search_registry.py + Gemini API)"]
        Knowledge["Document Passage Index\n(search_index/database.py)"]
        CMS["Portal CMS API\n(/api/cms/* & /uploads/*)"]
        CatalogRefresh["Async Catalog Builder\n(scripts/generate_catalog.py)"]
    end

    subgraph Storage["Persistent Data Volume (./data)"]
        JSONs["CMS JSON Stores\nannouncements, committees, manuals,\nconsent/common/hr/it-forms, intercom"]
        Catalog["data/portal_catalog.json\n& resource_registry.json"]
        DB["data/aph_knowledge_index.db\n+ .revoked_tokens.db"]
        Uploads["data/uploads/\n(Uploaded PDF/Office Docs)"]
        PDFCache["data/pdf_cache/\n(Cached LAN PDFs)"]
    end

    subgraph External["External / LAN Services"]
        Gemini["Google Gemini API\n(Grounded AI Search)"]
        FileServer["Hospital LAN File Server\n(http://192.168.101.75:3000/files/*)"]
        HIS["Enterprise Systems\n(AOSTA HIS, Medsynapse PACS, LineLoom)"]
    end

    Browser -->|HTTP/JSON| HTTP
    HTTP --> Auth
    HTTP --> Search
    HTTP --> CMS
    HTTP -->|/files/* proxy| FileServer
    Browser -->|Direct LAN links| HIS

    Search --> Knowledge
    Search --> Catalog
    Search -->|Grounded prompt| Gemini
    Knowledge --> DB

    CMS -->|Read/Write| JSONs
    CMS -->|Save/Serve| Uploads
    CMS -->|Trigger on save| CatalogRefresh
    CatalogRefresh --> JSONs
    CatalogRefresh --> Catalog
    HTTP --> PDFCache
```

---

## 2. Core Architectural Layers

### 2.1 Presentation Layer (Frontend Pages)
All pages are self-contained HTML/CSS/JS files served directly by `server.py`:

| Page | Purpose | Data Source |
|---|---|---|
| `index.html` | Main portal landing page, quick-access links, announcements ticker, AI search bar | `data/announcements.json`, `/api/ai-search` |
| `consent.html` | Consent Forms hub | `data/consent-forms.json` |
| `commonforms.html` | Common Hospital Forms hub | `data/common-forms.json` |
| `hrforms.html` | HR Forms hub | `data/hr-forms.json` |
| `itforms.html` | IT Forms hub | `data/it-forms.json` |
| `comitee.html` | Hospital Committees & Governance hub | `data/committees.json` |
| `manuals.html` | Hospital SOPs & Manuals hub | `data/manuals.json` |
| `intercom.html` | Hospital Intercom & Emergency Directory | `data/intercom.json`, `data/intercom_aliases.json` |
| `recent circular.html` | Recent circulars viewer | `data/circulars.json` |
| `admin.html` / `cms.html` | Portal CMS Admin Console (Announcements, Committees, Manuals, 4 Hospital Forms, PDF Upload, Reordering) | `/api/cms/login`, `/api/cms/data`, `/api/cms/upload`, `/api/cms/save` |

---

### 2.2 Application & Routing Layer (`server.py`)

`server.py` runs `ThreadingHTTPServer` on configured ports (`PORT` env var or CLI arg, defaulting to `1111`; `get_configured_ports()` also supports comma/space-separated `PORTS`).

#### Key HTTP Endpoints

| Method | Route | Description |
|---|---|---|
| `GET` | `/`, `/*.html`, `/*.json` | Serves static portal pages and public JSON data (with sensitive path blocking via `is_blocked_path()` for `.env`, `.git`, secrets, etc.) |
| `GET` | `/uploads/<filename>` | Serves CMS-uploaded documents stored in `data/uploads/` |
| `GET` | `/files/<path>` | Role-gated proxy to hospital LAN file server (`http://192.168.101.75:3000/files/...`) |
| `GET` | `/admin`, `/admin.html`, `/cms`, `/cms.html` | Serves the Portal CMS admin interface |
| `GET` | `/api/ai-search`, `/api/search` | Hybrid search endpoint (query parameter `q`) |
| `POST` | `/api/ai-search`, `/api/search` | Hybrid search endpoint (JSON body) |
| `GET` | `/api/cms/data?type=<type>` | Returns CMS JSON for `announcements`, `committees`, `manuals`, `consent-forms`, `common-forms`, `hr-forms`, `it-forms` |
| `POST` | `/api/cms/login` | Authenticates CMS access via `APH_CMS_PASSKEY` or management token |
| `POST` | `/api/cms/upload` | Validates and saves base64-encoded documents (`.pdf`, `.doc`, `.docx`, `.xls`, `.xlsx`, max 25 MB) into `data/uploads/` |
| `POST` | `/api/cms/save` | Saves updated JSON data for any of the 7 CMS types and triggers `_refresh_portal_catalog_async()` (for non-announcement saves) |
| `POST` | `/api/auth/token`, `/api/auth/session`, `/api/auth/login` | Issues signed staff/service session tokens and HTTP cookies |
| `GET`/`POST` | `/api/auth/logout` | Revokes session token and clears auth cookie |
| `POST` | `/api/auth/unlock`, `/api/auth/reset-limits` | Management-level account unlock and IP rate-limit reset |

---

### 2.3 Security & RBAC Layer (`security_auth.py`)

Access control is enforced across APIs and protected `/files/*` resources using four hierarchical access tiers:

- `ACCESS_PUBLIC` — General portal pages and public forms
- `ACCESS_STAFF` — Authenticated hospital staff
- `ACCESS_CLINICAL` — Clinical staff resources
- `ACCESS_MANAGEMENT` — Management & CMS administration

#### Security Mechanisms
1. **Password Hashing:** Salted password hashing and verification (`hash_password()`, `verify_password()`).
2. **Signed Session Tokens & Cookies:** HMAC-signed tokens (`create_signed_session_token()`, `verify_signed_session_token()`) backed by `.session_secret` / `.service_secret` and `HttpOnly` cookies (`build_session_cookie()`).
3. **Token Revocation:** SQLite-backed revocation store (`data/.revoked_tokens.db`) checked on verification (`revoke_token()`, `is_token_revoked()`).
4. **Brute-Force Protection:** Per-IP rate limiting (`is_ip_rate_limited()`) and per-account lockout (`is_account_locked()`, `record_failed_attempt()`).
5. **CMS Authorization (`_is_cms_authorized()`):** Accepts either the configured `APH_CMS_PASSKEY` (default `aph@2026`) or a verified `ACCESS_MANAGEMENT` signed session token.
6. **Upload Hardening (`/api/cms/upload`):** Enforces CMS authorization, extension allowlist (`CMS_UPLOAD_ALLOWED_EXTS`), PDF magic-byte signature verification for `.pdf` files, 25 MB size cap (`CMS_MAX_UPLOAD_BYTES`), sanitized filenames, and atomic writes to `data/uploads/`.

---

### 2.4 Hybrid AI Search & Knowledge Indexing (`search_registry.py` + `search_index/`)

The search subsystem combines deterministic intent routing, local document passage retrieval, and grounded Gemini AI synthesis.

```mermaid
flowchart LR
    Q["User Query\n(English / Tanglish / Tamil)"] --> Norm["fuzzy_normalize_query()\n& Multilingual Expansion"]
    Norm --> Intent["classify_search_intent()\n(search_registry.py)"]
    Intent -->|Exact System / Resource| Reg["RESOURCE_REGISTRY\n(HIS, PACS, LineLoom, Direct Docs)"]
    Intent -->|Document / Passage Query| FTS["search_passages()\n(data/aph_knowledge_index.db)"]
    Intent -->|Catalog / Broad Query| Cat["data/portal_catalog.json\n& canonical_responses.json"]
    Reg --> Snap["URL Validation & Snapping\n(100% Verified Links)"]
    FTS --> Gemini["Gemini API Synthesis\n(Grounded Context)"]
    Cat --> Gemini
    Gemini --> Snap
    Snap --> Resp["JSON Response\n(Direct Links + Answer)"]
```

#### Search Components
- **`search_registry.py`:** Defines `SearchIntent`, `RESOURCE_REGISTRY`, `MULTILINGUAL_SYNONYMS` (including Tamil and Tanglish terms), tokenization, and exact resource resolution.
- **`search_index/database.py` & `data/aph_knowledge_index.db`:** Indexed document passages extracted from hospital PDFs (`data/pdf_cache/`) via `scripts/index_documents.py`.
- **`data/portal_catalog.json`:** Unified search catalog generated by `scripts/generate_catalog.py` from HTML pages, committees, manuals, and all 4 form JSON files. Automatically refreshed in a background thread whenever CMS saves updates.
- **Evaluation Suites (`scripts/`):** `evaluate_34_queries.py`, `evaluate_50_uat_queries.py`, and `evaluate_150_queries.py` benchmark search accuracy and URL correctness.

---

### 2.5 Portal CMS & 4 Hospital Forms Workflow

```mermaid
sequenceDiagram
    actor Admin
    participant UI as admin.html / cms.html
    participant API as server.py (/api/cms/*)
    participant FS as data/ & data/uploads/
    participant Cat as scripts/generate_catalog.py

    Admin->>UI: Open /admin & authenticate
    UI->>API: POST /api/cms/login
    API-->>UI: 200 OK (Authorized)

    Admin->>UI: Select tab (Announcements, Committees, Manuals, or 4 Hospital Forms)
    UI->>API: GET /api/cms/data?type=<type>
    API->>FS: Read data/<type>.json
    API-->>UI: JSON payload

    opt Upload PDF / Office Form
        Admin->>UI: Choose file in modal
        UI->>API: POST /api/cms/upload (base64 + passkey/token)
        API->>FS: Validate & write to data/uploads/<file>
        API-->>UI: { url: "/uploads/<file>" }
    end

    Admin->>UI: Save changes / reorder items
    UI->>API: POST /api/cms/save
    API->>FS: Write updated data/<type>.json
    API-)Cat: Spawn background catalog refresh
    Cat->>FS: Regenerate data/portal_catalog.json
    API-->>UI: 200 OK
```

#### CMS Data File Mapping (`CMS_ALLOWED_FILES`)

| CMS Type | JSON File | Frontend Hub |
|---|---|---|
| `announcements` | `data/announcements.json` | `index.html` |
| `committees` | `data/committees.json` | `comitee.html` |
| `manuals` | `data/manuals.json` | `manuals.html` |
| `consent-forms` | `data/consent-forms.json` | `consent.html` |
| `common-forms` | `data/common-forms.json` | `commonforms.html` |
| `hr-forms` | `data/hr-forms.json` | `hrforms.html` |
| `it-forms` | `data/it-forms.json` | `itforms.html` |

---

## 3. Directory Structure

```text
aph portal/
├── server.py                   # Multithreaded HTTP server, API routes, CMS, search, proxy
├── security_auth.py            # RBAC, signed tokens, cookies, rate limiting, lockouts
├── search_registry.py          # Intent classification, resource registry, multilingual synonyms
├── admin.html / cms.html       # Portal CMS Admin Console (kept in sync)
├── index.html                  # Main hospital intranet home & AI search UI
├── consent.html                # Consent forms hub
├── commonforms.html            # Common forms hub
├── hrforms.html                # HR forms hub
├── itforms.html                # IT forms hub
├── comitee.html                # Committees & governance hub
├── manuals.html                # SOPs & manuals hub
├── intercom.html               # Intercom & emergency directory
├── recent circular.html        # Recent circulars viewer
├── Dockerfile                  # Python 3.11-slim container image (port 1111)
├── docker-compose.yml          # Container orchestration with ./data:/app/data bind mount
├── start.sh / stop.sh          # Host startup/shutdown scripts (Linux)
├── start.bat / stop.bat        # Host startup/shutdown scripts (Windows)
├── search_index/               # SQLite passage search module
├── scripts/                    # Catalog builder, PDF indexer, UAT/query evaluation scripts
├── tests/                      # Regression & security test suites
└── data/                       # Persistent JSON data, SQLite DBs, pdf_cache/, uploads/
```

---

## 4. Deployment & Runtime Architecture

### Containerized Deployment (`Dockerfile` + `docker-compose.yml`)
- **Base Image:** `python:3.11-slim`
- **Container Name:** `aph-hospital-portal`
- **Port Mapping:** `1111:1111` (`PORT=1111`)
- **Persistent Volume:** `./data:/app/data` (preserves CMS JSON edits, uploaded PDFs in `data/uploads/`, `portal_catalog.json`, `aph_knowledge_index.db`, and `.revoked_tokens.db` across container rebuilds)
- **Healthcheck:** Python HTTP GET to `http://localhost:1111/` every 30s (`timeout: 5s`, `retries: 3`)
- **Restart Policy:** `unless-stopped`

### Environment Variables
| Variable | Purpose | Default |
|---|---|---|
| `PORT` / `PORTS` | Listening port(s) | `1111` |
| `GEMINI_API_KEY` | Google Gemini API key for AI search synthesis | (from `.env`) |
| `APH_CMS_PASSKEY` | CMS admin passkey | `aph@2026` |

