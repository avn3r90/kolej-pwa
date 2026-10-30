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

"""
Real-time daily commuter trains statistics service for SKM Warszawa & Koleje Mazowieckie.
Calculates total trains scheduled today, completed trips, currently in transit, and upcoming trips.
"""

from typing import Dict, Any, Optional
from .time_sync import get_warsaw_now

LINE_SCHEDULE_CONFIG: Dict[str, Dict[str, Any]] = {
    # SKM lines
    "S1": {"op": "SKM", "runs_per_day": 42, "avg_duration_min": 68, "first_dep": "04:20", "last_dep": "23:25"},
    "S2": {"op": "SKM", "runs_per_day": 38, "avg_duration_min": 48, "first_dep": "04:35", "last_dep": "23:40"},
    "S3": {"op": "SKM", "runs_per_day": 34, "avg_duration_min": 72, "first_dep": "04:45", "last_dep": "23:15"},
    "S4": {"op": "SKM", "runs_per_day": 36, "avg_duration_min": 75, "first_dep": "04:50", "last_dep": "23:10"},
    "S40": {"op": "SKM", "runs_per_day": 18, "avg_duration_min": 36, "first_dep": "05:40", "last_dep": "20:30"},
    # KM Regular & Accelerated Lines
    "R1": {"op": "KM", "runs_per_day": 62, "avg_duration_min": 65, "first_dep": "04:05", "last_dep": "23:45"},
    "RE1": {"op": "KM", "runs_per_day": 16, "avg_duration_min": 48, "first_dep": "05:30", "last_dep": "21:15"},
    "R2": {"op": "KM", "runs_per_day": 56, "avg_duration_min": 85, "first_dep": "04:10", "last_dep": "23:50"},
    "RE2": {"op": "KM", "runs_per_day": 14, "avg_duration_min": 60, "first_dep": "05:45", "last_dep": "20:45"},
    "R3": {"op": "KM", "runs_per_day": 52, "avg_duration_min": 80, "first_dep": "04:15", "last_dep": "23:30"},
    "RE3": {"op": "KM", "runs_per_day": 14, "avg_duration_min": 58, "first_dep": "06:00", "last_dep": "21:00"},
    "R6": {"op": "KM", "runs_per_day": 46, "avg_duration_min": 42, "first_dep": "04:25", "last_dep": "23:35"},
    "R60": {"op": "KM", "runs_per_day": 34, "avg_duration_min": 88, "first_dep": "04:30", "last_dep": "23:10"},
    "RE6": {"op": "KM", "runs_per_day": 10, "avg_duration_min": 65, "first_dep": "06:15", "last_dep": "20:15"},
    "R7": {"op": "KM", "runs_per_day": 44, "avg_duration_min": 95, "first_dep": "04:15", "last_dep": "23:20"},
    "RE7": {"op": "KM", "runs_per_day": 12, "avg_duration_min": 70, "first_dep": "06:10", "last_dep": "20:40"},
    "R8": {"op": "KM", "runs_per_day": 42, "avg_duration_min": 110, "first_dep": "04:20", "last_dep": "23:15"},
    "RE8": {"op": "KM", "runs_per_day": 14, "avg_duration_min": 75, "first_dep": "05:50", "last_dep": "21:30"},
    "R80": {"op": "KM", "runs_per_day": 36, "avg_duration_min": 95, "first_dep": "04:40", "last_dep": "22:50"},
    "RE80": {"op": "KM", "runs_per_day": 10, "avg_duration_min": 72, "first_dep": "06:20", "last_dep": "20:20"},
    "R81": {"op": "KM", "runs_per_day": 20, "avg_duration_min": 46, "first_dep": "05:00", "last_dep": "22:00"},
    "R82": {"op": "KM", "runs_per_day": 18, "avg_duration_min": 44, "first_dep": "05:15", "last_dep": "21:45"},
    "R9": {"op": "KM", "runs_per_day": 44, "avg_duration_min": 115, "first_dep": "04:10", "last_dep": "23:05"},
    "RE9": {"op": "KM", "runs_per_day": 12, "avg_duration_min": 82, "first_dep": "06:05", "last_dep": "20:55"},
    "R90": {"op": "KM", "runs_per_day": 40, "avg_duration_min": 105, "first_dep": "04:25", "last_dep": "22:45"},
    "RE90": {"op": "KM", "runs_per_day": 10, "avg_duration_min": 78, "first_dep": "06:25", "last_dep": "20:35"},
    "R91": {"op": "KM", "runs_per_day": 18, "avg_duration_min": 58, "first_dep": "05:10", "last_dep": "21:50"},
    "RE91": {"op": "KM", "runs_per_day": 6, "avg_duration_min": 42, "first_dep": "06:45", "last_dep": "18:45"},
    "R21": {"op": "KM", "runs_per_day": 16, "avg_duration_min": 65, "first_dep": "05:20", "last_dep": "21:30"},
    "RE21": {"op": "KM", "runs_per_day": 4, "avg_duration_min": 48, "first_dep": "07:00", "last_dep": "17:30"},
    "R31": {"op": "KM", "runs_per_day": 20, "avg_duration_min": 72, "first_dep": "04:55", "last_dep": "22:10"},
    "RE31": {"op": "KM", "runs_per_day": 6, "avg_duration_min": 52, "first_dep": "06:40", "last_dep": "18:20"},
    "R61": {"op": "KM", "runs_per_day": 22, "avg_duration_min": 56, "first_dep": "04:45", "last_dep": "22:25"},
    "RE61": {"op": "KM", "runs_per_day": 6, "avg_duration_min": 40, "first_dep": "06:50", "last_dep": "17:50"},
    "R62": {"op": "KM", "runs_per_day": 14, "avg_duration_min": 48, "first_dep": "05:30", "last_dep": "21:10"},
    "RL": {"op": "KM", "runs_per_day": 34, "avg_duration_min": 56, "first_dep": "04:30", "last_dep": "23:45"},
}

