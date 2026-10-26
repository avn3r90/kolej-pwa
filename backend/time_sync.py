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
High-accuracy Poland (Europe/Warsaw) Time and NTP Synchronization Module.
Ensures correct local time (CET / CEST) on any VPS/Docker host, eliminating UTC offset issues.
"""

import socket
import struct
import time
import datetime
from typing import Dict, Any, Optional

_LAST_NTP_SYNC = 0.0
_NTP_OFFSET_SECONDS = 0.0

def get_poland_tz_offset(dt_utc: datetime.datetime) -> datetime.timezone:
    """Computes exact Poland CET/CEST timezone offset without external tzdata dependencies."""
    year = dt_utc.year
    # Last Sunday of March at 02:00 UTC (start of CEST / UTC+2)
    last_mar_sun = max(
        datetime.datetime(year, 3, d, 2, 0, tzinfo=datetime.timezone.utc)
        for d in range(25, 32)
        if datetime.datetime(year, 3, d).weekday() == 6
    )
    # Last Sunday of October at 03:00 UTC (end of CEST / return to CET / UTC+1)
    last_oct_sun = max(
        datetime.datetime(year, 10, d, 3, 0, tzinfo=datetime.timezone.utc)
        for d in range(25, 32)
        if datetime.datetime(year, 10, d).weekday() == 6
    )
    if last_mar_sun <= dt_utc < last_oct_sun:
        return datetime.timezone(datetime.timedelta(hours=2), "CEST")
    else:
        return datetime.timezone(datetime.timedelta(hours=1), "CET")

def query_ntp_server(host: str = "tempus1.gum.gov.pl", timeout: float = 1.0) -> Optional[float]:
    """Queries an NTP server (default: Główny Urząd Miar w Warszawie). Returns Unix timestamp."""
    client = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    client.settimeout(timeout)
    data = b"\x1b" + 47 * b"\0"
    try:
        client.sendto(data, (host, 123))
        data, _ = client.recvfrom(1024)
        if data and len(data) >= 48:
            # Transmit timestamp (bytes 40..48)
            integ = struct.unpack("!I", data[40:44])[0]
            frac = struct.unpack("!I", data[44:48])[0]
            ntp_time = (integ - 2208988800) + (frac / 2**32)
            return ntp_time
    except Exception:
        pass
    finally:
        try:
            client.close()
        except Exception:
            pass
    return None

def sync_ntp_offset_if_needed() -> float:
    """Syncs NTP clock offset every 10 minutes with fallback to 0.0."""
    global _LAST_NTP_SYNC, _NTP_OFFSET_SECONDS
    now_mono = time.monotonic()
    if now_mono - _LAST_NTP_SYNC < 600.0 and _LAST_NTP_SYNC > 0:
        return _NTP_OFFSET_SECONDS

    ntp_ts = query_ntp_server("tempus1.gum.gov.pl", timeout=1.0)
    if ntp_ts is None:
        ntp_ts = query_ntp_server("pool.ntp.org", timeout=1.0)

    if ntp_ts is not None:
        sys_ts = time.time()
        _NTP_OFFSET_SECONDS = ntp_ts - sys_ts
        _LAST_NTP_SYNC = now_mono
    else:
        # Fallback to current system time if UDP is firewalled
        if _LAST_NTP_SYNC == 0:
            _NTP_OFFSET_SECONDS = 0.0
        _LAST_NTP_SYNC = now_mono

    return _NTP_OFFSET_SECONDS

def get_warsaw_now() -> datetime.datetime:
    """Returns the current accurate datetime in Poland local time (Europe/Warsaw)."""
    offset = sync_ntp_offset_if_needed()
    corrected_ts = time.time() + offset
    utc_dt = datetime.datetime.fromtimestamp(corrected_ts, datetime.timezone.utc)
    poland_tz = get_poland_tz_offset(utc_dt)
    return utc_dt.astimezone(poland_tz)

def get_time_payload() -> Dict[str, Any]:
    """Returns structured time info for the frontend /api/time endpoint."""
    poland_now = get_warsaw_now()
    offset = sync_ntp_offset_if_needed()
    return {
        "timestamp": poland_now.timestamp(),
        "time_str": poland_now.strftime("%H:%M"),
        "date_str": poland_now.strftime("%Y-%m-%d"),
        "full_iso": poland_now.isoformat(),
        "timezone": "Europe/Warsaw",
        "tz_name": poland_now.tzname(),
        "ntp_synced": abs(offset) > 0.0001,
        "offset_seconds": round(offset, 4)
    }
