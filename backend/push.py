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

import json
import sqlite3
import hashlib
import base64
from pathlib import Path
from datetime import datetime
from typing import List, Dict, Any

from py_vapid import Vapid
from pywebpush import webpush, WebPushException
from cryptography.hazmat.primitives import serialization

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
VAPID_FILE = DATA_DIR / "vapid.json"
DB_FILE = DATA_DIR / "push.db"

# Ensure data dir exists
DATA_DIR.mkdir(parents=True, exist_ok=True)

# 1. VAPID Keys Management
def get_or_create_vapid_keys() -> tuple[str, str]:
    """Returns (public_b64, private_pem). Generates if not existing."""
    if VAPID_FILE.exists():
        try:
            with open(VAPID_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
                return data["public_b64"], data["private_pem"]
        except Exception as e:
            print(f"Error loading vapid.json, regenerating: {e}")

    vapid = Vapid()
    vapid.generate_keys()

    raw_pub = vapid.public_key.public_bytes(
        encoding=serialization.Encoding.X962,
        format=serialization.PublicFormat.UncompressedPoint
    )
    public_b64 = base64.urlsafe_b64encode(raw_pub).decode("utf-8").rstrip("=")
    private_pem = vapid.private_pem().decode("utf-8")

    with open(VAPID_FILE, "w", encoding="utf-8") as f:
        json.dump({"public_b64": public_b64, "private_pem": private_pem}, f, indent=2)

    return public_b64, private_pem

VAPID_PUBLIC_KEY, VAPID_PRIVATE_PEM = get_or_create_vapid_keys()

# 2. SQLite Database for Subscriptions
def init_db():
    with sqlite3.connect(DB_FILE) as conn:
        cursor = conn.cursor()
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS push_subscriptions (
                endpoint TEXT PRIMARY KEY,
                p256dh TEXT NOT NULL,
                auth TEXT NOT NULL,
                lines TEXT NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS sent_alerts (
                alert_hash TEXT PRIMARY KEY,
                sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        """)
        conn.commit()

init_db()

def save_subscription(subscription: dict, lines: List[str]) -> bool:
    endpoint = subscription.get("endpoint")
    keys = subscription.get("keys", {})
    p256dh = keys.get("p256dh")
    auth = keys.get("auth")

    if not endpoint or not p256dh or not auth:
        return False

    lines_json = json.dumps(list(set(lines)))

    with sqlite3.connect(DB_FILE) as conn:
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO push_subscriptions (endpoint, p256dh, auth, lines, updated_at)
            VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(endpoint) DO UPDATE SET
                p256dh=excluded.p256dh,
                auth=excluded.auth,
                lines=excluded.lines,
                updated_at=CURRENT_TIMESTAMP
        """, (endpoint, p256dh, auth, lines_json))
        conn.commit()
    return True

def remove_subscription(endpoint: str):
    with sqlite3.connect(DB_FILE) as conn:
        cursor = conn.cursor()
        cursor.execute("DELETE FROM push_subscriptions WHERE endpoint = ?", (endpoint,))
        conn.commit()

def get_subscriptions() -> List[Dict[str, Any]]:
    with sqlite3.connect(DB_FILE) as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT endpoint, p256dh, auth, lines FROM push_subscriptions")
        rows = cursor.fetchall()
        return [
            {
                "endpoint": r[0],
                "p256dh": r[1],
                "auth": r[2],
                "lines": json.loads(r[3])
            }
            for r in rows
        ]

def is_alert_sent(alert_hash: str) -> bool:
    with sqlite3.connect(DB_FILE) as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT 1 FROM sent_alerts WHERE alert_hash = ?", (alert_hash,))
        return cursor.fetchone() is not None

def mark_alert_sent(alert_hash: str):
    with sqlite3.connect(DB_FILE) as conn:
        cursor = conn.cursor()
        cursor.execute("INSERT OR IGNORE INTO sent_alerts (alert_hash) VALUES (?)", (alert_hash,))
        conn.commit()

# 3. Web Push Sending
def send_push_message(subscription: dict, payload: dict) -> bool:
    try:
        webpush(
            subscription_info={
                "endpoint": subscription["endpoint"],
                "keys": {
                    "p256dh": subscription["p256dh"],
                    "auth": subscription["auth"]
                }
            },
            data=json.dumps(payload),
            vapid_private_key=VAPID_PRIVATE_PEM,
            vapid_claims={"sub": "mailto:admin@kolej-live.local"}
        )
        return True
    except WebPushException as ex:
        # If client unregistered (404 or 410 Gone), remove it
        if ex.response is not None and ex.response.status_code in (404, 410):
            print(f"Removing inactive push subscription: {subscription['endpoint'][:40]}...")
            remove_subscription(subscription["endpoint"])
        else:
            print(f"Failed to send webpush: {ex}")
        return False
    except Exception as e:
        print(f"Unexpected push error: {e}")
        return False

def matches_lines(observed_lines: List[str], disruption_lines: List[str], title_text: str = "", desc_text: str = "") -> bool:
    """Checks if a disruption strictly affects any of the lines observed by user or selected in line search."""
    if not observed_lines:
        return False
    if "ALL" in observed_lines:
        return True

    text = f"{title_text} {desc_text}".upper()
    disruption_set = {l.strip().upper() for l in disruption_lines}

    import re
    for line in observed_lines:
        line_clean = line.strip().upper()
        # Direct line match in structured lines list, e.g. 'S1', 'R1', 'RE1', 'R80'
        if line_clean in disruption_set:
            return True
        # Direct word boundary in text, e.g. 'linia S1', 'linii S1', 'R80'
        if re.search(r'\b' + re.escape(line_clean) + r'\b', text):
            return True
        # If user observes an accelerated RE line (e.g. RE1), also match base line R1
        if line_clean.startswith('RE'):
            base_line = 'R' + line_clean[2:]
            if base_line in disruption_set or re.search(r'\b' + re.escape(base_line) + r'\b', text):
                return True
        # If line is base R line (e.g. R1), also match accelerated RE1 if mentioned
        elif line_clean.startswith('R') and line_clean != 'RL':
            re_line = 'RE' + line_clean[1:]
            if re_line in disruption_set or re.search(r'\b' + re.escape(re_line) + r'\b', text):
                return True

    return False

def check_and_send_disruptions(disruptions: List[Dict[str, Any]]) -> int:
    """Check list of disruptions and send pushes to matching subscribers. Returns count sent."""
    subs = get_subscriptions()
    if not subs:
        return 0

    sent_count = 0

    for d in disruptions:
        # Hash identifier for alert
        hash_str = f"{d.get('source')}:{d.get('title')}:{d.get('published')}"
        alert_hash = hashlib.sha256(hash_str.encode("utf-8")).hexdigest()

        if is_alert_sent(alert_hash):
            continue

        # Find matching subscribers
        d_lines = d.get("lines", [])
        title = d.get("title", "Utrudnienia w ruchu")
        desc = d.get("description", "")
        source = d.get("source", "Kolej")

        alert_payload = {
            "title": f"⚠️ {source}: {title}",
            "body": desc[:140] + ("..." if len(desc) > 140 else ""),
            "url": d.get("url", "/"),
            "tag": f"alert-{alert_hash[:8]}"
        }

        any_recipient = False
        for s in subs:
            if matches_lines(s["lines"], d_lines, title, desc):
                success = send_push_message(s, alert_payload)
                if success:
                    any_recipient = True
                    sent_count += 1

        if any_recipient or len(subs) > 0:
            mark_alert_sent(alert_hash)

    return sent_count
