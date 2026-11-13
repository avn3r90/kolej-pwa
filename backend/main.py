# -*- coding: utf-8 -*-
# Kolej Live - Pasażerski asystent kolejowy PWA (KM / SKM Warszawa)
# Copyright (C) 2026 Kolej Live Contributors
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program; if not, write to the Free Software
# Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301, USA.
#
# SPDX-License-Identifier: GPL-2.0-or-later

import asyncio
from pathlib import Path
from typing import Optional, List, Dict, Any
from contextlib import asynccontextmanager

from fastapi import FastAPI, Query, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel

from .cache import cache
from .http_client import close_http_client
from .bilkom import search_stations, fetch_station_board, fetch_connections, fetch_train_stops, get_twin_suggestions
from .disruptions import get_all_disruptions, extract_delayed_lines, ALL_LINE_IDS
from .live_delays import get_comprehensive_delays_summary, get_enriched_disruptions_list, fetch_station_delays
from .lines import COMMUTER_LINES_DATA, get_all_lines, get_line_by_id
from .stats import get_daily_trains_summary
from .time_sync import get_time_payload
from .line_watcher import get_schedule_status, line_watcher_loop
from .push import (
    VAPID_PUBLIC_KEY,
    save_subscription,
    remove_subscription,
    send_push_message,
    check_and_send_disruptions,
    matches_lines
)

LAST_STATION_BOARD_CACHE: Dict[str, List[Dict[str, Any]]] = {}
LAST_CONNECTIONS_CACHE: Dict[str, List[Dict[str, Any]]] = {}

COMMUTER_LINES_DIRECTORY = COMMUTER_LINES_DATA

AVAILABLE_LINES_SELECTION = [
    {"id": "ALL", "operator": "ALL", "label": "Wszystkie utrudnienia (ogólne)"}
] + [
    {"id": l["id"], "operator": l["operator"], "label": f"{l['id']}: {l['route']}"}
    for l in COMMUTER_LINES_DIRECTORY
]

# Background task for checking disruptions and pushing notifications
async def disruptions_push_worker():
    print("Disruptions push notification worker started.")
    while True:
        try:
            disruptions = await get_all_disruptions()
            if disruptions:
                sent = check_and_send_disruptions(disruptions)
                if sent > 0:
                    print(f"Sent {sent} push notifications for active disruptions.")
        except Exception as e:
            print(f"Error in push worker: {e}")

        await asyncio.sleep(120)

@asynccontextmanager
async def lifespan(app: FastAPI):
    worker_task = asyncio.create_task(disruptions_push_worker())
    watcher_task = asyncio.create_task(line_watcher_loop())
    yield
    worker_task.cancel()
    watcher_task.cancel()
    try:
        await asyncio.gather(worker_task, watcher_task, return_exceptions=True)
    except Exception:
        pass
    await close_http_client()

app = FastAPI(title="Kolej Warszawska PWA (SKM & KM)", version="0.99.1", lifespan=lifespan)

app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"

POPULAR_STATIONS = [
    {
        "name": "Warszawa Śródmieście",
        "id": "A=1@O=Warszawa Śródmieście@X=21006509@Y=52229981@U=51@L=5100065@B=1@p=1792585480@",
        "short": "Śródmieście"
    },
    {
        "name": "Warszawa Zachodnia",
        "id": "A=1@O=Warszawa Zachodnia@X=20965245@Y=52219974@U=51@L=5100067@B=1@p=1792585480@",
        "short": "Zachodnia"
    },
    {
        "name": "Warszawa Centralna",
        "id": "A=1@O=Warszawa Centralna@X=21003255@Y=52228839@U=51@L=5100028@B=1@p=1792585480@",
        "short": "Centralna"
    },
    {
        "name": "Warszawa Wschodnia",
        "id": "A=1@O=Warszawa Wschodnia@X=21052332@Y=52251544@U=51@L=5100066@B=1@p=1792585480@",
        "short": "Wschodnia"
    },
    {
        "name": "Warszawa Gdańska",
        "id": "A=1@O=Warszawa Gdańska@X=20994343@Y=52258816@U=51@L=5100060@B=1@p=1792585480@",
        "short": "Gdańska"
    },
    {
        "name": "Warszawa Młynów",
        "id": "A=1@O=Warszawa Młynów@X=20967401@Y=52240954@U=51@L=5100583@B=1@p=1792585480@",
        "short": "Młynów"
    },
    {
        "name": "Warszawa Włochy",
        "id": "A=1@O=Warszawa Włochy@X=20909511@Y=52206778@U=51@L=5100068@B=1@p=1792585480@",
        "short": "Włochy"
    },
    {
        "name": "Warszawa Służewiec",
        "id": "A=1@O=Warszawa Służewiec@X=20996842@Y=52180862@U=51@L=5100064@B=1@p=1792585480@",
        "short": "Służewiec"
    },
    {
        "name": "Warszawa Lotnisko Chopina",
        "id": "A=1@O=Warszawa Lotnisko Chopina@X=20976643@Y=52169482@U=51@L=5103819@B=1@p=1792585480@",
        "short": "Lotnisko Chopina"
    },
    {
        "name": "Pruszków",
        "id": "A=1@O=Pruszków@X=20807025@Y=52166578@U=51@L=5100051@B=1@p=1792585480@",
        "short": "Pruszków"
    },
    {
        "name": "Piaseczno",
        "id": "A=1@O=Piaseczno@X=21014905@Y=52069634@U=51@L=5100047@B=1@p=1792585480@",
        "short": "Piaseczno"
    },
    {
        "name": "Legionowo",
        "id": "A=1@O=Legionowo@X=20925206@Y=52396181@U=51@L=5100037@B=1@p=1792585480@",
        "short": "Legionowo"
    },
    {
        "name": "Otwock",
        "id": "A=1@O=Otwock@X=21262791@Y=52109405@U=51@L=5100045@B=1@p=1792585480@",
        "short": "Otwock"
    }
]

