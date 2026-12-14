package server

import (
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/vonam007/2d-sprite-maker/internal/launcher"
	"github.com/vonam007/2d-sprite-maker/internal/mcp"
	"github.com/vonam007/2d-sprite-maker/internal/pixel"
	"github.com/vonam007/2d-sprite-maker/internal/store"
	"github.com/vonam007/2d-sprite-maker/internal/webui"
)

const maxRequestBodyBytes = 50 * 1024 * 1024

type Server struct {
	Store          *store.ProjectStore
	McpExecutor    *mcp.LocalExecutor
	McpServer      *mcp.Server
	Hub            *WSHub
	Version        string
	Host           string
	Port           int
	Mode           string
	ExecutablePath string

	mu      sync.RWMutex
	handler http.Handler
}

func NewServer(st *store.ProjectStore, version, host string, port int, mode, exePath string) *Server {
	if version == "" {
		version = "2.0.0"
	}
	if host == "" {
		host = "127.0.0.1"
	}
	if mode == "" {
		mode = "desktop"
	}
	if exePath == "" {
		if p, err := os.Executable(); err == nil {
			exePath = p
		} else {
			exePath = "spriteforge"
		}
	}
	s := &Server{
		Store:          st,
		Version:        version,
		Host:           host,
		Port:           port,
		Mode:           mode,
		ExecutablePath: exePath,
	}
	s.Hub = NewWSHub(st)
	s.McpExecutor = mcp.NewLocalExecutor(st, s.BaseURL())
	s.McpServer = mcp.NewServer(s.McpExecutor, version)
	s.handler = s.buildHandler()
	return s
}

func (s *Server) BaseURL() string {
	s.mu.RLock()
	host, port := s.Host, s.Port
	s.mu.RUnlock()
	if host == "0.0.0.0" || host == "::" || host == "" {
		host = "127.0.0.1"
	}
	if port <= 0 {
		return ""
	}
	return fmt.Sprintf("http://%s:%d", host, port)
}

func (s *Server) SetPort(port int) {
	s.mu.Lock()
	s.Port = port
	s.mu.Unlock()
	if s.McpExecutor != nil {
		s.McpExecutor.BaseURL = s.BaseURL()
	}
}

func (s *Server) Handler() http.Handler {
	return s.handler
}

