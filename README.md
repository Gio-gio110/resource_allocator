# Resource Allocator Xtreme

A Flask prototype for emergency response planning. The interface has two views, each with an interactive incident map:

- **Command Centre** (`/`): incident brief, AI assistant, and a local demo allocation planner.
- **Evacuation & Resources** (`/operations`): severity-sorted incident queue, map, route status, and resource readiness.

## Run locally

Requires Python 3.10 or later.

### Windows PowerShell

```powershell
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python app.py
```

Open <http://127.0.0.1:5000>. On macOS or Linux, create/activate the virtual environment with `python3 -m venv .venv` and `source .venv/bin/activate`, then install the requirements and run `python app.py`.

The app works without API keys using the bundled demonstration incidents. A network connection is needed for the Leaflet map library and OpenStreetMap map tiles; location search uses OpenStreetMap Nominatim.

## Optional integrations

Add keys to your local `.env` file (never commit it):

- `GROQ_API_KEY` enables the incident AI assistant and AI classification.
- `GNEWS_API_KEY` plus `GROQ_API_KEY` enables the **Refresh news** action (`GET /incidents?refresh=1`). Refresh results come from news articles and are AI classified; they can be incomplete or inaccurate and must be checked against official sources.

The normal page load uses the bundled incident records. The live refresh is explicit and does not overwrite `incidents.json`. News and AI integrations are subject to provider availability, API quotas, and keys.

## Data and prototype limits

- The 17 records in `incidents.json` are seed/demo records from the supplied project. They are not a current verified emergency feed. Their status, severity, and confidence may be stale or illustrative.
- Resource availability is **not connected** to hospital, ambulance, fire, or police inventories. The API returns “Not connected”; no live counts are claimed.
- Evacuation shelters, capacity, road status, and safe routes are **not connected** to an authoritative source. The app deliberately displays routes as unverified and does not invent shelter names or directions.
- “Prepare demo allocation” creates only an on-screen planning note. It does not dispatch personnel, reserve capacity, contact agencies, or persist an allocation.
- The AI assistant is informational, uses only the selected incident record, and can be wrong. It is unavailable unless a Groq key is configured.
- Location search geocodes a place. A successful search does not confirm that an emergency is occurring there.
- Mapping depends on third-party Leaflet and OpenStreetMap services and their terms/availability.

## Flask endpoints

| Method and path | Purpose |
| --- | --- |
| `GET /` | Command Centre |
| `GET /operations` | Evacuation & Resources |
| `GET /incidents` | Bundled demo incident array (keeps the original response shape) |
| `GET /incidents?refresh=1` | Explicit optional GNews and Groq refresh |
| `POST /search` | Geocode a location; JSON body: `{"query":"..."}` |
| `POST /chat` | AI response; JSON body includes `question` and `incident` |
| `POST /resources` | Resource readiness state; no live inventory is connected |
| `POST /evacuation` | Evacuation verification state; no authoritative routes are connected |

`GET /incidents` includes `X-Data-Source` and `X-Data-Notice` response headers to identify demo versus AI-classified refresh data.

## Secrets and Git

`.env`, other `.env.*` files, credential files, virtual environments, and Python caches are excluded by `.gitignore`. Start from `.env.example`; it contains blank placeholders only. The delivery ZIP intentionally excludes `.env`, `.git`, caches, and virtual environments.
