"""Resource Allocator Xtreme Flask application."""

import json
import os
import threading
import time
from pathlib import Path

import requests
from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request


BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

INCIDENTS_FILE = BASE_DIR / "incidents.json"
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GNEWS_API_KEY = os.getenv("GNEWS_API_KEY", "").strip()

app = Flask(__name__)

_nominatim_lock = threading.Lock()
_last_nominatim_request = 0.0


@app.get("/")
def home():
    return render_template("map.html", page="command")


@app.get("/operations")
def operations():
    return render_template("map.html", page="operations")


def load_incidents():
    """Load the bundled demonstration records."""
    with INCIDENTS_FILE.open(encoding="utf-8") as file:
        incidents = json.load(file)

    return [
        item for item in incidents
        if item.get("location") not in (None, "None", "")
        and item.get("incident") not in (None, "None", "")
        and item.get("lat") is not None
        and item.get("lng") is not None
    ]


def get_coordinates(location):
    """Look up a place using OpenStreetMap Nominatim."""
    global _last_nominatim_request

    if not isinstance(location, str) or not location.strip():
        return None

    # The public Nominatim service is limited to one request per second.
    with _nominatim_lock:
        delay = 1.05 - (time.monotonic() - _last_nominatim_request)
        if delay > 0:
            time.sleep(delay)

        _last_nominatim_request = time.monotonic()

        response = requests.get(
            "https://nominatim.openstreetmap.org/search",
            params={
                "q": location.strip(),
                "format": "jsonv2",
                "limit": 1,
            },
            headers={
                "User-Agent": "ResourceAllocationXtreme/1.0 (location search)"
            },
            timeout=10,
        )

    response.raise_for_status()
    results = response.json()

    if not results:
        return None

    return {
        "lat": float(results[0]["lat"]),
        "lng": float(results[0]["lon"]),
        "name": results[0]["display_name"],
    }


@app.post("/search")
def search():
    data = request.get_json(silent=True) or {}
    query = str(data.get("query", "")).strip()

    if not query:
        return jsonify({"error": "Enter a place to search."}), 400

    try:
        coords = get_coordinates(query)
    except requests.RequestException:
        return jsonify({
            "error": "Location search is temporarily unavailable."
        }), 503

    if not coords:
        return jsonify({"error": "Location not found."}), 404

    return jsonify({
        "lat": coords["lat"],
        "lng": coords["lng"],
        "location": coords["name"],
    })


@app.get("/incidents")
def incidents():
    """Return demo records normally; return only live records on refresh."""

    # Normal page load: bundled records are explicitly demo data.
    if request.args.get("refresh") != "1":
        response = jsonify(load_incidents())
        response.headers["X-Data-Source"] = "demo"
        response.headers["X-Data-Notice"] = (
            "Bundled records are demonstrations, not a verified live feed."
        )
        return response

    def live_response(records, source, notice):
        response = jsonify(records)
        response.headers["X-Data-Source"] = source
        response.headers["X-Data-Notice"] = notice
        return response

    if not GNEWS_API_KEY or not GROQ_API_KEY:
        return live_response(
            [],
            "live_error",
            "Add both GNEWS_API_KEY and GROQ_API_KEY to .env, then restart Flask.",
        )

    try:
        news = get_disaster_news()
        articles = news.get("articles") or []

        if not articles:
            return live_response(
                [],
                "live_empty",
                "GNews returned no articles matching the disaster search.",
            )

        live_items = []

        for article in articles:
            # Include the article text fields that GNews provides.
            article_text = "\n".join(
                part for part in (
                    article.get("title"),
                    article.get("description"),
                    article.get("content"),
                )
                if isinstance(part, str) and part.strip()
            )

            if not article_text:
                app.logger.warning(
                    "Skipping article with no usable text: %s",
                    article.get("url", "(no URL)"),
                )
                continue

            result = classify_incident(article_text)

            # The AI may not find a specific place in every article.
            location = result.get("location")
            if not isinstance(location, str) or not location.strip():
                app.logger.warning(
                    "Skipping article with missing location: %s",
                    article.get("title", "(untitled)"),
                )
                continue

            try:
                coords = get_coordinates(location.strip())
            except requests.HTTPError as exc:
                # A bad/unresolvable place should skip this article, not cancel
                # the other articles in the same refresh.
                if (
                    exc.response is not None
                    and exc.response.status_code in (400, 404)
                ):
                    app.logger.warning(
                        "Skipping article with unresolvable location %r",
                        location,
                    )
                    continue
                raise

            if not coords:
                app.logger.warning(
                    "No map match for article location: %s",
                    location,
                )
                continue

            article_source = article.get("source") or {}

            live_items.append({
                "lat": coords["lat"],
                "lng": coords["lng"],
                "location": coords["name"],
                "incident": result.get("incident_type", "Incident"),
                "severity": result.get("severity", "Moderate"),
                "severity_reason": result.get(
                    "severity_reason", "Not provided"
                ),
                "confidence": result.get("confidence", "Unknown"),
                "status": result.get("status", "Unconfirmed"),
                "priority_tasks": result.get("priority_tasks", []),
                "required_agencies": result.get("required_agencies", []),
                "source": article_source.get("name", "News provider"),
                "url": article.get("url", ""),
                "data_source": "Live news; AI classified",
            })

        if not live_items:
            return live_response(
                [],
                "live_empty",
                "Articles were found, but none had a usable, mappable location.",
            )

        return live_response(
            live_items,
            "live_news_ai_classification",
            "Live news results; verify details with official sources.",
        )

    except Exception as exc:
        app.logger.warning("Live incident refresh failed: %s", exc)
        return live_response(
            [],
            "live_error",
            "Live refresh failed. Check the Flask terminal for details.",
        )