# API Endpoints
@app.get("/health")
@app.get("/api/health")
async def health_check():
    """Health check endpoint for Docker Compose, container orchestrators, and uptime monitors."""
    return {
        "status": "healthy",
        "app": "kolej-pwa",
        "version": "v0.99.1"
    }

@app.get("/api/popular-stations")
async def get_popular_stations():
    return POPULAR_STATIONS

@app.get("/api/stations")
async def api_search_stations(q: str = Query(..., min_length=2)):
    cache_key = f"stations_search:{q.strip().lower()}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    results = await search_stations(q)
    cache.set(cache_key, results, ttl_seconds=3600)
    return results

@app.get("/api/connections")
async def api_get_connections(
    from_name: str = Query(..., description="Nazwa stacji początkowej"),
    to_name: str = Query(..., description="Nazwa stacji docelowej"),
    from_id: Optional[str] = Query(None, description="ID stacji początkowej"),
    to_id: Optional[str] = Query(None, description="ID stacji docelowej"),
    time: Optional[str] = Query(None, description="Godzina klienta HH:MM"),
    date: Optional[str] = Query(None, description="Data klienta DDMMYYYYHHmm"),
    direct_only: bool = Query(False, description="Tylko połączenia bezpośrednie")
):
    cache_key = f"conn:{from_name.strip().lower()}:{to_name.strip().lower()}:{time}:{date}:{direct_only}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    conns = await fetch_connections(
        from_name=from_name.strip(),
        from_id=from_id,
        to_name=to_name.strip(),
        to_id=to_id,
        query_time=time,
        query_date=date,
        direct_only=direct_only
    )
    conn_route_key = f"{from_name.strip().lower()}:{to_name.strip().lower()}:{direct_only}"
    if conns and len(conns) > 0:
        LAST_CONNECTIONS_CACHE[conn_route_key] = conns
    elif conn_route_key in LAST_CONNECTIONS_CACHE and len(LAST_CONNECTIONS_CACHE[conn_route_key]) > 0:
        conns = LAST_CONNECTIONS_CACHE[conn_route_key]

    is_transfer = bool(conns and conns[0].get("is_transfer", False))
    twin_suggestions = get_twin_suggestions(from_name, to_name)

    result = {
        "success": True,
        "from_station": from_name,
        "to_station": to_name,
        "count": len(conns),
        "is_transfer": is_transfer,
        "connections": conns,
        "twin_suggestions": twin_suggestions
    }
    if conns and len(conns) > 0:
        cache.set(cache_key, result, ttl_seconds=30)
    return result

