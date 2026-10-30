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

import re
import html
import json
import os
import urllib.parse
from datetime import datetime, timezone, timedelta
from typing import List, Dict, Any, Optional
import httpx
import asyncio

from .km_skm_stations import is_km_skm_station, find_candidate_stations, normalize_station_name
from .http_client import get_http_client

# Pre-compiled regular expressions for HTML parsing
RE_ROW_BLOCKS_1 = re.compile(r'<div class="timeTableRow">(.*?)</div>\s*</div>\s*</li>', re.DOTALL)
RE_ROW_BLOCKS_2 = re.compile(r'<div class="timeTableRow">(.*?)<div class="btnWrapper">', re.DOTALL)
RE_CARRIER = re.compile(r'<div class="[^"]*mobile-carrier[^"]*">\s*([^<]+)\s*</div>')
RE_TRAIN_NUM = re.compile(r'([0-9]{3,6})')
RE_TIME_DIFF = re.compile(r'<div class="time\s+([^"]*)"[^>]*data-difference="([^"]*)"[^>]*>\s*([0-9]{1,2}:[0-9]{2})\s*</div>')
RE_TIME_SIMPLE = re.compile(r'<div class="time[^"]*">\s*([0-9]{1,2}:[0-9]{2})\s*</div>')
RE_DIFF_NUM = re.compile(r'\+?(-?[0-9]+)')
RE_DIRECTION = re.compile(r'<div class="direction">\s*([^<]+)\s*</div>')
RE_TRACK = re.compile(r'<div class="track">\s*([^<]+)\s*</div>')
RE_DETAILS_LINK = re.compile(r'href=[\'"](/podroz/szczegoly[^\'"]+)[\'"]')
RE_JSON_PATH = re.compile(r'<input class="jsonPath" type="hidden"\s+value="([^"]+)"')
RE_LINE_BADGE = re.compile(r'title=[\'"]([A-Z0-9]+)\s*&lt;hr/&gt;')

ROMAN_MAP = {
    'I': 1, 'II': 2, 'III': 3, 'IV': 4, 'V': 5,
    'VI': 6, 'VII': 7, 'VIII': 8, 'IX': 9, 'X': 10
}

# Cache for resolved line numbers by details URL or train number
LINE_CODE_CACHE: Dict[str, str] = {}
_STATION_COORDS_CACHE: Optional[Dict[str, Any]] = None

def get_station_coords(station_name: str) -> tuple[Optional[float], Optional[float]]:
    """Look up latitude and longitude for a given station name from local coordinates catalog."""
    global _STATION_COORDS_CACHE
    if _STATION_COORDS_CACHE is None:
        try:
            coords_file = os.path.join(os.path.dirname(__file__), 'station_coords.json')
            if os.path.exists(coords_file):
                with open(coords_file, 'r', encoding='utf-8') as f:
                    _STATION_COORDS_CACHE = json.load(f)
            else:
                _STATION_COORDS_CACHE = {}
        except Exception:
            _STATION_COORDS_CACHE = {}

    if not station_name:
        return None, None
    norm = normalize_station_name(station_name)
    item = _STATION_COORDS_CACHE.get(norm)
    if item:
        return item.get('lat'), item.get('lon')
    return None, None

def get_warsaw_now() -> datetime:
    """Returns current datetime in Poland (Europe/Warsaw: UTC+1 or UTC+2)."""
    try:
        import zoneinfo
        return datetime.now(zoneinfo.ZoneInfo("Europe/Warsaw"))
    except Exception:
        pass
    
    # Accurate fallback calculation for Poland (CET = UTC+1, CEST = UTC+2)
    utc_now = datetime.now(timezone.utc)
    year = utc_now.year
    
    # Last Sunday of March at 01:00 UTC
    march_last_day = datetime(year, 3, 31, 1, 0, tzinfo=timezone.utc)
    dst_start = march_last_day - timedelta(days=(march_last_day.weekday() + 1) % 7)
    
    # Last Sunday of October at 01:00 UTC
    oct_last_day = datetime(year, 10, 31, 1, 0, tzinfo=timezone.utc)
    dst_end = oct_last_day - timedelta(days=(oct_last_day.weekday() + 1) % 7)
    
    if dst_start <= utc_now < dst_end:
        offset = timedelta(hours=2) # CEST (Summer time)
    else:
        offset = timedelta(hours=1) # CET (Winter time)
        
    return utc_now.astimezone(timezone(offset))

