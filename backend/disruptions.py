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
import asyncio
import unicodedata
import xml.etree.ElementTree as ET
from typing import List, Dict, Any, Optional
import httpx
from .http_client import get_http_client

RAIL_KEYWORDS = [
    'skm', 's1', 's2', 's3', 's4', 's40', 'kolej', 'kolei', 'km',
    'pociąg', 'pociag', 'średnic', 'srednic', 'honorowanie', 'wkd',
    'warszawa zachodnia', 'warszawa wschodnia', 'warszawa gdańska', 'warszawa centralna'
]

# All recognized passenger commuter lines across SKM & KM
ALL_LINE_IDS = [
    'S1', 'S2', 'S3', 'S4', 'S40',
    'R1', 'R2', 'R3', 'R6', 'R7', 'R8', 'R9', 'RL',
    'R21', 'R31', 'R60', 'R61', 'R62', 'R80', 'R81', 'R82', 'R90', 'R91',
    'RE1', 'RE2', 'RE3', 'RE6', 'RE7', 'RE8', 'RE9', 'RE21', 'RE31', 'RE61', 'RE80', 'RE90', 'RE91'
]

# Specific line corridors and sections in Mazowsze
SECTION_MAPPINGS = [
    (r'siedlce\s*[-–]\s*czeremcha', ['R21', 'RE21']),
    (r'kutno\s*[-–]\s*p[łl]ock|p[łl]ock\s*[-–]\s*sierpc', ['R31', 'RE31']),
    (r'nasielsk\s*[-–]\s*sierpc', ['R91', 'RE91', 'R80']),
    (r't[łl]uszcz\s*[-–]\s*ostro[łl][ęe]ka', ['R61', 'RE61']),
    (r'ostro[łl][ęe]ka\s*[-–]\s*chorzele', ['R62']),
    (r'radom\s*[-–]\s*d[ęe]blin', ['R81']),
    (r'radom\s*[-–]\s*drzewica', ['R82']),
    (r'warszawa\s*[-–]\s*skierniewice', ['R1', 'RE1']),
    (r'warszawa\s*[-–]\s*(siedlce|[łl]uk[oó]w)', ['R2', 'RE2']),
    (r'warszawa\s*[-–]\s*(kutno|[łl]owicz|sochaczew)', ['R3', 'RE3']),
    (r'warszawa\s*[-–]\s*d[ęe]blin', ['R7', 'RE7']),
    (r'warszawa\s*[-–]\s*(radom|skar[żz]ysko)', ['R8', 'RE8']),
    (r'warszawa\s*[-–]\s*(dzia[łl]dowo|modlin|ciechan[oó]w|m[łl]awa)', ['R9', 'RE9', 'R90', 'RE90']),
    (r'warszawa wile[ńn]ska\s*[-–]\s*(ma[łl]kinia|t[łl]uszcz|czy[żz]ew)', ['R6', 'RE6', 'R60']),
    (r'[śs]rednicow(ej|a)\s+podmiejsk|warszawa powi[śs]le|warszawa [śs]r[oó]dmie[śs]cie|warszawa ochota|warszawa stadion', ['S1', 'S2', 'R1', 'R2', 'R3', 'R7', 'RE1', 'RE2', 'RE3', 'RE7']),
]

def detect_affected_lines(title: str, desc: str, raw_lines: Optional[List[str]] = None) -> List[str]:
    """Accurately extracts railway line IDs affected by the announcement."""
    full_text = f"{title} {desc}".lower()
    detected = set()

    # 1. Regex match explicit line tokens with word boundaries
    for lid in ALL_LINE_IDS:
        if re.search(r'\b' + re.escape(lid.lower()) + r'\b', full_text):
            detected.add(lid)
            # Link accelerated RE line with corresponding R line
            if lid.startswith('RE'):
                detected.add('R' + lid[2:])
            elif lid.startswith('R') and lid != 'RL':
                detected.add('RE' + lid[1:])

    # 2. Section / corridor match
    for pattern, mapped_lines in SECTION_MAPPINGS:
        if re.search(pattern, full_text):
            for ml in mapped_lines:
                detected.add(ml)

    if detected:
        return sorted(list(detected))
    return raw_lines or []

