package store

import (
	"testing"

	"github.com/vonam007/2d-sprite-maker/internal/pixel"
)

func TestStoreSeedPersistenceAndHistory(t *testing.T) {
	dir := t.TempDir()
	st, err := NewProjectStore(dir, true)
	if err != nil {
		t.Fatalf("NewProjectStore failed: %v", err)
	}

	projects := st.ListProjects()
	if len(projects) != 1 {
		t.Fatalf("expected 1 starter project, got %d", len(projects))
	}
	pid := projects[0].ID

	artboards := st.ListArtboards(pid)
	if len(artboards) != 4 {
		t.Fatalf("expected 4 starter artboards, got %d", len(artboards))
	}

	scene, err := st.ResolveArtboard(pid, "Meadow Scene")
	if err != nil {
		t.Fatalf("ResolveArtboard Meadow Scene failed: %v", err)
	}
	if len(scene.Instances) != 5 {
		t.Fatalf("expected 5 composite instances in Meadow Scene, got %d", len(scene.Instances))
	}

	comp, err := st.GetCompositeBuffer(pid, scene.ID, 0, pixel.CompositeOptions{})
	if err != nil {
		t.Fatalf("GetCompositeBuffer failed: %v", err)
	}
	if comp.Width != 128 || comp.Height != 80 || comp.BoundingBox() == nil {
		t.Fatalf("unexpected composite buffer bounds: %+v", comp.BoundingBox())
	}

	slime, err := st.ResolveArtboard(pid, "Slime")
	if err != nil {
		t.Fatalf("ResolveArtboard Slime failed: %v", err)
	}
	res, err := st.DrawBatch(pid, slime.ID, 0, false, "", "", true, nil, []pixel.DrawOpMap{
		{"op": "rect", "x": 0, "y": 0, "w": 4, "h": 4, "color": "#ff0044", "fill": true},
	})
	if err != nil {
		t.Fatalf("DrawBatch failed: %v", err)
	}
	if res.ChangedPixels == 0 {
		t.Fatalf("expected DrawBatch to modify pixels")
	}

	canUndo, canRedo := st.GetHistoryState(slime.ID)
	if !canUndo || canRedo {
		t.Fatalf("unexpected history state before undo: canUndo=%v canRedo=%v", canUndo, canRedo)
	}

	undone, err := st.Undo(pid, slime.ID)
	if err != nil {
		t.Fatalf("Undo failed: %v", err)
	}
	bufAfterUndo := pixel.NewPixelBufferFromEncoded(undone.Width, undone.Height, undone.Frames[0].Layers[0].Pixels)
	if c := bufAfterUndo.GetPixel(0, 0); c[3] != 0 {
		t.Fatalf("expected pixel (0,0) cleared after undo, got %v", c)
	}

	redone, err := st.Redo(pid, slime.ID)
	if err != nil {
		t.Fatalf("Redo failed: %v", err)
	}
	bufAfterRedo := pixel.NewPixelBufferFromEncoded(redone.Width, redone.Height, redone.Frames[0].Layers[0].Pixels)
	if c := bufAfterRedo.GetPixel(0, 0); c[0] != 0xff || c[3] != 0xff {
		t.Fatalf("expected pixel (0,0) redone to #ff0044, got %v", c)
	}

	// Reopen store from same disk directory and verify persistence.
	stReloaded, err := NewProjectStore(dir, false)
	if err != nil {
		t.Fatalf("reloading NewProjectStore failed: %v", err)
	}
	reloadedSlime, err := stReloaded.ResolveArtboard(pid, "Slime")
	if err != nil {
		t.Fatalf("reloaded Slime missing: %v", err)
	}
	bufDisk := pixel.NewPixelBufferFromEncoded(reloadedSlime.Width, reloadedSlime.Height, reloadedSlime.Frames[0].Layers[0].Pixels)
	if c := bufDisk.GetPixel(0, 0); c[0] != 0xff || c[3] != 0xff {
		t.Fatalf("expected disk reload to preserve pixel (0,0), got %v", c)
	}

	// Switch workspace directory cleanly.
	dir2 := t.TempDir()
	if err := st.SwitchDataDir(dir2, false); err != nil {
		t.Fatalf("SwitchDataDir failed: %v", err)
	}
	if len(st.ListProjects()) != 0 {
		t.Fatalf("expected empty project list after switching to fresh dir without seeding")
	}
}
