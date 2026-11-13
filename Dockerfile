# Kolej Live - Pasażerski asystent kolejowy PWA (KM / SKM Warszawa)
# Copyright (C) 2026 Kolej Live Contributors
# SPDX-License-Identifier: GPL-2.0-or-later

FROM alpine:3.20

RUN apk add --no-cache ca-certificates tzdata curl

WORKDIR /app

# Użycie gotowej, wstępnie skompilowanej binarki ARM (ZERO kompilacji na Raspberry Pi!)
COPY kolej-server-linux-* ./
RUN if [ "$(uname -m)" = "aarch64" ] || [ "$(uname -m)" = "arm64" ]; then \
        cp kolej-server-linux-arm64 kolej-server; \
    else \
        cp kolej-server-linux-armv7 kolej-server; \
    fi && \
    chmod +x kolej-server && \
    rm -f kolej-server-linux-*

COPY static/ ./static/
COPY data/ ./data/

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD curl -f http://127.0.0.1:8000/api/health > /dev/null 2>&1 || exit 1

ENTRYPOINT ["./kolej-server"]