async def fetch_wtp_disruptions(client: Optional[httpx.AsyncClient] = None) -> List[Dict[str, Any]]:
    """Fetch and filter WTP disruptions for SKM and railway incidents."""
    url = "https://www.wtp.waw.pl/feed/?post_type=impediment"
    headers = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}
    
    results = []
    try:
        c = client or get_http_client()
        resp = await c.get(url, headers=headers, timeout=6.0)
        if resp.status_code != 200:
            return []
        content = resp.text
        root = ET.fromstring(content)
        
        for item in root.findall('.//item'):
            title = item.find('title').text or ""
            link = item.find('link').text or ""
            desc = item.find('description').text if item.find('description') is not None else ""
            pubDate = item.find('pubDate').text if item.find('pubDate') is not None else ""
            
            # Clean html tags in desc
            clean_desc = re.sub(r'<[^>]+>', ' ', desc)
            clean_desc = re.sub(r'\s+', ' ', clean_desc).strip()
            
            # Check relevance
            combined_text = (title + " " + clean_desc).lower()
            is_rail = any(re.search(r'\b' + re.escape(kw) + r'\b', combined_text) for kw in RAIL_KEYWORDS)
            
            if is_rail:
                # Detect lines accurately
                fallback = ['KM'] if ('koleje mazowieckie' in combined_text or ' km' in combined_text) else ['SKM']
                lines_found = detect_affected_lines(title, clean_desc, raw_lines=fallback)

                results.append({
                    'source': 'WTP (SKM)',
                    'title': title,
                    'description': clean_desc,
                    'url': link,
                    'published': pubDate,
                    'lines': lines_found,
                    'severity': 'alert' if 'utrudnien' in combined_text or 'awaria' in combined_text else 'info'
                })
    except Exception as e:
        print(f"Error fetching WTP disruptions: {e}")
        
    return results

async def fetch_km_disruptions(client: Optional[httpx.AsyncClient] = None) -> List[Dict[str, Any]]:
    """Fetch active disruption announcements from Koleje Mazowieckie concurrently."""
    headers = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'}
    results = []
    
    lines_to_check = [
        ('/pl/utrudnienia/warszawski-wezel-kolejowy', 'Warszawski Węzeł Kolejowy'),
        ('/pl/utrudnienia/warszawa-skierniewice', 'R1: Warszawa - Skierniewice'),
        ('/pl/utrudnienia/warszawa-lukow-siedlce-czeremcha', 'R2: Warszawa - Siedlce/Łuków'),
        ('/pl/utrudnienia/warszawa-kutno-plock', 'R3: Warszawa - Kutno/Płock'),
        ('/pl/utrudnienia/warszawa-dzialdowo', 'R9: Warszawa - Działdowo/Modlin'),
        ('/pl/utrudnienia/warszawa-deblin', 'R7: Warszawa - Dęblin'),
        ('/pl/utrudnienia/warszawa-skarzysko-kamienna', 'R8: Warszawa - Skarżysko-Kamienna/Radom'),
        ('/pl/utrudnienia/pociagi-lotniskowe', 'RL: Pociągi lotniskowe'),
    ]

    c = client or get_http_client()

    async def fetch_single_km(path: str, line_name: str) -> List[Dict[str, Any]]:
        sub_items = []
        url = f"https://www.mazowieckie.com.pl{path}"
        try:
            resp = await c.get(url, headers=headers, timeout=5.0)
            if resp.status_code == 200:
                html = resp.text
                main_m = re.search(r'<main[^>]*>(.*?)</main>', html, re.DOTALL)
                if main_m:
                    clean = re.sub(r'<[^>]+>', ' ', main_m.group(1))
                    clean = re.sub(r'\s+', ' ', clean).strip()
                    if len(clean) > len(line_name) + 30:
                        date_m = re.search(r'([0-9]{4}-[0-9]{2}-[0-9]{2}\s+[0-9]{2}:[0-9]{2})', clean)
                        pub_date = date_m.group(1) if date_m else ""
                        fallback_line = [line_name.split(':')[0].strip()] if ':' in line_name else []
                        lines_found = detect_affected_lines(f"{line_name} – utrudnienia w ruchu", clean, raw_lines=fallback_line)

                        sub_items.append({
                            'source': 'Koleje Mazowieckie',
                            'title': f"{line_name} – utrudnienia w ruchu",
                            'description': clean[:350] + ("..." if len(clean) > 350 else ""),
                            'url': url,
                            'published': pub_date,
                            'lines': lines_found if lines_found else ['KM'],
                            'severity': 'alert'
                        })
        except Exception:
            pass
        return sub_items

    try:
        tasks = [fetch_single_km(path, name) for path, name in lines_to_check]
        gathered = await asyncio.gather(*tasks, return_exceptions=True)
        for item_list in gathered:
            if isinstance(item_list, list):
                results.extend(item_list)
    except Exception as e:
        print(f"Error fetching KM disruptions: {e}")
        
    return results

