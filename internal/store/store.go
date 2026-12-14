package store

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/vonam007/2d-sprite-maker/internal/pixel"
)

type StoreEvent struct {
	Type       string `json:"type"`
	ProjectID  string `json:"projectId,omitempty"`
	ArtboardID string `json:"artboardId,omitempty"`
	Payload    any    `json:"payload,omitempty"`
}

type McpActivityEntry struct {
	ID         string `json:"id"`
	Timestamp  int64  `json:"timestamp"`
	Tool       string `json:"tool"`
	Summary    string `json:"summary"`
	ProjectID  string `json:"projectId,omitempty"`
	ArtboardID string `json:"artboardId,omitempty"`
	DurationMs int64  `json:"durationMs"`
	Ok         bool   `json:"ok"`
}

type ProjectListItem struct {
	pixel.Project
	ArtboardCount int `json:"artboardCount"`
}

type historyStack struct {
	undo []pixel.Artboard
	redo []pixel.Artboard
}

type ProjectStore struct {
	mu          sync.RWMutex
	dataDir     string
	projectsDir string
	exportsDir  string
	seedDemo    bool
	projects    map[string]*pixel.Project
	artboards   map[string]map[string]*pixel.Artboard
	history     map[string]*historyStack
	mcpActivity []McpActivityEntry
	subs        map[int]chan StoreEvent
	nextSubID   int
}

func NewID(byteLen int) string {
	if byteLen < 3 {
		byteLen = 4
	}
	b := make([]byte, byteLen)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

func NewProjectStore(dataDir string, seedDemo bool) (*ProjectStore, error) {
	abs, err := filepath.Abs(dataDir)
	if err != nil {
		abs = dataDir
	}
	s := &ProjectStore{
		dataDir:     abs,
		projectsDir: filepath.Join(abs, "projects"),
		exportsDir:  filepath.Join(abs, "exports"),
		seedDemo:    seedDemo,
		projects:    make(map[string]*pixel.Project),
		artboards:   make(map[string]map[string]*pixel.Artboard),
		history:     make(map[string]*historyStack),
		mcpActivity: []McpActivityEntry{},
		subs:        make(map[int]chan StoreEvent),
	}
	if err := s.loadAll(); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *ProjectStore) DataDir() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.dataDir
}

func (s *ProjectStore) ExportsDir() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.exportsDir
}

func (s *ProjectStore) SwitchDataDir(newDir string, seedDemo bool) error {
	abs, err := filepath.Abs(newDir)
	if err != nil {
		abs = newDir
	}
	s.mu.Lock()
	s.dataDir = abs
	s.projectsDir = filepath.Join(abs, "projects")
	s.exportsDir = filepath.Join(abs, "exports")
	s.seedDemo = seedDemo
	s.projects = make(map[string]*pixel.Project)
	s.artboards = make(map[string]map[string]*pixel.Artboard)
	s.history = make(map[string]*historyStack)
	s.mu.Unlock()
	return s.loadAll()
}

func (s *ProjectStore) Subscribe() (<-chan StoreEvent, func()) {
	s.mu.Lock()
	id := s.nextSubID
	s.nextSubID++
	ch := make(chan StoreEvent, 64)
	s.subs[id] = ch
	s.mu.Unlock()
	return ch, func() {
		s.mu.Lock()
		delete(s.subs, id)
		close(ch)
		s.mu.Unlock()
	}
}

func (s *ProjectStore) broadcast(ev StoreEvent) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, ch := range s.subs {
		select {
		case ch <- ev:
		default:
		}
	}
}

func atomicWriteJSON(filePath string, v any) error {
	if err := os.MkdirAll(filepath.Dir(filePath), 0o755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	tmp := fmt.Sprintf("%s.%s.tmp", filePath, NewID(3))
	if err := os.WriteFile(tmp, raw, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, filePath)
}

func (s *ProjectStore) loadAll() error {
	if err := os.MkdirAll(s.projectsDir, 0o755); err != nil {
		return err
	}
	if err := os.MkdirAll(s.exportsDir, 0o755); err != nil {
		return err
	}
	entries, err := os.ReadDir(s.projectsDir)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		projDir := filepath.Join(s.projectsDir, entry.Name())
		raw, err := os.ReadFile(filepath.Join(projDir, "project.json"))
		if err != nil {
			continue
		}
		var proj pixel.Project
		if err := json.Unmarshal(raw, &proj); err != nil {
			continue
		}
		pixel.NormalizeProject(&proj)

		abMap := make(map[string]*pixel.Artboard)
		abDir := filepath.Join(projDir, "artboards")
		if abFiles, err := os.ReadDir(abDir); err == nil {
			for _, abFile := range abFiles {
				if abFile.IsDir() || !strings.HasSuffix(abFile.Name(), ".json") {
					continue
				}
				abRaw, err := os.ReadFile(filepath.Join(abDir, abFile.Name()))
				if err != nil {
					continue
				}
				var ab pixel.Artboard
				if err := json.Unmarshal(abRaw, &ab); err != nil {
					continue
				}
				pixel.NormalizeArtboard(&ab)
				abMap[ab.ID] = &ab
			}
		}

		s.mu.Lock()
		s.projects[proj.ID] = &proj
		s.artboards[proj.ID] = abMap
		s.mu.Unlock()
	}

	s.mu.RLock()
	empty := len(s.projects) == 0
	seed := s.seedDemo
	s.mu.RUnlock()
	if empty && seed {
		return s.seedStarterProject()
	}
	return nil
}

func (s *ProjectStore) RecordMcpActivity(tool, summary, projectID, artboardID string, durationMs int64, ok bool) McpActivityEntry {
	entry := McpActivityEntry{
		ID:         NewID(4),
		Timestamp:  time.Now().UnixMilli(),
		Tool:       tool,
		Summary:    summary,
		ProjectID:  projectID,
		ArtboardID: artboardID,
		DurationMs: durationMs,
		Ok:         ok,
	}
	s.mu.Lock()
	s.mcpActivity = append([]McpActivityEntry{entry}, s.mcpActivity...)
	if len(s.mcpActivity) > 60 {
		s.mcpActivity = s.mcpActivity[:60]
	}
	s.mu.Unlock()

	s.broadcast(StoreEvent{
		Type:       "mcp:activity",
		ProjectID:  projectID,
		ArtboardID: artboardID,
		Payload:    entry,
	})
	return entry
}

func (s *ProjectStore) GetMcpActivity() []McpActivityEntry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]McpActivityEntry, len(s.mcpActivity))
	copy(out, s.mcpActivity)
	return out
}

func (s *ProjectStore) projectFilePath(pid string) string {
	return filepath.Join(s.projectsDir, pid, "project.json")
}

func (s *ProjectStore) artboardFilePath(pid, aid string) string {
	return filepath.Join(s.projectsDir, pid, "artboards", aid+".json")
}

func (s *ProjectStore) saveProjectLocked(p *pixel.Project) error {
	p.UpdatedAt = time.Now().UnixMilli()
	pixel.NormalizeProject(p)
	s.projects[p.ID] = p
	return atomicWriteJSON(s.projectFilePath(p.ID), p)
}

func (s *ProjectStore) saveArtboardLocked(ab *pixel.Artboard) error {
	ab.UpdatedAt = time.Now().UnixMilli()
	pixel.NormalizeArtboard(ab)
	abMap, ok := s.artboards[ab.ProjectID]
	if !ok {
		abMap = make(map[string]*pixel.Artboard)
		s.artboards[ab.ProjectID] = abMap
	}
	abMap[ab.ID] = ab
	return atomicWriteJSON(s.artboardFilePath(ab.ProjectID, ab.ID), ab)
}

