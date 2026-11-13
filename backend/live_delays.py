# -*- coding: utf-8 -*-
# Kolej Live - Pasażerski asystent kolejowy PWA (KM / SKM Warszawa)
# Copyright (C) 2026 Kolej Live Contributors
# SPDX-License-Identifier: GPL-2.0-or-later

import time
import asyncio
import logging
from typing import List, Dict, Any, Optional

from .bilkom import fetch_station_board, get_warsaw_now
from .disruptions import get_all_disruptions, extract_delay_info, extract_delayed_lines, ALL_LINE_IDS

logger = logging.getLogger("live_delays")

HUB_STATIONS = [
    {"id": "5100067", "name": "Warszawa Zachodnia"},
    {"id": "5100065", "name": "Warszawa Centralna"},
    {"id": "5100066", "name": "Warszawa Wschodnia"},
    {"id": "5100172", "name": "Warszawa Gdańska"}
]

_CACHED_LIVE_DELAYS: List[Dict[str, Any]] = []
_LAST_HUB_SCAN_TS: float = 0.0
_HUB_SCAN_TTL: float = 35.0  # seconds

async def fetch_live_hub_delays(extra_boards: Optional[List[List[Dict[str, Any]]]] = None) -> List[Dict[str, Any]]:
    """
    Fetches departures from major Warsaw rail hubs and collects all commuter trains (KM & SKM)
    that currently have active delay (delay_minutes > 0 or is_late).
    Deduplicates across hubs and returns sorted list of delayed trains.
    """
    global _CACHED_LIVE_DELAYS, _LAST_HUB_SCAN_TS
    now_ts = time.time()

    if _CACHED_LIVE_DELAYS and (now_ts - _LAST_HUB_SCAN_TS) < _HUB_SCAN_TTL and not extra_boards:
        return _CACHED_LIVE_DELAYS

    train_map: Dict[Any, Dict[str, Any]] = {}

    # 1. Fetch from 4 Warsaw hubs concurrently
    tasks = [fetch_station_board(hub["id"], hub["name"], przyjazd=False) for hub in HUB_STATIONS]
    results = await asyncio.gather(*tasks, return_exceptions=True)

    boards_to_process = []
    for hub, res in zip(HUB_STATIONS, results):
        if isinstance(res, list):
            boards_to_process.append((hub["name"], res))

    # Also include any extra boards passed (e.g. from station cache)
    if extra_boards:
        for b in extra_boards:
            if isinstance(b, list):
                boards_to_process.append(("Stacja", b))

    for st_name, board in boards_to_process:
        for t in board:
            op = t.get("operator")
            if op not in ("KM", "SKM"):
                continue

            dm = t.get("delay_minutes") or 0
            is_late = t.get("is_late") or (dm > 0)
            if not is_late or dm <= 0:
                continue

            lid = t.get("line") or "KM"
            num = t.get("train_number") or ""
            dest = t.get("direction") or ""
            sch = t.get("scheduled_time") or ""
            est = t.get("estimated_time") or sch

            carrier_clean = t.get("carrier") or op
            if num and carrier_clean.endswith(num):
                carrier_clean = carrier_clean[:-len(num)].strip()
            if not carrier_clean:
                carrier_clean = op

            # Key for deduplication: same train number, or line + scheduled_time + direction
            key = (lid, num) if num else (lid, sch, dest)

            if key not in train_map or dm > (train_map[key].get("delay_minutes") or 0):
                train_map[key] = {
                    "line": lid,
                    "operator": op,
                    "carrier": carrier_clean,
                    "train_number": num,
                    "direction": dest,
                    "scheduled_time": sch,
                    "estimated_time": est,
                    "delay_minutes": dm,
                    "delay_text": f"+{dm} min",
                    "station_name": st_name,
                    "platform": t.get("platform"),
                    "track": t.get("track"),
                    "details_url": t.get("details_url")
                }

    delayed_list = list(train_map.values())
    # Sort descending by delay_minutes, then scheduled_time
    delayed_list.sort(key=lambda x: (x.get("delay_minutes", 0), x.get("scheduled_time", "")), reverse=True)

    _CACHED_LIVE_DELAYS = delayed_list
    _LAST_HUB_SCAN_TS = now_ts
    return delayed_list