@app.get("/api/departures")
async def api_get_departures(
    id: str = Query(..., description="Bilkom Station ID"),
    name: str = Query(..., description="Station Name"),
    operator_filter: str = Query("all", description="Filter: all, km, skm, skm_km"),
    time: Optional[str] = Query(None, description="Current client time HH:MM"),
    date: Optional[str] = Query(None, description="Current client date DDMMYYYYHHmm")
):
    cache_key = f"board:{id}:{date or 'today'}:{time or 'now'}"
    board = cache.get(cache_key)
    if board is None:
        board = await fetch_station_board(
            station_id=id,
            station_name=name,
            przyjazd=False,
            query_time=time,
            query_date=date
        )
        if board and len(board) > 0:
            cache.set(cache_key, board, ttl_seconds=60 if date else 25)
            if not date:
                LAST_STATION_BOARD_CACHE[id] = board
                LAST_STATION_BOARD_CACHE[name.strip().lower()] = board
        elif not date and id in LAST_STATION_BOARD_CACHE and len(LAST_STATION_BOARD_CACHE[id]) > 0:
            # Fallback to last successful board to prevent "Brak odjazdów" during Bilkom transient timeouts
            board = LAST_STATION_BOARD_CACHE[id]
        elif not date and name.strip().lower() in LAST_STATION_BOARD_CACHE and len(LAST_STATION_BOARD_CACHE[name.strip().lower()]) > 0:
            board = LAST_STATION_BOARD_CACHE[name.strip().lower()]
        else:
            board = []

    if operator_filter == "km":
        filtered = [t for t in board if t['operator'] == 'KM']
    elif operator_filter == "skm":
        filtered = [t for t in board if t['operator'] == 'SKM']
    else:
        # Strictly KM and SKM only - exclude IC, TLK, PR, etc.
        filtered = [t for t in board if t.get('operator') in ('KM', 'SKM')]

    return {
        "station_name": name,
        "station_id": id,
        "operator_filter": operator_filter,
        "count": len(filtered),
        "departures": filtered
    }

@app.get("/api/train-stops")
async def api_get_train_stops(url: str = Query(..., description="Bilkom train details URL")):
    cache_key = f"train_stops:{url}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    stops = await fetch_train_stops(url)
    cache.set(cache_key, stops, ttl_seconds=60)
    return stops

@app.get("/api/schedule-updates")
async def api_get_schedule_updates():
    """Returns status of timetable monitoring, discovered lines and schedule change notices."""
    return get_schedule_status()

@app.get("/api/disruptions")
async def api_get_disruptions():
    """Returns official railway disruptions and announcements (WTP and KM incidents)."""
    cache_key = "disruptions:official"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    disruptions = await get_all_disruptions()
    cache.set(cache_key, disruptions, ttl_seconds=30)
    return disruptions

@app.get("/api/delays")
async def api_get_delays(
    station: Optional[str] = Query(None, description="Optional station name to get delays for a specific station"),
    station_id: Optional[str] = Query(None, description="Optional Bilkom station ID")
):
    """Returns railway lines, stations, and individual commuter trains currently affected by delays."""
    if station:
        clean_name = station.strip()
        cache_key = f"delays:station:{clean_name.lower()}:{station_id or ''}"
        cached = cache.get(cache_key)
        if cached is not None:
            return cached
        res = await fetch_station_delays(clean_name, station_id=station_id)
        cache.set(cache_key, res, ttl_seconds=20)
        return res

    cache_key = "delays:summary"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    extra_boards = list(LAST_STATION_BOARD_CACHE.values())
    summary = await get_comprehensive_delays_summary(extra_boards=extra_boards)
    cache.set(cache_key, summary, ttl_seconds=30)
    return summary

@app.get("/api/lines-status")
async def api_get_lines_status():
    """Returns directory of all lines with their live disruption status and delays."""
    extra_boards = list(LAST_STATION_BOARD_CACHE.values())
    summary = await get_comprehensive_delays_summary(extra_boards=extra_boards)
    disruptions = summary.get("general_disruptions", [])
    delayed_lines_summary = {dl["line"]: dl for dl in summary.get("delayed_lines", [])}
    
    result = []
    for line in COMMUTER_LINES_DIRECTORY:
        line_id = line["id"]
        matching = []
        for d in disruptions:
            if matches_lines([line_id], d.get("lines", []), d.get("title", ""), d.get("description", "")):
                matching.append({
                    "title": d.get("title"),
                    "description": d.get("description"),
                    "source": d.get("source"),
                    "published": d.get("published"),
                    "url": d.get("url"),
                    "has_delay": d.get("has_delay", False),
                    "delay_text": d.get("delay_text"),
                    "delay_minutes": d.get("delay_minutes"),
                    "category": d.get("category", "notice")
                })
        
        has_delay = line_id in delayed_lines_summary
        delay_info = delayed_lines_summary.get(line_id, {})

        result.append({
            **line,
            "has_disruptions": len(matching) > 0 or has_delay,
            "disruptions_count": len(matching) + (1 if has_delay else 0),
            "disruptions": matching,
            "has_delay": has_delay,
            "delay_text": delay_info.get("delay_text") if has_delay else None,
            "delay_minutes": delay_info.get("delay_minutes") if has_delay else None
        })
        
    return result