func (s *ProjectStore) pushHistoryLocked(ab *pixel.Artboard) {
	st, ok := s.history[ab.ID]
	if !ok {
		st = &historyStack{}
		s.history[ab.ID] = st
	}
	st.undo = append(st.undo, pixel.CloneArtboard(*ab))
	if len(st.undo) > 50 {
		st.undo = st.undo[1:]
	}
	st.redo = nil
}

func (s *ProjectStore) Undo(projectID, artboardID string) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(projectID, artboardID)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	st := s.history[ab.ID]
	if st == nil || len(st.undo) == 0 {
		s.mu.Unlock()
		return pixel.Artboard{}, errors.New("nothing to undo")
	}
	st.redo = append(st.redo, pixel.CloneArtboard(*ab))
	prev := st.undo[len(st.undo)-1]
	st.undo = st.undo[:len(st.undo)-1]
	if err := s.saveArtboardLocked(&prev); err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	cp := pixel.CloneArtboard(prev)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: cp.ProjectID, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) Redo(projectID, artboardID string) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(projectID, artboardID)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	st := s.history[ab.ID]
	if st == nil || len(st.redo) == 0 {
		s.mu.Unlock()
		return pixel.Artboard{}, errors.New("nothing to redo")
	}
	st.undo = append(st.undo, pixel.CloneArtboard(*ab))
	next := st.redo[len(st.redo)-1]
	st.redo = st.redo[:len(st.redo)-1]
	if err := s.saveArtboardLocked(&next); err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	cp := pixel.CloneArtboard(next)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: cp.ProjectID, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) GetHistoryState(artboardID string) (bool, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	st := s.history[artboardID]
	if st == nil {
		return false, false
	}
	return len(st.undo) > 0, len(st.redo) > 0
}

func (s *ProjectStore) ListProjects() []ProjectListItem {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]ProjectListItem, 0, len(s.projects))
	for _, p := range s.projects {
		cp := *p
		pixel.NormalizeProject(&cp)
		out = append(out, ProjectListItem{
			Project:       cp,
			ArtboardCount: len(s.artboards[p.ID]),
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].UpdatedAt > out[j].UpdatedAt })
	return out
}

func (s *ProjectStore) requireProjectLocked(pid string) (*pixel.Project, error) {
	p, ok := s.projects[pid]
	if !ok {
		return nil, fmt.Errorf("project not found: %s", pid)
	}
	return p, nil
}

func (s *ProjectStore) GetProject(pid string) (pixel.Project, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	p, err := s.requireProjectLocked(pid)
	if err != nil {
		return pixel.Project{}, err
	}
	cp := *p
	pixel.NormalizeProject(&cp)
	return cp, nil
}

type CreateProjectInput struct {
	Name          string               `json:"name"`
	Description   string               `json:"description,omitempty"`
	DefaultWidth  int                  `json:"defaultWidth,omitempty"`
	DefaultHeight int                  `json:"defaultHeight,omitempty"`
	PresetPalette string               `json:"presetPalette,omitempty"`
	Palette       []pixel.PaletteColor `json:"palette,omitempty"`
	GridSize      int                  `json:"gridSize,omitempty"`
}

func (s *ProjectStore) CreateProject(in CreateProjectInput) (pixel.Project, error) {
	now := time.Now().UnixMilli()
	name := strings.TrimSpace(in.Name)
	if name == "" {
		name = "Untitled Project"
	}
	pal := in.Palette
	if len(pal) == 0 && in.PresetPalette != "" {
		if p, ok := pixel.GetPresetPalette(in.PresetPalette); ok {
			pal = p
		}
	}
	if len(pal) == 0 {
		pal, _ = pixel.GetPresetPalette("sweetie16")
	}
	dw := in.DefaultWidth
	if dw <= 0 {
		dw = 32
	}
	dh := in.DefaultHeight
	if dh <= 0 {
		dh = 32
	}
	gs := in.GridSize
	if gs <= 0 {
		gs = 1
	}

	proj := pixel.Project{
		ID:            NewID(5),
		Name:          name,
		Description:   in.Description,
		Palette:       pal,
		DefaultWidth:  max(1, min(1024, dw)),
		DefaultHeight: max(1, min(1024, dh)),
		GridSize:      max(1, min(64, gs)),
		ArtboardOrder: []string{},
		CreatedAt:     now,
		UpdatedAt:     now,
	}

	s.mu.Lock()
	s.artboards[proj.ID] = make(map[string]*pixel.Artboard)
	if err := s.saveProjectLocked(&proj); err != nil {
		s.mu.Unlock()
		return pixel.Project{}, err
	}
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "project:updated", ProjectID: proj.ID, Payload: proj})
	return proj, nil
}

func (s *ProjectStore) UpdateProject(pid string, patch map[string]any) (pixel.Project, error) {
	s.mu.Lock()
	p, err := s.requireProjectLocked(pid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Project{}, err
	}
	if v, ok := patch["name"].(string); ok && strings.TrimSpace(v) != "" {
		p.Name = strings.TrimSpace(v)
	}
	if v, ok := patch["description"].(string); ok {
		p.Description = v
	}
	if v, ok := patch["defaultWidth"].(float64); ok && v > 0 {
		p.DefaultWidth = max(1, min(1024, int(v)))
	}
	if v, ok := patch["defaultHeight"].(float64); ok && v > 0 {
		p.DefaultHeight = max(1, min(1024, int(v)))
	}
	if v, ok := patch["gridSize"].(float64); ok && v > 0 {
		p.GridSize = max(1, min(64, int(v)))
	}
	if err := s.saveProjectLocked(p); err != nil {
		s.mu.Unlock()
		return pixel.Project{}, err
	}
	cp := *p
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "project:updated", ProjectID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) DeleteProject(pid string) error {
	s.mu.Lock()
	if _, err := s.requireProjectLocked(pid); err != nil {
		s.mu.Unlock()
		return err
	}
	delete(s.projects, pid)
	for abID := range s.artboards[pid] {
		delete(s.history, abID)
	}
	delete(s.artboards, pid)
	dir := filepath.Join(s.projectsDir, pid)
	s.mu.Unlock()
	if err := os.RemoveAll(dir); err != nil {
		return err
	}
	s.broadcast(StoreEvent{Type: "project:deleted", ProjectID: pid})
	return nil
}

func (s *ProjectStore) SetProjectPalette(pid string, palette []pixel.PaletteColor) (pixel.Project, error) {
	s.mu.Lock()
	p, err := s.requireProjectLocked(pid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Project{}, err
	}
	p.Palette = palette
	if err := s.saveProjectLocked(p); err != nil {
		s.mu.Unlock()
		return pixel.Project{}, err
	}
	cp := *p
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "project:updated", ProjectID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) ApplyPresetPalette(pid, presetName string) (pixel.Project, error) {
	pal, ok := pixel.GetPresetPalette(presetName)
	if !ok {
		return pixel.Project{}, fmt.Errorf("unknown preset palette '%s'", presetName)
	}
	return s.SetProjectPalette(pid, pal)
}

func (s *ProjectStore) ExportProjectBundle(pid string) (pixel.ProjectBundle, error) {
	proj, err := s.GetProject(pid)
	if err != nil {
		return pixel.ProjectBundle{}, err
	}
	abs := s.ListArtboards(pid)
	return pixel.ProjectBundle{Version: 1, Project: proj, Artboards: abs}, nil
}

