# Kolej Live - Pasażerski asystent kolejowy PWA (KM / SKM Warszawa)
# Copyright (C) 2026 Kolej Live Contributors
# SPDX-License-Identifier: GPL-2.0-or-later

# Gotowy obraz produkcyjny bazujący na prekompilowanych binariach (Zero kompilacji, budowa w <1s!)
FROM alpine:latest

RUN apk add --no-cache ca-certificates tzdata curl

WORKDIR /app

# Użycie gotowej binarki w zależności od architektury maszyny docelowej
COPY kolej-server-linux-* ./
RUN arch="$(uname -m)" && \
    if [ "$arch" = "x86_64" ] || [ "$arch" = "amd64" ]; then \
        cp kolej-server-linux-amd64 kolej-server; \
    elif [ "$arch" = "aarch64" ] || [ "$arch" = "arm64" ]; then \
        cp kolej-server-linux-arm64 kolej-server; \
    elif [ "$arch" = "armv7l" ] || [ "$arch" = "armv7" ] || [ "$arch" = "arm" ]; then \
        cp kolej-server-linux-armv7 kolej-server; \
    else \
        echo "Nieobsługiwana architektura: $arch" && exit 1; \
    fi && \
    chmod +x kolej-server && \
    rm -f kolej-server-linux-*

COPY static/ ./static/
COPY data/ ./data/

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD curl -f http://127.0.0.1:8000/api/health > /dev/null 2>&1 || exit 1

ENTRYPOINT ["./kolej-server"]
