package server

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/vonam007/2d-sprite-maker/internal/pixel"
	"github.com/vonam007/2d-sprite-maker/internal/store"
)

func apiReq(t *testing.T, ts *httptest.Server, method, path string, body any) (int, []byte) {
	t.Helper()
	var r io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal body failed: %v", err)
		}
		r = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, ts.URL+path, r)
	if err != nil {
		t.Fatalf("NewRequest failed: %v", err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("%s %s failed: %v", method, path, err)
	}
	defer resp.Body.Close()
	out, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, out
}

func TestHttpRoutesWebSocketAndEmbeddedUI(t *testing.T) {
	dir := t.TempDir()
	st, err := store.NewProjectStore(dir, true)
	if err != nil {
		t.Fatalf("NewProjectStore failed: %v", err)
	}
	srv := NewServer(st, "2.0.0", "127.0.0.1", 0, "desktop", "/tmp/spriteforge")
	defer srv.Close()

	ts := httptest.NewServer(srv.Handler())
	defer ts.Close()
	u, _ := url.Parse(ts.URL)
	_, portStr, _ := strings.Cut(u.Host, ":")
	port, _ := strconv.Atoi(portStr)
	srv.SetPort(port)

	// 1. Health & Runtime
	code, body := apiReq(t, ts, "GET", "/api/health", nil)
	if code != 200 || !strings.Contains(string(body), `"ok":true`) {
		t.Fatalf("unexpected health response (%d): %s", code, body)
	}

	code, body = apiReq(t, ts, "GET", "/api/runtime", nil)
	if code != 200 || !strings.Contains(string(body), `"--mcp"`) {
		t.Fatalf("unexpected runtime response (%d): %s", code, body)
	}

	// 2. Embedded SPA root
	code, body = apiReq(t, ts, "GET", "/", nil)
	if code != 200 || !strings.Contains(string(body), "SpriteForge") {
		t.Fatalf("expected embedded index.html (%d), got len=%d", code, len(body))
	}

	// 3. Connect WebSocket BEFORE mutating so we observe live event push
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws"
	wsConn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("WebSocket dial failed: %v", err)
	}
	defer wsConn.Close()
	_ = wsConn.SetReadDeadline(time.Now().Add(3 * time.Second))
	_, helloMsg, err := wsConn.ReadMessage()
	if err != nil || !strings.Contains(string(helloMsg), `"connected"`) {
		t.Fatalf("expected connected hello on WS, got err=%v msg=%s", err, helloMsg)
	}

	// 4. Create project & artboard + draw-batch
	code, body = apiReq(t, ts, "POST", "/api/projects", map[string]any{
		"name":          "Web API Game",
		"presetPalette": "sweetie16",
	})
	if code != 201 {
		t.Fatalf("create project failed (%d): %s", code, body)
	}
	var projWrap struct {
		Project pixel.Project `json:"project"`
	}
	_ = json.Unmarshal(body, &projWrap)
	pid := projWrap.Project.ID

	// WS should receive project:updated
	_, evMsg, err := wsConn.ReadMessage()
	if err != nil || !strings.Contains(string(evMsg), `"project:updated"`) {
		t.Fatalf("expected project:updated WS broadcast, got err=%v msg=%s", err, evMsg)
	}

	code, body = apiReq(t, ts, "POST", "/api/projects/"+pid+"/artboards", map[string]any{
		"name":   "Spark",
		"kind":   "sprite",
		"width":  16,
		"height": 16,
	})
	if code != 201 {
		t.Fatalf("create artboard failed (%d): %s", code, body)
	}
	var abWrap struct {
		Artboard pixel.Artboard `json:"artboard"`
	}
	_ = json.Unmarshal(body, &abWrap)
	aid := abWrap.Artboard.ID

	code, body = apiReq(t, ts, "POST", "/api/projects/"+pid+"/artboards/"+aid+"/draw-batch", map[string]any{
		"frameIndex": "new",
		"ops": []any{
			map[string]any{"op": "rect", "x": 2, "y": 2, "w": 6, "h": 6, "color": "#ffcd75", "fill": true},
		},
	})
	if code != 200 || !strings.Contains(string(body), `"frameIndex":1`) {
		t.Fatalf("draw-batch frameIndex=new failed (%d): %s", code, body)
	}

	// 5. Image import preview & commit
	img := image.NewNRGBA(image.Rect(0, 0, 8, 8))
	for y := 0; y < 8; y++ {
		for x := 0; x < 8; x++ {
			img.SetNRGBA(x, y, color.NRGBA{56, 183, 100, 255})
		}
	}
	var pngBuf bytes.Buffer
	_ = png.Encode(&pngBuf, img)
	code, body = apiReq(t, ts, "POST", "/api/projects/"+pid+"/import-image/preview", map[string]any{
		"base64":   base64.StdEncoding.EncodeToString(pngBuf.Bytes()),
		"removeBg": "none",
	})
	if code != 200 || !strings.Contains(string(body), `"pixels"`) {
		t.Fatalf("import-image preview failed (%d): %s", code, body)
	}
	var prevOut struct {
		Width  int    `json:"width"`
		Height int    `json:"height"`
		Pixels string `json:"pixels"`
	}
	_ = json.Unmarshal(body, &prevOut)

	code, body = apiReq(t, ts, "POST", "/api/projects/"+pid+"/import-image/commit", map[string]any{
		"width":        prevOut.Width,
		"height":       prevOut.Height,
		"pixels":       prevOut.Pixels,
		"artboardName": "Imported Leaf",
	})
	if code != 201 {
		t.Fatalf("import-image commit failed (%d): %s", code, body)
	}

	// 6. Export endpoints (png, gif, spritesheet, spritesheet-json)
	for _, fmtName := range []string{"png", "gif", "spritesheet", "spritesheet-json"} {
		code, body = apiReq(t, ts, "GET", "/api/projects/"+pid+"/artboards/"+aid+"/export?format="+fmtName+"&scale=2", nil)
		if code != 200 || len(body) == 0 {
			t.Fatalf("export %s failed (%d)", fmtName, code)
		}
	}

	// 7. MCP endpoints (/api/mcp/exec and /mcp)
	code, body = apiReq(t, ts, "POST", "/api/mcp/exec", map[string]any{
		"name": "project_manage",
		"args": map[string]any{"action": "list"},
	})
	if code != 200 || !strings.Contains(string(body), "Web API Game") {
		t.Fatalf("/api/mcp/exec failed (%d): %s", code, body)
	}

	code, body = apiReq(t, ts, "POST", "/mcp", map[string]any{
		"jsonrpc": "2.0",
		"id":      1,
		"method":  "tools/list",
	})
	if code != 200 || !strings.Contains(string(body), "paint_ascii") {
		t.Fatalf("/mcp tools/list failed (%d): %s", code, body)
	}
}