async def fetch_skm_website_disruptions(client: Optional[httpx.AsyncClient] = None) -> List[Dict[str, Any]]:
    """Fetch official schedule changes and impediment notices directly from SKM portal."""
    sitemap_url = "https://www.skm.warszawa.pl/schedule-changes-sitemap.xml"
    headers = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}
    results = []
    try:
        c = client or get_http_client()
        resp = await c.get(sitemap_url, headers=headers, timeout=5.0)
        if resp.status_code != 200:
            return []
        # Match each url entry with its loc and lastmod
        url_entries = re.findall(r'<url>(.*?)</url>', resp.text, re.DOTALL)
        parsed_items = []
        for entry in url_entries:
            loc_m = re.search(r'<loc>(https://www\.skm\.warszawa\.pl/zmiany-w-kursowaniu/[^<]+)</loc>', entry)
            lastmod_m = re.search(r'<lastmod>(.*?)</lastmod>', entry)
            if loc_m:
                link = loc_m.group(1)
                if '/en/' in link:
                    continue
                lastmod = lastmod_m.group(1) if lastmod_m else ""
                parsed_items.append((link, lastmod))
        
        # Sort by lastmod descending (newest announcements first)
        parsed_items.sort(key=lambda x: x[1], reverse=True)
        
        # Keep only fresh announcements (exclude obsolete 2025 or older archive posts)
        for link, pub_date in parsed_items:
            if len(results) >= 4:
                break
            if not pub_date or not pub_date.startswith('2026-10'):
                continue
            try:
                art_resp = await client.get(link, headers=headers)
                if art_resp.status_code == 200:
                    h1_m = re.search(r'<h1[^>]*>(.*?)</h1>', art_resp.text, re.DOTALL)
                    title = re.sub(r'<[^>]+>', ' ', h1_m.group(1)).strip() if h1_m else "Zmiana w kursowaniu SKM"
                    
                    # Extra safeguard: skip if title refers to old year
                    if "2025" in title or "2024" in title:
                        continue
                    
                    p_matches = re.findall(r'<p[^>]*>(.*?)</p>', art_resp.text, re.DOTALL)
                    clean_paras = []
                    for p in p_matches:
                        txt = re.sub(r'<[^>]+>', ' ', p).strip()
                        if len(txt) > 35 and not any(skip in txt.lower() for skip in ['o nas', 'wszelkie prawa', 'strefa pasażera']):
                            clean_paras.append(txt)
                    
                    summary = " ".join(clean_paras[:2])
                    if len(summary) > 350:
                        summary = summary[:350] + "..."
                    
                    combined = (title + " " + summary).upper()
                    lines = [l for l in ['S1', 'S2', 'S3', 'S4', 'S40'] if l in combined]
                    if not lines:
                        lines = ['SKM']
                        
                    results.append({
                        'source': 'SKM Warszawa',
                        'title': title,
                        'description': summary or "Szczegóły dotyczące zmian w kursowaniu na stronie SKM.",
                        'url': link,
                        'published': pub_date[:10] if pub_date else "",
                        'lines': lines,
                        'severity': 'info'
                    })
            except Exception:
                continue
    except Exception as e:
        print(f"Error fetching SKM disruptions: {e}")
        
    return results


