# Kolej Live - Pasażerski asystent kolejowy PWA (KM / SKM Warszawa)
# Copyright (C) 2026 Kolej Live Contributors
# SPDX-License-Identifier: GPL-2.0-or-later

FROM python:3.12-alpine

WORKDIR /app

# Install dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application files
COPY backend/ ./backend/
COPY static/ ./static/

EXPOSE 8000

CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000"]
