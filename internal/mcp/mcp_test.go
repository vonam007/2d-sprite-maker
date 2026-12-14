package mcp

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/vonam007/2d-sprite-maker/internal/store"
)

func TestMcpToolsAndJsonRpc(t *testing.T) {
	dir := t.TempDir()
	st, err := store.NewProjectStore(dir, true)
	if err != nil {
		t.Fatalf("NewProjectStore failed: %v", err)
	}
	exec := NewLocalExecutor(st, "http://127.0.0.1:12345")
	srv := NewServer(exec, "2.0.0")

	// 1. tools/list returns all 13 tools
	listRespBytes, has := srv.HandleMessage([]byte(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
	if !has {
		t.Fatalf("expected response for tools/list")
	}
	var listResp struct {
		Result struct {
			Tools []ToolDefinition `json:"tools"`
		} `json:"result"`
	}
	if err := json.Unmarshal(listRespBytes, &listResp); err != nil {
		t.Fatalf("unmarshal tools/list failed: %v", err)
	}
	if len(listResp.Result.Tools) != 13 {
		t.Fatalf("expected 13 MCP tools, got %d", len(listResp.Result.Tools))
	}

	// 2. resources/read + prompts/get
	resRead, has := srv.HandleMessage([]byte(`{"jsonrpc":"2.0","id":2,"method":"resources/read","params":{"uri":"sprite-maker://guide"}}`))
	if !has || !strings.Contains(string(resRead), "paint_ascii") {
		t.Fatalf("unexpected resources/read output: %s", resRead)
	}
	prmGet, has := srv.HandleMessage([]byte(`{"jsonrpc":"2.0","id":3,"method":"prompts/get","params":{"name":"pixel_art_workflow","arguments":{"subject":"Knight"}}}`))
	if !has || !strings.Contains(string(prmGet), "Knight") {
		t.Fatalf("unexpected prompts/get output: %s", prmGet)
	}

	// 3. project_manage create + artboard_manage create + paint_ascii + batch_frames_draw
	resProj := exec.Execute("project_manage", map[string]any{
		"action":        "create",
		"name":          "Hero Pack",
		"presetPalette": "pico8",
	})
	if resProj.IsError {
		t.Fatalf("project_manage create failed: %s", resProj.Content[0].Text)
	}
	var projOut struct {
		Project struct {
			ID string `json:"id"`
		} `json:"project"`
	}
	_ = json.Unmarshal([]byte(resProj.Content[0].Text), &projOut)
	pid := projOut.Project.ID

	resAb := exec.Execute("artboard_manage", map[string]any{
		"action":     "create",
		"projectId":  pid,
		"name":       "Bot",
		"kind":       "sprite",
		"width":      12,
		"height":     12,
	})
	if resAb.IsError {
		t.Fatalf("artboard_manage create failed: %s", resAb.Content[0].Text)
	}

	resPaint := exec.Execute("paint_ascii", map[string]any{
		"projectId":        pid,
		"artboardId":       "Bot",
		"mirrorX":          true,
		"rle":              true,
		"autoOutlineColor": "#1d2b53",
		"autoShade":        "top-left",
		"legend":           map[string]any{"b": "#29adff", "e": "#fff1e8"},
		"rows": []any{
			"6.",
			"3.3b",
			"2.bebb",
			"2.4b",
			"2.4b",
			"3.3b",
		},
		"returnPreview": "ascii",
	})
	if resPaint.IsError || !strings.Contains(resPaint.Content[0].Text, `"ascii"`) {
		t.Fatalf("paint_ascii failed: %+v", resPaint)
	}

	resFrames := exec.Execute("batch_frames_draw", map[string]any{
		"projectId":  pid,
		"artboardId": "Bot",
		"frames": []any{
			map[string]any{
				"cloneFrom":  0,
				"durationMs": 140,
				"ops":        []any{map[string]any{"op": "shift", "dx": 0, "dy": -1}},
			},
		},
		"returnPreview": "image",
	})
	if resFrames.IsError || len(resFrames.Content) != 2 || resFrames.Content[1].MimeType != "image/png" {
		t.Fatalf("batch_frames_draw expected image preview, got: %+v", resFrames)
	}

	// 4. Composite scene + inspect_artboard + export_artboard
	resScene := exec.Execute("artboard_manage", map[string]any{
		"action":    "create",
		"projectId": pid,
		"name":      "Arena",
		"kind":      "composite",
		"width":     48,
		"height":    32,
	})
	if resScene.IsError {
		t.Fatalf("create scene failed: %s", resScene.Content[0].Text)
	}
	resPlace := exec.Execute("composite_manage", map[string]any{
		"action":           "place",
		"projectId":        pid,
		"artboardId":       "Arena",
		"sourceArtboardId": "Bot",
		"x":                4,
		"y":                4,
		"scale":            2,
		"frameMode":        "animate",
	})
	if resPlace.IsError {
		t.Fatalf("composite_manage place failed: %s", resPlace.Content[0].Text)
	}

	resInspect := exec.Execute("inspect_artboard", map[string]any{
		"projectId":  pid,
		"artboardId": "Arena",
		"mode":       "image",
		"showGrid":   true,
	})
	if resInspect.IsError || len(resInspect.Content) != 2 {
		t.Fatalf("inspect_artboard image failed: %+v", resInspect)
	}

	for _, format := range []string{"png", "gif", "spritesheet"} {
		exp := exec.Execute("export_artboard", map[string]any{
			"projectId":  pid,
			"artboardId": "Bot",
			"format":     format,
			"scale":      2,
		})
		if exp.IsError {
			t.Fatalf("export_artboard %s failed: %s", format, exp.Content[0].Text)
		}
		var out struct {
			FilePath string `json:"filePath"`
		}
		_ = json.Unmarshal([]byte(exp.Content[0].Text), &out)
		if _, err := os.Stat(out.FilePath); err != nil {
			t.Fatalf("exported %s file missing at %s: %v", format, out.FilePath, err)
		}
	}

	// 5. import_image from temp PNG file with checkerboard/solid BG removal
	tmpImgPath := filepath.Join(t.TempDir(), "sample.png")
	img := image.NewNRGBA(image.Rect(0, 0, 16, 16))
	for y := 0; y < 16; y++ {
		for x := 0; x < 16; x++ {
			if x >= 4 && x < 12 && y >= 4 && y < 12 {
				img.SetNRGBA(x, y, color.NRGBA{255, 0, 77, 255})
			} else {
				img.SetNRGBA(x, y, color.NRGBA{255, 255, 255, 255})
			}
		}
	}
	var pngBuf bytes.Buffer
	_ = png.Encode(&pngBuf, img)
	_ = os.WriteFile(tmpImgPath, pngBuf.Bytes(), 0o644)

	imp := exec.Execute("import_image", map[string]any{
		"projectId": pid,
		"filePath":  tmpImgPath,
		"removeBg":  "auto",
	})
	if imp.IsError || !strings.Contains(imp.Content[0].Text, `"bgRemovedPixels"`) {
		t.Fatalf("import_image failed: %+v", imp)
	}

	// 6. history_manage undo & redo
	if r := exec.Execute("history_manage", map[string]any{"action": "undo", "projectId": pid, "artboardId": "Bot"}); r.IsError {
		t.Fatalf("history undo failed: %s", r.Content[0].Text)
	}
	if r := exec.Execute("history_manage", map[string]any{"action": "redo", "projectId": pid, "artboardId": "Bot"}); r.IsError {
		t.Fatalf("history redo failed: %s", r.Content[0].Text)
	}
}

func TestHybridStdioExecutorLiveAndOfflineFallback(t *testing.T) {
	dir := t.TempDir()
	stLive, err := store.NewProjectStore(dir, true)
	if err != nil {
		t.Fatalf("NewProjectStore failed: %v", err)
	}
	liveExec := NewLocalExecutor(stLive, "")

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/mcp/exec" {
			http.NotFound(w, r)
			return
		}
		var body struct {
			Name string         `json:"name"`
			Args map[string]any `json:"args"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		res := liveExec.Execute(body.Name, body.Args)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(res)
	}))

	u, _ := url.Parse(ts.URL)
	_, portStr, _ := strings.Cut(u.Host, ":")
	port, _ := strconv.Atoi(portStr)
	_ = store.WriteRuntimeInfo(store.RuntimeInfo{
		PID:       os.Getpid(),
		Port:      port,
		Host:      "127.0.0.1",
		URL:       ts.URL,
		DataDir:   dir,
		StartedAt: time.Now().UnixMilli(),
	})

	hybrid := NewHybridStdioExecutor(dir)
	liveRes := hybrid.Execute("project_manage", map[string]any{"action": "create", "name": "LiveViaBridge"})
	if liveRes.IsError {
		t.Fatalf("live bridge failed: %s", liveRes.Content[0].Text)
	}
	if len(stLive.ListProjects()) != 2 {
		t.Fatalf("expected live server store to immediately see new project via bridge")
	}

	// Shut down server -> HybridStdioExecutor should seamlessly fall back to disk
	ts.Close()
	offlineRes := hybrid.Execute("project_manage", map[string]any{"action": "list"})
	if offlineRes.IsError || !strings.Contains(offlineRes.Content[0].Text, "LiveViaBridge") {
		t.Fatalf("offline disk fallback failed: %+v", offlineRes)
	}

	// Verify ServeStdio round-trip
	var out bytes.Buffer
	srv := NewServer(hybrid, "2.0.0")
	in := strings.NewReader("{\"jsonrpc\":\"2.0\",\"id\":10,\"method\":\"initialize\"}\n{\"jsonrpc\":\"2.0\",\"id\":11,\"method\":\"tools/call\",\"params\":{\"name\":\"project_manage\",\"arguments\":{\"action\":\"list\"}}}\n")
	if err := srv.ServeStdio(in, &out); err != nil {
		t.Fatalf("ServeStdio error: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 2 || !strings.Contains(lines[0], ProtocolVersion) || !strings.Contains(lines[1], "LiveViaBridge") {
		t.Fatalf("unexpected ServeStdio output: %s", out.String())
	}
}
