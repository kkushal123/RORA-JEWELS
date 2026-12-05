from __future__ import annotations

import os
import sqlite3
import time
import asyncio
import ipaddress
import socket
from urllib.parse import urljoin, urlparse
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent
DATA_DIR = Path(os.getenv("AURELIA_DATA", ROOT / "data"))
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB = DATA_DIR / "aurelia.db"
app = FastAPI(title="Rora Jewels", version="1.0.0")

PRODUCTS = [
    {"id":"lotus-ring","name":"Lotus Bloom Ring","category":"Rings","weight":4.2,"purity":"22K","wastage":12,"making":650,"image":"ring","description":"A hand-finished floral silhouette inspired by temple carvings.","tag":"Bestseller"},
    {"id":"halo-earrings","name":"Celestial Halo Drops","category":"Earrings","weight":6.8,"purity":"22K","wastage":14,"making":720,"image":"earrings","description":"Delicate drops with a luminous, heirloom feel.","tag":"New"},
    {"id":"heritage-bangle","name":"Heritage Kada Bangle","category":"Bracelets","weight":12.5,"purity":"22K","wastage":10,"making":580,"image":"bangle","description":"A bold everyday classic with a beautifully textured edge.","tag":"Crafted by hand"},
    {"id":"meera-necklace","name":"Meera Garden Necklace","category":"Necklaces","weight":18.0,"purity":"22K","wastage":16,"making":890,"image":"necklace","description":"A garden of gold details, made for the moments that matter.","tag":"Signature"},
    {"id":"pearl-studs","name":"Pearl Dew Studs","category":"Earrings","weight":3.6,"purity":"18K","wastage":11,"making":520,"image":"studs","description":"Soft pearls meet sculpted gold in a graceful, light-catching pair.","tag":"Lightweight"},
    {"id":"sunrise-chain","name":"Sunrise Chain Necklace","category":"Necklaces","weight":8.4,"purity":"22K","wastage":8,"making":480,"image":"chain","description":"A fine, versatile chain for layering or wearing on its own.","tag":"Everyday"},
    {"id":"tara-hoops","name":"Tara Sculpted Hoops","category":"Earrings","weight":4.7,"purity":"18K","wastage":10,"making":560,"image":"earrings","description":"Softly sculpted gold hoops with a graceful everyday profile.","tag":"New"},
    {"id":"sahana-cuff","name":"Sahana Open Cuff","category":"Bracelets","weight":10.2,"purity":"22K","wastage":12,"making":600,"image":"bangle","description":"A modern open cuff with a warm, polished finish.","tag":"Statement"},
    {"id":"dewdrop-pendant","name":"Dewdrop Pendant Chain","category":"Necklaces","weight":6.2,"purity":"18K","wastage":11,"making":710,"image":"necklace","description":"A delicate pendant necklace designed for daily layering.","tag":"Everyday"},
    {"id":"aria-signet","name":"Aria Signet Ring","category":"Rings","weight":5.1,"purity":"22K","wastage":13,"making":680,"image":"ring","description":"A sculpted signet profile with a softly rounded face.","tag":"New"},
    {"id":"siddhi-kada","name":"Siddhi Statement Kada - Bangles","category":"Bracelets","weight":28.0,"purity":"22K","wastage":10,"making":620,"image":"bangle","tryon_image":"/static/products/siddhi-kada.jpg","description":"A bold statement kada with a sculpted, beaded edge.","tag":"Statement"},
]
DEFAULTS = {"rate_22k": 11510, "rate_18k": 9417, "rate_silver": 150, "gst": 3, "updated": "Fallback sample rates", "source": "Sample values"}
LIVE_RATE_URL = "https://api.gold-api.com/price"
TROY_OUNCE_GRAMS = 31.1034768
LIVE_CACHE_SECONDS = 20
def retail_premium_percent() -> float:
    """Indian retail premium over international gold spot, configurable in env."""
    try:
        value = float(os.getenv("AURELIA_RETAIL_PREMIUM_PCT", "18.2"))
        return value if 0 <= value <= 100 else 18.2
    except (TypeError, ValueError):
        return 18.2

LIVE_RATE_CACHE: dict = {"expires": 0.0, "data": None, "error": None}

def connect():
    db = sqlite3.connect(DB)
    db.row_factory = sqlite3.Row
    return db

