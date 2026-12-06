package lines

import (
	"path/filepath"
	"testing"
)

func TestOverlayPromotionAndVersioning(t *testing.T) {
	tmpDB := filepath.Join(t.TempDir(), "test_overlay.db")
	if err := InitOverlayDB(tmpDB); err != nil {
		t.Fatalf("InitOverlayDB failed: %v", err)
	}
	t.Cleanup(CloseOverlayDB)

	vInitial := GetCatalogVersion()
	if vInitial.Version == "" || vInitial.ETag == "" {
		t.Fatalf("expected non-empty version and ETag, got %+v", vInitial)
	}

	// First 2 observations should NOT promote yet (threshold = 3)
	for i := 1; i <= 2; i++ {
		promoted, occ := RecordObservedDirection("S1", "SKM", "Nowa Stacja Testowa", "Warszawa Zachodnia", []string{"Warszawa Zachodnia", "Nowa Stacja Testowa"}, "D+7")
		if promoted {
			t.Fatalf("did not expect promotion at occurrence %d", occ)
		}
		if occ != i {
			t.Fatalf("expected occ=%d, got %d", i, occ)
		}
	}

	vBefore := GetCatalogVersion()
	if vBefore.Version != vInitial.Version {
		t.Fatalf("version should not change before promotion")
	}

	// 3rd observation promotes the direction and updates catalog version
	promoted, occ := RecordObservedDirection("S1", "SKM", "Nowa Stacja Testowa", "Warszawa Zachodnia", nil, "D+7")
	if !promoted || occ != 3 {
		t.Fatalf("expected promotion at occ=3, got promoted=%v occ=%d", promoted, occ)
	}

	vAfter := GetCatalogVersion()
	if vAfter.Version == vInitial.Version {
		t.Fatalf("expected catalog version to change after promotion")
	}
	if vAfter.OverlayDirectionsCount != 1 {
		t.Fatalf("expected 1 overlay direction, got %d", vAfter.OverlayDirectionsCount)
	}

	if !HasKnownDirection("S1", "Nowa Stacja Testowa") {
		t.Fatalf("expected promoted direction to be known on S1")
	}

	// Completely new line synthesis
	for i := 0; i < PromotionThreshold; i++ {
		RecordObservedDirection("S99", "SKM", "Lotnisko Modlin", "Warszawa Gdańska", []string{"Warszawa Gdańska", "Lotnisko Modlin"}, "D+3")
	}
	s99, ok := GetLineByID("S99")
	if !ok {
		t.Fatalf("expected synthesized line S99 to be returned by GetLineByID")
	}
	if s99.Operator != "SKM" || len(s99.Directions) != 1 || s99.Directions[0].Direction != "Lotnisko Modlin" {
		t.Fatalf("unexpected synthesized line S99: %+v", s99)
	}
}