@app.get("/api/lines")
async def api_get_lines(operator: Optional[str] = Query(None, description="Filter: all, skm, km")):
    """Returns catalog of all commuter lines with disruption summary and delays."""
    lines = get_all_lines(operator)
    disruptions = await get_all_disruptions()
    delayed_lines_summary = {dl["line"]: dl for dl in extract_delayed_lines(disruptions)}
    
    result = []
    for line in lines:
        line_id = line["id"]
        matching = [
            d for d in disruptions
            if matches_lines([line_id], d.get("lines", []), d.get("title", ""), d.get("description", ""))
        ]
        has_delay = line_id in delayed_lines_summary
        delay_info = delayed_lines_summary.get(line_id, {})

        result.append({
            **line,
            "has_disruptions": len(matching) > 0,
            "disruptions_count": len(matching),
            "disruptions": matching,
            "has_delay": has_delay,
            "delay_text": delay_info.get("delay_text") if has_delay else None,
            "delay_minutes": delay_info.get("delay_minutes") if has_delay else None
        })
    return result

@app.get("/api/lines/{line_id}")
async def api_get_line_details(line_id: str):
    """Returns detailed information for a specific railway line including directions and stations."""
    line = get_line_by_id(line_id)
    if not line:
        raise HTTPException(status_code=404, detail="Linia kolejowa nie została znaleziona")
    
    disruptions = await get_all_disruptions()
    matching_disruptions = [
        d for d in disruptions
        if matches_lines([line["id"]], d.get("lines", []), d.get("title", ""), d.get("description", ""))
    ]
    
    delayed_lines_summary = {dl["line"]: dl for dl in extract_delayed_lines(disruptions)}
    has_delay = line["id"] in delayed_lines_summary
    delay_info = delayed_lines_summary.get(line["id"], {})

    return {
        **line,
        "has_disruptions": len(matching_disruptions) > 0,
        "disruptions_count": len(matching_disruptions),
        "disruptions": matching_disruptions,
        "has_delay": has_delay,
        "delay_text": delay_info.get("delay_text") if has_delay else None,
        "delay_minutes": delay_info.get("delay_minutes") if has_delay else None
    }

@app.get("/api/time")
async def api_get_time():
    """Returns NTP-synchronized Poland (Europe/Warsaw) current time."""
    return get_time_payload()

@app.get("/api/stats/trains-summary")
async def api_get_trains_summary(time: Optional[str] = Query(None, description="Client time in HH:MM format")):
    """Returns real-time daily commuter trains statistics (total scheduled, completed, in-transit, upcoming)."""
    return get_daily_trains_summary(time)

# Web Push API
class SubscribePayload(BaseModel):
    subscription: Dict[str, Any]
    lines: List[str]

class UnsubscribePayload(BaseModel):
    endpoint: str

class TestPushPayload(BaseModel):
    subscription: Dict[str, Any]

@app.get("/api/push/vapid-public-key")
async def get_vapid_key():
    return {"publicKey": VAPID_PUBLIC_KEY}

@app.get("/api/push/lines")
async def get_available_lines():
    return AVAILABLE_LINES_SELECTION

@app.post("/api/push/subscribe")
async def subscribe_push(payload: SubscribePayload):
    success = save_subscription(payload.subscription, payload.lines)
    if not success:
        raise HTTPException(status_code=400, detail="Nieprawidłowa subskrypcja")
    return {"status": "ok", "observed_lines": payload.lines}

@app.post("/api/push/unsubscribe")
async def unsubscribe_push(payload: UnsubscribePayload):
    remove_subscription(payload.endpoint)
    return {"status": "ok"}

@app.post("/api/push/test")
async def test_push(payload: TestPushPayload):
    test_message = {
        "title": "🔔 Test powiadomień – Kolej Live",
        "body": "Powiadomienia push dla obserwowanych linii działają poprawnie!",
        "url": "/",
        "tag": "test-push"
    }
    sent = send_push_message(payload.subscription, test_message)
    if not sent:
        raise HTTPException(status_code=500, detail="Nie udało się wysłać powiadomienia testowego")
    return {"status": "ok"}

# PWA Root files
@app.get("/manifest.json")
async def get_manifest():
    return FileResponse(
        STATIC_DIR / "manifest.json",
        media_type="application/manifest+json",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"}
    )

@app.get("/sw.js")
async def get_sw():
    return FileResponse(
        STATIC_DIR / "sw.js",
        media_type="application/javascript",
        headers={
            "Service-Worker-Allowed": "/",
            "Cache-Control": "no-cache, no-store, must-revalidate"
        }
    )

@app.get("/")
@app.get("/index.html")
async def get_index():
    return FileResponse(
        STATIC_DIR / "index.html",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"}
    )

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
