package telemetry

import (
	"net/http/httptest"
	"testing"
)

func TestTelemetryBasics(t *testing.T) {
	// 1. Password checking
	if !CheckPassword("kolej2026") {
		t.Errorf("expected default password 'kolej2026' to pass")
	}
	if CheckPassword("wrongpassword") {
		t.Errorf("expected wrong password to fail")
	}

	// 2. Token generation & validation
	tok := GenerateSessionToken()
	if !ValidateSessionToken(tok) {
		t.Errorf("expected generated token to validate successfully")
	}
	if ValidateSessionToken("invalid-token") {
		t.Errorf("expected invalid token to fail validation")
	}

	// 3. Mask IP
	if m := MaskIP("89.64.22.145"); m != "89.64.22.xxx" {
		t.Errorf("expected '89.64.22.xxx', got %q", m)
	}

	// 4. Device detection
	if d := DetectDevice("Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X)"); d != "Smartfon" {
		t.Errorf("expected 'Smartfon', got %q", d)
	}
	if d := DetectDevice("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"); d != "Komputer" {
		t.Errorf("expected 'Komputer', got %q", d)
	}

	// 5. Record visit & event
	req := httptest.NewRequest("GET", "http://localhost:8000/", nil)
	req.RemoteAddr = "127.0.0.1:54321"
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")

	RecordVisit(req, false)
	RecordEvent(req, "stacja", "Warszawa Zachodnia", "peron 2")
	RecordEvent(req, "trasa", "Pruszków ➔ Warszawa Śródmieście", "1 przesiadka")

	stats, err := GetStats()
	if err != nil {
		t.Fatalf("GetStats failed: %v", err)
	}
	if stats == nil {
		t.Fatalf("expected non-nil stats")
	}
}