async def get_comprehensive_delays_summary(extra_boards: Optional[List[List[Dict[str, Any]]]] = None) -> Dict[str, Any]:
    """
    Combines live train delays from Bilkom/PKP PLK with official textual disruption announcements.
    Returns:
        - delayed_lines: list of unique lines with delays
        - delayed_trains: list of individual delayed trains with details
        - general_disruptions: list of non-delay notices (tickets, works, etc.)
    """
    disruptions_task = get_all_disruptions()
    live_trains_task = fetch_live_hub_delays(extra_boards)

    disruptions, live_trains = await asyncio.gather(disruptions_task, live_trains_task)

    # 1. Map of delayed lines
    line_map: Dict[str, Dict[str, Any]] = {}

    # First add live delayed trains to lines
    for tr in live_trains:
        lid = tr["line"]
        dm = tr["delay_minutes"]
        op = tr["operator"]

        if lid not in line_map:
            line_map[lid] = {
                "line": lid,
                "operator": op,
                "delay_text": tr["delay_text"],
                "delay_minutes": dm,
                "trains_count": 1,
                "trains": [tr],
                "title": f"Linia {lid} – opóźnienie pociągu {tr['carrier']} {tr['train_number']}".strip(),
                "description": f"Pociąg do stacji {tr['direction']} (planowy odjazd: {tr['scheduled_time']}) jedzie z opóźnieniem +{dm} min (przewidywany odjazd: {tr['estimated_time']}, stacja {tr['station_name']}).",
                "source": f"Live PKP PLK • {tr['station_name']}",
                "time_ago": "na żywo",
                "url": tr.get("details_url"),
                "published_formatted": f"Odjazd {tr['estimated_time']} (plan {tr['scheduled_time']})"
            }
        else:
            line_map[lid]["trains"].append(tr)
            line_map[lid]["trains_count"] = len(line_map[lid]["trains"])
            if dm > line_map[lid]["delay_minutes"]:
                line_map[lid]["delay_minutes"] = dm
                line_map[lid]["delay_text"] = tr["delay_text"]
                line_map[lid]["description"] = f"Pociąg do stacji {tr['direction']} (planowy odjazd: {tr['scheduled_time']}) jedzie z opóźnieniem +{dm} min (przewidywany odjazd: {tr['estimated_time']})."

    # Next merge official textual disruption announcements
    for d in disruptions:
        if not d.get("has_delay"):
            continue

        d_lines = d.get("lines", [])
        d_text = d.get("delay_text") or "opóźnienia"
        d_min = d.get("delay_minutes") or 0

        for l in d_lines:
            if l in ("KM", "SKM", "ALL"):
                continue
            op = "SKM" if l.startswith("S") else ("KM" if l.startswith("R") or l == "RL" else "OTHER")

            if l not in line_map:
                line_map[l] = {
                    "line": l,
                    "operator": op,
                    "delay_text": d_text,
                    "delay_minutes": d_min,
                    "trains_count": 0,
                    "trains": [],
                    "title": d.get("title", f"Utrudnienia na linii {l}"),
                    "description": d.get("description", ""),
                    "source": d.get("source", "Oficjalny komunikat"),
                    "time_ago": d.get("time_ago", ""),
                    "url": d.get("url"),
                    "published_formatted": d.get("published_formatted", "")
                }
            else:
                # Merge announcement info into existing line entry
                existing = line_map[l]
                existing["source"] = f"{existing['source']} • {d.get('source', '')}"
                if d_min > existing.get("delay_minutes", 0):
                    existing["delay_minutes"] = d_min
                    existing["delay_text"] = d_text
                existing["description"] = f"{existing['description']}\nKomunikat: {d.get('description', '')}".strip()

    # Sort lines: S1-S40, then R1-R91, RE...
    def sort_key(item):
        lid = item['line']
        if lid.startswith('S'):
            num = ''.join(c for c in lid if c.isdigit())
            return (0, int(num) if num else 99, lid)
        elif lid.startswith('R'):
            num = ''.join(c for c in lid if c.isdigit())
            return (1, int(num) if num else 99, lid)
        return (2, 0, lid)

    delayed_lines = sorted(list(line_map.values()), key=sort_key)
    general_disruptions = [d for d in disruptions if not d.get("has_delay")]

    # 2. Map of delays grouped by station
    by_station: Dict[str, Dict[str, Any]] = {}
    for tr in live_trains:
        st = tr.get("station_name") or "Inna stacja"
        if st not in by_station:
            by_station[st] = {
                "station_name": st,
                "trains_count": 0,
                "max_delay_minutes": 0,
                "max_delay_text": "+0 min",
                "trains": []
            }
        by_station[st]["trains"].append(tr)
        by_station[st]["trains_count"] = len(by_station[st]["trains"])
        if tr["delay_minutes"] > by_station[st]["max_delay_minutes"]:
            by_station[st]["max_delay_minutes"] = tr["delay_minutes"]
            by_station[st]["max_delay_text"] = tr["delay_text"]

    for st_info in by_station.values():
        st_info["trains"].sort(key=lambda x: x.get("delay_minutes", 0), reverse=True)

    stations_list = sorted(list(by_station.values()), key=lambda x: (x["trains_count"], x["max_delay_minutes"]), reverse=True)

    return {
        "has_delays": len(delayed_lines) > 0 or len(live_trains) > 0,
        "total_delayed_lines": len(delayed_lines),
        "total_delayed_trains": len(live_trains),
        "delayed_lines": delayed_lines,
        "delayed_trains": live_trains,
        "by_station": by_station,
        "stations": stations_list,
        "general_disruptions": general_disruptions,
        "general_disruptions_count": len(general_disruptions),
        "total_disruptions": len(disruptions)
    }

