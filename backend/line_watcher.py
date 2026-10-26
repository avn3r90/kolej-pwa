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
import logging
from datetime import datetime
from typing import List, Dict, Any, Set
from .bilkom import fetch_station_board, get_warsaw_now
from .disruptions import get_all_disruptions

logger = logging.getLogger("line_watcher")

# Dynamic registry for discovered lines (including occasional lines)
DISCOVERED_LINES: Dict[str, Dict[str, Any]] = {}
LAST_DISCOVERY_TIME: str = "Jeszcze nie uruchomiono"
TIMETABLE_ALERTS: List[Dict[str, Any]] = []

HUB_STATIONS = [
    {"id": "5100067", "name": "Warszawa Zachodnia"},
    {"id": "5100172", "name": "Warszawa Gdańska"},
    {"id": "5100066", "name": "Warszawa Wschodnia"},
    {"id": "5100065", "name": "Warszawa Centralna"},
]

async def scan_and_discover_lines() -> List[Dict[str, Any]]:
    """
    Scans major Warsaw hub departure boards to discover active railway lines,
    including occasional/special lines (e.g. S40, special holiday lines, RE lines).
    """
    global LAST_DISCOVERY_TIME, TIMETABLE_ALERTS
    found_lines: Set[str] = set()

    for hub in HUB_STATIONS:
        try:
            trains = await fetch_station_board(hub["id"], hub["name"], przyjazd=False)
            for t in trains:
                line = t.get("line")
                op = t.get("operator")
                if line and op in ["SKM", "KM"] and line not in ["OTHER", "POCIĄG"]:
                    found_lines.add(line)
                    if line not in DISCOVERED_LINES:
                        DISCOVERED_LINES[line] = {
                            "id": line,
                            "operator": op,
                            "name": f"Linia {line}",
                            "first_seen": get_warsaw_now().strftime("%Y-%m-%d %H:%M"),
                            "sample_direction": t.get("direction", "")
                        }
        except Exception as e:
            logger.warning(f"Error scanning hub {hub['name']}: {e}")

    # Also check disruptions for special schedule notices
    try:
        disruptions = await get_all_disruptions()
        schedule_related = [
            d for d in disruptions
            if any(k in (d.get("title", "") + d.get("description", "")).lower() for k in [
                "rozkład", "rozklad", "zmiana organizacji", "linia okazjonalna", "specjaln", "zastępcz"
            ])
        ]
        TIMETABLE_ALERTS = schedule_related[:10]
    except Exception as e:
        logger.warning(f"Error checking disruptions for schedule alerts: {e}")

    LAST_DISCOVERY_TIME = get_warsaw_now().strftime("%Y-%m-%d %H:%M:%S")
    return list(DISCOVERED_LINES.values())

def get_schedule_status() -> Dict[str, Any]:
    return {
        "last_checked": LAST_DISCOVERY_TIME,
        "active_discovered_lines": list(DISCOVERED_LINES.keys()),
        "total_lines_monitored": len(DISCOVERED_LINES),
        "schedule_alerts_count": len(TIMETABLE_ALERTS),
        "schedule_alerts": TIMETABLE_ALERTS
    }

async def line_watcher_loop():
    """Background worker that runs every 30 minutes to detect new or temporary lines."""
    while True:
        try:
            await scan_and_discover_lines()
        except Exception as e:
            logger.error(f"Error in line watcher loop: {e}")
        await asyncio.sleep(1800)  # 30 minutes