func (s *ProjectStore) ImportProjectBundle(bundle pixel.ProjectBundle) (pixel.Project, error) {
	if bundle.Version != 1 || bundle.Project.ID == "" {
		return pixel.Project{}, errors.New("invalid project bundle")
	}
	now := time.Now().UnixMilli()
	newPID := NewID(5)
	idMap := make(map[string]string, len(bundle.Artboards))
	for _, ab := range bundle.Artboards {
		idMap[ab.ID] = NewID(5)
	}
	order := make([]string, 0, len(bundle.Artboards))
	for _, ab := range bundle.Artboards {
		order = append(order, idMap[ab.ID])
	}
	proj := bundle.Project
	proj.ID = newPID
	proj.Name = proj.Name + " (Imported)"
	proj.ArtboardOrder = order
	proj.CreatedAt = now
	proj.UpdatedAt = now
	pixel.NormalizeProject(&proj)

	s.mu.Lock()
	s.artboards[newPID] = make(map[string]*pixel.Artboard)
	if err := s.saveProjectLocked(&proj); err != nil {
		s.mu.Unlock()
		return pixel.Project{}, err
	}
	for _, ab := range bundle.Artboards {
		cloned := pixel.CloneArtboard(ab)
		cloned.ID = idMap[ab.ID]
		cloned.ProjectID = newPID
		cloned.CreatedAt = now
		cloned.UpdatedAt = now
		for i := range cloned.Instances {
			cloned.Instances[i].ID = NewID(4)
			if mapped, ok := idMap[cloned.Instances[i].SourceArtboardID]; ok {
				cloned.Instances[i].SourceArtboardID = mapped
			}
		}
		_ = s.saveArtboardLocked(&cloned)
	}
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "project:updated", ProjectID: proj.ID, Payload: proj})
	return proj, nil
}

func (s *ProjectStore) ListArtboards(pid string) []pixel.Artboard {
	s.mu.RLock()
	defer s.mu.RUnlock()
	p, ok := s.projects[pid]
	if !ok {
		return []pixel.Artboard{}
	}
	abMap := s.artboards[pid]
	out := make([]pixel.Artboard, 0, len(abMap))
	seen := make(map[string]bool, len(abMap))
	for _, id := range p.ArtboardOrder {
		if ab, ok := abMap[id]; ok {
			out = append(out, pixel.CloneArtboard(*ab))
			seen[id] = true
		}
	}
	for _, ab := range abMap {
		if !seen[ab.ID] {
			out = append(out, pixel.CloneArtboard(*ab))
		}
	}
	return out
}

func (s *ProjectStore) requireArtboardLocked(pid, aid string) (*pixel.Artboard, error) {
	if _, err := s.requireProjectLocked(pid); err != nil {
		return nil, err
	}
	ab, ok := s.artboards[pid][aid]
	if !ok {
		return nil, fmt.Errorf("artboard not found: %s", aid)
	}
	return ab, nil
}

func (s *ProjectStore) resolveArtboardLocked(pid, idOrName string) (*pixel.Artboard, error) {
	if _, err := s.requireProjectLocked(pid); err != nil {
		return nil, err
	}
	abMap := s.artboards[pid]
	if ab, ok := abMap[idOrName]; ok {
		return ab, nil
	}
	lower := strings.ToLower(strings.TrimSpace(idOrName))
	for _, ab := range abMap {
		if strings.ToLower(ab.Name) == lower {
			return ab, nil
		}
	}
	return nil, fmt.Errorf("artboard not found: %s", idOrName)
}

func (s *ProjectStore) ResolveArtboard(pid, idOrName string) (pixel.Artboard, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	ab, err := s.resolveArtboardLocked(pid, idOrName)
	if err != nil {
		return pixel.Artboard{}, err
	}
	return pixel.CloneArtboard(*ab), nil
}

type CreateArtboardInput struct {
	Name             string `json:"name"`
	Kind             string `json:"kind"`
	Width            int    `json:"width"`
	Height           int    `json:"height"`
	Folder           string `json:"folder,omitempty"`
	BackgroundColor  string `json:"backgroundColor,omitempty"`
	InitialLayerName string `json:"initialLayerName,omitempty"`
}

func (s *ProjectStore) CreateArtboard(pid string, in CreateArtboardInput) (pixel.Artboard, error) {
	s.mu.Lock()
	proj, err := s.requireProjectLocked(pid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	kind := "sprite"
	if in.Kind == "composite" {
		kind = "composite"
	}
	defW, defH := proj.DefaultWidth, proj.DefaultHeight
	if kind == "composite" {
		defW = max(128, proj.DefaultWidth*4)
		defH = max(128, proj.DefaultHeight*4)
	}
	w := in.Width
	if w <= 0 {
		w = defW
	}
	h := in.Height
	if h <= 0 {
		h = defH
	}
	w = max(1, min(2048, w))
	h = max(1, min(2048, h))

	name := strings.TrimSpace(in.Name)
	if name == "" {
		if kind == "composite" {
			name = "Scene"
		} else {
			name = "Sprite"
		}
	}
	layerName := strings.TrimSpace(in.InitialLayerName)
	if layerName == "" {
		if kind == "composite" {
			layerName = "Background"
		} else {
			layerName = "Layer 1"
		}
	}
	now := time.Now().UnixMilli()
	ab := pixel.Artboard{
		ID:              NewID(5),
		ProjectID:       pid,
		Name:            name,
		Kind:            kind,
		Width:           w,
		Height:          h,
		Folder:          in.Folder,
		BackgroundColor: in.BackgroundColor,
		Frames: []pixel.Frame{{
			ID:         NewID(4),
			Name:       "Frame 1",
			DurationMs: 120,
			Layers: []pixel.Layer{{
				ID:      NewID(4),
				Name:    layerName,
				Visible: true,
				Opacity: 1,
			}},
		}},
		Tags:      []pixel.AnimationTag{},
		Instances: []pixel.ArtboardInstance{},
		CreatedAt: now,
		UpdatedAt: now,
	}

	proj.ArtboardOrder = append(proj.ArtboardOrder, ab.ID)
	if err := s.saveArtboardLocked(&ab); err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	if err := s.saveProjectLocked(proj); err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	cp := pixel.CloneArtboard(ab)
	projCp := *proj
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	s.broadcast(StoreEvent{Type: "project:updated", ProjectID: pid, Payload: projCp})
	return cp, nil
}

func (s *ProjectStore) UpdateArtboard(pid, aid string, patch map[string]any) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	s.pushHistoryLocked(ab)
	if v, ok := patch["name"].(string); ok && strings.TrimSpace(v) != "" {
		ab.Name = strings.TrimSpace(v)
	}
	if v, ok := patch["folder"].(string); ok {
		ab.Folder = v
	}
	if v, ok := patch["backgroundColor"].(string); ok {
		ab.BackgroundColor = v
	}
	if v, ok := patch["kind"].(string); ok && (v == "sprite" || v == "composite") {
		ab.Kind = v
	}
	if err := s.saveArtboardLocked(ab); err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) ResizeArtboard(pid, aid string, newW, newH int, anchor string) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	w := max(1, min(2048, newW))
	h := max(1, min(2048, newH))
	if w == ab.Width && h == ab.Height {
		cp := pixel.CloneArtboard(*ab)
		s.mu.Unlock()
		return cp, nil
	}
	s.pushHistoryLocked(ab)

	dx := (w - ab.Width) / 2
	if strings.Contains(anchor, "left") {
		dx = 0
	} else if strings.Contains(anchor, "right") {
		dx = w - ab.Width
	}
	dy := (h - ab.Height) / 2
	if strings.HasPrefix(anchor, "top") {
		dy = 0
	} else if strings.HasPrefix(anchor, "bottom") {
		dy = h - ab.Height
	}

	for fi := range ab.Frames {
		for li := range ab.Frames[fi].Layers {
			if ab.Frames[fi].Layers[li].Pixels == "" {
				continue
			}
			oldBuf := pixel.NewPixelBufferFromEncoded(ab.Width, ab.Height, ab.Frames[fi].Layers[li].Pixels)
			newBuf := pixel.NewPixelBuffer(w, h)
			newBuf.Blit(oldBuf, dx, dy, pixel.BlitOptions{Scale: 1, Opacity: 1})
			ab.Frames[fi].Layers[li].Pixels = newBuf.ToEncoded()
		}
	}
	for ii := range ab.Instances {
		ab.Instances[ii].X += dx
		ab.Instances[ii].Y += dy
	}
	ab.Width = w
	ab.Height = h
	if err := s.saveArtboardLocked(ab); err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) DuplicateArtboard(pid, aid, newName string) (pixel.Artboard, error) {
	s.mu.Lock()
	proj, err := s.requireProjectLocked(pid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	src, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	now := time.Now().UnixMilli()
	cp := pixel.CloneArtboard(*src)
	cp.ID = NewID(5)
	if strings.TrimSpace(newName) != "" {
		cp.Name = strings.TrimSpace(newName)
	} else {
		cp.Name = src.Name + " Copy"
	}
	cp.CreatedAt = now
	cp.UpdatedAt = now
	for fi := range cp.Frames {
		cp.Frames[fi].ID = NewID(4)
		for li := range cp.Frames[fi].Layers {
			cp.Frames[fi].Layers[li].ID = NewID(4)
		}
	}
	for ii := range cp.Instances {
		cp.Instances[ii].ID = NewID(4)
	}
	proj.ArtboardOrder = append(proj.ArtboardOrder, cp.ID)
	_ = s.saveArtboardLocked(&cp)
	_ = s.saveProjectLocked(proj)
	projCp := *proj
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	s.broadcast(StoreEvent{Type: "project:updated", ProjectID: pid, Payload: projCp})
	return cp, nil
}

func (s *ProjectStore) DeleteArtboard(pid, aid string) error {
	s.mu.Lock()
	proj, err := s.requireProjectLocked(pid)
	if err != nil {
		s.mu.Unlock()
		return err
	}
	if _, err := s.requireArtboardLocked(pid, aid); err != nil {
		s.mu.Unlock()
		return err
	}
	abMap := s.artboards[pid]
	delete(abMap, aid)
	delete(s.history, aid)
	filtered := make([]string, 0, len(proj.ArtboardOrder))
	for _, id := range proj.ArtboardOrder {
		if id != aid {
			filtered = append(filtered, id)
		}
	}
	proj.ArtboardOrder = filtered

	var modified []pixel.Artboard
	for _, other := range abMap {
		kept := make([]pixel.ArtboardInstance, 0, len(other.Instances))
		for _, inst := range other.Instances {
			if inst.SourceArtboardID != aid {
				kept = append(kept, inst)
			}
		}
		if len(kept) != len(other.Instances) {
			other.Instances = kept
			_ = s.saveArtboardLocked(other)
			modified = append(modified, pixel.CloneArtboard(*other))
		}
	}
	_ = os.Remove(s.artboardFilePath(pid, aid))
	_ = s.saveProjectLocked(proj)
	projCp := *proj
	s.mu.Unlock()

	for _, m := range modified {
		s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: m.ID, Payload: m})
	}
	s.broadcast(StoreEvent{Type: "project:updated", ProjectID: pid, Payload: projCp})
	s.broadcast(StoreEvent{Type: "artboard:deleted", ProjectID: pid, ArtboardID: aid})
	return nil
}

