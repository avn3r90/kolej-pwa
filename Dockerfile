# Kolej Live - Pasażerski asystent kolejowy PWA (KM / SKM Warszawa)
# Copyright (C) 2026 Kolej Live Contributors
# SPDX-License-Identifier: GPL-2.0-or-later

# 1. Multi-stage build ze źródeł (działa bezproblemowo na x86_64, ARM64 i ARMv7)
FROM golang:1.23-alpine AS builder

WORKDIR /build

COPY go.mod go.sum ./
RUN go mod download

COPY . .

# Kompilacja CGO_ENABLED=0 dla architektury hosta Docker
RUN CGO_ENABLED=0 go build -ldflags="-s -w" -o kolej-server .

# 2. Obraz produkcyjny (lekki Alpine Linux ~25MB)
FROM alpine:3.20

RUN apk add --no-cache ca-certificates tzdata curl

WORKDIR /app

COPY --from=builder /build/kolej-server ./kolej-server
COPY static/ ./static/
COPY data/ ./data/

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD curl -f http://127.0.0.1:8000/api/health > /dev/null 2>&1 || exit 1

ENTRYPOINT ["./kolej-server"]