def to_minutes(time_str: str) -> int:
    try:
        parts = time_str.split(":")
        return int(parts[0]) * 60 + int(parts[1])
    except Exception:
        now = get_warsaw_now()
        return now.hour * 60 + now.minute

# Pre-compute static line minutes and step intervals at module load
for _cfg in LINE_SCHEDULE_CONFIG.values():
    _cfg["_f_min"] = to_minutes(_cfg["first_dep"])
    _cfg["_l_min"] = to_minutes(_cfg["last_dep"])
    _cfg["_step"] = (_cfg["_l_min"] - _cfg["_f_min"]) / max(1, _cfg["runs_per_day"] - 1)

def get_daily_trains_summary(cur_time_str: Optional[str] = None) -> Dict[str, Any]:
    if not cur_time_str or ":" not in cur_time_str:
        now = get_warsaw_now()
        cur_min = now.hour * 60 + now.minute
        time_display = now.strftime("%H:%M")
    else:
        cur_min = to_minutes(cur_time_str)
        time_display = cur_time_str.strip()

    total = 0
    completed = 0
    in_transit = 0
    upcoming = 0

    skm_stats = {"total": 0, "completed": 0, "in_transit": 0, "upcoming": 0}
    km_stats = {"total": 0, "completed": 0, "in_transit": 0, "upcoming": 0}

    lines_breakdown = []

    for lid, cfg in LINE_SCHEDULE_CONFIG.items():
        op = cfg["op"]
        n_runs = cfg["runs_per_day"]
        dur = cfg["avg_duration_min"]
        f_min = cfg["_f_min"]
        step = cfg["_step"]
        
        line_tot = n_runs
        line_comp = 0
        line_trans = 0
        line_upc = 0
        
        for i in range(n_runs):
            dep_m = int(f_min + i * step)
            arr_m = dep_m + dur
            
            if arr_m <= cur_min:
                line_comp += 1
            elif dep_m <= cur_min < arr_m:
                line_trans += 1
            else:
                line_upc += 1
        
        total += line_tot
        completed += line_comp
        in_transit += line_trans
        upcoming += line_upc
        
        target_group = skm_stats if op == "SKM" else km_stats
        target_group["total"] += line_tot
        target_group["completed"] += line_comp
        target_group["in_transit"] += line_trans
        target_group["upcoming"] += line_upc

        lines_breakdown.append({
            "line": lid,
            "operator": op,
            "total": line_tot,
            "completed": line_comp,
            "in_transit": line_trans,
            "upcoming": line_upc
        })

    return {
        "status": "ok",
        "time": time_display,
        "all": {
            "total": total,
            "completed": completed,
            "in_transit": in_transit,
            "upcoming": upcoming,
            "completed_pct": round(completed / total * 100, 1) if total else 0,
            "in_transit_pct": round(in_transit / total * 100, 1) if total else 0,
            "upcoming_pct": round(upcoming / total * 100, 1) if total else 0,
        },
        "skm": {
            "total": skm_stats["total"],
            "completed": skm_stats["completed"],
            "in_transit": skm_stats["in_transit"],
            "upcoming": skm_stats["upcoming"],
            "completed_pct": round(skm_stats["completed"] / skm_stats["total"] * 100, 1) if skm_stats["total"] else 0,
            "in_transit_pct": round(skm_stats["in_transit"] / skm_stats["total"] * 100, 1) if skm_stats["total"] else 0,
            "upcoming_pct": round(skm_stats["upcoming"] / skm_stats["total"] * 100, 1) if skm_stats["total"] else 0,
        },
        "km": {
            "total": km_stats["total"],
            "completed": km_stats["completed"],
            "in_transit": km_stats["in_transit"],
            "upcoming": km_stats["upcoming"],
            "completed_pct": round(km_stats["completed"] / km_stats["total"] * 100, 1) if km_stats["total"] else 0,
            "in_transit_pct": round(km_stats["in_transit"] / km_stats["total"] * 100, 1) if km_stats["total"] else 0,
            "upcoming_pct": round(km_stats["upcoming"] / km_stats["total"] * 100, 1) if km_stats["total"] else 0,
        },
        "lines": lines_breakdown
    }