func resolveLayerOnFrame(frame *pixel.Frame, layerID, layerName string, createIfMissing bool) *pixel.Layer {
	if layerID != "" {
		for i := range frame.Layers {
			if frame.Layers[i].ID == layerID {
				return &frame.Layers[i]
			}
		}
	}
	if layerName != "" {
		lower := strings.ToLower(strings.TrimSpace(layerName))
		for i := range frame.Layers {
			if strings.ToLower(frame.Layers[i].Name) == lower {
				return &frame.Layers[i]
			}
		}
		if createIfMissing {
			frame.Layers = append(frame.Layers, pixel.Layer{
				ID:      NewID(4),
				Name:    strings.TrimSpace(layerName),
				Visible: true,
				Opacity: 1,
			})
			return &frame.Layers[len(frame.Layers)-1]
		}
	}
	if len(frame.Layers) == 0 {
		frame.Layers = append(frame.Layers, pixel.Layer{
			ID:      NewID(4),
			Name:    "Layer 1",
			Visible: true,
			Opacity: 1,
		})
	}
	return &frame.Layers[0]
}

func (s *ProjectStore) AddLayer(pid, aid string, frameIndex int, name string, aboveInstances, allFrames bool) (pixel.Artboard, string, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, "", err
	}
	if len(ab.Frames) == 0 {
		s.mu.Unlock()
		return pixel.Artboard{}, "", errors.New("artboard has no frames")
	}
	s.pushHistoryLocked(ab)
	lName := strings.TrimSpace(name)
	if lName == "" {
		lName = fmt.Sprintf("Layer %d", len(ab.Frames[0].Layers)+1)
	}
	createdID := ""
	if allFrames {
		for fi := range ab.Frames {
			l := pixel.Layer{ID: NewID(4), Name: lName, Visible: true, Opacity: 1, AboveInstances: aboveInstances}
			ab.Frames[fi].Layers = append(ab.Frames[fi].Layers, l)
			if fi == frameIndex {
				createdID = l.ID
			}
		}
		if createdID == "" && len(ab.Frames[0].Layers) > 0 {
			createdID = ab.Frames[0].Layers[len(ab.Frames[0].Layers)-1].ID
		}
	} else {
		fi := max(0, min(len(ab.Frames)-1, frameIndex))
		l := pixel.Layer{ID: NewID(4), Name: lName, Visible: true, Opacity: 1, AboveInstances: aboveInstances}
		ab.Frames[fi].Layers = append(ab.Frames[fi].Layers, l)
		createdID = l.ID
	}
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, createdID, nil
}