RESOLVED_PATTERNS = [
    r'\bzakończon[aoey]\b',
    r'\bodwołan[aoey]\b',
    r'\bprzywrócono ruch\b',
    r'\bruch (?:pociągów )?przywrócony\b',
    r'\bwznowiono ruch\b',
    r'\bruch wznowiony\b',
    r'\bprzywrócono normalną organizację\b',
    r'\bzakończenie utrudnień\b',
    r'\bodwołanie utrudnień\b',
    r'\butrudnienia zostały zakończone\b',
    r'\bsytuacja powróciła do normy\b',
    r'\bruch odbywa się płynnie\b',
    r'\bkoniec utrudnień\b',
]

def is_disruption_resolved_or_outdated(item: Dict[str, Any], now_ts: float) -> bool:
    """Checks if a disruption announcement is finished/resolved or obsolete."""
    title = item.get('title', '')
    desc = item.get('description', '')
    combined = f"{title} {desc}".lower()

    # 1. Explicit resolution keywords (e.g. WTP "ZAKOŃCZONO: ...")
    for pattern in RESOLVED_PATTERNS:
        if re.search(pattern, combined, re.IGNORECASE):
            return True

    # 2. General schedule / PR news articles (e.g. from SKM website sitemap) that are not active breakdowns
    title_lower = title.lower()
    if any(p in title_lower for p in ['korekta rozkładu', 'nowy rozkład', 'więcej połączeń', 'zmiana rozkładu jazdy']):
        return True

    # 3. Maximum age check: operational emergency disruptions expire after 12 hours
    pub = item.get('published', '')
    ts = parse_disruption_time(pub)
    if ts:
        hours_ago = (now_ts - ts) / 3600
        if hours_ago > 12:
            return True
        from datetime import datetime
        item_dt = datetime.fromtimestamp(ts)
        now_dt = datetime.fromtimestamp(now_ts)
        # Discard alerts from yesterday older than 6 hours
        if item_dt.date() != now_dt.date() and hours_ago > 6:
            return True

    return False

def parse_disruption_time(pub_str: str) -> float:
    """Parses various date/time formats from WTP, KM, and SKM into UNIX timestamp."""
    if not pub_str:
        return 0.0
    try:
        from email.utils import parsedate_to_datetime
        dt = parsedate_to_datetime(pub_str)
        return dt.timestamp()
    except Exception:
        pass

    for fmt in ('%Y-%m-%d %H:%M', '%Y-%m-%d', '%Y-%m-%dT%H:%M:%S', '%Y-%m-%d %H:%M:%S'):
        try:
            from datetime import datetime, timezone
            dt = datetime.strptime(pub_str[:19], fmt)
            return dt.replace(tzinfo=timezone.utc).timestamp()
        except Exception:
            continue
    return 0.0