def get_warsaw_timezone():
    """Returns current Warsaw timezone object."""
    return get_warsaw_now().tzinfo

def extract_ext_id(st_id: Optional[str]) -> Optional[str]:
    """Extracts numeric 7-digit Bilkom extId from either full Bilkom ID or string."""
    if not st_id:
        return None
    m = re.search(r'L=([0-9]+)', st_id)
    if m:
        return m.group(1)
    if st_id.isdigit():
        return st_id
    return None

def parse_roman_platform(track_str: str) -> tuple[Optional[str], Optional[str]]:
    """
    Parses 'VIII/7' into platform: 'Peron 8', track: 'Tor 7'.
    Or handles '2/1' -> platform: 'Peron 2', track: 'Tor 1'.
    """
    if not track_str:
        return None, None
    parts = track_str.strip().split('/')
    if len(parts) == 2:
        p_raw, t_raw = parts[0].strip(), parts[1].strip()
        p_num = ROMAN_MAP.get(p_raw.upper(), p_raw)
        return f"Peron {p_num}", f"Tor {t_raw}"
    elif len(parts) == 1 and parts[0]:
        return f"Peron {parts[0].strip()}", None
    return None, None

def fallback_deduce_line(operator: str, direction: str, train_number: str) -> str:
    """Smart fallback to determine line code (S1-S40, R1-R9, RL) when details page is unavailable."""
    d = direction.lower()
    
    if operator == 'SKM':
        if any(k in d for k in ['pruszk', 'otwock', 'wawer', 'falenica']):
            return 'S1'
        if any(k in d for k in ['sulej', 'miłosn', 'milosn']):
            return 'S2'
        if any(k in d for k in ['radzymin', 'wieliszew']) and not any(k in d for k in ['zegrz']):
            return 'S3'
        if any(k in d for k in ['zegrz', 'zegrze', 'piaseczn']):
            return 'S4'
        if 'główn' in d or 'glown' in d:
            return 'S40'
        if 'lotnisk' in d:
            if train_number.startswith('10') or train_number.startswith('90'):
                return 'S3'
            return 'S2'
        return 'SKM'

    if operator == 'KM':
        if 'modlin' in d or ('lotnisk' in d and 'chopina' in d):
            return 'RL'
        if any(k in d for k in ['skierniewic', 'żyrard', 'zyrard', 'grodzisk']):
            return 'R1'
        if any(k in d for k in ['siedlc', 'łuków', 'lukow', 'mińsk', 'minsk', 'mroz']):
            return 'R2'
        if any(k in d for k in ['sochaczew', 'łowicz', 'lowicz', 'kutno', 'błonie', 'blonie', 'płock', 'plock']):
            return 'R3'
        if any(k in d for k in ['małkini', 'malkini', 'tłuszcz', 'tluszcz', 'ostrołęk', 'ostrolek', 'wołomin', 'wolomin', 'czyżew', 'czyzew', 'chorzel']):
            return 'R6'
        if any(k in d for k in ['dęblin', 'deblin', 'pilaw', 'celestyn']):
            return 'R7'
        if any(k in d for k in ['radom', 'skarżysk', 'skarzysko', 'wark', 'piaseczno', 'góra kalwari', 'gora kalwari']):
            return 'R8'
        if any(k in d for k in ['działdow', 'dzialdow', 'mław', 'mlaw', 'ciechan', 'nasielsk', 'modlin', 'nowy dwór', 'nowy dwor']):
            return 'R9'
        return 'KM'

    return operator