func (s *ProjectStore) UpdateLayer(pid, aid string, frameIndex int, layerID string, patch map[string]any) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	fi := max(0, min(len(ab.Frames)-1, frameIndex))
	var layer *pixel.Layer
	for i := range ab.Frames[fi].Layers {
		if ab.Frames[fi].Layers[i].ID == layerID {
			layer = &ab.Frames[fi].Layers[i]
			break
		}
	}
	if layer == nil {
		s.mu.Unlock()
		return pixel.Artboard{}, fmt.Errorf("layer not found: %s", layerID)
	}
	s.pushHistoryLocked(ab)
	if v, ok := patch["name"].(string); ok {
		layer.Name = v
	}
	if v, ok := patch["visible"].(bool); ok {
		layer.Visible = v
	}
	if v, ok := patch["locked"].(bool); ok {
		layer.Locked = v
	}
	if v, ok := patch["opacity"].(float64); ok {
		layer.Opacity = max(0.0, min(1.0, v))
	}
	if v, ok := patch["aboveInstances"].(bool); ok {
		layer.AboveInstances = v
	}
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) SetLayerPixels(pid, aid string, frameIndex int, layerID, pixels string, recordHistory bool) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	fi := max(0, min(len(ab.Frames)-1, frameIndex))
	var layer *pixel.Layer
	for i := range ab.Frames[fi].Layers {
		if ab.Frames[fi].Layers[i].ID == layerID {
			layer = &ab.Frames[fi].Layers[i]
			break
		}
	}
	if layer == nil {
		s.mu.Unlock()
		return pixel.Artboard{}, fmt.Errorf("layer not found: %s", layerID)
	}
	if layer.Locked {
		s.mu.Unlock()
		return pixel.Artboard{}, fmt.Errorf("layer '%s' is locked", layer.Name)
	}
	if recordHistory {
		s.pushHistoryLocked(ab)
	}
	layer.Pixels = pixels
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) DeleteLayer(pid, aid string, frameIndex int, layerID string) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	fi := max(0, min(len(ab.Frames)-1, frameIndex))
	if len(ab.Frames[fi].Layers) <= 1 {
		s.mu.Unlock()
		return pixel.Artboard{}, errors.New("cannot delete the only layer in a frame")
	}
	s.pushHistoryLocked(ab)
	kept := make([]pixel.Layer, 0, len(ab.Frames[fi].Layers))
	for _, l := range ab.Frames[fi].Layers {
		if l.ID != layerID {
			kept = append(kept, l)
		}
	}
	ab.Frames[fi].Layers = kept
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) ReorderLayers(pid, aid string, frameIndex int, orderIDs []string) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	fi := max(0, min(len(ab.Frames)-1, frameIndex))
	s.pushHistoryLocked(ab)
	byID := make(map[string]pixel.Layer, len(ab.Frames[fi].Layers))
	for _, l := range ab.Frames[fi].Layers {
		byID[l.ID] = l
	}
	next := make([]pixel.Layer, 0, len(ab.Frames[fi].Layers))
	for _, id := range orderIDs {
		if l, ok := byID[id]; ok {
			next = append(next, l)
			delete(byID, id)
		}
	}
	for _, l := range ab.Frames[fi].Layers {
		if _, rem := byID[l.ID]; rem {
			next = append(next, l)
		}
	}
	ab.Frames[fi].Layers = next
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) DuplicateLayer(pid, aid string, frameIndex int, layerID string) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	fi := max(0, min(len(ab.Frames)-1, frameIndex))
	layers := ab.Frames[fi].Layers
	idx := -1
	for i, l := range layers {
		if l.ID == layerID {
			idx = i
			break
		}
	}
	if idx < 0 {
		s.mu.Unlock()
		return pixel.Artboard{}, fmt.Errorf("layer not found: %s", layerID)
	}
	s.pushHistoryLocked(ab)
	dup := layers[idx]
	dup.ID = NewID(4)
	dup.Name = dup.Name + " Copy"
	out := make([]pixel.Layer, 0, len(layers)+1)
	out = append(out, layers[:idx+1]...)
	out = append(out, dup)
	out = append(out, layers[idx+1:]...)
	ab.Frames[fi].Layers = out
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) MergeLayerDown(pid, aid string, frameIndex int, layerID string) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	fi := max(0, min(len(ab.Frames)-1, frameIndex))
	layers := ab.Frames[fi].Layers
	idx := -1
	for i, l := range layers {
		if l.ID == layerID {
			idx = i
			break
		}
	}
	if idx <= 0 {
		s.mu.Unlock()
		return pixel.Artboard{}, errors.New("no lower layer to merge into")
	}
	s.pushHistoryLocked(ab)
	upper := layers[idx]
	lower := &layers[idx-1]
	lowerBuf := pixel.NewPixelBufferFromEncoded(ab.Width, ab.Height, lower.Pixels)
	upperBuf := pixel.NewPixelBufferFromEncoded(ab.Width, ab.Height, upper.Pixels)
	lowerBuf.Blit(upperBuf, 0, 0, pixel.BlitOptions{Scale: 1, Opacity: upper.Opacity, Blend: true})
	lower.Pixels = lowerBuf.ToEncoded()
	ab.Frames[fi].Layers = append(layers[:idx], layers[idx+1:]...)
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) FlattenArtboardFrame(pid, aid string, frameIndex int) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	fi := max(0, min(len(ab.Frames)-1, frameIndex))
	s.pushHistoryLocked(ab)
	flat := pixel.NewPixelBuffer(ab.Width, ab.Height)
	for _, l := range ab.Frames[fi].Layers {
		if !l.Visible || l.Opacity <= 0 || l.Pixels == "" {
			continue
		}
		lb := pixel.NewPixelBufferFromEncoded(ab.Width, ab.Height, l.Pixels)
		flat.Blit(lb, 0, 0, pixel.BlitOptions{Scale: 1, Opacity: l.Opacity, Blend: true})
	}
	ab.Frames[fi].Layers = []pixel.Layer{{
		ID:      NewID(4),
		Name:    "Flattened",
		Visible: true,
		Opacity: 1,
		Pixels:  flat.ToEncoded(),
	}}
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) AddFrame(pid, aid string, insertAt *int, durationMs int, name string, cloneFrom *int) (pixel.Artboard, int, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, 0, err
	}
	s.pushHistoryLocked(ab)
	var layers []pixel.Layer
	if cloneFrom != nil && *cloneFrom >= 0 && *cloneFrom < len(ab.Frames) {
		for _, l := range ab.Frames[*cloneFrom].Layers {
			cpL := l
			cpL.ID = NewID(4)
			layers = append(layers, cpL)
		}
	} else if len(ab.Frames) > 0 {
		for _, l := range ab.Frames[0].Layers {
			cpL := l
			cpL.ID = NewID(4)
			cpL.Pixels = ""
			layers = append(layers, cpL)
		}
	} else {
		layers = []pixel.Layer{{ID: NewID(4), Name: "Layer 1", Visible: true, Opacity: 1}}
	}
	dur := durationMs
	if dur <= 0 {
		dur = 120
	}
	dur = max(20, dur)
	fName := strings.TrimSpace(name)
	if fName == "" {
		fName = fmt.Sprintf("Frame %d", len(ab.Frames)+1)
	}
	fr := pixel.Frame{ID: NewID(4), Name: fName, DurationMs: dur, Layers: layers}
	idx := len(ab.Frames)
	if insertAt != nil {
		idx = max(0, min(len(ab.Frames), *insertAt))
	}
	next := make([]pixel.Frame, 0, len(ab.Frames)+1)
	next = append(next, ab.Frames[:idx]...)
	next = append(next, fr)
	next = append(next, ab.Frames[idx:]...)
	ab.Frames = next
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, idx, nil
}

func (s *ProjectStore) DuplicateFrame(pid, aid string, frameIndex int) (pixel.Artboard, int, error) {
	s.mu.RLock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.RUnlock()
		return pixel.Artboard{}, 0, err
	}
	dur := 120
	if frameIndex >= 0 && frameIndex < len(ab.Frames) {
		dur = ab.Frames[frameIndex].DurationMs
	}
	s.mu.RUnlock()
	ins := frameIndex + 1
	cf := frameIndex
	return s.AddFrame(pid, aid, &ins, dur, "", &cf)
}

