package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHealth(t *testing.T) {
	r := setupRouter()
	req, _ := http.NewRequest("GET", "/api/health", nil)
	rr := httptest.NewRecorder()
	r.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}

	var data map[string]interface{}
	if err := json.Unmarshal(rr.Body.Bytes(), &data); err != nil {
		t.Fatalf("failed to decode json: %v", err)
	}

	if data["status"] != "healthy" {
		t.Errorf("expected status 'healthy', got '%v'", data["status"])
	}
	if data["app"] != "Kolej Live" {
		t.Errorf("expected app 'Kolej Live', got '%v'", data["app"])
	}
	if data["version"] != "v0.99.4" {
		t.Errorf("expected version 'v0.99.4', got '%v'", data["version"])
	}
}

func TestStationRestrictions(t *testing.T) {
	r := setupRouter()

	// 1. Test Kraków should be excluded (outside KM & SKM)
	req1, _ := http.NewRequest("GET", "/api/stations?q=Kraków", nil)
	rr1 := httptest.NewRecorder()
	r.ServeHTTP(rr1, req1)

	if rr1.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr1.Code)
	}
	var krakowStations []map[string]interface{}
	_ = json.Unmarshal(rr1.Body.Bytes(), &krakowStations)
	if len(krakowStations) != 0 {
		t.Errorf("expected 0 stations for Kraków outside KM/SKM, got %d", len(krakowStations))
	}

	// 2. Test 'młyn' should return Warszawa Młynów and NOT Kraków Młynówka
	req2, _ := http.NewRequest("GET", "/api/stations?q=młyn", nil)
	rr2 := httptest.NewRecorder()
	r.ServeHTTP(rr2, req2)

	if rr2.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr2.Code)
	}
	var mlynStations []map[string]interface{}
	_ = json.Unmarshal(rr2.Body.Bytes(), &mlynStations)

	foundMlynow := false
	for _, s := range mlynStations {
		name, _ := s["name"].(string)
		if strings.Contains(name, "Młynów") {
			foundMlynow = true
		}
		if strings.Contains(name, "Kraków") {
			t.Errorf("unexpected station outside KM/SKM in results: %s", name)
		}
	}
	if !foundMlynow {
		t.Errorf("expected 'Warszawa Młynów' in search results for 'młyn'")
	}
}

func TestTimeNtpEndpoint(t *testing.T) {
	r := setupRouter()
	req, _ := http.NewRequest("GET", "/api/time", nil)
	rr := httptest.NewRecorder()
	r.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}

	var data map[string]interface{}
	if err := json.Unmarshal(rr.Body.Bytes(), &data); err != nil {
		t.Fatalf("failed to decode json: %v", err)
	}

	if data["timezone"] != "Europe/Warsaw" {
		t.Errorf("expected timezone Europe/Warsaw, got %v", data["timezone"])
	}
	if data["time_str"] == "" {
		t.Errorf("expected non-empty time_str")
	}
}

func TestDisruptionsEndpoint(t *testing.T) {
	r := setupRouter()
	req, _ := http.NewRequest("GET", "/api/disruptions", nil)
	rr := httptest.NewRecorder()
	r.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}

	var list []map[string]interface{}
	if err := json.Unmarshal(rr.Body.Bytes(), &list); err != nil {
		t.Fatalf("failed to decode disruptions json array: %v", err)
	}
}

func TestDelaysEndpoint(t *testing.T) {
	r := setupRouter()
	req, _ := http.NewRequest("GET", "/api/delays", nil)
	rr := httptest.NewRecorder()
	r.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}

	var data map[string]interface{}
	if err := json.Unmarshal(rr.Body.Bytes(), &data); err != nil {
		t.Fatalf("failed to decode json: %v", err)
	}
	if _, ok := data["delayed_trains"]; !ok {
		t.Errorf("expected 'delayed_trains' key in delays summary")
	}
	if _, ok := data["stations"]; !ok {
		t.Errorf("expected 'stations' key in delays summary")
	}
}

func TestPushEndpoints(t *testing.T) {
	r := setupRouter()

	req1, _ := http.NewRequest("GET", "/api/push/vapid-public-key", nil)
	rr1 := httptest.NewRecorder()
	r.ServeHTTP(rr1, req1)
	if rr1.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr1.Code)
	}
	var vapid map[string]string
	_ = json.Unmarshal(rr1.Body.Bytes(), &vapid)
	if vapid["publicKey"] == "" {
		t.Errorf("expected non-empty vapid publicKey")
	}

	req2, _ := http.NewRequest("GET", "/api/push/lines", nil)
	rr2 := httptest.NewRecorder()
	r.ServeHTTP(rr2, req2)
	if rr2.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr2.Code)
	}
	var lines []string
	_ = json.Unmarshal(rr2.Body.Bytes(), &lines)
	if len(lines) == 0 {
		t.Errorf("expected lines list in push/lines")
	}
}

func TestDeparturesValidation(t *testing.T) {
	r := setupRouter()
	req, _ := http.NewRequest("GET", "/api/departures", nil)
	rr := httptest.NewRecorder()
	r.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf("expected status 400 when missing station id/name, got %d", rr.Code)
	}
}

func TestStaticRoutes(t *testing.T) {
	r := setupRouter()

	routes := []string{"/", "/manifest.json", "/sw.js"}
	for _, route := range routes {
		req, _ := http.NewRequest("GET", route, nil)
		rr := httptest.NewRecorder()
		r.ServeHTTP(rr, req)
		if rr.Code != http.StatusOK {
			t.Errorf("expected 200 for route %s, got %d", route, rr.Code)
		}
	}
}
