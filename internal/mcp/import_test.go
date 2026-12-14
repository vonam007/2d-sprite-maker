package mcp

import (
	"encoding/json"
	"image"
	"image/color"
	"image/gif"
	"image/png"
	"os"
	"path/filepath"
	"testing"

	"github.com/vonam007/2d-sprite-maker/internal/store"
)

type importReply struct {
	ImportedFrames int `json:"importedFrames"`
	Artboard       struct {
		ID          string           `json:"id"`
		FrameCount  int              `json:"frameCount"`
		DurationsMs []int            `json:"durationsMs"`
		Layers      []map[string]any `json:"layers"`
	} `json:"artboard"`
}

func TestMultiFrameImport(t *testing.T) {
	dir := t.TempDir()
	st, err := store.NewProjectStore(dir, true)
	if err != nil {
		t.Fatal(err)
	}
	e := NewLocalExecutor(st, "")
	if r := e.Execute("project_manage", map[string]any{"action": "create", "name": "p"}); r.IsError {
		t.Fatal(r.Content[0].Text)
	}
	run := func(args map[string]any) importReply {
		t.Helper()
		r := e.Execute("import_image", args)
		if r.IsError {
			t.Fatal(r.Content[0].Text)
		}
		var out importReply
		if err := json.Unmarshal([]byte(r.Content[0].Text), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	write := func(name string, encode func(f *os.File) error) string {
		path := filepath.Join(dir, name)
		f, err := os.Create(path)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		if err := encode(f); err != nil {
			t.Fatal(err)
		}
		return path
	}

	// 3 used 4x4 cells plus one blank trailing cell
	sheet := image.NewNRGBA(image.Rect(0, 0, 16, 4))
	for i := 0; i < 3; i++ {
		sheet.Set(i*4+i, 0, color.NRGBA{255, 0, 0, 255})
	}
	sheetPath := write("s.png", func(f *os.File) error { return png.Encode(f, sheet) })

	args := map[string]any{"filePath": sheetPath, "frameWidth": 4, "frameHeight": 4, "removeBg": "none", "durationMs": 90}
	out := run(args)
	if out.ImportedFrames != 3 || out.Artboard.FrameCount != 3 || out.Artboard.DurationsMs[2] != 90 {
		t.Fatalf("sheet import: %+v", out)
	}

	// importing into frames past the end extends the artboard without stacking layers
	args["targetArtboardId"], args["frameIndex"] = out.Artboard.ID, 2
	out = run(args)
	if out.Artboard.FrameCount != 5 {
		t.Fatalf("expected 5 frames, got %d", out.Artboard.FrameCount)
	}
	// one undo reverts the whole import
	if r := e.Execute("history_manage", map[string]any{"artboardId": out.Artboard.ID, "action": "undo"}); r.IsError {
		t.Fatal(r.Content[0].Text)
	}
	if ab, err := st.ResolveArtboard(st.ListProjects()[0].ID, out.Artboard.ID); err != nil || len(ab.Frames) != 3 {
		t.Fatalf("one undo should restore 3 frames, got %d (%v)", len(ab.Frames), err)
	}
	empty := e.Execute("artboard_manage", map[string]any{"action": "create", "name": "e", "width": 4, "height": 4})
	var created importReply
	_ = json.Unmarshal([]byte(empty.Content[0].Text), &created)
	out = run(map[string]any{"filePath": sheetPath, "targetArtboardId": created.Artboard.ID, "removeBg": "none"})
	if len(out.Artboard.Layers) != 1 {
		t.Fatalf("empty layer should be reused, got %d layers", len(out.Artboard.Layers))
	}

	pal := color.Palette{color.Transparent, color.Black}
	anim := &gif.GIF{}
	for i := 0; i < 2; i++ {
		img := image.NewPaletted(image.Rect(0, 0, 4, 4), pal)
		img.SetColorIndex(i, 0, 1)
		anim.Image = append(anim.Image, img)
		anim.Delay = append(anim.Delay, 7)
		anim.Disposal = append(anim.Disposal, gif.DisposalBackground)
	}
	gifPath := write("a.gif", func(f *os.File) error { return gif.EncodeAll(f, anim) })
	out = run(map[string]any{"filePath": gifPath, "allFrames": true, "removeBg": "none"})
	if out.ImportedFrames != 2 || out.Artboard.DurationsMs[1] != 70 {
		t.Fatalf("gif import: %+v", out)
	}

	if r := e.Execute("import_image", map[string]any{"filePath": sheetPath, "frameWidth": 5, "frameHeight": 4}); !r.IsError {
		t.Fatal("expected an error for a sheet that does not divide evenly")
	}
}

func TestHostPath(t *testing.T) {
	cases := []struct{ in, goos, want string }{
		{"/mnt/c/Users/a/x.png", "windows", `C:\Users\a\x.png`},
		{`C:\x.png`, "windows", `C:\x.png`},
		{"//wsl.localhost/Ubuntu/x.png", "windows", "//wsl.localhost/Ubuntu/x.png"},
		{"/home/a/x.png", "linux", "/home/a/x.png"},
	}
	for _, c := range cases {
		if got, err := hostPath(c.in, c.goos); err != nil || got != c.want {
			t.Errorf("hostPath(%q, %s) = %q, %v", c.in, c.goos, got, err)
		}
	}
	if _, err := hostPath("/home/a/x.png", "windows"); err == nil {
		t.Error("expected a Linux path to be rejected on Windows")
	}
}