func (s *ProjectStore) DeleteFrame(pid, aid string, frameIndex int) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	if len(ab.Frames) <= 1 {
		s.mu.Unlock()
		return pixel.Artboard{}, errors.New("cannot delete the only frame")
	}
	if frameIndex < 0 || frameIndex >= len(ab.Frames) {
		s.mu.Unlock()
		return pixel.Artboard{}, fmt.Errorf("frame index out of range: %d", frameIndex)
	}
	s.pushHistoryLocked(ab)
	ab.Frames = append(ab.Frames[:frameIndex], ab.Frames[frameIndex+1:]...)
	keptTags := make([]pixel.AnimationTag, 0, len(ab.Tags))
	for _, t := range ab.Tags {
		t.FromFrame = min(t.FromFrame, len(ab.Frames)-1)
		t.ToFrame = min(t.ToFrame, len(ab.Frames)-1)
		if t.FromFrame <= t.ToFrame {
			keptTags = append(keptTags, t)
		}
	}
	ab.Tags = keptTags
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) UpdateFrame(pid, aid string, frameIndex int, patch map[string]any) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	fi := max(0, min(len(ab.Frames)-1, frameIndex))
	s.pushHistoryLocked(ab)
	if v, ok := patch["name"].(string); ok {
		ab.Frames[fi].Name = v
	}
	if v, ok := patch["durationMs"].(float64); ok && v > 0 {
		ab.Frames[fi].DurationMs = max(20, int(v))
	}
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) ReorderFrames(pid, aid string, fromIdx, toIdx int) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	if fromIdx < 0 || fromIdx >= len(ab.Frames) || toIdx < 0 || toIdx >= len(ab.Frames) {
		s.mu.Unlock()
		return pixel.Artboard{}, errors.New("frame index out of range")
	}
	s.pushHistoryLocked(ab)
	moved := ab.Frames[fromIdx]
	rem := append(ab.Frames[:fromIdx], ab.Frames[fromIdx+1:]...)
	next := make([]pixel.Frame, 0, len(rem)+1)
	next = append(next, rem[:toIdx]...)
	next = append(next, moved)
	next = append(next, rem[toIdx:]...)
	ab.Frames = next
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) SetAnimationTags(pid, aid string, tags []pixel.AnimationTag) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	s.pushHistoryLocked(ab)
	ab.Tags = tags
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) GenerateAnimation(pid, aid string, baseFrameIndex int, replaceAll bool, tagName string, effect pixel.AnimationEffectOptions) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	fi := max(0, min(len(ab.Frames)-1, baseFrameIndex))
	s.pushHistoryLocked(ab)
	gen := pixel.GenerateAnimationFrames(ab.Frames[fi], ab.Width, ab.Height, effect, func() string { return NewID(4) })
	startIdx := len(ab.Frames)
	if replaceAll {
		ab.Frames = gen
		startIdx = 0
	} else {
		ab.Frames = append(ab.Frames, gen...)
	}
	if tagName != "" {
		ab.Tags = append(ab.Tags, pixel.AnimationTag{
			ID:        NewID(4),
			Name:      tagName,
			FromFrame: startIdx,
			ToFrame:   startIdx + len(gen) - 1,
			Direction: "forward",
		})
	}
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

type DrawBatchResult struct {
	Artboard      pixel.Artboard `json:"artboard"`
	FrameIndex    int            `json:"frameIndex"`
	LayerID       string         `json:"layerId"`
	OpsExecuted   int            `json:"opsExecuted"`
	ChangedPixels int            `json:"changedPixels"`
	BBox          *pixel.BBox    `json:"bbox"`
}

func (s *ProjectStore) DrawBatch(pid, aid string, frameIndex int, addNewFrame bool, layerID, layerName string, createIfMissing bool, palette map[string]string, ops []pixel.DrawOpMap) (DrawBatchResult, error) {
	s.mu.Lock()
	proj, err := s.requireProjectLocked(pid)
	if err != nil {
		s.mu.Unlock()
		return DrawBatchResult{}, err
	}
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return DrawBatchResult{}, err
	}
	s.pushHistoryLocked(ab)

	targetFi := max(0, min(len(ab.Frames)-1, frameIndex))
	if addNewFrame {
		var layers []pixel.Layer
		if len(ab.Frames) > 0 {
			for _, l := range ab.Frames[0].Layers {
				cpL := l
				cpL.ID = NewID(4)
				cpL.Pixels = ""
				layers = append(layers, cpL)
			}
		} else {
			layers = []pixel.Layer{{ID: NewID(4), Name: "Layer 1", Visible: true, Opacity: 1}}
		}
		dur := 120
		if len(ab.Frames) > 0 {
			dur = ab.Frames[0].DurationMs
		}
		ab.Frames = append(ab.Frames, pixel.Frame{
			ID:         NewID(4),
			Name:       fmt.Sprintf("Frame %d", len(ab.Frames)+1),
			DurationMs: dur,
			Layers:     layers,
		})
		targetFi = len(ab.Frames) - 1
	}

	frame := &ab.Frames[targetFi]
	layer := resolveLayerOnFrame(frame, layerID, layerName, createIfMissing)
	if layer.Locked {
		s.mu.Unlock()
		return DrawBatchResult{}, fmt.Errorf("layer '%s' is locked", layer.Name)
	}

	merged := make(map[string]string, len(proj.Palette)+len(palette))
	for _, c := range proj.Palette {
		if c.Key != "" {
			merged[c.Key] = c.Hex
		}
	}
	for k, v := range palette {
		merged[k] = v
	}

	abMap := s.artboards[pid]
	buf := pixel.NewPixelBufferFromEncoded(ab.Width, ab.Height, layer.Pixels)
	opsExec, changed, bbox := pixel.ExecuteDrawBatch(buf, ops, pixel.DrawContext{
		Legend: merged,
		ResolveBuffer: func(srcAbID string, srcFi int, srcLid string) *pixel.PixelBuffer {
			srcAb := ab
			if srcAbID != "" {
				srcAb = abMap[srcAbID]
			}
			if srcAb == nil {
				return nil
			}
			if srcLid != "" && srcFi >= 0 && srcFi < len(srcAb.Frames) {
				for _, sl := range srcAb.Frames[srcFi].Layers {
					if sl.ID == srcLid {
						return pixel.NewPixelBufferFromEncoded(srcAb.Width, srcAb.Height, sl.Pixels)
					}
				}
				return nil
			}
			return pixel.CompositeArtboardFrame(srcAb, srcFi, func(id string) *pixel.Artboard { return abMap[id] }, pixel.CompositeOptions{})
		},
	})
	layer.Pixels = buf.ToEncoded()
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	lid := layer.ID
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return DrawBatchResult{
		Artboard:      cp,
		FrameIndex:    targetFi,
		LayerID:       lid,
		OpsExecuted:   opsExec,
		ChangedPixels: changed,
		BBox:          bbox,
	}, nil
}

type FrameDrawSpec struct {
	FrameIndex *int              `json:"frameIndex"`
	CloneFrom  *int              `json:"cloneFrom"`
	DurationMs int               `json:"durationMs"`
	LayerID    string            `json:"layerId"`
	LayerName  string            `json:"layerName"`
	Ops        []pixel.DrawOpMap `json:"ops"`
}