def init_db():
    with closing(connect()) as db:
        db.execute("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS enquiries (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)")
        for key, value in DEFAULTS.items():
            db.execute("INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)", (key, str(value)))
        source = db.execute("SELECT value FROM settings WHERE key='source'").fetchone()
        if source and source["value"] == "Sample values":
            for key, value in {"rate_22k": 11510, "rate_18k": 9417, "rate_silver": 150, "updated": "Fallback sample rates"}.items():
                db.execute("UPDATE settings SET value=? WHERE key=?", (str(value), key))
        db.commit()

init_db()

def settings():
    with closing(connect()) as db:
        vals = {r["key"]: r["value"] for r in db.execute("SELECT key,value FROM settings")}
    return {"rate_22k": float(vals["rate_22k"]), "rate_18k": float(vals["rate_18k"]), "rate_silver": float(vals.get("rate_silver", DEFAULTS["rate_silver"])), "gst": float(vals["gst"]), "updated": vals["updated"], "source": vals.get("source", "Saved rate")}

class PriceRequest(BaseModel):
    weight: float = Field(gt=0, le=10000)
    purity: str = Field(pattern="^(24K|22K|18K)$")
    wastage: float = Field(ge=0, le=100)
    making_charge: float = Field(ge=0, le=1000000)

class RateUpdate(BaseModel):
    rate_22k: float = Field(gt=0, le=1000000)
    rate_18k: float = Field(gt=0, le=1000000)
    gst: float = Field(ge=0, le=100)

@app.get("/api/catalog")
def catalog():
    return {"products": PRODUCTS, "categories": ["All pieces", "Rings", "Earrings", "Necklaces", "Bracelets"]}

@app.get("/api/rates")
def rates():
    return settings()