def get_disaster_news():
    response = requests.get(
        "https://gnews.io/api/v4/search",
        params={
            "q": "flood OR cyclone OR landslide OR earthquake",
            "country": "in",
            "lang": "en",
            "max": 10,
            "apikey": GNEWS_API_KEY,
        },
        timeout=15,
    )
    response.raise_for_status()
    return response.json()


def classify_incident(text):
    if not GROQ_API_KEY:
        raise RuntimeError("GROQ_API_KEY is not configured")

    from groq import Groq

    client = Groq(api_key=GROQ_API_KEY)

    response = client.chat.completions.create(
        model="openai/gpt-oss-120b",
        messages=[
            {
                "role": "system",
                "content": (
                    "Classify the emergency described in the article. "
                    "Return only valid JSON with these fields: incident_type, "
                    "severity, location, required_agencies, priority_tasks, "
                    "severity_reason, confidence, status. Severity must be "
                    "Critical, High, Moderate, or Low. Status must be Active, "
                    "Unconfirmed, or Resolved. Use a specific place explicitly "
                    "mentioned in the article for location. If no specific "
                    "place is stated, use null. Do not invent facts."
                ),
            },
            {"role": "user", "content": text},
        ],
        temperature=0,
        max_completion_tokens=300,
    )

    content = response.choices[0].message.content or ""
    content = content.strip()
    content = content.removeprefix("```json").removesuffix("```").strip()

    return json.loads(content)


@app.post("/chat")
def chat():
    if not GROQ_API_KEY:
        return jsonify({
            "error": "AI assistant is unavailable until GROQ_API_KEY is configured."
        }), 503

    data = request.get_json(silent=True) or {}
    question = str(data.get("question", "")).strip()
    incident = data.get("incident") or {}

    if not question or not incident:
        return jsonify({
            "error": "Select an incident and enter a question."
        }), 400

    prompt = (
        "Answer only from the incident information below. If a detail is "
        "missing, say so. Do not present advice as official instructions. "
        "Keep the response concise.\n\n"
        f"Incident: {incident.get('incident', 'Unknown')}\n"
        f"Location: {incident.get('location', 'Unknown')}\n"
        f"Severity: {incident.get('severity', 'Unknown')}\n"
        f"Reason: {incident.get('severity_reason', 'Not provided')}\n"
        f"Status: {incident.get('status', 'Unknown')}\n"
        f"Priority tasks: "
        f"{', '.join(incident.get('priority_tasks') or [])}\n\n"
        f"Question: {question}"
    )

    try:
        from groq import Groq

        response = Groq(api_key=GROQ_API_KEY).chat.completions.create(
            model="openai/gpt-oss-120b",
            messages=[
                {
                    "role": "system",
                    "content": "You are an emergency information assistant.",
                },
                {"role": "user", "content": prompt},
            ],
            temperature=0.2,
            max_completion_tokens=220,
        )

        return jsonify({
            "reply": response.choices[0].message.content
        })

    except Exception as exc:
        app.logger.exception("AI assistant request failed: %s", exc)
        return jsonify({
            "error": "AI assistant request failed. Check the configured provider and API key."
        }), 502


@app.post("/resources")
def resources():
    # No live inventory source is connected; do not invent availability counts.
    unavailable = {
        "available": "Not connected",
        "agency": "No live inventory source",
    }

    return jsonify({
        "hospital": unavailable,
        "ambulance": unavailable.copy(),
        "fire": unavailable.copy(),
        "police": unavailable.copy(),
        "recommendation": (
            "Live resource availability is not connected. Confirm capacity "
            "directly with local agencies."
        ),
        "source": "unavailable",
        "live": False,
    })


@app.post("/evacuation")
def evacuation():
    # No authoritative shelter or routing source is connected.
    return jsonify({
        "zoneA": "Not verified",
        "zoneB": "Not verified",
        "capacity": "Not connected",
        "route": "No verified evacuation route available.",
        "verified": False,
        "source": "unavailable",
        "notice": (
            "Confirm shelter locations, capacities, road closures, and safe "
            "routes with local authorities."
        ),
    })


if __name__ == "__main__":
    app.run(debug=os.getenv("FLASK_DEBUG", "0") == "1")