func (s *ProjectStore) BatchFramesDraw(pid, aid string, palette map[string]string, specs []FrameDrawSpec) (pixel.Artboard, int, error) {
	s.mu.Lock()
	proj, err := s.requireProjectLocked(pid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, 0, err
	}
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, 0, err
	}
	s.pushHistoryLocked(ab)

	merged := make(map[string]string, len(proj.Palette)+len(palette))
	for _, c := range proj.Palette {
		if c.Key != "" {
			merged[c.Key] = c.Hex
		}
	}
	for k, v := range palette {
		merged[k] = v
	}

	abMap := s.artboards[pid]
	totalChanged := 0
	for _, spec := range specs {
		idx := len(ab.Frames)
		if spec.FrameIndex != nil {
			idx = *spec.FrameIndex
		}
		for idx >= len(ab.Frames) {
			var srcF *pixel.Frame
			if spec.CloneFrom != nil && *spec.CloneFrom >= 0 && *spec.CloneFrom < len(ab.Frames) {
				srcF = &ab.Frames[*spec.CloneFrom]
			} else if len(ab.Frames) > 0 {
				srcF = &ab.Frames[0]
			}
			var layers []pixel.Layer
			if srcF != nil {
				for _, l := range srcF.Layers {
					cpL := l
					cpL.ID = NewID(4)
					if spec.CloneFrom == nil {
						cpL.Pixels = ""
					}
					layers = append(layers, cpL)
				}
			}
			dur := spec.DurationMs
			if dur <= 0 && srcF != nil {
				dur = srcF.DurationMs
			}
			if dur < 20 {
				dur = 120
			}
			ab.Frames = append(ab.Frames, pixel.Frame{
				ID:         NewID(4),
				Name:       fmt.Sprintf("Frame %d", len(ab.Frames)+1),
				DurationMs: dur,
				Layers:     layers,
			})
		}

		fr := &ab.Frames[idx]
		if spec.DurationMs >= 20 {
			fr.DurationMs = spec.DurationMs
		}
		if spec.CloneFrom != nil && spec.FrameIndex != nil && *spec.CloneFrom != idx && *spec.CloneFrom >= 0 && *spec.CloneFrom < len(ab.Frames) {
			src := ab.Frames[*spec.CloneFrom]
			fr.Layers = make([]pixel.Layer, len(src.Layers))
			for li, l := range src.Layers {
				cpL := l
				cpL.ID = NewID(4)
				fr.Layers[li] = cpL
			}
		}

		layer := resolveLayerOnFrame(fr, spec.LayerID, spec.LayerName, true)
		if layer.Locked {
			s.mu.Unlock()
			return pixel.Artboard{}, 0, fmt.Errorf("layer '%s' is locked", layer.Name)
		}
		buf := pixel.NewPixelBufferFromEncoded(ab.Width, ab.Height, layer.Pixels)
		_, changed, _ := pixel.ExecuteDrawBatch(buf, spec.Ops, pixel.DrawContext{
			Legend: merged,
			ResolveBuffer: func(srcAbID string, srcFi int, srcLid string) *pixel.PixelBuffer {
				srcAb := ab
				if srcAbID != "" {
					srcAb = abMap[srcAbID]
				}
				if srcAb == nil {
					return nil
				}
				return pixel.CompositeArtboardFrame(srcAb, srcFi, func(id string) *pixel.Artboard { return abMap[id] }, pixel.CompositeOptions{})
			},
		})
		layer.Pixels = buf.ToEncoded()
		totalChanged += changed
	}

	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, totalChanged, nil
}

func (s *ProjectStore) RemoveBackground(pid, aid string, frameIndex int, layerID string, allFrames bool, opts pixel.BgRemovalOptions) (pixel.Artboard, int, []string, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, 0, nil, err
	}
	s.pushHistoryLocked(ab)
	var indices []int
	if allFrames {
		for i := range ab.Frames {
			indices = append(indices, i)
		}
	} else {
		indices = []int{max(0, min(len(ab.Frames)-1, frameIndex))}
	}

	removedTotal := 0
	var detected []string
	for _, fi := range indices {
		layer := resolveLayerOnFrame(&ab.Frames[fi], layerID, "", false)
		if layer.Pixels == "" {
			continue
		}
		buf := pixel.NewPixelBufferFromEncoded(ab.Width, ab.Height, layer.Pixels)
		outBuf, removed, colors := pixel.RemoveBackgroundRGBA(buf, opts)
		layer.Pixels = outBuf.ToEncoded()
		removedTotal += removed
		if len(detected) == 0 {
			detected = colors
		}
	}
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, removedTotal, detected, nil
}

type PlaceInstanceInput struct {
	SourceArtboardID string   `json:"sourceArtboardId"`
	Name             string   `json:"name,omitempty"`
	X                *int     `json:"x,omitempty"`
	Y                *int     `json:"y,omitempty"`
	Scale            int      `json:"scale,omitempty"`
	FlipX            bool     `json:"flipX,omitempty"`
	FlipY            bool     `json:"flipY,omitempty"`
	Rotation         int      `json:"rotation,omitempty"`
	Opacity          *float64 `json:"opacity,omitempty"`
	ZIndex           *int     `json:"zIndex,omitempty"`
	FrameMode        string   `json:"frameMode,omitempty"`
	FrameIndex       int      `json:"frameIndex,omitempty"`
}

func (s *ProjectStore) PlaceInstance(pid, aid string, in PlaceInstanceInput) (pixel.Artboard, pixel.ArtboardInstance, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, pixel.ArtboardInstance{}, err
	}
	src, err := s.resolveArtboardLocked(pid, in.SourceArtboardID)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, pixel.ArtboardInstance{}, err
	}
	abMap := s.artboards[pid]
	if pixel.WouldCreateCycle(ab.ID, src.ID, func(id string) *pixel.Artboard { return abMap[id] }) {
		s.mu.Unlock()
		return pixel.Artboard{}, pixel.ArtboardInstance{}, fmt.Errorf("cycle rejected: placing '%s' inside '%s' would create a recursive loop", src.Name, ab.Name)
	}
	s.pushHistoryLocked(ab)
	maxZ := -1
	for _, inst := range ab.Instances {
		if inst.ZIndex > maxZ {
			maxZ = inst.ZIndex
		}
	}
	x := max(0, (ab.Width-src.Width)/2)
	if in.X != nil {
		x = *in.X
	}
	y := max(0, (ab.Height-src.Height)/2)
	if in.Y != nil {
		y = *in.Y
	}
	scale := max(1, in.Scale)
	if in.Scale <= 0 {
		scale = 1
	}
	opacity := 1.0
	if in.Opacity != nil {
		opacity = max(0.0, min(1.0, *in.Opacity))
	}
	zIdx := maxZ + 1
	if in.ZIndex != nil {
		zIdx = *in.ZIndex
	}
	fMode := in.FrameMode
	if fMode == "" {
		if len(src.Frames) > 1 {
			fMode = "animate"
		} else {
			fMode = "fixed"
		}
	}
	name := in.Name
	if name == "" {
		name = src.Name
	}
	inst := pixel.ArtboardInstance{
		ID:               NewID(4),
		SourceArtboardID: src.ID,
		Name:             name,
		X:                x,
		Y:                y,
		Scale:            scale,
		FlipX:            in.FlipX,
		FlipY:            in.FlipY,
		Rotation:         in.Rotation,
		Opacity:          opacity,
		Visible:          true,
		ZIndex:           zIdx,
		FrameMode:        fMode,
		FrameIndex:       in.FrameIndex,
	}
	ab.Instances = append(ab.Instances, inst)
	if ab.Kind == "sprite" {
		ab.Kind = "composite"
	}
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, inst, nil
}

func (s *ProjectStore) BatchPlaceInstances(pid, aid string, items []PlaceInstanceInput) (pixel.Artboard, []pixel.ArtboardInstance, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, nil, err
	}
	abMap := s.artboards[pid]
	nextZ := 0
	for _, inst := range ab.Instances {
		if inst.ZIndex >= nextZ {
			nextZ = inst.ZIndex + 1
		}
	}
	prepared := make([]pixel.ArtboardInstance, 0, len(items))
	for _, in := range items {
		src, err := s.resolveArtboardLocked(pid, in.SourceArtboardID)
		if err != nil {
			s.mu.Unlock()
			return pixel.Artboard{}, nil, err
		}
		if pixel.WouldCreateCycle(ab.ID, src.ID, func(id string) *pixel.Artboard { return abMap[id] }) {
			s.mu.Unlock()
			return pixel.Artboard{}, nil, fmt.Errorf("cycle rejected: placing '%s' inside '%s' would create a recursive loop", src.Name, ab.Name)
		}
		x, y := 0, 0
		if in.X != nil {
			x = *in.X
		}
		if in.Y != nil {
			y = *in.Y
		}
		scale := max(1, in.Scale)
		if in.Scale <= 0 {
			scale = 1
		}
		opacity := 1.0
		if in.Opacity != nil {
			opacity = max(0.0, min(1.0, *in.Opacity))
		}
		z := nextZ
		if in.ZIndex != nil {
			z = *in.ZIndex
		} else {
			nextZ++
		}
		fMode := in.FrameMode
		if fMode == "" {
			if len(src.Frames) > 1 {
				fMode = "animate"
			} else {
				fMode = "fixed"
			}
		}
		name := in.Name
		if name == "" {
			name = src.Name
		}
		prepared = append(prepared, pixel.ArtboardInstance{
			ID:               NewID(4),
			SourceArtboardID: src.ID,
			Name:             name,
			X:                x,
			Y:                y,
			Scale:            scale,
			FlipX:            in.FlipX,
			FlipY:            in.FlipY,
			Rotation:         in.Rotation,
			Opacity:          opacity,
			Visible:          true,
			ZIndex:           z,
			FrameMode:        fMode,
			FrameIndex:       in.FrameIndex,
		})
	}
	s.pushHistoryLocked(ab)
	ab.Instances = append(ab.Instances, prepared...)
	if ab.Kind == "sprite" {
		ab.Kind = "composite"
	}
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, prepared, nil
}

