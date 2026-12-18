package delays

import (
	"testing"

	"kolej-pwa/internal/bilkom"
)

func TestIsFallbackBoard(t *testing.T) {
	if isFallbackBoard(nil) {
		t.Fatalf("empty slice must not be treated as fallback board")
	}

	fallbackOnly := []bilkom.DepartureTrain{
		{Line: "S1", IsFallback: true},
		{Line: "R1", IsFallback: true},
	}
	if !isFallbackBoard(fallbackOnly) {
		t.Fatalf("expected synthetic fallback trains to be detected")
	}

	mixed := []bilkom.DepartureTrain{
		{Line: "S1", IsFallback: true},
		{Line: "R1", IsFallback: false},
	}
	if isFallbackBoard(mixed) {
		t.Fatalf("board with live train must not be treated as fallback")
	}
}