def deduplicate_disruptions(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Deduplicates alerts covering the exact same event or identical messages."""
    unique: List[Dict[str, Any]] = []
    for it in items:
        dup_found = False
        for ex in unique:
            # 1. Exact or near identical title
            norm_it_title = re.sub(r'[\s\-_–—:,.]+', ' ', it.get('title', '').lower()).strip()
            norm_ex_title = re.sub(r'[\s\-_–—:,.]+', ' ', ex.get('title', '').lower()).strip()
            
            # 2. Check description similarity
            desc_it = re.sub(r'[\s\-_–—:,.]+', ' ', it.get('description', '').lower()).strip()
            desc_ex = re.sub(r'[\s\-_–—:,.]+', ' ', ex.get('description', '').lower()).strip()

            # Same lines affected
            same_lines = bool(set(it.get('lines', [])) & set(ex.get('lines', [])))
            # Time difference < 5 hours
            time_diff = abs(it.get('published_ts', 0) - ex.get('published_ts', 0))

            is_dup = False
            if norm_it_title == norm_ex_title and norm_it_title:
                is_dup = True
            elif desc_it and desc_ex and (desc_it in desc_ex or desc_ex in desc_it or desc_it[:80] == desc_ex[:80]):
                is_dup = True
            elif same_lines and time_diff < 18000:
                shared_kw = set(norm_it_title.split()) & set(norm_ex_title.split())
                meaningful_kw = [w for w in shared_kw if len(w) > 4 and w not in ['ruchu', 'pociągów', 'kursowaniu', 'linii', 'utrudnienia', 'komunikacji']]
                if len(meaningful_kw) >= 2:
                    is_dup = True

            if is_dup:
                dup_found = True
                # Merge sources cleanly if from different agencies
                src_it = it.get('source', '')
                src_ex = ex.get('source', '')
                if src_it and src_it not in src_ex:
                    ex['source'] = f"{src_ex} • {src_it}"
                # Merge lines
                merged_lines = sorted(list(set(ex.get('lines', []) + it.get('lines', []))))
                ex['lines'] = merged_lines
                # Take the longer / more informative description
                if len(it.get('description', '')) > len(ex.get('description', '')):
                    ex['description'] = it['description']
                break

        if not dup_found:
            unique.append(it)

    return unique


# Delay patterns for extracting delay text and numbers from disruption announcements
DELAY_PATTERNS = [
    r'(?:doznawac|ulec|ulegaja)\s+opoznie\w*\s*(?:do\s+|okolo\s+|ok\.?\s*)*(\d+(?:\s*[-–]\s*\d+)?)\s*(?:minut|min\b)',
    r'(?:opozni(?:en|enia|em|u|ach|onym?))\s*(?:pociagow\s+|skladow\s+)?(?:moga\s+(?:wyniesc|wynosic|sieh?gac|przekroczyc)\s+)?(?:rzedu\s+|do\s+|okolo\s+|ok\.?\s*)*(\d+(?:\s*[-–]\s*\d+)?)\s*(?:minut|min\b|m\b)',
    r'z\s+opoznieniem\s*(?:okolo\s+|ok\.?\s*)*(\d+(?:\s*[-–]\s*\d+)?)\s*(?:minut|min\b)',
    r'opoznienia\s+wtorne\s*(?:do\s+|okolo\s+|ok\.?\s*)*(\d+(?:\s*[-–]\s*\d+)?)\s*(?:minut|min\b)',
    r'\+\s*(\d+)\s*(?:minut|min\b)',
    r'opoznion\w*\s*(?:o\s+)?(?:okolo\s+|ok\.?\s*)?(\d+(?:\s*[-–]\s*\d+)?)\s*(?:minut|min\b)'
]

def normalize_to_ascii(text: str) -> str:
    """Strips Polish diacritics for robust keyword matching."""
    if not text:
        return ''
    text = text.replace('ł', 'l').replace('Ł', 'L')
    return unicodedata.normalize('NFKD', text).encode('ASCII', 'ignore').decode('utf-8').lower()

def extract_delay_info(title: str, desc: str) -> Dict[str, Any]:
    """
    Extracts delay estimation or reported delay amount from announcement title and text.
    Returns:
        dict with has_delay (bool), delay_text (str or None), delay_minutes (int or None), category (str)
    """
    full_text = f'{title} {desc}'.lower()
    norm_text = normalize_to_ascii(full_text)

    for pat in DELAY_PATTERNS:
        m = re.search(pat, norm_text, re.IGNORECASE)
        if m:
            val = m.group(1).strip()
            val = re.sub(r'\s*[-–]\s*', '-', val)
            full_match = m.group(0).lower()
            if 'do' in full_match:
                formatted_text = f'do {val} min'
            elif 'okolo' in full_match or 'ok.' in full_match or 'ok ' in full_match:
                formatted_text = f'ok. {val} min'
            elif 'wtorne' in full_match:
                formatted_text = f'wtórne do {val} min'
            else:
                formatted_text = f'+{val} min' if not val.startswith('+') else f'{val} min'

            delay_num = None
            try:
                nums = [int(n) for n in re.findall(r'\d+', val)]
                if nums:
                    delay_num = max(nums)
            except Exception:
                pass

            return {
                'has_delay': True,
                'delay_text': formatted_text,
                'delay_minutes': delay_num,
                'category': 'delay'
            }

    if any(k in norm_text for k in ['opoznien', 'opoznion']):
        if 'bez opoznien' in norm_text or 'bez opoznienia' in norm_text:
            return {'has_delay': False, 'delay_text': None, 'delay_minutes': None, 'category': 'notice'}
        
        delay_txt = 'znaczne opóźnienia' if 'znaczn' in norm_text else 'możliwe opóźnienia'
        return {
            'has_delay': True,
            'delay_text': delay_txt,
            'delay_minutes': 15,
            'category': 'delay'
        }

    return {
        'has_delay': False,
        'delay_text': None,
        'delay_minutes': None,
        'category': 'notice'
    }

def extract_delayed_lines(disruptions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Extracts individual railway lines affected by delays with their specific delay amount,
    reason, and source notice.
    """
    line_map: Dict[str, Dict[str, Any]] = {}

    for d in disruptions:
        if not d.get('has_delay'):
            continue

        lines = d.get('lines', [])
        delay_text = d.get('delay_text') or 'opóźnienie'
        delay_min = d.get('delay_minutes') or 0
        title = d.get('title', '')
        desc = d.get('description', '')
        source = d.get('source', '')
        time_ago = d.get('time_ago', '')
        url = d.get('url', '')
        pub_formatted = d.get('published_formatted', '')

        for l in lines:
            if l in ['KM', 'SKM', 'ALL']:
                continue
            if l not in line_map:
                op = 'SKM' if l.startswith('S') else ('KM' if l.startswith('R') or l == 'RL' else 'OTHER')
                line_map[l] = {
                    'line': l,
                    'operator': op,
                    'delay_text': delay_text,
                    'delay_minutes': delay_min,
                    'trains_count': 0,
                    'trains': [],
                    'title': title,
                    'description': desc,
                    'source': source,
                    'time_ago': time_ago,
                    'url': url,
                    'published_formatted': pub_formatted
                }
            else:
                if delay_min > (line_map[l].get('delay_minutes') or 0):
                    line_map[l]['delay_minutes'] = delay_min
                    line_map[l]['delay_text'] = delay_text

            if d.get('train_number') or d.get('direction'):
                t_num = d.get('train_number', '')
                t_sch = d.get('scheduled_time', '')
                t_dest = d.get('direction', '')
                t_key = f"{t_num}_{t_sch}_{t_dest}"
                existing_keys = {f"{t.get('train_number','')}_{t.get('scheduled_time','')}_{t.get('direction','')}" for t in line_map[l]['trains']}
                if t_key not in existing_keys:
                    line_map[l]['trains'].append({
                        'train_number': t_num,
                        'carrier': d.get('carrier') or line_map[l]['operator'],
                        'direction': t_dest,
                        'scheduled_time': t_sch,
                        'estimated_time': d.get('estimated_time') or t_sch,
                        'delay_minutes': delay_min,
                        'delay_text': delay_text,
                        'station_name': d.get('station_name', ''),
                        'platform': d.get('platform', '')
                    })
                    line_map[l]['trains_count'] = len(line_map[l]['trains'])

    has_specific_skm = any(l.startswith('S') for l in line_map)
    has_specific_km = any(l.startswith('R') for l in line_map)

    for d in disruptions:
        if not d.get('has_delay'):
            continue
        lines = d.get('lines', [])
        delay_text = d.get('delay_text') or 'opóźnienie'
        delay_min = d.get('delay_minutes') or 0
        title = d.get('title', '')
        desc = d.get('description', '')
        source = d.get('source', '')
        time_ago = d.get('time_ago', '')
        url = d.get('url', '')
        pub_formatted = d.get('published_formatted', '')

        if 'SKM' in lines and not has_specific_skm and 'SKM' not in line_map:
            line_map['SKM'] = {
                'line': 'SKM (wszystkie linie)',
                'operator': 'SKM',
                'delay_text': delay_text,
                'delay_minutes': delay_min,
                'title': title,
                'description': desc,
                'source': source,
                'time_ago': time_ago,
                'url': url,
                'published_formatted': pub_formatted
            }
        if 'KM' in lines and not has_specific_km and 'KM' not in line_map:
            line_map['KM'] = {
                'line': 'KM (wszystkie linie)',
                'operator': 'KM',
                'delay_text': delay_text,
                'delay_minutes': delay_min,
                'title': title,
                'description': desc,
                'source': source,
                'time_ago': time_ago,
                'url': url,
                'published_formatted': pub_formatted
            }

    def sort_key(item):
        lid = item['line']
        if lid.startswith('S'):
            num = re.findall(r'\d+', lid)
            return (0, int(num[0]) if num else 99, lid)
        elif lid.startswith('R'):
            num = re.findall(r'\d+', lid)
            return (1, int(num[0]) if num else 99, lid)
        return (2, 0, lid)

    return sorted(list(line_map.values()), key=sort_key)

async def get_all_disruptions() -> List[Dict[str, Any]]:
    """Aggregate disruptions from WTP (SKM), KM, and official SKM portal.
    Filters out any alerts older than 48 hours and sorts descending (newest first).
    Deduplicates overlapping alerts and computes unified timestamps and time-ago strings.
    """
    import time
    from datetime import datetime

    c = get_http_client()
    wtp_task = fetch_wtp_disruptions(c)
    km_task = fetch_km_disruptions(c)
    skm_task = fetch_skm_website_disruptions(c)
    gathered = await asyncio.gather(wtp_task, km_task, skm_task, return_exceptions=True)
    wtp_items = gathered[0] if isinstance(gathered[0], list) else []
    km_items = gathered[1] if isinstance(gathered[1], list) else []
    skm_items = gathered[2] if isinstance(gathered[2], list) else []

    now_ts = time.time()
    now_dt = datetime.fromtimestamp(now_ts)

    filtered_items = []
    for item in km_items + wtp_items + skm_items:
        if is_disruption_resolved_or_outdated(item, now_ts):
            continue

        pub = item.get('published', '')
        ts = parse_disruption_time(pub)
        if not ts:
            ts = now_ts
        
        hours_ago = (now_ts - ts) / 3600
        # Discard alerts older than 12 hours
        if hours_ago > 12:
            continue

        item_dt = datetime.fromtimestamp(ts)
        is_yesterday = (now_dt.date() - item_dt.date()).days == 1 or (hours_ago >= 18 and now_dt.day != item_dt.day)

        mins_ago = max(0, int((now_ts - ts) / 60))
        if mins_ago < 2:
            time_ago = "przed chwilą"
        elif mins_ago < 60:
            time_ago = f"{mins_ago} min temu"
        elif hours_ago < 24 and now_dt.day == item_dt.day:
            h = int(hours_ago)
            time_ago = f"{h} godz. temu"
        elif is_yesterday:
            time_ago = f"Wczoraj, {item_dt.strftime('%H:%M')}"
        else:
            time_ago = f"{item_dt.strftime('%d.%m, %H:%M')}"

        if now_dt.date() == item_dt.date():
            pub_formatted = f"Dzisiaj, godz. {item_dt.strftime('%H:%M')}"
        elif is_yesterday:
            pub_formatted = f"Wczoraj, godz. {item_dt.strftime('%H:%M')}"
        else:
            pub_formatted = f"{item_dt.strftime('%d.%m.%Y, godz. %H:%M')}"

        item['published_ts'] = ts
        item['is_yesterday'] = is_yesterday
        item['day_label'] = 'Wczoraj' if is_yesterday else 'Dzisiaj'
        item['time_ago'] = time_ago
        item['published_formatted'] = pub_formatted
        filtered_items.append(item)

    # Sort descending: newest first
    filtered_items.sort(key=lambda x: x.get('published_ts', 0), reverse=True)

    # Deduplicate alerts
    deduped = deduplicate_disruptions(filtered_items)
    for d in deduped:
        d['lines'] = detect_affected_lines(d.get('title', ''), d.get('description', ''), d.get('lines', []))
        delay_info = extract_delay_info(d.get('title', ''), d.get('description', ''))
        d['has_delay'] = delay_info['has_delay']
        d['delay_text'] = delay_info['delay_text']
        d['delay_minutes'] = delay_info['delay_minutes']
        d['category'] = delay_info['category']
    return deduped