@app.get("/api/rates/live")
async def live_rates(refresh: bool = False):
    now = time.monotonic()
    if LIVE_RATE_CACHE["data"] and now < LIVE_RATE_CACHE["expires"]:
        return {**LIVE_RATE_CACHE["data"], "cached": True}

    async def fetch_spot(client: httpx.AsyncClient, symbol: str):
        response = await client.get(f"{LIVE_RATE_URL}/{symbol}/INR", headers={"Accept": "application/json"})
        if response.status_code == 401:
            raise httpx.HTTPStatusError("API key required or rejected (401)", request=response.request, response=response)
        if response.status_code == 403:
            raise httpx.HTTPStatusError("API access forbidden (403)", request=response.request, response=response)
        if response.status_code == 429:
            raise httpx.HTTPStatusError("Provider rate limit reached (429)", request=response.request, response=response)
        response.raise_for_status()
        row = response.json()
        value = float(row["price"])
        quote_time = datetime.fromisoformat(row["updatedAt"].replace("Z", "+00:00"))
        age_seconds = max(0, (datetime.now(timezone.utc) - quote_time).total_seconds())
        return value, quote_time, age_seconds > 180

    def error_reason(exc: Exception) -> str:
        if isinstance(exc, httpx.HTTPStatusError):
            body = exc.response.text.strip().replace("\n", " ")[:240]
            return f"HTTP {exc.response.status_code}: {body or str(exc)}"
        if isinstance(exc, httpx.TimeoutException):
            return f"Request timed out contacting {LIVE_RATE_URL}: {exc!s}"
        if isinstance(exc, httpx.ConnectError):
            return f"Connection/DNS/TLS error contacting {LIVE_RATE_URL}: {exc!s}"
        return f"{type(exc).__name__}: {str(exc) or 'No additional error detail'}"

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            gold_result, silver_result = await asyncio.gather(
                fetch_spot(client, "XAU"), fetch_spot(client, "XAG"), return_exceptions=True
            )
        current = settings()
        gold_ok = not isinstance(gold_result, Exception)
        silver_ok = not isinstance(silver_result, Exception)
        if not gold_ok and not silver_ok:
            gold_error = error_reason(gold_result)
            silver_error = error_reason(silver_result)
            saved = settings()
            data = {"rate_24k": saved["rate_22k"] * (24 / 22), "rate_22k": saved["rate_22k"], "rate_18k": saved["rate_18k"], "rate_silver": saved["rate_silver"], "retail_premium_pct": retail_premium_percent(), "gold_updated": saved["updated"], "silver_updated": saved["updated"], "gst": saved["gst"], "updated": saved["updated"], "source": saved["source"], "status": "unavailable", "gold_live": False, "silver_live": False, "gold_error": gold_error, "silver_error": silver_error, "error": f"Gold request failed: {gold_error}; Silver request failed: {silver_error}", "cached": False}
            LIVE_RATE_CACHE.update({"data": data, "expires": now + LIVE_CACHE_SECONDS, "error": data["error"]})
            return data
        quote_times = [result[1] for result, ok in ((gold_result, gold_ok), (silver_result, silver_ok)) if ok]
        computed_at = max(quote_times)
        updated = computed_at.astimezone(ZoneInfo("Asia/Kolkata")).strftime("%d %b %Y, %I:%M %p IST")
        raw_rate_24k = gold_result[0] / TROY_OUNCE_GRAMS if gold_ok else None
        premium_pct = retail_premium_percent()
        rate_24k = raw_rate_24k * (1 + premium_pct / 100) if gold_ok else None
        rate_22k = round(rate_24k * (22 / 24), 2) if gold_ok else current["rate_22k"]
        rate_18k = round(rate_24k * (18 / 24), 2) if gold_ok else current["rate_18k"]
        rate_silver = round(silver_result[0] / TROY_OUNCE_GRAMS, 2) if silver_ok else current["rate_silver"]
        stale = any(result[2] for result, ok in ((gold_result, gold_ok), (silver_result, silver_ok)) if ok)
        data = {
            "rate_24k": round(rate_24k, 2) if gold_ok else current["rate_22k"] * (24 / 22),
            "raw_rate_24k": round(raw_rate_24k, 2) if gold_ok else None,
            "retail_premium_pct": premium_pct,
            "rate_22k": rate_22k, "rate_18k": rate_18k, "rate_silver": rate_silver,
            "gst": current["gst"],
            "gold_updated": updated if gold_ok else current["updated"],
            "silver_updated": updated if silver_ok else current["updated"],
            "updated": updated, "source": "Gold API XAU/XAG INR spot",
            "status": "stale" if stale else ("live" if gold_ok and silver_ok else "partial"),
            "gold_live": gold_ok, "silver_live": silver_ok,
            "gold_error": None if gold_ok else error_reason(gold_result),
            "silver_error": None if silver_ok else error_reason(silver_result),
            "delay_note": "Gold API spot quotes update about every 30 seconds.",
            "cached": False,
        }
        with closing(connect()) as db:
            values = {"updated": updated, "source": data["source"]}
            if gold_ok:
                values.update({"rate_22k": data["rate_22k"], "rate_18k": data["rate_18k"]})
            if silver_ok:
                values["rate_silver"] = data["rate_silver"]
            for key, value in values.items():
                db.execute("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, str(value)))
            db.commit()
        LIVE_RATE_CACHE.update({"data": data, "expires": now + LIVE_CACHE_SECONDS, "error": None})
        return data
    except (httpx.HTTPError, ValueError, KeyError, IndexError) as exc:
        reason = error_reason(exc)
        LIVE_RATE_CACHE["error"] = reason
        if LIVE_RATE_CACHE["data"]:
            return {**LIVE_RATE_CACHE["data"], "status": "stale", "error": f"Live source unavailable; showing last fetched rate. {reason}"}
        saved = settings()
        return {"rate_24k": saved["rate_22k"] * (24 / 22), "rate_22k": saved["rate_22k"], "rate_18k": saved["rate_18k"], "rate_silver": saved["rate_silver"], "retail_premium_pct": retail_premium_percent(), "gold_updated": saved["updated"], "silver_updated": saved["updated"], "gst": saved["gst"], "updated": saved["updated"], "source": saved["source"], "status": "unavailable", "gold_live": False, "silver_live": False, "gold_error": reason, "silver_error": reason, "error": f"Could not reach the live rate source. Showing the saved rate. {reason}"}

@app.put("/api/rates")
def update_rates(payload: RateUpdate):
    updated = datetime.now(ZoneInfo("Asia/Kolkata")).strftime("%d %b %Y, %I:%M %p")
    with closing(connect()) as db:
        for key, value in {"rate_22k": payload.rate_22k, "rate_18k": payload.rate_18k, "gst": payload.gst, "updated": updated, "source": "Manual entry"}.items():
            db.execute("INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, str(value)))
        db.commit()
    LIVE_RATE_CACHE.update({"data": None, "expires": 0.0})
    return settings()

@app.post("/api/estimate")
def estimate(payload: PriceRequest):
    current = settings()
    rate = (current["rate_22k"] * (24 / 22) if payload.purity == "24K" else
            current["rate_22k"] if payload.purity == "22K" else current["rate_18k"])
    gold = payload.weight * rate
    waste = gold * payload.wastage / 100
    making = payload.weight * payload.making_charge
    subtotal = gold + waste + making
    gst = subtotal * current["gst"] / 100
    return {"gold_value": round(gold), "wastage_value": round(waste), "making_charges": round(making), "subtotal": round(subtotal), "gst": round(gst), "total": round(subtotal + gst), "rate": rate, "gst_rate": current["gst"]}

class Enquiry(BaseModel):
    name: str = Field(min_length=2, max_length=100)
    email: str = Field(min_length=5, max_length=200)
    message: str = Field(min_length=5, max_length=2000)

@app.post("/api/enquiries", status_code=201)
def enquiry(payload: Enquiry):
    with closing(connect()) as db:
        db.execute("INSERT INTO enquiries(name,email,message) VALUES (?,?,?)", (payload.name.strip(), payload.email.strip(), payload.message.strip()))
        db.commit()
    return {"message": "Thank you — our jewellery team will be in touch."}

# ---------------------------------------------------------------------------
# Image proxy for the virtual try-on.
# Canvas pixel work (background removal) needs CORS-clean images. Product
# images hosted elsewhere often omit CORS headers, so the browser falls back to
# this endpoint, which re-serves the image from our own origin.
# It is hardened against SSRF: http/https only, public IPs only (checked on every
# redirect hop), image/* content only, size and time limits.
# ---------------------------------------------------------------------------
PROXY_MAX_BYTES = 8 * 1024 * 1024
PROXY_MAX_REDIRECTS = 3
PROXY_ALLOWED_HOSTS = {h.strip().lower() for h in os.getenv("AURELIA_IMAGE_HOSTS", "").split(",") if h.strip()}
PROXY_CACHE: dict[str, tuple[bytes, str]] = {}
PROXY_CACHE_LIMIT = 48

def _host_is_public(host: str) -> bool:
    try:
        infos = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except socket.gaierror:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
                or ip.is_reserved or ip.is_unspecified):
            return False
    return bool(infos)

def _check_proxy_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(400, "Only http(s) image URLs can be proxied.")
    host = parsed.hostname.lower()
    if PROXY_ALLOWED_HOSTS and host not in PROXY_ALLOWED_HOSTS:
        raise HTTPException(403, "This image host is not on the allow-list (AURELIA_IMAGE_HOSTS).")
    if not _host_is_public(host):
        raise HTTPException(403, "Refusing to fetch a private or unresolvable address.")
    return url

@app.get("/api/image-proxy")
async def image_proxy(url: str):
    if url in PROXY_CACHE:
        body, ctype = PROXY_CACHE[url]
        return Response(body, media_type=ctype, headers={"Cache-Control": "public, max-age=86400"})
    current = _check_proxy_url(url)
    headers = {"User-Agent": "Mozilla/5.0 (AureliaTryOn)", "Accept": "image/*"}
    try:
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=False) as client:
            for _ in range(PROXY_MAX_REDIRECTS + 1):
                async with client.stream("GET", current, headers=headers) as upstream:
                    if upstream.status_code in (301, 302, 303, 307, 308) and upstream.headers.get("location"):
                        current = _check_proxy_url(urljoin(current, upstream.headers["location"]))
                        continue
                    if upstream.status_code != 200:
                        raise HTTPException(502, f"Image host answered HTTP {upstream.status_code}.")
                    ctype = upstream.headers.get("content-type", "").split(";")[0].strip().lower()
                    if not ctype.startswith("image/") or ctype == "image/svg+xml":
                        raise HTTPException(415, "That URL is not a raster image.")
                    body = bytearray()
                    async for chunk in upstream.aiter_bytes():
                        body.extend(chunk)
                        if len(body) > PROXY_MAX_BYTES:
                            raise HTTPException(413, "Image is larger than 8 MB.")
                    break
            else:
                raise HTTPException(502, "Too many redirects.")
    except httpx.HTTPError as exc:
        raise HTTPException(502, f"Could not fetch the image: {type(exc).__name__}")
    if len(PROXY_CACHE) >= PROXY_CACHE_LIMIT:
        PROXY_CACHE.pop(next(iter(PROXY_CACHE)))
    PROXY_CACHE[url] = (bytes(body), ctype)
    return Response(bytes(body), media_type=ctype, headers={"Cache-Control": "public, max-age=86400"})

@app.get("/api/health")
def health():
    return {"status": "ok", "app": "Rora Jewels"}

app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")

@app.get("/")
def home():
    return FileResponse(ROOT / "static" / "index.html")