func (s *Server) Close() {
	if s.Hub != nil {
		s.Hub.Close()
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeErr(w http.ResponseWriter, status int, err error) {
	msg := "request failed"
	if err != nil {
		msg = err.Error()
	}
	writeJSON(w, status, map[string]any{"error": msg})
}

func errStatus(err error) int {
	if err == nil {
		return http.StatusOK
	}
	msg := strings.ToLower(err.Error())
	if strings.Contains(msg, "not found") {
		return http.StatusNotFound
	}
	return http.StatusBadRequest
}

func decodeJSON(r *http.Request, out any) error {
	defer r.Body.Close()
	lim := io.LimitReader(r.Body, maxRequestBodyBytes)
	dec := json.NewDecoder(lim)
	err := dec.Decode(out)
	if err == io.EOF {
		return nil
	}
	return err
}

func parseFrameIdx(raw string) (int, error) {
	n, err := strconv.Atoi(raw)
	if err != nil {
		return 0, fmt.Errorf("invalid frameIndex: %s", raw)
	}
	return n, nil
}

func (s *Server) buildHandler() http.Handler {
	mux := http.NewServeMux()

	// Health & Runtime
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":      true,
			"version": s.Version,
			"dataDir": s.Store.DataDir(),
		})
	})

	mux.HandleFunc("GET /api/runtime", func(w http.ResponseWriter, r *http.Request) {
		s.mu.RLock()
		port, mode, exe, ver := s.Port, s.Mode, s.ExecutablePath, s.Version
		s.mu.RUnlock()
		dataDir := s.Store.DataDir()
		writeJSON(w, http.StatusOK, map[string]any{
			"dataDir":        dataDir,
			"port":           port,
			"baseUrl":        s.BaseURL(),
			"mode":           mode,
			"executablePath": exe,
			"platform":       runtime.GOOS,
			"arch":           runtime.GOARCH,
			"version":        ver,
			"mcpConfig": map[string]any{
				"mcpServers": map[string]any{
					"sprite-maker": map[string]any{
						"command": exe,
						"args":    []string{"--mcp", "--data-dir", dataDir},
					},
				},
			},
		})
	})

	mux.HandleFunc("POST /api/workspace/open", func(w http.ResponseWriter, r *http.Request) {
		if err := launcher.OpenFolderInOS(s.Store.DataDir()); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})

	mux.HandleFunc("POST /api/workspace/choose", func(w http.ResponseWriter, r *http.Request) {
		oldDir := s.Store.DataDir()
		picked, err := launcher.PickFolderDialog(oldDir)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if picked == "" || picked == oldDir {
			writeJSON(w, http.StatusOK, map[string]any{"dataDir": oldDir, "changed": false})
			return
		}
		store.RemoveRuntimeInfo(oldDir, os.Getpid())
		if err := s.Store.SwitchDataDir(picked, true); err != nil {
			writeErr(w, http.StatusInternalServerError, err)
			return
		}
		_ = store.SaveSettings(store.AppSettings{WorkspaceDir: picked})
		s.mu.RLock()
		host, port := s.Host, s.Port
		s.mu.RUnlock()
		if port > 0 {
			_ = store.WriteRuntimeInfo(store.RuntimeInfo{
				PID:       os.Getpid(),
				Port:      port,
				Host:      host,
				URL:       s.BaseURL(),
				DataDir:   picked,
				StartedAt: time.Now().UnixMilli(),
			})
		}
		writeJSON(w, http.StatusOK, map[string]any{"dataDir": picked, "changed": true})
	})

	// Projects & Palettes
	mux.HandleFunc("GET /api/projects", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"projects": s.Store.ListProjects()})
	})

	mux.HandleFunc("POST /api/projects", func(w http.ResponseWriter, r *http.Request) {
		var in store.CreateProjectInput
		if err := decodeJSON(r, &in); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		proj, err := s.Store.CreateProject(in)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"project": proj})
	})

	mux.HandleFunc("GET /api/projects/{pid}", func(w http.ResponseWriter, r *http.Request) {
		pid := r.PathValue("pid")
		proj, err := s.Store.GetProject(pid)
		if err != nil {
			writeErr(w, http.StatusNotFound, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"project":   proj,
			"artboards": s.Store.ListArtboards(pid),
		})
	})

	mux.HandleFunc("PATCH /api/projects/{pid}", func(w http.ResponseWriter, r *http.Request) {
		var patch map[string]any
		if err := decodeJSON(r, &patch); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		proj, err := s.Store.UpdateProject(r.PathValue("pid"), patch)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"project": proj})
	})

	mux.HandleFunc("DELETE /api/projects/{pid}", func(w http.ResponseWriter, r *http.Request) {
		if err := s.Store.DeleteProject(r.PathValue("pid")); err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})

	mux.HandleFunc("PUT /api/projects/{pid}/palette", func(w http.ResponseWriter, r *http.Request) {
		pid := r.PathValue("pid")
		var body struct {
			Preset  string               `json:"preset"`
			Palette []pixel.PaletteColor `json:"palette"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		var (
			proj pixel.Project
			err  error
		)
		if body.Preset != "" {
			proj, err = s.Store.ApplyPresetPalette(pid, body.Preset)
		} else {
			proj, err = s.Store.SetProjectPalette(pid, body.Palette)
		}
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"project": proj})
	})

	mux.HandleFunc("GET /api/palettes/presets", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"presets": pixel.PresetPalettes})
	})

	mux.HandleFunc("GET /api/projects/{pid}/export-bundle", func(w http.ResponseWriter, r *http.Request) {
		bundle, err := s.Store.ExportProjectBundle(r.PathValue("pid"))
		if err != nil {
			writeErr(w, http.StatusNotFound, err)
			return
		}
		safe := mcp.SanitizeFilename(bundle.Project.Name)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.spriteproj.json"`, safe))
		_ = json.NewEncoder(w).Encode(bundle)
	})

	mux.HandleFunc("POST /api/projects/import-bundle", func(w http.ResponseWriter, r *http.Request) {
		var bundle pixel.ProjectBundle
		if err := decodeJSON(r, &bundle); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		proj, err := s.Store.ImportProjectBundle(bundle)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"project": proj})
	})

	// Artboards & History
	mux.HandleFunc("POST /api/projects/{pid}/artboards", func(w http.ResponseWriter, r *http.Request) {
		var in store.CreateArtboardInput
		if err := decodeJSON(r, &in); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.CreateArtboard(r.PathValue("pid"), in)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("PATCH /api/projects/{pid}/artboards/{aid}", func(w http.ResponseWriter, r *http.Request) {
		var patch map[string]any
		if err := decodeJSON(r, &patch); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.UpdateArtboard(r.PathValue("pid"), r.PathValue("aid"), patch)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/resize", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Width  int    `json:"width"`
			Height int    `json:"height"`
			Anchor string `json:"anchor"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.ResizeArtboard(r.PathValue("pid"), r.PathValue("aid"), body.Width, body.Height, body.Anchor)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/duplicate", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Name string `json:"name"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.DuplicateArtboard(r.PathValue("pid"), r.PathValue("aid"), body.Name)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("DELETE /api/projects/{pid}/artboards/{aid}", func(w http.ResponseWriter, r *http.Request) {
		if err := s.Store.DeleteArtboard(r.PathValue("pid"), r.PathValue("aid")); err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/undo", func(w http.ResponseWriter, r *http.Request) {
		aid := r.PathValue("aid")
		ab, err := s.Store.Undo(r.PathValue("pid"), aid)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		u, rd := s.Store.GetHistoryState(aid)
		writeJSON(w, http.StatusOK, map[string]any{
			"artboard": ab,
			"history":  map[string]bool{"canUndo": u, "canRedo": rd},
		})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/redo", func(w http.ResponseWriter, r *http.Request) {
		aid := r.PathValue("aid")
		ab, err := s.Store.Redo(r.PathValue("pid"), aid)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		u, rd := s.Store.GetHistoryState(aid)
		writeJSON(w, http.StatusOK, map[string]any{
			"artboard": ab,
			"history":  map[string]bool{"canUndo": u, "canRedo": rd},
		})
	})

	// Layers & Draw Batch
	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/layers", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			FrameIndex     int    `json:"frameIndex"`
			Name           string `json:"name"`
			AboveInstances bool   `json:"aboveInstances"`
			AllFrames      *bool  `json:"allFrames"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		allFrames := true
		if body.AllFrames != nil {
			allFrames = *body.AllFrames
		}
		ab, lid, err := s.Store.AddLayer(r.PathValue("pid"), r.PathValue("aid"), body.FrameIndex, body.Name, body.AboveInstances, allFrames)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"artboard": ab, "layerId": lid})
	})

	mux.HandleFunc("PATCH /api/projects/{pid}/artboards/{aid}/frames/{fi}/layers/{lid}", func(w http.ResponseWriter, r *http.Request) {
		fi, err := parseFrameIdx(r.PathValue("fi"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		var patch map[string]any
		if err := decodeJSON(r, &patch); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.UpdateLayer(r.PathValue("pid"), r.PathValue("aid"), fi, r.PathValue("lid"), patch)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("PUT /api/projects/{pid}/artboards/{aid}/frames/{fi}/layers/{lid}/pixels", func(w http.ResponseWriter, r *http.Request) {
		fi, err := parseFrameIdx(r.PathValue("fi"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		var body struct {
			Pixels        string `json:"pixels"`
			RecordHistory *bool  `json:"recordHistory"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		rec := true
		if body.RecordHistory != nil {
			rec = *body.RecordHistory
		}
		ab, err := s.Store.SetLayerPixels(r.PathValue("pid"), r.PathValue("aid"), fi, r.PathValue("lid"), body.Pixels, rec)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("DELETE /api/projects/{pid}/artboards/{aid}/frames/{fi}/layers/{lid}", func(w http.ResponseWriter, r *http.Request) {
		fi, err := parseFrameIdx(r.PathValue("fi"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.DeleteLayer(r.PathValue("pid"), r.PathValue("aid"), fi, r.PathValue("lid"))
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/frames/{fi}/layers/reorder", func(w http.ResponseWriter, r *http.Request) {
		fi, err := parseFrameIdx(r.PathValue("fi"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		var body struct {
			OrderIDs []string `json:"orderIds"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.ReorderLayers(r.PathValue("pid"), r.PathValue("aid"), fi, body.OrderIDs)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/frames/{fi}/layers/{lid}/duplicate", func(w http.ResponseWriter, r *http.Request) {
		fi, err := parseFrameIdx(r.PathValue("fi"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.DuplicateLayer(r.PathValue("pid"), r.PathValue("aid"), fi, r.PathValue("lid"))
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/frames/{fi}/layers/{lid}/merge-down", func(w http.ResponseWriter, r *http.Request) {
		fi, err := parseFrameIdx(r.PathValue("fi"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.MergeLayerDown(r.PathValue("pid"), r.PathValue("aid"), fi, r.PathValue("lid"))
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/draw-batch", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			FrameIndex           any               `json:"frameIndex"`
			LayerID              string            `json:"layerId"`
			LayerName            string            `json:"layerName"`
			CreateLayerIfMissing *bool             `json:"createLayerIfMissing"`
			Palette              map[string]string `json:"palette"`
			Ops                  []pixel.DrawOpMap `json:"ops"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		fi := 0
		addNew := false
		switch v := body.FrameIndex.(type) {
		case string:
			if v == "new" {
				addNew = true
			}
		case float64:
			fi = int(v)
		}
		createMissing := true
		if body.CreateLayerIfMissing != nil {
			createMissing = *body.CreateLayerIfMissing
		}
		res, err := s.Store.DrawBatch(r.PathValue("pid"), r.PathValue("aid"), fi, addNew, body.LayerID, body.LayerName, createMissing, body.Palette, body.Ops)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	})

	// Frames & Animation
	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/frames", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			InsertAt       *int   `json:"insertAt"`
			DurationMs     int    `json:"durationMs"`
			Name           string `json:"name"`
			CloneFromIndex *int   `json:"cloneFromIndex"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, fi, err := s.Store.AddFrame(r.PathValue("pid"), r.PathValue("aid"), body.InsertAt, body.DurationMs, body.Name, body.CloneFromIndex)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"artboard": ab, "frameIndex": fi})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/frames/{fi}/duplicate", func(w http.ResponseWriter, r *http.Request) {
		fi, err := parseFrameIdx(r.PathValue("fi"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, newFi, err := s.Store.DuplicateFrame(r.PathValue("pid"), r.PathValue("aid"), fi)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"artboard": ab, "frameIndex": newFi})
	})

	mux.HandleFunc("PATCH /api/projects/{pid}/artboards/{aid}/frames/{fi}", func(w http.ResponseWriter, r *http.Request) {
		fi, err := parseFrameIdx(r.PathValue("fi"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		var patch map[string]any
		if err := decodeJSON(r, &patch); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.UpdateFrame(r.PathValue("pid"), r.PathValue("aid"), fi, patch)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("DELETE /api/projects/{pid}/artboards/{aid}/frames/{fi}", func(w http.ResponseWriter, r *http.Request) {
		fi, err := parseFrameIdx(r.PathValue("fi"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.DeleteFrame(r.PathValue("pid"), r.PathValue("aid"), fi)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/frames/reorder", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			FromIndex int `json:"fromIndex"`
			ToIndex   int `json:"toIndex"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.ReorderFrames(r.PathValue("pid"), r.PathValue("aid"), body.FromIndex, body.ToIndex)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("PUT /api/projects/{pid}/artboards/{aid}/tags", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Tags []pixel.AnimationTag `json:"tags"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.SetAnimationTags(r.PathValue("pid"), r.PathValue("aid"), body.Tags)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/generate-animation", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			BaseFrameIndex int                          `json:"baseFrameIndex"`
			ReplaceAll     bool                         `json:"replaceAll"`
			TagName        string                       `json:"tagName"`
			Effect         pixel.AnimationEffectOptions `json:"effect"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.GenerateAnimation(r.PathValue("pid"), r.PathValue("aid"), body.BaseFrameIndex, body.ReplaceAll, body.TagName, body.Effect)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	// Composite Instances
	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/instances", func(w http.ResponseWriter, r *http.Request) {
		var in store.PlaceInstanceInput
		if err := decodeJSON(r, &in); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, inst, err := s.Store.PlaceInstance(r.PathValue("pid"), r.PathValue("aid"), in)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"artboard": ab, "instance": inst})
	})

	mux.HandleFunc("PATCH /api/projects/{pid}/artboards/{aid}/instances/{iid}", func(w http.ResponseWriter, r *http.Request) {
		var patch map[string]any
		if err := decodeJSON(r, &patch); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.UpdateInstance(r.PathValue("pid"), r.PathValue("aid"), r.PathValue("iid"), patch)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("DELETE /api/projects/{pid}/artboards/{aid}/instances/{iid}", func(w http.ResponseWriter, r *http.Request) {
		ab, err := s.Store.RemoveInstance(r.PathValue("pid"), r.PathValue("aid"), r.PathValue("iid"))
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/instances/layout", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Mode             string   `json:"mode"`
			InstanceIDs      []string `json:"instanceIds"`
			SourceArtboardID string   `json:"sourceArtboardId"`
			StartX           int      `json:"startX"`
			StartY           int      `json:"startY"`
			GapX             int      `json:"gapX"`
			GapY             int      `json:"gapY"`
			Columns          int      `json:"columns"`
			Scale            int      `json:"scale"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.LayoutInstances(
			r.PathValue("pid"),
			r.PathValue("aid"),
			body.Mode,
			body.InstanceIDs,
			body.SourceArtboardID,
			body.StartX,
			body.StartY,
			body.GapX,
			body.GapY,
			body.Columns,
			body.Scale,
		)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/flatten-composite", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			FrameIndex    int  `json:"frameIndex"`
			KeepInstances bool `json:"keepInstances"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, err := s.Store.FlattenComposite(r.PathValue("pid"), r.PathValue("aid"), body.FrameIndex, body.KeepInstances)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"artboard": ab})
	})

	// Image Import & BG Removal
	mux.HandleFunc("POST /api/projects/{pid}/import-image/preview", func(w http.ResponseWriter, r *http.Request) {
		var params mcp.ImageImportParams
		if err := decodeJSON(r, &params); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		prev, err := mcp.PreviewImageImport(s.Store, r.PathValue("pid"), params)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, prev)
	})

	mux.HandleFunc("POST /api/projects/{pid}/import-image/commit", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Width            int    `json:"width"`
			Height           int    `json:"height"`
			Pixels           string `json:"pixels"`
			TargetArtboardID string `json:"targetArtboardId"`
			ArtboardName     string `json:"artboardName"`
			LayerName        string `json:"layerName"`
			FrameIndex       int    `json:"frameIndex"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, lid, _, err := mcp.CommitImageImport(
			s.Store,
			r.PathValue("pid"),
			body.Width,
			body.Height,
			body.Pixels,
			body.TargetArtboardID,
			body.ArtboardName,
			body.LayerName,
			body.FrameIndex,
		)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"artboard": ab, "layerId": lid})
	})

	mux.HandleFunc("POST /api/projects/{pid}/artboards/{aid}/remove-background", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			FrameIndex          int      `json:"frameIndex"`
			LayerID             string   `json:"layerId"`
			AllFrames           bool     `json:"allFrames"`
			Mode                string   `json:"mode"`
			Tolerance           float64  `json:"tolerance"`
			KeyColor            string   `json:"keyColor"`
			SeedPoints          [][2]int `json:"seedPoints"`
			Contiguous          *bool    `json:"contiguous"`
			RemoveInteriorHoles *bool    `json:"removeInteriorHoles"`
			Defringe            *bool    `json:"defringe"`
			ErodeEdges          int      `json:"erodeEdges"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		ab, removed, colors, err := s.Store.RemoveBackground(
			r.PathValue("pid"),
			r.PathValue("aid"),
			body.FrameIndex,
			body.LayerID,
			body.AllFrames,
			pixel.BgRemovalOptions{
				Mode:                body.Mode,
				Tolerance:           body.Tolerance,
				KeyColor:            body.KeyColor,
				SeedPoints:          body.SeedPoints,
				Contiguous:          body.Contiguous,
				RemoveInteriorHoles: body.RemoveInteriorHoles,
				Defringe:            body.Defringe,
				ErodeEdges:          body.ErodeEdges,
			},
		)
		if err != nil {
			writeErr(w, errStatus(err), err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"artboard":       ab,
			"removedPixels":  removed,
			"detectedColors": colors,
		})
	})

	// Export
	mux.HandleFunc("GET /api/projects/{pid}/artboards/{aid}/export", func(w http.ResponseWriter, r *http.Request) {
		pid := r.PathValue("pid")
		aid := r.PathValue("aid")
		q := r.URL.Query()
		format := strings.ToLower(q.Get("format"))
		if format == "" {
			format = "png"
		}
		scale, _ := strconv.Atoi(q.Get("scale"))
		scale = max(1, min(32, scale))
		if q.Get("scale") == "" {
			scale = 1
		}
		fi, _ := strconv.Atoi(q.Get("frameIndex"))
		bgColor := q.Get("bg")
		cols, _ := strconv.Atoi(q.Get("columns"))
		pad, _ := strconv.Atoi(q.Get("padding"))
		tag := q.Get("tag")

		switch format {
		case "png":
			ab, err := s.Store.ResolveArtboard(pid, aid)
			if err != nil {
				writeErr(w, http.StatusNotFound, err)
				return
			}
			buf, err := s.Store.GetCompositeBuffer(pid, ab.ID, fi, pixel.CompositeOptions{
				BackgroundColor:        bgColor,
				IncludeBackgroundColor: true,
			})
			if err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
			data, err := pixel.EncodePNG(buf, scale, bgColor, false)
			if err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s_%dx.png"`, mcp.SanitizeFilename(ab.Name), scale))
			_, _ = w.Write(data)

		case "gif":
			ab, seq, err := mcp.ResolveExportFrames(s.Store, pid, aid, tag, bgColor)
			if err != nil {
				writeErr(w, errStatus(err), err)
				return
			}
			data, err := pixel.EncodeAnimatedGIF(seq, scale, bgColor, 0)
			if err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
			w.Header().Set("Content-Type", "image/gif")
			w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s_%dx.gif"`, mcp.SanitizeFilename(ab.Name), scale))
			_, _ = w.Write(data)

		case "spritesheet", "spritesheet-json":
			ab, seq, err := mcp.ResolveExportFrames(s.Store, pid, aid, tag, bgColor)
			if err != nil {
				writeErr(w, errStatus(err), err)
				return
			}
			if cols <= 0 {
				cols = len(seq)
			}
			sheetBuf, meta, err := pixel.PackSpriteSheet(seq, ab.ID, ab.Name, cols, pad, scale, ab.Tags)
			if err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
			safe := mcp.SanitizeFilename(ab.Name)
			if format == "spritesheet-json" {
				w.Header().Set("Content-Type", "application/json")
				w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s_sheet_%dx.json"`, safe, scale))
				_ = json.NewEncoder(w).Encode(meta)
				return
			}
			data, err := pixel.EncodePNG(sheetBuf, 1, bgColor, false)
			if err != nil {
				writeErr(w, http.StatusInternalServerError, err)
				return
			}
			w.Header().Set("Content-Type", "image/png")
			w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s_sheet_%dx.png"`, safe, scale))
			_, _ = w.Write(data)

		default:
			writeErr(w, http.StatusBadRequest, fmt.Errorf("unsupported export format: %s", format))
		}
	})

	mux.HandleFunc("GET /api/exports/{filename}", func(w http.ResponseWriter, r *http.Request) {
		safeBase := filepath.Base(r.PathValue("filename"))
		if safeBase == "" || safeBase == "." || safeBase == ".." {
			http.NotFound(w, r)
			return
		}
		target := filepath.Join(s.Store.ExportsDir(), safeBase)
		if _, err := os.Stat(target); err != nil {
			http.NotFound(w, r)
			return
		}
		http.ServeFile(w, r, target)
	})

	// MCP Activity, Bridge & Streamable HTTP
	mux.HandleFunc("GET /api/mcp/activity", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"activity": s.Store.GetMcpActivity()})
	})

	mux.HandleFunc("POST /api/mcp/exec", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Name string         `json:"name"`
			Args map[string]any `json:"args"`
		}
		if err := decodeJSON(r, &body); err != nil {
			writeErr(w, http.StatusBadRequest, err)
			return
		}
		if strings.TrimSpace(body.Name) == "" {
			writeErr(w, http.StatusBadRequest, fmt.Errorf("missing tool name"))
			return
		}
		res := s.McpExecutor.Execute(body.Name, body.Args)
		writeJSON(w, http.StatusOK, res)
	})

	mux.HandleFunc("/mcp", s.McpServer.ServeHTTP)
	mux.HandleFunc("/ws", s.Hub.ServeWS)

	// Embedded Web UI + SPA fallback
	distFS, err := webui.FS()
	if err == nil {
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				writeErr(w, http.StatusNotFound, fmt.Errorf("not found: %s", r.URL.Path))
				return
			}
			clean := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
			if clean == "" {
				clean = "index.html"
			}
			data, readErr := fs.ReadFile(distFS, clean)
			if readErr != nil {
				data, readErr = fs.ReadFile(distFS, "index.html")
				if readErr != nil {
					http.NotFound(w, r)
					return
				}
				clean = "index.html"
			}
			if ctype := mime.TypeByExtension(filepath.Ext(clean)); ctype != "" {
				w.Header().Set("Content-Type", ctype)
			}
			_, _ = w.Write(data)
		})
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Access-Control-Allow-Origin", "*")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		mux.ServeHTTP(w, r)
	})
}