async def resolve_line_for_train(client: httpx.AsyncClient, train: Dict[str, Any]) -> Dict[str, Any]:
    """Resolves the exact line designation (e.g. S4, S1, R1, R3, RE1) from train details."""
    operator = train.get('operator')
    if operator not in ['SKM', 'KM']:
        train['line'] = operator
        return train

    details_link = train.get('details_link')
    carrier = train.get('carrier', '')
    train_number = train.get('train_number', '')
    direction = train.get('direction', '')

    # Check cache
    cache_key = f"{carrier}_{train_number}_{details_link}"
    if cache_key in LINE_CODE_CACHE:
        train['line'] = LINE_CODE_CACHE[cache_key]
        return train

    if details_link:
        try:
            resp = await client.get(details_link, timeout=2.5)
            if resp.status_code == 200:
                m = RE_LINE_BADGE.search(resp.text)
                if m:
                    line_code = m.group(1).strip()
                    LINE_CODE_CACHE[cache_key] = line_code
                    train['line'] = line_code
                    return train
        except Exception:
            pass

    # Fallback to intelligent deduction
    fallback_code = fallback_deduce_line(operator, direction, train_number)
    LINE_CODE_CACHE[cache_key] = fallback_code
    train['line'] = fallback_code
    return train

async def search_stations(query: str) -> List[Dict[str, Any]]:
    """
    Search for railway stations using Bilkom autocomplete, strictly filtered
    to stations belonging to the SKM & KM network (Warszawa & Mazovia).
    """
    if not query or len(query.strip()) < 2:
        return []
    
    q_clean = query.strip()
    url = f"https://bilkom.pl/stacje/szukaj?q={urllib.parse.quote(q_clean)}"
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/javascript, */*; q=0.01',
        'X-Requested-With': 'XMLHttpRequest'
    }
    
    results = []
    seen_ids = set()

    client = get_http_client()
    try:
        # 1. Query Bilkom national autocomplete
        resp = await client.get(url, headers=headers, timeout=6.0)
        if resp.status_code == 200:
            data = resp.json()
            for s in data.get('stations', []):
                name = s.get('name', '')
                st_id = s.get('id')
                if is_km_skm_station(name) and st_id not in seen_ids:
                    seen_ids.add(st_id)
                    results.append({
                        'id': st_id,
                        'name': name,
                        'extId': s.get('extId'),
                        'lat': s.get('geoPoint', {}).get('lat') if s.get('geoPoint') else None,
                        'lon': s.get('geoPoint', {}).get('lon') if s.get('geoPoint') else None,
                    })

        # 2. Local candidate completion if national Bilkom crowded it out
        if len(results) < 3:
            candidates = find_candidate_stations(q_clean, limit=4)
            for cand in candidates:
                cand_url = f"https://bilkom.pl/stacje/szukaj?q={urllib.parse.quote(cand)}"
                try:
                    c_resp = await client.get(cand_url, headers=headers, timeout=3.0)
                    if c_resp.status_code == 200:
                        c_data = c_resp.json()
                        for s in c_data.get('stations', []):
                            name = s.get('name', '')
                            st_id = s.get('id')
                            if is_km_skm_station(name) and st_id not in seen_ids:
                                seen_ids.add(st_id)
                                results.append({
                                    'id': st_id,
                                    'name': name,
                                    'extId': s.get('extId'),
                                    'lat': s.get('geoPoint', {}).get('lat') if s.get('geoPoint') else None,
                                    'lon': s.get('geoPoint', {}).get('lon') if s.get('geoPoint') else None,
                                })
                except Exception:
                    pass
    except Exception:
        pass

    return results

async def fetch_station_board(
    station_id: str,
    station_name: str,
    przyjazd: bool = False,
    query_time: Optional[str] = None,
    query_date: Optional[str] = None
) -> List[Dict[str, Any]]:
    """Fetch departures/arrivals board from Bilkom using local Warsaw time."""
    # ALWAYS use local Warsaw time to prevent UTC/VPS timezone offset bugs!
    warsaw_now = get_warsaw_now()
    
    if query_date and len(query_date) == 12:
        data_str = query_date
    else:
        data_str = warsaw_now.strftime("%d%m%Y%H%M")
        
    if query_time and ":" in query_time:
        time_str = query_time
    else:
        time_str = warsaw_now.strftime("%H:%M")
    
    params = urllib.parse.urlencode({
        'nazwa': station_name,
        'stacja': station_id,
        'data': data_str,
        'time': time_str,
        'przyjazd': 'true' if przyjazd else 'false'
    })
    
    url = f"https://bilkom.pl/stacje/tablica?{params}"
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }
    
    client = get_http_client()
    try:
        resp = await client.get(url, headers=headers, timeout=8.0)
        if resp.status_code != 200:
            return []
        html_content = resp.text
    except Exception:
        return []

    # Parse rows
    row_blocks = RE_ROW_BLOCKS_1.findall(html_content)
    if not row_blocks:
        row_blocks = RE_ROW_BLOCKS_2.findall(html_content)

    raw_trains = []
    
    for block in row_blocks:
        # 1. Carrier code & name
        carrier_m = RE_CARRIER.search(block)
        raw_carrier = carrier_m.group(1).strip() if carrier_m else ""
        
        num_m = RE_TRAIN_NUM.search(raw_carrier)
        train_number = num_m.group(1) if num_m else ""

        # Determine operator
        op_code = "OTHER"
        if raw_carrier.upper().startswith("SKW") or raw_carrier.upper().startswith("SKM"):
            op_code = "SKM"
        elif raw_carrier.upper().startswith("KM"):
            op_code = "KM"
        elif raw_carrier.upper().startswith("WKD"):
            op_code = "WKD"
        elif any(raw_carrier.upper().startswith(p) for p in ["IC", "TLK", "EIP", "EIC"]):
            op_code = "IC"
        elif raw_carrier.upper().startswith("POLREGIO") or raw_carrier.upper().startswith("PR"):
            op_code = "POLREGIO"
        
        # 2. Scheduled Time & Delay
        time_m = RE_TIME_DIFF.search(block)
        if not time_m:
            time_m = RE_TIME_SIMPLE.search(block)
            scheduled_time = time_m.group(1) if time_m else ""
            delay_minutes = 0
            is_late = False
        else:
            status_class = time_m.group(1)
            raw_diff = time_m.group(2)
            scheduled_time = time_m.group(3)
            diff_match = RE_DIFF_NUM.search(raw_diff)
            delay_minutes = int(diff_match.group(1)) if diff_match else 0
            is_late = "late" in status_class or delay_minutes > 0
            
        # 3. Direction / Destination
        dir_m = RE_DIRECTION.search(block)
        direction = dir_m.group(1).strip() if dir_m else ""
        
        # 4. Track and Platform
        track_m = RE_TRACK.search(block)
        raw_track = track_m.group(1).strip() if track_m else ""
        platform_text, track_text = parse_roman_platform(raw_track)
        
        # 5. Details link (unescaped URL!)
        link_m = RE_DETAILS_LINK.search(block)
        details_link = f"https://bilkom.pl{html.unescape(link_m.group(1))}" if link_m else None
        
        # Compute actual estimated departure time
        est_time = scheduled_time
        if scheduled_time and delay_minutes > 0:
            try:
                parts = scheduled_time.split(":")
                sh, sm = int(parts[0]), int(parts[1])
                total_min = (sh * 60 + sm + delay_minutes) % 1440
                est_time = f"{total_min // 60:02d}:{total_min % 60:02d}"
            except Exception:
                est_time = scheduled_time

        raw_trains.append({
            'carrier': raw_carrier,
            'train_number': train_number,
            'operator': op_code,
            'scheduled_time': scheduled_time,
            'estimated_time': est_time,
            'delay_minutes': delay_minutes,
            'is_late': is_late,
            'direction': direction,
            'platform': platform_text,
            'track': track_text,
            'raw_platform_track': raw_track,
            'details_link': details_link,
            'line': op_code
        })

    # Strictly filter only SKM and KM trains (discard IC, TLK, PR, etc.)
    raw_trains = [t for t in raw_trains if t.get('operator') in ('SKM', 'KM')]

    # Resolve official line codes (S1-S40, R1-R9, RL, RE) in parallel with bounded concurrency
    sem = asyncio.Semaphore(10)

    async def sem_resolve(t):
        async with sem:
            return await resolve_line_for_train(client, t)

    tasks = [sem_resolve(t) for t in raw_trains]
    trains_with_lines = await asyncio.gather(*tasks)

    return trains_with_lines

def parse_connections_from_json(raw_html: str, default_from: str, default_to: str) -> List[Dict[str, Any]]:
    """Extracts structured connections directly from Bilkom's embedded jsonPath."""
    warsaw_tz = get_warsaw_timezone()
    json_paths = RE_JSON_PATH.findall(raw_html)
    if not json_paths:
        return []

    results = []
    for jp in json_paths:
        try:
            legs = json.loads(html.unescape(jp))
            if not legs:
                continue

            # Keep trips that have train legs
            train_legs = [
                leg for leg in legs
                if leg.get('routeType') == 'TRAIN' or (leg.get('meansOfTransport') and leg.get('meansOfTransport', {}).get('type') == 'TRAIN')
            ]
            if not train_legs:
                continue

            # Strict direct train filter: do not show transfer journeys when direct route is expected
            if len(train_legs) > 1 or len(legs) > 1:
                continue

            first_leg = train_legs[0]
            last_leg = train_legs[-1]

            first_stops = first_leg.get('stops', [])
            last_stops = last_leg.get('stops', [])

            first_stop = first_stops[0] if first_stops else {}
            last_stop = last_stops[-1] if last_stops else {}

            # Intermediate stops extraction
            stop_list = []
            for st in first_stops:
                dep_ts = st.get('departureDate') or st.get('arrivalDate')
                real_dep_ts = st.get('realDepartureDate') or st.get('realArrivalDate')
                st_time = datetime.fromtimestamp(dep_ts / 1000, tz=warsaw_tz).strftime("%H:%M") if dep_ts else ""
                st_delay = int(round((real_dep_ts - dep_ts) / 60000)) if (real_dep_ts and dep_ts and real_dep_ts > dep_ts) else 0
                plat_info = st.get('platformAndTrack') or (f"peron {st.get('platform')}" if st.get('platform') else "")
                geo = st.get('geoPoint') or {}
                lat = geo.get('lat') if isinstance(geo, dict) else None
                lon = geo.get('lon') if isinstance(geo, dict) else None
                if lat is None or lon is None:
                    fb_lat, fb_lon = get_station_coords(st.get('name'))
                    if lat is None: lat = fb_lat
                    if lon is None: lon = fb_lon

                stop_list.append({
                    'name': st.get('name'),
                    'time': st_time,
                    'delay_minutes': st_delay,
                    'platform': plat_info,
                    'lat': lat,
                    'lon': lon
                })

            dep_ms = first_stop.get('departureDate') or first_leg.get('startDate')
            real_dep_ms = first_stop.get('realDepartureDate') or first_leg.get('realStartDate')

            arr_ms = last_stop.get('arrivalDate') or last_leg.get('stopDate')
            real_arr_ms = last_stop.get('realArrivalDate') or last_leg.get('realStopDate')

            if not dep_ms or not arr_ms:
                continue

            dep_dt = datetime.fromtimestamp(dep_ms / 1000, tz=warsaw_tz)
            arr_dt = datetime.fromtimestamp(arr_ms / 1000, tz=warsaw_tz)
            dep_time = dep_dt.strftime("%H:%M")
            arr_time = arr_dt.strftime("%H:%M")

            # Live delay
            delay_minutes = 0
            if real_dep_ms and real_dep_ms > dep_ms:
                delay_minutes = int(round((real_dep_ms - dep_ms) / 60000))
            is_late = delay_minutes > 0

            est_dep_dt = datetime.fromtimestamp((real_dep_ms or dep_ms) / 1000, tz=warsaw_tz)
            est_dep_time = est_dep_dt.strftime("%H:%M")

            # Duration
            tot_sec = sum(leg.get('totalTime') or leg.get('duration') or 0 for leg in legs)
            if tot_sec == 0:
                tot_sec = int((arr_ms - dep_ms) / 1000)
            dur_min = max(1, int(round(tot_sec / 60)))
            dur_str = f"{dur_min} min" if dur_min < 60 else f"{dur_min // 60}h {dur_min % 60}m"

            # Operator & train info
            means = first_leg.get('meansOfTransport', {})
            op_id = (means.get('id') or '').upper()
            train_num = str(first_leg.get('num') or means.get('name') or '')
            commercial = (first_leg.get('trainCommercialName') or '').strip()

            operator = "OTHER"
            if op_id in ['SKW', 'SKM'] or 'SKM' in commercial.upper() or commercial.startswith('S'):
                operator = "SKM"
            elif op_id in ['KM', 'KOLMAZ'] or 'KM' in commercial.upper() or commercial.startswith('R'):
                operator = "KM"
            elif any(k in op_id for k in ['IC', 'TLK', 'EIP']):
                operator = "IC"
            elif op_id == 'PR':
                operator = "Polregio"
            elif op_id == 'WKD':
                operator = "WKD"

            # Strictly monitor only SKM and KM connections
            if operator not in ('SKM', 'KM'):
                continue

            # Clean and deduce line code
            line_code = commercial
            if not line_code or line_code.upper() in ['TRAIN', 'NULL']:
                if operator == 'SKM':
                    if train_num.startswith('982') or '982' in train_num:
                        line_code = 'S40'
                    elif train_num.startswith('994') or train_num.startswith('112'):
                        line_code = 'S4'
                    elif train_num.startswith('991') or train_num.startswith('992') or train_num.startswith('993'):
                        line_code = 'S1'
                    elif train_num.startswith('108') or train_num.startswith('972') or train_num.startswith('973'):
                        line_code = 'S2'
                    elif train_num.startswith('995') or train_num.startswith('996'):
                        line_code = 'S3'
                    else:
                        line_code = fallback_deduce_line(operator, default_to, train_num)
                elif operator == 'KM':
                    line_code = fallback_deduce_line(operator, default_to, train_num)
                else:
                    line_code = operator

            line_code = line_code.strip()

            # Platforms
            dep_plat = first_stop.get('platformAndTrack') or (f"peron {first_stop.get('platform')}" if first_stop.get('platform') else "")
            arr_plat = last_stop.get('platformAndTrack') or (f"peron {last_stop.get('platform')}" if last_stop.get('platform') else "")

            # Carrier label (e.g. "SKM nr 99430" or "KM nr 15405")
            carrier_label = f"{operator} nr {train_num}".strip() if train_num else operator

            # Official Bilkom details_link for full train stops
            leg_id = first_leg.get('id')
            tc = first_leg.get('carrierCode') or (first_leg.get('meansOfTransport', {}) or {}).get('id') or ''
            tn = first_leg.get('num') or train_num
            details_link = f"https://bilkom.pl/podroz/szczegoly?id={urllib.parse.quote(str(leg_id))}&tc={tc}&tn={tn}" if leg_id else None

            from_st_name = first_stop.get('name') or default_from
            to_st_name = last_stop.get('name') or default_to

            results.append({
                'from_station': from_st_name,
                'to_station': to_st_name,
                'departure_time': dep_time,
                'estimated_departure_time': est_dep_time,
                'arrival_time': arr_time,
                'duration': dur_str,
                'carrier': carrier_label,
                'operator': operator,
                'train_number': train_num,
                'line': line_code,
                'delay_minutes': delay_minutes,
                'delay_text': f"+{delay_minutes} min" if delay_minutes > 0 else "o czasie",
                'is_late': is_late,
                'departure_platform': dep_plat,
                'arrival_platform': arr_plat,
                'transfers': len(train_legs) - 1,
                'details_link': details_link,
                'stops': stop_list
            })
        except Exception:
            continue

    return results

async def fetch_connections(
    from_name: str,
    from_id: Optional[str] = None,
    to_name: str = "",
    to_id: Optional[str] = None,
    query_time: Optional[str] = None,
    query_date: Optional[str] = None
) -> List[Dict[str, Any]]:
    """Fetch direct and connecting trains between Station A and Station B."""
    if not from_name or not to_name:
        return []

    # Auto-resolve IDs if missing or convert internal id to 7-digit Bilkom extId
    clean_from_id = extract_ext_id(from_id)
    if not clean_from_id:
        st_from = await search_stations(from_name)
        if st_from:
            clean_from_id = st_from[0].get('extId') or extract_ext_id(st_from[0].get('id'))
            from_name = st_from[0]['name']

    clean_to_id = extract_ext_id(to_id)
    if not clean_to_id:
        st_to = await search_stations(to_name)
        if st_to:
            clean_to_id = st_to[0].get('extId') or extract_ext_id(st_to[0].get('id'))
            to_name = st_to[0]['name']

    warsaw_now = get_warsaw_now()
    if query_date and len(query_date) == 12:
        data_str = query_date
        date_str = f"{query_date[:2]}.{query_date[2:4]}.{query_date[4:8]}"
    else:
        data_str = warsaw_now.strftime("%d%m%Y%H%M")
        date_str = warsaw_now.strftime("%d.%m.%Y")

    if query_time and ":" in query_time:
        time_str = query_time
    else:
        time_str = warsaw_now.strftime("%H:%M")

    params = urllib.parse.urlencode({
        'fromStation': from_name,
        'poczatkowa': clean_from_id or from_name,
        'toStation': to_name,
        'docelowa': clean_to_id or to_name,
        'data': data_str,
        'date': date_str,
        'time': time_str,
        'przyjazd': 'false',
        'directOnly': 'true'
    })

    url = f"https://bilkom.pl/podroz?{params}"
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }

    client = get_http_client()
    try:
        resp = await client.get(url, headers=headers, timeout=10.0)
        if resp.status_code != 200:
            return []
        raw_html = resp.text
    except Exception:
        return []

    # 1. First try parsing Bilkom's structured jsonPath (provides exact line badges S1-S40, RE, R1-R90)
    json_conns = parse_connections_from_json(raw_html, from_name, to_name)
    if json_conns:
        return json_conns

    # 2. Fallback to HTML regex parser
    trip_wrappers = re.findall(r'<div class="trip-wrapper".*?(?=<div class="trip-wrapper"|id="footer"|<footer|$)', raw_html, re.DOTALL)
    results = []

    for tw in trip_wrappers:
        # Check if trip contains actual train (filter out walking-only transfers)
        train_codes = re.findall(r'\$(SKW[0-9]+|KM\s*[0-9]+|IC\s*[0-9]+|TLK\s*[0-9]+|EIP\s*[0-9]+|PR\s*[0-9]+|WKD\s*[0-9]+)', tw)
        if not train_codes:
            carrier_matches = re.findall(r'<div class="hidden[^"]*">\s*(KM\s*[0-9]+|SKW\s*[0-9]+|SKM\s*[0-9]+|IC\s*[0-9]+|TLK\s*[0-9]+)\s*</div>', tw)
            if carrier_matches:
                train_codes = carrier_matches

        if not train_codes:
            m_c = re.search(r'<div class="hidden main-carrier">\s*([^<]+)\s*</div>', tw)
            if m_c and not any(bad in m_c.group(1).lower() for bad in ['null', 'walk', 'pieszo', 'brak']):
                train_codes = [m_c.group(1).strip()]

        if not train_codes:
            continue

        # Departure & Arrival times
        dep_m = re.search(r'title="Odjazd"[^>]*>\s*<i[^>]*></i>\s*([0-9]{1,2}:[0-9]{2})', tw)
        if not dep_m:
            dep_m = re.search(r'>\s*([0-9]{1,2}:[0-9]{2})\s*</div>\s*<div class="duration-hidden', tw)

        arr_m = re.search(r'title="Przyjazd"[^>]*>\s*<i[^>]*></i>\s*([0-9]{1,2}:[0-9]{2})', tw)
        if not arr_m:
            arr_m = re.search(r'<div class="date-time-arrival-hidden[^"]*">[^<]*([0-9]{1,2}:[0-9]{2})</div>', tw)

        dep_time = dep_m.group(1).strip() if dep_m else ""
        arr_time = arr_m.group(1).strip() if arr_m else ""
        if not dep_time or not arr_time:
            continue

        # Travel duration
        dur_m = re.search(r'<span class="duration">\s*([^<]+)\s*</span>', tw)
        dur = html.unescape(dur_m.group(1).strip()).replace("'", " min").replace("&#39;", " min") if dur_m else ""

        # Delay
        delay_m = re.search(r'title="Aktualne op[óo]nienie w minutach">\s*([^<]+)\s*</span>', tw)
        delay_raw = html.unescape(delay_m.group(1).strip()).replace("'", " min").replace("&#39;", " min") if delay_m else ""
        delay_minutes = 0
        if delay_raw:
            d_match = re.search(r'\+?(-?[0-9]+)', delay_raw)
            delay_minutes = int(d_match.group(1)) if d_match else 0
        is_late = delay_minutes > 0

        # Platforms and Tracks
        platforms = re.findall(r'data-peron=[\'"]([^\'"]+)[\'"]\s*>([^<]+)<', tw)
        dep_plat = platforms[0][0] if platforms else ""
        arr_plat = platforms[-1][0] if len(platforms) > 1 else ""

        # Unique train identifiers
        raw_carrier = " / ".join(list(dict.fromkeys(train_codes)))
        
        # Deduce operator and line
        op_code = "OTHER"
        if "SKW" in raw_carrier.upper() or "SKM" in raw_carrier.upper():
            op_code = "SKM"
        elif "KM" in raw_carrier.upper():
            op_code = "KM"
        elif any(k in raw_carrier.upper() for k in ["IC", "TLK", "EIP"]):
            op_code = "IC"

        if op_code not in ('SKM', 'KM'):
            continue

        num_m = re.search(r'([0-9]{3,6})', raw_carrier)
        train_num = num_m.group(1) if num_m else ""

        # Line determination
        line_code = fallback_deduce_line(op_code, to_name, train_num)

        # Estimated departure time
        est_dep_time = dep_time
        if dep_time and delay_minutes > 0:
            try:
                parts = dep_time.split(":")
                sh, sm = int(parts[0]), int(parts[1])
                tot = (sh * 60 + sm + delay_minutes) % 1440
                est_dep_time = f"{tot // 60:02d}:{tot % 60:02d}"
            except Exception:
                est_dep_time = dep_time

        results.append({
            'from_station': from_name,
            'to_station': to_name,
            'departure_time': dep_time,
            'estimated_departure_time': est_dep_time,
            'arrival_time': arr_time,
            'duration': dur,
            'carrier': raw_carrier,
            'operator': op_code,
            'train_number': train_num,
            'line': line_code,
            'delay_minutes': delay_minutes,
            'delay_text': f"+{delay_minutes} min" if delay_minutes > 0 else "o czasie",
            'is_late': is_late,
            'departure_platform': dep_plat,
            'arrival_platform': arr_plat,
            'transfers': max(0, len(list(dict.fromkeys(train_codes))) - 1),
            'stops': []
        })

    # Filter out transfer results from fallback if direct is requested
    direct_only_results = [r for r in results if r.get('transfers', 0) == 0]
    return direct_only_results if direct_only_results else results

async def fetch_train_stops(details_url: str) -> List[Dict[str, Any]]:
    """Fetches intermediate stops and scheduled times for a train from its Bilkom details page."""
    if not details_url:
        return []
    
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }
    
    try:
        client = get_http_client()
        resp = await client.get(details_url, headers=headers, timeout=5.0)
        if resp.status_code != 200:
            return []
        html_content = resp.text

        items = re.findall(r'<li[^>]*id="([0-9]+)"[^>]*>(.*?)</li>', html_content, re.DOTALL)
        stops = []
        for st_id, body in items:
            name_m = re.search(r'<h3>\s*([^<]+)\s*</h3>', body)
            if not name_m:
                continue
            name = name_m.group(1).strip()
            times = re.findall(r'>\s*([0-9]{1,2}:[0-9]{2})\s*<', body)
            time_str = " / ".join(times) if times else "--"
            plat_m = re.search(r'class="[^"]*track[^"]*"[^>]*>\s*([^<]+)\s*<', body)
            plat = plat_m.group(1).strip() if plat_m else ""

            # Delay if any
            delay_m = re.search(r'data-difference="([^"]*)"', body)
            delay_min = 0
            if delay_m:
                dm = re.search(r'\+?(-?[0-9]+)', delay_m.group(1))
                if dm:
                    delay_min = int(dm.group(1))

            # Coordinates lookup for station
            st_lat, st_lon = get_station_coords(name)

            stops.append({
                'station_id': st_id,
                'name': name,
                'time': time_str,
                'platform': plat,
                'delay_minutes': delay_min,
                'lat': st_lat,
                'lon': st_lon
            })
        return stops
    except Exception:
        return []