async def fetch_station_delays(station_name: str, station_id: Optional[str] = None) -> Dict[str, Any]:
    """
    Fetches real-time delays specifically for a given railway station.
    """
    from .bilkom import search_stations, fetch_station_board

    clean_name = station_name.strip()
    target_id = station_id

    # Check known hubs
    for hub in HUB_STATIONS:
        if hub["name"].lower() == clean_name.lower():
            target_id = hub["id"]
            clean_name = hub["name"]
            break

    # If ID unknown, search
    if not target_id:
        stations = await search_stations(clean_name)
        if stations:
            target_id = stations[0]["id"]
            clean_name = stations[0]["name"]

    if not target_id:
        return {
            "station_name": clean_name,
            "station_id": None,
            "has_delays": False,
            "trains_count": 0,
            "max_delay_minutes": 0,
            "max_delay_text": "+0 min",
            "trains": [],
            "delayed_lines": []
        }

    board = await fetch_station_board(target_id, clean_name, przyjazd=False)
    delayed_trains = []

    for t in board:
        op = t.get("operator")
        if op not in ("KM", "SKM"):
            continue

        dm = t.get("delay_minutes") or 0
        is_late = t.get("is_late") or (dm > 0)
        if not is_late or dm <= 0:
            continue

        num = t.get("train_number") or ""
        carrier_clean = t.get("carrier") or op
        if num and carrier_clean.endswith(num):
            carrier_clean = carrier_clean[:-len(num)].strip()
        if not carrier_clean:
            carrier_clean = op

        delayed_trains.append({
            "line": t.get("line") or op,
            "operator": op,
            "carrier": carrier_clean,
            "train_number": num,
            "direction": t.get("direction") or "",
            "scheduled_time": t.get("scheduled_time") or "",
            "estimated_time": t.get("estimated_time") or t.get("scheduled_time") or "",
            "delay_minutes": dm,
            "delay_text": f"+{dm} min",
            "station_name": clean_name,
            "platform": t.get("platform"),
            "track": t.get("track"),
            "details_url": t.get("details_url")
        })

    delayed_trains.sort(key=lambda x: x.get("delay_minutes", 0), reverse=True)
    max_d = max((t["delay_minutes"] for t in delayed_trains), default=0)
    delayed_lines = sorted(list({t["line"] for t in delayed_trains if t.get("line")}))

    return {
        "station_name": clean_name,
        "station_id": target_id,
        "has_delays": len(delayed_trains) > 0,
        "trains_count": len(delayed_trains),
        "max_delay_minutes": max_d,
        "max_delay_text": f"+{max_d} min" if delayed_trains else "+0 min",
        "trains": delayed_trains,
        "delayed_lines": delayed_lines
    }

async def get_enriched_disruptions_list(extra_boards: Optional[List[List[Dict[str, Any]]]] = None) -> List[Dict[str, Any]]:
    """
    Returns full list of disruptions for /api/disruptions, including both:
    1. Official textual announcements (WTP/KM)
    2. Real-time delayed trains as individual alert entries so they appear in all disruption feeds!
    """
    official = await get_all_disruptions()
    live_trains = await fetch_live_hub_delays(extra_boards)

    items = list(official)

    # Convert live delayed trains to disruption items
    now_ts = time.time()
    for tr in live_trains:
        dm = tr["delay_minutes"]
        lid = tr["line"]
        num = tr["train_number"]
        dest = tr["direction"]
        sch = tr["scheduled_time"]
        est = tr["estimated_time"]
        st = tr["station_name"]
        plat = tr.get("platform")
        plat_str = f" ({plat})" if plat else ""

        train_title = f"Linia {lid} (pociąg nr {num}) – opóźnienie +{dm} min" if num else f"Linia {lid} – opóźnienie +{dm} min"
        train_desc = f"Pociąg {tr['carrier']} {num} do stacji {dest} (planowy odjazd: {sch}) ma opóźnienie +{dm} min (przewidywany odjazd: {est}{plat_str}, stacja: {st})."

        items.append({
            "source": f"Live PKP PLK • {st}",
            "title": train_title,
            "description": train_desc,
            "url": tr.get("details_url"),
            "published": get_warsaw_now().strftime("%Y-%m-%d %H:%M"),
            "published_ts": now_ts,
            "published_formatted": f"Odjazd {est} (plan {sch})",
            "time_ago": "na żywo",
            "lines": [lid],
            "severity": "alert" if dm >= 15 else "warning",
            "is_yesterday": False,
            "day_label": "Dzisiaj",
            "has_delay": True,
            "delay_text": f"+{dm} min",
            "delay_minutes": dm,
            "category": "delay",
            "train_number": num,
            "direction": dest,
            "scheduled_time": sch,
            "estimated_time": est,
            "station_name": st,
            "platform": plat
        })

    # Sort descending: newest / highest delays first
    items.sort(key=lambda x: (x.get("delay_minutes") or 0, x.get("published_ts") or 0), reverse=True)
    return items