func (s *ProjectStore) UpdateInstance(pid, aid, iid string, patch map[string]any) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	var inst *pixel.ArtboardInstance
	for i := range ab.Instances {
		if ab.Instances[i].ID == iid {
			inst = &ab.Instances[i]
			break
		}
	}
	if inst == nil {
		s.mu.Unlock()
		return pixel.Artboard{}, fmt.Errorf("instance not found: %s", iid)
	}
	s.pushHistoryLocked(ab)
	if v, ok := patch["name"].(string); ok {
		inst.Name = v
	}
	if v, ok := patch["x"].(float64); ok {
		inst.X = int(v)
	}
	if v, ok := patch["y"].(float64); ok {
		inst.Y = int(v)
	}
	if v, ok := patch["scale"].(float64); ok {
		inst.Scale = max(1, int(v))
	}
	if v, ok := patch["flipX"].(bool); ok {
		inst.FlipX = v
	}
	if v, ok := patch["flipY"].(bool); ok {
		inst.FlipY = v
	}
	if v, ok := patch["rotation"].(float64); ok {
		inst.Rotation = int(v)
	}
	if v, ok := patch["opacity"].(float64); ok {
		inst.Opacity = max(0.0, min(1.0, v))
	}
	if v, ok := patch["visible"].(bool); ok {
		inst.Visible = v
	}
	if v, ok := patch["locked"].(bool); ok {
		inst.Locked = v
	}
	if v, ok := patch["zIndex"].(float64); ok {
		inst.ZIndex = int(v)
	}
	if v, ok := patch["frameMode"].(string); ok && (v == "fixed" || v == "animate") {
		inst.FrameMode = v
	}
	if v, ok := patch["frameIndex"].(float64); ok {
		inst.FrameIndex = max(0, int(v))
	}
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) RemoveInstance(pid, aid, iid string) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	s.pushHistoryLocked(ab)
	kept := make([]pixel.ArtboardInstance, 0, len(ab.Instances))
	for _, inst := range ab.Instances {
		if inst.ID != iid {
			kept = append(kept, inst)
		}
	}
	ab.Instances = kept
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) LayoutInstances(pid, aid, mode string, instanceIDs []string, sourceArtboardID string, startX, startY, gapX, gapY, columns, scale int) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	abMap := s.artboards[pid]
	s.pushHistoryLocked(ab)
	if mode == "tile" && sourceArtboardID != "" {
		src, err := s.resolveArtboardLocked(pid, sourceArtboardID)
		if err != nil {
			s.mu.Unlock()
			return pixel.Artboard{}, err
		}
		if pixel.WouldCreateCycle(ab.ID, src.ID, func(id string) *pixel.Artboard { return abMap[id] }) {
			s.mu.Unlock()
			return pixel.Artboard{}, errors.New("cycle rejected")
		}
		sc := max(1, scale)
		stepX := max(1, src.Width*sc+gapX)
		stepY := max(1, src.Height*sc+gapY)
		z := 0
		for _, inst := range ab.Instances {
			if inst.ZIndex >= z {
				z = inst.ZIndex + 1
			}
		}
		for y := startY; y < ab.Height; y += stepY {
			for x := startX; x < ab.Width; x += stepX {
				ab.Instances = append(ab.Instances, pixel.ArtboardInstance{
					ID:               NewID(4),
					SourceArtboardID: src.ID,
					Name:             src.Name,
					X:                x,
					Y:                y,
					Scale:            sc,
					Opacity:          1,
					Visible:          true,
					ZIndex:           z,
					FrameMode:        "fixed",
				})
				z++
			}
		}
		if ab.Kind == "sprite" {
			ab.Kind = "composite"
		}
	} else {
		idSet := make(map[string]bool, len(instanceIDs))
		for _, id := range instanceIDs {
			idSet[id] = true
		}
		var targets []*pixel.ArtboardInstance
		for i := range ab.Instances {
			if len(idSet) == 0 || idSet[ab.Instances[i].ID] {
				targets = append(targets, &ab.Instances[i])
			}
		}
		cols := max(1, columns)
		if columns <= 0 {
			cols = 1
			for cols*cols < len(targets) {
				cols++
			}
		}
		if mode == "row" {
			cols = max(1, len(targets))
		} else if mode == "column" {
			cols = 1
		}
		curX, curY, rowH := startX, startY, 0
		for idx, inst := range targets {
			if scale > 0 {
				inst.Scale = scale
			}
			iw, ih := 16*inst.Scale, 16*inst.Scale
			if src := abMap[inst.SourceArtboardID]; src != nil {
				iw = src.Width * inst.Scale
				ih = src.Height * inst.Scale
			}
			if idx > 0 && idx%cols == 0 {
				curX = startX
				curY += rowH + gapY
				rowH = 0
			}
			inst.X = curX
			inst.Y = curY
			curX += iw + gapX
			if ih > rowH {
				rowH = ih
			}
		}
	}
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) FlattenComposite(pid, aid string, frameIndex int, keepInstances bool) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	abMap := s.artboards[pid]
	s.pushHistoryLocked(ab)
	flat := pixel.CompositeArtboardFrame(ab, frameIndex, func(id string) *pixel.Artboard { return abMap[id] }, pixel.CompositeOptions{})
	fi := max(0, min(len(ab.Frames)-1, frameIndex))
	ab.Frames[fi].Layers = []pixel.Layer{{
		ID:      NewID(4),
		Name:    "Flattened Composite",
		Visible: true,
		Opacity: 1,
		Pixels:  flat.ToEncoded(),
	}}
	if !keepInstances {
		ab.Instances = []pixel.ArtboardInstance{}
	}
	_ = s.saveArtboardLocked(ab)
	cp := pixel.CloneArtboard(*ab)
	s.mu.Unlock()
	s.broadcast(StoreEvent{Type: "artboard:updated", ProjectID: pid, ArtboardID: cp.ID, Payload: cp})
	return cp, nil
}

func (s *ProjectStore) GetCompositeBuffer(pid, aid string, frameIndex int, opts pixel.CompositeOptions) (*pixel.PixelBuffer, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		return nil, err
	}
	abMap := s.artboards[pid]
	return pixel.CompositeArtboardFrame(ab, frameIndex, func(id string) *pixel.Artboard { return abMap[id] }, opts), nil
}

func (s *ProjectStore) GetArtboardMapSnapshot(pid string) map[string]*pixel.Artboard {
	s.mu.RLock()
	defer s.mu.RUnlock()
	src := s.artboards[pid]
	out := make(map[string]*pixel.Artboard, len(src))
	for id, ab := range src {
		cp := pixel.CloneArtboard(*ab)
		out[id] = &cp
	}
	return out
}
