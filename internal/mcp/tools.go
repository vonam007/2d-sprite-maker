package mcp

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/vonam007/2d-sprite-maker/internal/pixel"
	"github.com/vonam007/2d-sprite-maker/internal/store"
)

type ContentBlock struct {
	Type     string `json:"type"`
	Text     string `json:"text,omitempty"`
	Data     string `json:"data,omitempty"`
	MimeType string `json:"mimeType,omitempty"`
}

type ToolResult struct {
	Content []ContentBlock `json:"content"`
	IsError bool           `json:"isError,omitempty"`
}

type ToolExecutor interface {
	Execute(name string, args map[string]any) ToolResult
}

func jsonResult(v any) ToolResult {
	b, _ := json.Marshal(v)
	return ToolResult{
		Content: []ContentBlock{{Type: "text", Text: string(b)}},
	}
}

func errorResult(msg string) ToolResult {
	return ToolResult{
		IsError: true,
		Content: []ContentBlock{{Type: "text", Text: msg}},
	}
}

func strArg(args map[string]any, key string) (string, bool) {
	v, ok := args[key]
	if !ok || v == nil {
		return "", false
	}
	s, ok := v.(string)
	return s, ok
}

func strVal(args map[string]any, key, def string) string {
	if s, ok := strArg(args, key); ok {
		return s
	}
	return def
}

func floatArg(args map[string]any, key string) (float64, bool) {
	v, ok := args[key]
	if !ok || v == nil {
		return 0, false
	}
	switch n := v.(type) {
	case float64:
		return n, true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	case json.Number:
		f, err := n.Float64()
		return f, err == nil
	default:
		return 0, false
	}
}

func intArg(args map[string]any, key string) (int, bool) {
	f, ok := floatArg(args, key)
	if !ok {
		return 0, false
	}
	return int(f), true
}

func intVal(args map[string]any, key string, def int) int {
	if n, ok := intArg(args, key); ok {
		return n
	}
	return def
}

func intPtrArg(args map[string]any, key string) *int {
	if n, ok := intArg(args, key); ok {
		return &n
	}
	return nil
}

func boolArg(args map[string]any, key string) (bool, bool) {
	v, ok := args[key]
	if !ok || v == nil {
		return false, false
	}
	b, ok := v.(bool)
	return b, ok
}

func boolVal(args map[string]any, key string, def bool) bool {
	if b, ok := boolArg(args, key); ok {
		return b
	}
	return def
}

func strMapArg(args map[string]any, key string) map[string]string {
	v, ok := args[key]
	if !ok || v == nil {
		return nil
	}
	if m, ok := v.(map[string]string); ok {
		return m
	}
	if m, ok := v.(map[string]any); ok {
		out := make(map[string]string, len(m))
		for k, val := range m {
			if s, ok := val.(string); ok {
				out[k] = s
			}
		}
		return out
	}
	return nil
}

func strSliceArg(args map[string]any, key string) []string {
	v, ok := args[key]
	if !ok || v == nil {
		return nil
	}
	if ss, ok := v.([]string); ok {
		return ss
	}
	if arr, ok := v.([]any); ok {
		out := make([]string, 0, len(arr))
		for _, item := range arr {
			out = append(out, fmt.Sprint(item))
		}
		return out
	}
	return nil
}

func decodeStruct[T any](v any, out *T) error {
	raw, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, out)
}

func CompactArtboardSummary(ab pixel.Artboard) map[string]any {
	frames := make([]map[string]any, len(ab.Frames))
	for i, f := range ab.Frames {
		layers := make([]map[string]any, len(f.Layers))
		for j, l := range f.Layers {
			layers[j] = map[string]any{
				"id":             l.ID,
				"name":           l.Name,
				"visible":        l.Visible,
				"locked":         l.Locked,
				"opacity":        l.Opacity,
				"aboveInstances": l.AboveInstances,
			}
		}
		frames[i] = map[string]any{
			"index":      i,
			"id":         f.ID,
			"name":       f.Name,
			"durationMs": f.DurationMs,
			"layers":     layers,
		}
	}
	return map[string]any{
		"id":              ab.ID,
		"name":            ab.Name,
		"kind":            ab.Kind,
		"width":           ab.Width,
		"height":          ab.Height,
		"folder":          ab.Folder,
		"backgroundColor": ab.BackgroundColor,
		"frameCount":      len(ab.Frames),
		"frames":          frames,
		"tags":            ab.Tags,
		"instances":       ab.Instances,
	}
}

var unsafeFilenameRe = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)

func SanitizeFilename(name string) string {
	s := unsafeFilenameRe.ReplaceAllString(strings.TrimSpace(name), "_")
	s = strings.Trim(s, "._")
	if s == "" {
		return "sprite"
	}
	return s
}

type ImageImportParams struct {
	FilePath            string   `json:"filePath"`
	URL                 string   `json:"url"`
	Base64              string   `json:"base64"`
	RemoveBg            string   `json:"removeBg"`
	BgTolerance         float64  `json:"bgTolerance"`
	BgColor             string   `json:"bgColor"`
	RemoveInteriorHoles *bool    `json:"removeInteriorHoles"`
	Defringe            *bool    `json:"defringe"`
	ErodeEdges          int      `json:"erodeEdges"`
	TargetWidth         int      `json:"targetWidth"`
	TargetHeight        int      `json:"targetHeight"`
	KeepAspect          *bool    `json:"keepAspect"`
	Fit                 string   `json:"fit"`
	DownscaleMode       string   `json:"downscaleMode"`
	MaxColors           int      `json:"maxColors"`
	SnapToPalette       bool     `json:"snapToPalette"`
	CustomPaletteHexes  []string `json:"customPaletteHexes"`
	Dither              string   `json:"dither"`
	AutoCrop            bool     `json:"autoCrop"`
	PreserveAlpha       *bool    `json:"preserveAlpha"`
}

type ImageImportPreview struct {
	Buffer           *pixel.PixelBuffer
	Width            int      `json:"width"`
	Height           int      `json:"height"`
	SourceWidth      int      `json:"sourceWidth"`
	SourceHeight     int      `json:"sourceHeight"`
	Pixels           string   `json:"pixels"`
	ExtractedPalette []string `json:"extractedPalette"`
	BgRemovedPixels  int      `json:"bgRemovedPixels"`
}

func PreviewImageImport(st *store.ProjectStore, projectID string, p ImageImportParams) (*ImageImportPreview, error) {
	proj, err := st.GetProject(projectID)
	if err != nil {
		return nil, err
	}
	srcBuf, err := pixel.DecodeImageSource(p.FilePath, p.URL, p.Base64)
	if err != nil {
		return nil, err
	}

	removeBgMode := strings.TrimSpace(p.RemoveBg)
	if removeBgMode == "" {
		removeBgMode = "auto"
	}
	var removeBg *pixel.BgRemovalOptions
	if removeBgMode != "none" && removeBgMode != "ai" {
		tol := p.BgTolerance
		if tol <= 0 {
			tol = 24
		}
		holes := true
		if p.RemoveInteriorHoles != nil {
			holes = *p.RemoveInteriorHoles
		}
		defringe := true
		if p.Defringe != nil {
			defringe = *p.Defringe
		}
		removeBg = &pixel.BgRemovalOptions{
			Mode:                removeBgMode,
			Tolerance:           tol,
			KeyColor:            p.BgColor,
			RemoveInteriorHoles: &holes,
			Defringe:            &defringe,
			ErodeEdges:          p.ErodeEdges,
		}
	}

	var snapPalette []pixel.RGBA
	if len(p.CustomPaletteHexes) > 0 {
		for _, hex := range p.CustomPaletteHexes {
			if c, ok := pixel.ParseColor(hex, nil); ok {
				snapPalette = append(snapPalette, c)
			}
		}
	} else if p.SnapToPalette {
		for _, pc := range proj.Palette {
			if c, ok := pixel.ParseColor(pc.Hex, nil); ok {
				snapPalette = append(snapPalette, c)
			}
		}
	}

	keepAspect := true
	if p.KeepAspect != nil {
		keepAspect = *p.KeepAspect
	}
	preserveAlpha := true
	if p.PreserveAlpha != nil {
		preserveAlpha = *p.PreserveAlpha
	}

	fit := p.Fit
	if fit == "" {
		fit = "contain"
	}
	downscaleMode := p.DownscaleMode
	if downscaleMode == "" {
		downscaleMode = "area"
	}
	dither := p.Dither
	if dither == "" {
		dither = "none"
	}

	outBuf, extracted, bgRemoved := pixel.PixelateAndQuantize(srcBuf, pixel.ImportPixelOptions{
		TargetWidth:   p.TargetWidth,
		TargetHeight:  p.TargetHeight,
		KeepAspect:    keepAspect,
		Fit:           fit,
		DownscaleMode: downscaleMode,
		MaxColors:     p.MaxColors,
		SnapPalette:   snapPalette,
		Dither:        dither,
		AutoCrop:      p.AutoCrop,
		PreserveAlpha: preserveAlpha,
		RemoveBg:      removeBg,
	})
	if extracted == nil {
		extracted = []string{}
	}

	return &ImageImportPreview{
		Buffer:           outBuf,
		Width:            outBuf.Width,
		Height:           outBuf.Height,
		SourceWidth:      srcBuf.Width,
		SourceHeight:     srcBuf.Height,
		Pixels:           outBuf.ToEncoded(),
		ExtractedPalette: extracted,
		BgRemovedPixels:  bgRemoved,
	}, nil
}

func CommitImageImport(
	st *store.ProjectStore,
	projectID string,
	width, height int,
	pixelsEncoded string,
	targetArtboardID, artboardName, layerName string,
	frameIndex int,
) (pixel.Artboard, string, int, error) {
	if strings.TrimSpace(layerName) == "" {
		layerName = "Imported"
	}
	if strings.TrimSpace(targetArtboardID) != "" {
		targetAb, err := st.ResolveArtboard(projectID, targetArtboardID)
		if err != nil {
			return pixel.Artboard{}, "", 0, err
		}
		if frameIndex < 0 {
			frameIndex = 0
		}
		if frameIndex >= len(targetAb.Frames) && len(targetAb.Frames) > 0 {
			frameIndex = len(targetAb.Frames) - 1
		}
		updated, lid := targetAb, ""
		if frameIndex < len(targetAb.Frames) {
			lid = store.EmptyLayerID(targetAb.Width, targetAb.Height, targetAb.Frames[frameIndex])
		}
		if lid == "" {
			updated, lid, err = st.AddLayer(projectID, targetAb.ID, frameIndex, layerName, false, false)
			if err != nil {
				return pixel.Artboard{}, "", 0, err
			}
		}
		srcBuf := pixel.NewPixelBufferFromEncoded(width, height, pixelsEncoded)
		fitBuf := pixel.NewPixelBuffer(updated.Width, updated.Height)
		fitBuf.Blit(srcBuf, 0, 0, pixel.BlitOptions{Scale: 1, Opacity: 1, Blend: false})
		updated, err = st.SetLayerPixels(projectID, updated.ID, frameIndex, lid, fitBuf.ToEncoded(), true)
		if err != nil {
			return pixel.Artboard{}, "", 0, err
		}
		return updated, lid, frameIndex, nil
	}

	if strings.TrimSpace(artboardName) == "" {
		artboardName = "Imported Sprite"
	}
	if width <= 0 {
		width = 32
	}
	if height <= 0 {
		height = 32
	}
	created, err := st.CreateArtboard(projectID, store.CreateArtboardInput{
		Name:             artboardName,
		Kind:             "sprite",
		Width:            width,
		Height:           height,
		InitialLayerName: layerName,
	})
	if err != nil {
		return pixel.Artboard{}, "", 0, err
	}
	lid := created.Frames[0].Layers[0].ID
	updated, err := st.SetLayerPixels(projectID, created.ID, 0, lid, pixelsEncoded, false)
	if err != nil {
		return pixel.Artboard{}, "", 0, err
	}
	return updated, lid, 0, nil
}

func ResolveExportFrames(st *store.ProjectStore, projectID, artboardID, tagName, bgColor string) (pixel.Artboard, []pixel.GifFrameInput, error) {
	ab, err := st.ResolveArtboard(projectID, artboardID)
	if err != nil {
		return pixel.Artboard{}, nil, err
	}
	abMap := st.GetArtboardMapSnapshot(projectID)
	resolver := func(id string) *pixel.Artboard { return abMap[id] }
	opts := pixel.CompositeOptions{
		BackgroundColor:        bgColor,
		IncludeBackgroundColor: true,
	}

	if ab.Kind == "composite" && len(ab.Frames) <= 1 && tagName == "" {
		timeline := pixel.ComputeCompositeTimeline(&ab, resolver, 60)
		seq := make([]pixel.GifFrameInput, len(timeline))
		for i, step := range timeline {
			stepOpts := opts
			tMs := step.TimeMs
			stepOpts.TimeMs = &tMs
			seq[i] = pixel.GifFrameInput{
				Name:       fmt.Sprintf("frame_%d", i),
				DurationMs: step.DurationMs,
				Buffer:     pixel.CompositeArtboardFrame(&ab, step.FrameIndex, resolver, stepOpts),
			}
		}
		return ab, seq, nil
	}

	var indices []int
	if tagName != "" {
		var found *pixel.AnimationTag
		for i := range ab.Tags {
			if strings.EqualFold(ab.Tags[i].Name, tagName) {
				found = &ab.Tags[i]
				break
			}
		}
		if found == nil {
			return pixel.Artboard{}, nil, fmt.Errorf("animation tag not found: %s", tagName)
		}
		for i := found.FromFrame; i <= found.ToFrame && i < len(ab.Frames); i++ {
			if i >= 0 {
				indices = append(indices, i)
			}
		}
		switch found.Direction {
		case "reverse":
			for l, r := 0, len(indices)-1; l < r; l, r = l+1, r-1 {
				indices[l], indices[r] = indices[r], indices[l]
			}
		case "pingpong":
			if len(indices) > 2 {
				for i := len(indices) - 2; i >= 1; i-- {
					indices = append(indices, indices[i])
				}
			}
		}
	} else {
		for i := range ab.Frames {
			indices = append(indices, i)
		}
	}

	seq := make([]pixel.GifFrameInput, len(indices))
	for i, fi := range indices {
		f := ab.Frames[fi]
		name := f.Name
		if name == "" {
			name = fmt.Sprintf("frame_%d", fi)
		}
		seq[i] = pixel.GifFrameInput{
			Name:       name,
			DurationMs: f.DurationMs,
			Buffer:     pixel.CompositeArtboardFrame(&ab, fi, resolver, opts),
		}
	}
	return ab, seq, nil
}

type LocalExecutor struct {
	Store   *store.ProjectStore
	BaseURL string
}

func NewLocalExecutor(st *store.ProjectStore, baseURL string) *LocalExecutor {
	return &LocalExecutor{Store: st, BaseURL: strings.TrimRight(baseURL, "/")}
}

func (e *LocalExecutor) Execute(name string, args map[string]any) ToolResult {
	if args == nil {
		args = map[string]any{}
	}
	start := time.Now()
	res := e.dispatch(name, args)
	dur := time.Since(start).Milliseconds()

	pid, _ := strArg(args, "projectId")
	aid, _ := strArg(args, "artboardId")
	action, _ := strArg(args, "action")
	summary := name
	if action != "" {
		summary += "." + action
	}
	if aid != "" {
		summary += " (" + aid + ")"
	} else if n, ok := strArg(args, "name"); ok && n != "" {
		summary += " (" + n + ")"
	}
	e.Store.RecordMcpActivity(name, summary, pid, aid, dur, !res.IsError)
	return res
}

func (e *LocalExecutor) resolveProjectID(args map[string]any) (string, error) {
	if pid, ok := strArg(args, "projectId"); ok && strings.TrimSpace(pid) != "" {
		return pid, nil
	}
	projects := e.Store.ListProjects()
	if len(projects) == 0 {
		return "", errors.New("no project exists yet; create one with project_manage(action='create') first")
	}
	return projects[0].ID, nil
}

func (e *LocalExecutor) buildPreviewParts(pid, aid string, frameIndex int, mode string) (any, *ContentBlock) {
	if mode == "" || mode == "none" {
		return nil, nil
	}
	buf, err := e.Store.GetCompositeBuffer(pid, aid, frameIndex, pixel.CompositeOptions{})
	if err != nil {
		return nil, nil
	}
	if mode == "ascii" {
		proj, err := e.Store.GetProject(pid)
		if err != nil {
			return nil, nil
		}
		return pixel.BufferToAscii(buf, proj.Palette, true, nil, true), nil
	}
	if mode == "image" {
		scale := 2
		if buf.Width <= 32 {
			scale = 10
		} else if buf.Width <= 96 {
			scale = 4
		}
		pngBytes, err := pixel.EncodePNG(buf, scale, "", true)
		if err != nil {
			return nil, nil
		}
		return nil, &ContentBlock{
			Type:     "image",
			Data:     base64.StdEncoding.EncodeToString(pngBytes),
			MimeType: "image/png",
		}
	}
	return nil, nil
}

func (e *LocalExecutor) dispatch(name string, args map[string]any) ToolResult {
	switch name {
	case "project_manage":
		return e.handleProjectManage(args)
	case "artboard_manage":
		return e.handleArtboardManage(args)
	case "layer_manage":
		return e.handleLayerManage(args)
	case "frame_manage":
		return e.handleFrameManage(args)
	case "draw_batch":
		return e.handleDrawBatch(args)
	case "paint_ascii":
		return e.handlePaintAscii(args)
	case "batch_frames_draw":
		return e.handleBatchFramesDraw(args)
	case "composite_manage":
		return e.handleCompositeManage(args)
	case "inspect_artboard":
		return e.handleInspectArtboard(args)
	case "import_image":
		return e.handleImportImage(args)
	case "remove_background":
		return e.handleRemoveBackground(args)
	case "export_artboard":
		return e.handleExportArtboard(args)
	case "history_manage":
		return e.handleHistoryManage(args)
	default:
		return errorResult(fmt.Sprintf("unknown MCP tool: %s", name))
	}
}

func parsePaletteInput(raw any) []pixel.PaletteColor {
	arr, ok := raw.([]any)
	if !ok {
		return nil
	}
	var hexStrings []string
	allStrings := true
	for _, item := range arr {
		if _, ok := item.(string); !ok {
			allStrings = false
			break
		}
		hexStrings = append(hexStrings, item.(string))
	}
	if allStrings {
		return pixel.BuildPaletteFromHexes(hexStrings, "Color")
	}

	out := make([]pixel.PaletteColor, 0, len(arr))
	for i, item := range arr {
		switch v := item.(type) {
		case string:
			out = append(out, pixel.PaletteColor{
				ID:   store.NewID(3),
				Name: fmt.Sprintf("Color %d", i+1),
				Hex:  v,
				Key:  pixel.KeyForIndex(i),
			})
		case map[string]any:
			id := strVal(v, "id", store.NewID(3))
			hex := strVal(v, "hex", "#000000")
			name := strVal(v, "name", "")
			key := strVal(v, "key", pixel.KeyForIndex(i))
			out = append(out, pixel.PaletteColor{ID: id, Name: name, Hex: hex, Key: key})
		}
	}
	return out
}

func (e *LocalExecutor) handleProjectManage(args map[string]any) ToolResult {
	action := strVal(args, "action", "list")
	switch action {
	case "list":
		projects := e.Store.ListProjects()
		summaries := make([]map[string]any, len(projects))
		for i, p := range projects {
			summaries[i] = map[string]any{
				"id":            p.ID,
				"name":          p.Name,
				"defaultWidth":  p.DefaultWidth,
				"defaultHeight": p.DefaultHeight,
				"artboardCount": p.ArtboardCount,
			}
		}
		presets := make([]string, 0, len(pixel.PresetPalettes))
		for k := range pixel.PresetPalettes {
			presets = append(presets, k)
		}
		return jsonResult(map[string]any{"projects": summaries, "presets": presets})

	case "create":
		proj, err := e.Store.CreateProject(store.CreateProjectInput{
			Name:          strVal(args, "name", "New Project"),
			Description:   strVal(args, "description", ""),
			DefaultWidth:  intVal(args, "defaultWidth", 32),
			DefaultHeight: intVal(args, "defaultHeight", 32),
			GridSize:      intVal(args, "gridSize", 1),
			PresetPalette: strVal(args, "presetPalette", ""),
			Palette:       parsePaletteInput(args["palette"]),
		})
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"project": proj})

	case "get":
		pid, err := e.resolveProjectID(args)
		if err != nil {
			return errorResult(err.Error())
		}
		proj, err := e.Store.GetProject(pid)
		if err != nil {
			return errorResult(err.Error())
		}
		abs := e.Store.ListArtboards(pid)
		abList := make([]map[string]any, len(abs))
		for i, ab := range abs {
			abList[i] = map[string]any{
				"id":            ab.ID,
				"name":          ab.Name,
				"kind":          ab.Kind,
				"width":         ab.Width,
				"height":        ab.Height,
				"folder":        ab.Folder,
				"frameCount":    len(ab.Frames),
				"instanceCount": len(ab.Instances),
				"tags":          ab.Tags,
			}
		}
		return jsonResult(map[string]any{"project": proj, "artboards": abList})

	case "update":
		pid, err := e.resolveProjectID(args)
		if err != nil {
			return errorResult(err.Error())
		}
		proj, err := e.Store.UpdateProject(pid, args)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"project": proj})

	case "delete":
		pid, err := e.resolveProjectID(args)
		if err != nil {
			return errorResult(err.Error())
		}
		if err := e.Store.DeleteProject(pid); err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"deleted": true, "projectId": pid})

	case "set_palette":
		pid, err := e.resolveProjectID(args)
		if err != nil {
			return errorResult(err.Error())
		}
		pal := parsePaletteInput(args["palette"])
		proj, err := e.Store.SetProjectPalette(pid, pal)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"projectId": pid, "palette": proj.Palette})

	case "apply_preset_palette":
		pid, err := e.resolveProjectID(args)
		if err != nil {
			return errorResult(err.Error())
		}
		preset := strVal(args, "presetPalette", "")
		proj, err := e.Store.ApplyPresetPalette(pid, preset)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"projectId": pid, "palette": proj.Palette})

	default:
		return errorResult(fmt.Sprintf("unsupported project_manage action: %s", action))
	}
}

func (e *LocalExecutor) handleArtboardManage(args map[string]any) ToolResult {
	pid, err := e.resolveProjectID(args)
	if err != nil {
		return errorResult(err.Error())
	}
	action := strVal(args, "action", "")
	switch action {
	case "create":
		ab, err := e.Store.CreateArtboard(pid, store.CreateArtboardInput{
			Name:            strVal(args, "name", "Sprite"),
			Kind:            strVal(args, "kind", "sprite"),
			Width:           intVal(args, "width", 0),
			Height:          intVal(args, "height", 0),
			Folder:          strVal(args, "folder", ""),
			BackgroundColor: strVal(args, "backgroundColor", ""),
		})
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(ab, 0)})

	case "get":
		ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": CompactArtboardSummary(ab)})

	case "update":
		ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
		if err != nil {
			return errorResult(err.Error())
		}
		updated, err := e.Store.UpdateArtboard(pid, ab.ID, args)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, 0)})

	case "resize":
		ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
		if err != nil {
			return errorResult(err.Error())
		}
		w := intVal(args, "width", ab.Width)
		h := intVal(args, "height", ab.Height)
		anchor := strVal(args, "anchor", "center")
		updated, err := e.Store.ResizeArtboard(pid, ab.ID, w, h, anchor)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, 0)})

	case "duplicate":
		ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
		if err != nil {
			return errorResult(err.Error())
		}
		updated, err := e.Store.DuplicateArtboard(pid, ab.ID, strVal(args, "name", ""))
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, 0)})

	case "delete":
		ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
		if err != nil {
			return errorResult(err.Error())
		}
		if err := e.Store.DeleteArtboard(pid, ab.ID); err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"deleted": true, "artboardId": ab.ID})

	default:
		return errorResult(fmt.Sprintf("unsupported artboard_manage action: %s", action))
	}
}

func (e *LocalExecutor) handleLayerManage(args map[string]any) ToolResult {
	pid, err := e.resolveProjectID(args)
	if err != nil {
		return errorResult(err.Error())
	}
	ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
	if err != nil {
		return errorResult(err.Error())
	}
	fi := intVal(args, "frameIndex", 0)
	lid := strVal(args, "layerId", "")
	action := strVal(args, "action", "")

	switch action {
	case "add":
		updated, createdID, err := e.Store.AddLayer(
			pid,
			ab.ID,
			fi,
			strVal(args, "name", ""),
			boolVal(args, "aboveInstances", false),
			boolVal(args, "allFrames", true),
		)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"layerId": createdID, "artboard": briefArtboard(updated, fi)})

	case "update":
		updated, err := e.Store.UpdateLayer(pid, ab.ID, fi, lid, args)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, fi)})

	case "delete":
		updated, err := e.Store.DeleteLayer(pid, ab.ID, fi, lid)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, fi)})

	case "reorder":
		updated, err := e.Store.ReorderLayers(pid, ab.ID, fi, strSliceArg(args, "orderIds"))
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, fi)})

	case "duplicate":
		updated, err := e.Store.DuplicateLayer(pid, ab.ID, fi, lid)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, fi)})

	case "merge_down":
		updated, err := e.Store.MergeLayerDown(pid, ab.ID, fi, lid)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, fi)})

	case "flatten":
		updated, err := e.Store.FlattenArtboardFrame(pid, ab.ID, fi)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, fi)})

	default:
		return errorResult(fmt.Sprintf("unsupported layer_manage action: %s", action))
	}
}

func (e *LocalExecutor) handleFrameManage(args map[string]any) ToolResult {
	pid, err := e.resolveProjectID(args)
	if err != nil {
		return errorResult(err.Error())
	}
	ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
	if err != nil {
		return errorResult(err.Error())
	}
	action := strVal(args, "action", "")

	switch action {
	case "add":
		updated, newIdx, err := e.Store.AddFrame(
			pid,
			ab.ID,
			intPtrArg(args, "insertAt"),
			intVal(args, "durationMs", 120),
			strVal(args, "name", ""),
			intPtrArg(args, "cloneFromIndex"),
		)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"frameIndex": newIdx, "artboard": briefArtboard(updated, newIdx)})

	case "duplicate":
		updated, newIdx, err := e.Store.DuplicateFrame(pid, ab.ID, intVal(args, "frameIndex", 0))
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"frameIndex": newIdx, "artboard": briefArtboard(updated, newIdx)})

	case "delete":
		updated, err := e.Store.DeleteFrame(pid, ab.ID, intVal(args, "frameIndex", 0))
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, intVal(args, "frameIndex", 0))})

	case "reorder":
		updated, err := e.Store.ReorderFrames(pid, ab.ID, intVal(args, "fromIndex", 0), intVal(args, "toIndex", 0))
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, intVal(args, "frameIndex", 0))})

	case "update":
		updated, err := e.Store.UpdateFrame(pid, ab.ID, intVal(args, "frameIndex", 0), args)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, intVal(args, "frameIndex", 0))})

	case "set_tags":
		var tags []pixel.AnimationTag
		if raw, ok := args["tags"]; ok && raw != nil {
			_ = decodeStruct(raw, &tags)
		}
		for i := range tags {
			if tags[i].ID == "" {
				tags[i].ID = store.NewID(4)
			}
			if tags[i].Name == "" {
				tags[i].Name = "anim"
			}
			if tags[i].Direction == "" {
				tags[i].Direction = "forward"
			}
		}
		updated, err := e.Store.SetAnimationTags(pid, ab.ID, tags)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"tags": updated.Tags})

	case "generate_animation":
		var effect pixel.AnimationEffectOptions
		if raw, ok := args["effect"]; ok && raw != nil {
			_ = decodeStruct(raw, &effect)
		}
		if effect.Effect == "" {
			effect.Effect = "bob"
		}
		updated, err := e.Store.GenerateAnimation(
			pid,
			ab.ID,
			intVal(args, "baseFrameIndex", 0),
			boolVal(args, "replaceAll", false),
			strVal(args, "tagName", ""),
			effect,
		)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, intVal(args, "frameIndex", 0))})

	default:
		return errorResult(fmt.Sprintf("unsupported frame_manage action: %s", action))
	}
}

func (e *LocalExecutor) handleDrawBatch(args map[string]any) ToolResult {
	pid, err := e.resolveProjectID(args)
	if err != nil {
		return errorResult(err.Error())
	}
	ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
	if err != nil {
		return errorResult(err.Error())
	}

	fi := 0
	addNewFrame := false
	if s, ok := strArg(args, "frameIndex"); ok && s == "new" {
		addNewFrame = true
	} else {
		fi = intVal(args, "frameIndex", 0)
	}

	var ops []pixel.DrawOpMap
	if raw, ok := args["ops"]; ok && raw != nil {
		_ = decodeStruct(raw, &ops)
	}

	res, err := e.Store.DrawBatch(
		pid,
		ab.ID,
		fi,
		addNewFrame,
		strVal(args, "layerId", ""),
		strVal(args, "layerName", ""),
		boolVal(args, "createLayerIfMissing", true),
		strMapArg(args, "palette"),
		ops,
	)
	if err != nil {
		return errorResult(err.Error())
	}

	asciiPreview, imgBlock := e.buildPreviewParts(pid, ab.ID, res.FrameIndex, strVal(args, "returnPreview", "none"))
	payload := map[string]any{
		"artboardId":    ab.ID,
		"frameIndex":    res.FrameIndex,
		"layerId":       res.LayerID,
		"opsExecuted":   res.OpsExecuted,
		"changedPixels": res.ChangedPixels,
		"bbox":          res.BBox,
	}
	if asciiPreview != nil {
		payload["ascii"] = asciiPreview
	}
	b, _ := json.Marshal(payload)
	content := []ContentBlock{{Type: "text", Text: string(b)}}
	if imgBlock != nil {
		content = append(content, *imgBlock)
	}
	return ToolResult{Content: content}
}

func (e *LocalExecutor) handlePaintAscii(args map[string]any) ToolResult {
	var ops []pixel.DrawOpMap
	if boolVal(args, "clearFirst", false) {
		ops = append(ops, pixel.DrawOpMap{"op": "clear"})
	}
	asciiOp := pixel.DrawOpMap{
		"op":           "ascii",
		"x":            intVal(args, "x", 0),
		"y":            intVal(args, "y", 0),
		"legend":       strMapArg(args, "legend"),
		"rows":         strSliceArg(args, "rows"),
		"rle":          boolVal(args, "rle", false),
		"mirrorX":      boolVal(args, "mirrorX", false),
		"mirrorCenter": strVal(args, "mirrorCenter", "even"),
	}
	ops = append(ops, asciiOp)

	if outline := strVal(args, "autoOutlineColor", ""); outline != "" {
		ops = append(ops, pixel.DrawOpMap{
			"op":           "outline",
			"color":        outline,
			"connectivity": 4,
		})
	}
	if shadeDir, ok := strArg(args, "autoShade"); ok && shadeDir != "" {
		ops = append(ops, pixel.DrawOpMap{
			"op":       "shade",
			"light":    shadeDir,
			"strength": 0.25,
		})
	} else if boolVal(args, "autoShade", false) {
		ops = append(ops, pixel.DrawOpMap{
			"op":       "shade",
			"light":    "top-left",
			"strength": 0.25,
		})
	}

	nextArgs := make(map[string]any, len(args)+1)
	for k, v := range args {
		nextArgs[k] = v
	}
	nextArgs["ops"] = ops
	return e.handleDrawBatch(nextArgs)
}

func (e *LocalExecutor) handleBatchFramesDraw(args map[string]any) ToolResult {
	pid, err := e.resolveProjectID(args)
	if err != nil {
		return errorResult(err.Error())
	}
	ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
	if err != nil {
		return errorResult(err.Error())
	}

	var specs []store.FrameDrawSpec
	if raw, ok := args["frames"]; ok && raw != nil {
		_ = decodeStruct(raw, &specs)
	}
	updated, changed, err := e.Store.BatchFramesDraw(pid, ab.ID, strMapArg(args, "palette"), specs)
	if err != nil {
		return errorResult(err.Error())
	}

	payload := map[string]any{
		"artboardId":         updated.ID,
		"frameCount":         len(updated.Frames),
		"totalChangedPixels": changed,
	}
	b, _ := json.Marshal(payload)
	content := []ContentBlock{{Type: "text", Text: string(b)}}

	if strVal(args, "returnPreview", "none") == "image" {
		abMap := e.Store.GetArtboardMapSnapshot(pid)
		cFrames := make([]pixel.ContactFrame, len(updated.Frames))
		for i, f := range updated.Frames {
			cFrames[i] = pixel.ContactFrame{
				Index:      i,
				DurationMs: f.DurationMs,
				Buffer:     pixel.CompositeArtboardFrame(&updated, i, func(id string) *pixel.Artboard { return abMap[id] }, pixel.CompositeOptions{}),
			}
		}
		if pngBytes, err := pixel.RenderContactSheetPNG(cFrames, 0, 0); err == nil {
			content = append(content, ContentBlock{
				Type:     "image",
				Data:     base64.StdEncoding.EncodeToString(pngBytes),
				MimeType: "image/png",
			})
		}
	}
	return ToolResult{Content: content}
}

func parsePlaceInstanceInput(args map[string]any) store.PlaceInstanceInput {
	var opacity *float64
	if f, ok := floatArg(args, "opacity"); ok {
		opacity = &f
	}
	return store.PlaceInstanceInput{
		SourceArtboardID: strVal(args, "sourceArtboardId", ""),
		Name:             strVal(args, "name", ""),
		X:                intPtrArg(args, "x"),
		Y:                intPtrArg(args, "y"),
		Scale:            intVal(args, "scale", 1),
		FlipX:            boolVal(args, "flipX", false),
		FlipY:            boolVal(args, "flipY", false),
		Rotation:         intVal(args, "rotation", 0),
		Opacity:          opacity,
		ZIndex:           intPtrArg(args, "zIndex"),
		FrameMode:        strVal(args, "frameMode", "fixed"),
		FrameIndex:       intVal(args, "frameIndex", 0),
	}
}

func (e *LocalExecutor) handleCompositeManage(args map[string]any) ToolResult {
	pid, err := e.resolveProjectID(args)
	if err != nil {
		return errorResult(err.Error())
	}
	ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
	if err != nil {
		return errorResult(err.Error())
	}
	action := strVal(args, "action", "")

	switch action {
	case "place":
		updated, inst, err := e.Store.PlaceInstance(pid, ab.ID, parsePlaceInstanceInput(args))
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"instance": inst, "instanceCount": len(updated.Instances)})

	case "batch_place":
		rawList, _ := args["instances"].([]any)
		items := make([]store.PlaceInstanceInput, 0, len(rawList))
		for _, raw := range rawList {
			if m, ok := raw.(map[string]any); ok {
				items = append(items, parsePlaceInstanceInput(m))
			}
		}
		updated, added, err := e.Store.BatchPlaceInstances(pid, ab.ID, items)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"addedCount": len(added), "instanceCount": len(updated.Instances)})

	case "update":
		updated, err := e.Store.UpdateInstance(pid, ab.ID, strVal(args, "instanceId", ""), args)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"instances": updated.Instances})

	case "remove":
		updated, err := e.Store.RemoveInstance(pid, ab.ID, strVal(args, "instanceId", ""))
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"instanceCount": len(updated.Instances)})

	case "layout":
		updated, err := e.Store.LayoutInstances(
			pid,
			ab.ID,
			strVal(args, "layoutMode", "grid"),
			strSliceArg(args, "instanceIds"),
			strVal(args, "sourceArtboardId", ""),
			intVal(args, "startX", 0),
			intVal(args, "startY", 0),
			intVal(args, "gapX", 4),
			intVal(args, "gapY", 4),
			intVal(args, "columns", 0),
			intVal(args, "scale", 1),
		)
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"instanceCount": len(updated.Instances), "instances": updated.Instances})

	case "flatten":
		updated, err := e.Store.FlattenComposite(pid, ab.ID, intVal(args, "frameIndex", 0), boolVal(args, "keepInstances", false))
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{"artboard": briefArtboard(updated, intVal(args, "frameIndex", 0))})

	default:
		return errorResult(fmt.Sprintf("unsupported composite_manage action: %s", action))
	}
}

func (e *LocalExecutor) handleInspectArtboard(args map[string]any) ToolResult {
	pid, err := e.resolveProjectID(args)
	if err != nil {
		return errorResult(err.Error())
	}
	proj, err := e.Store.GetProject(pid)
	if err != nil {
		return errorResult(err.Error())
	}
	ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
	if err != nil {
		return errorResult(err.Error())
	}
	mode := strVal(args, "mode", "summary")
	fi := intVal(args, "frameIndex", 0)

	switch mode {
	case "summary":
		buf, err := e.Store.GetCompositeBuffer(pid, ab.ID, fi, pixel.CompositeOptions{})
		if err != nil {
			return errorResult(err.Error())
		}
		return jsonResult(map[string]any{
			"artboard":  CompactArtboardSummary(ab),
			"bbox":      buf.BoundingBox(),
			"topColors": buf.ColorHistogram(12),
		})

	case "ascii":
		var buf *pixel.PixelBuffer
		if lid := strVal(args, "layerId", ""); lid != "" {
			if len(ab.Frames) == 0 {
				return errorResult("artboard has no frames")
			}
			clamped := max(0, min(len(ab.Frames)-1, fi))
			for _, l := range ab.Frames[clamped].Layers {
				if l.ID == lid {
					buf = pixel.NewPixelBufferFromEncoded(ab.Width, ab.Height, l.Pixels)
					break
				}
			}
			if buf == nil {
				return errorResult(fmt.Sprintf("layer not found: %s", lid))
			}
		} else {
			var err error
			buf, err = e.Store.GetCompositeBuffer(pid, ab.ID, fi, pixel.CompositeOptions{})
			if err != nil {
				return errorResult(err.Error())
			}
		}
		var region *pixel.BBox
		if raw, ok := args["region"]; ok && raw != nil {
			var r pixel.BBox
			if decodeStruct(raw, &r) == nil && r.W > 0 && r.H > 0 {
				region = &r
			}
		}
		ascii := pixel.BufferToAscii(buf, proj.Palette, boolVal(args, "crop", true), region, boolVal(args, "rle", true))
		return jsonResult(map[string]any{
			"artboardId":     ab.ID,
			"frameIndex":     fi,
			"x":              ascii.X,
			"y":              ascii.Y,
			"width":          ascii.Width,
			"height":         ascii.Height,
			"legend":         ascii.Legend,
			"rows":           ascii.Rows,
			"nonEmptyPixels": ascii.NonEmptyPixels,
		})

	case "image":
		buf, err := e.Store.GetCompositeBuffer(pid, ab.ID, fi, pixel.CompositeOptions{})
		if err != nil {
			return errorResult(err.Error())
		}
		scale, ok := intArg(args, "scale")
		if !ok {
			if buf.Width <= 32 {
				scale = 10
			} else if buf.Width <= 96 {
				scale = 4
			} else {
				scale = 2
			}
		}
		pngBytes, err := pixel.EncodePNG(buf, scale, "", boolVal(args, "showGrid", true))
		if err != nil {
			return errorResult(err.Error())
		}
		meta, _ := json.Marshal(map[string]any{
			"artboardId": ab.ID,
			"width":      ab.Width,
			"height":     ab.Height,
			"frameIndex": fi,
			"scale":      scale,
			"bbox":       buf.BoundingBox(),
		})
		return ToolResult{
			Content: []ContentBlock{
				{Type: "text", Text: string(meta)},
				{Type: "image", Data: base64.StdEncoding.EncodeToString(pngBytes), MimeType: "image/png"},
			},
		}

	case "contact_sheet":
		abMap := e.Store.GetArtboardMapSnapshot(pid)
		resolver := func(id string) *pixel.Artboard { return abMap[id] }
		var frames []pixel.ContactFrame
		if ab.Kind == "composite" && len(ab.Frames) <= 1 {
			timeline := pixel.ComputeCompositeTimeline(&ab, resolver, 16)
			frames = make([]pixel.ContactFrame, len(timeline))
			for i, step := range timeline {
				tMs := step.TimeMs
				frames[i] = pixel.ContactFrame{
					Index:      i,
					DurationMs: step.DurationMs,
					Buffer:     pixel.CompositeArtboardFrame(&ab, step.FrameIndex, resolver, pixel.CompositeOptions{TimeMs: &tMs}),
				}
			}
		} else {
			frames = make([]pixel.ContactFrame, len(ab.Frames))
			for i, f := range ab.Frames {
				frames[i] = pixel.ContactFrame{
					Index:      i,
					DurationMs: f.DurationMs,
					Buffer:     pixel.CompositeArtboardFrame(&ab, i, resolver, pixel.CompositeOptions{}),
				}
			}
		}
		pngBytes, err := pixel.RenderContactSheetPNG(frames, intVal(args, "scale", 0), 0)
		if err != nil {
			return errorResult(err.Error())
		}
		meta, _ := json.Marshal(map[string]any{
			"artboardId": ab.ID,
			"frameCount": len(frames),
			"width":      ab.Width,
			"height":     ab.Height,
		})
		return ToolResult{
			Content: []ContentBlock{
				{Type: "text", Text: string(meta)},
				{Type: "image", Data: base64.StdEncoding.EncodeToString(pngBytes), MimeType: "image/png"},
			},
		}

	default:
		return errorResult(fmt.Sprintf("unknown inspect_artboard mode: %s", mode))
	}
}

func (e *LocalExecutor) handleImportImage(args map[string]any) ToolResult {
	pid, err := e.resolveProjectID(args)
	if err != nil {
		return errorResult(err.Error())
	}
	var p ImageImportParams
	_ = decodeStruct(args, &p)
	if p.FilePath, err = hostPath(p.FilePath, runtime.GOOS); err != nil {
		return errorResult(err.Error())
	}

	artboardName := strVal(args, "artboardName", "")
	if artboardName == "" && p.FilePath != "" {
		base := filepath.Base(p.FilePath)
		artboardName = strings.TrimSuffix(base, filepath.Ext(base))
	}
	_, hasW := intArg(args, "frameWidth")
	_, hasH := intArg(args, "frameHeight")
	if hasW || hasH || boolVal(args, "allFrames", false) {
		return e.importFrames(pid, p, args, artboardName)
	}

	preview, err := PreviewImageImport(e.Store, pid, p)
	if err != nil {
		return errorResult(err.Error())
	}

	ab, lid, fi, err := CommitImageImport(
		e.Store,
		pid,
		preview.Width,
		preview.Height,
		preview.Pixels,
		strVal(args, "targetArtboardId", ""),
		artboardName,
		strVal(args, "layerName", "Imported"),
		intVal(args, "frameIndex", 0),
	)
	if err != nil {
		return errorResult(err.Error())
	}

	asciiPreview, imgBlock := e.buildPreviewParts(pid, ab.ID, fi, strVal(args, "returnPreview", "none"))
	payload := map[string]any{
		"artboard":         briefArtboard(ab, fi),
		"layerId":          lid,
		"sourceSize":       map[string]int{"width": preview.SourceWidth, "height": preview.SourceHeight},
		"bgRemovedPixels":  preview.BgRemovedPixels,
		"extractedPalette": preview.ExtractedPalette[:min(8, len(preview.ExtractedPalette))],
	}
	if asciiPreview != nil {
		payload["ascii"] = asciiPreview
	}
	b, _ := json.Marshal(payload)
	content := []ContentBlock{{Type: "text", Text: string(b)}}
	if imgBlock != nil {
		content = append(content, *imgBlock)
	}
	return ToolResult{Content: content}
}

func (e *LocalExecutor) handleRemoveBackground(args map[string]any) ToolResult {
	pid, err := e.resolveProjectID(args)
	if err != nil {
		return errorResult(err.Error())
	}
	ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
	if err != nil {
		return errorResult(err.Error())
	}
	fi := intVal(args, "frameIndex", 0)
	mode := strVal(args, "mode", "auto")
	if mode == "none" || mode == "ai" {
		return errorResult(fmt.Sprintf("mode '%s' is not supported here; use auto, color-key, magic-wand, checkerboard, or saliency", mode))
	}
	tol := 24.0
	if f, ok := floatArg(args, "tolerance"); ok {
		tol = f
	}
	contig := boolVal(args, "contiguous", true)
	holes := boolVal(args, "removeInteriorHoles", true)
	defringe := boolVal(args, "defringe", true)
	var seeds [][2]int
	if raw, ok := args["seedPoints"]; ok && raw != nil {
		_ = decodeStruct(raw, &seeds)
	}

	updated, removed, colors, err := e.Store.RemoveBackground(
		pid,
		ab.ID,
		fi,
		strVal(args, "layerId", ""),
		boolVal(args, "allFrames", false),
		pixel.BgRemovalOptions{
			Mode:                mode,
			Tolerance:           tol,
			KeyColor:            strVal(args, "keyColor", ""),
			SeedPoints:          seeds,
			Contiguous:          &contig,
			RemoveInteriorHoles: &holes,
			Defringe:            &defringe,
			ErodeEdges:          intVal(args, "erodeEdges", 0),
		},
	)
	if err != nil {
		return errorResult(err.Error())
	}

	asciiPreview, imgBlock := e.buildPreviewParts(pid, updated.ID, fi, strVal(args, "returnPreview", "none"))
	payload := map[string]any{
		"artboardId":     updated.ID,
		"removedPixels":  removed,
		"detectedColors": colors,
	}
	if asciiPreview != nil {
		payload["ascii"] = asciiPreview
	}
	b, _ := json.Marshal(payload)
	content := []ContentBlock{{Type: "text", Text: string(b)}}
	if imgBlock != nil {
		content = append(content, *imgBlock)
	}
	return ToolResult{Content: content}
}

func saveExportBytes(exportsDir, filename string, data []byte, extraOutputPath string) (string, string, error) {
	if err := os.MkdirAll(exportsDir, 0o755); err != nil {
		return "", "", err
	}
	exportFile := filepath.Join(exportsDir, filename)
	if err := os.WriteFile(exportFile, data, 0o644); err != nil {
		return "", "", err
	}
	extra := ""
	if extraOutputPath != "" {
		absExtra, err := filepath.Abs(extraOutputPath)
		if err != nil {
			absExtra = extraOutputPath
		}
		if err := os.MkdirAll(filepath.Dir(absExtra), 0o755); err != nil {
			return "", "", err
		}
		if err := os.WriteFile(absExtra, data, 0o644); err != nil {
			return "", "", err
		}
		extra = absExtra
	}
	return exportFile, extra, nil
}

func (e *LocalExecutor) handleExportArtboard(args map[string]any) ToolResult {
	pid, err := e.resolveProjectID(args)
	if err != nil {
		return errorResult(err.Error())
	}
	ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
	if err != nil {
		return errorResult(err.Error())
	}
	format := strings.ToLower(strVal(args, "format", "png"))
	scale := max(1, min(32, intVal(args, "scale", 1)))
	bgColor := strVal(args, "backgroundColor", "")
	outputPath, err := hostPath(strVal(args, "outputPath", ""), runtime.GOOS)
	if err != nil {
		return errorResult(err.Error())
	}
	includeImage := boolVal(args, "includeImage", false)
	safeName := SanitizeFilename(ab.Name)

	switch format {
	case "png":
		fi := intVal(args, "frameIndex", 0)
		buf, err := e.Store.GetCompositeBuffer(pid, ab.ID, fi, pixel.CompositeOptions{
			BackgroundColor:        bgColor,
			IncludeBackgroundColor: true,
		})
		if err != nil {
			return errorResult(err.Error())
		}
		pngBytes, err := pixel.EncodePNG(buf, scale, bgColor, false)
		if err != nil {
			return errorResult(err.Error())
		}
		filename := fmt.Sprintf("%s_%s_f%d_%dx.png", safeName, ab.ID, fi, scale)
		expFile, extraFile, err := saveExportBytes(e.Store.ExportsDir(), filename, pngBytes, outputPath)
		if err != nil {
			return errorResult(err.Error())
		}
		chosenPath := expFile
		if extraFile != "" {
			chosenPath = extraFile
		}
		payload, _ := json.Marshal(map[string]any{
			"format":      "png",
			"width":       buf.Width * scale,
			"height":      buf.Height * scale,
			"filePath":    chosenPath,
			"downloadUrl": fmt.Sprintf("%s/api/exports/%s", e.BaseURL, filepath.Base(expFile)),
		})
		content := []ContentBlock{{Type: "text", Text: string(payload)}}
		if includeImage {
			content = append(content, ContentBlock{
				Type:     "image",
				Data:     base64.StdEncoding.EncodeToString(pngBytes),
				MimeType: "image/png",
			})
		}
		return ToolResult{Content: content}

	case "gif":
		_, seq, err := ResolveExportFrames(e.Store, pid, ab.ID, strVal(args, "tag", ""), bgColor)
		if err != nil {
			return errorResult(err.Error())
		}
		gifBytes, err := pixel.EncodeAnimatedGIF(seq, scale, bgColor, 0)
		if err != nil {
			return errorResult(err.Error())
		}
		filename := fmt.Sprintf("%s_%s_%dx.gif", safeName, ab.ID, scale)
		expFile, extraFile, err := saveExportBytes(e.Store.ExportsDir(), filename, gifBytes, outputPath)
		if err != nil {
			return errorResult(err.Error())
		}
		chosenPath := expFile
		if extraFile != "" {
			chosenPath = extraFile
		}
		return jsonResult(map[string]any{
			"format":      "gif",
			"frameCount":  len(seq),
			"width":       ab.Width * scale,
			"height":      ab.Height * scale,
			"bytes":       len(gifBytes),
			"filePath":    chosenPath,
			"downloadUrl": fmt.Sprintf("%s/api/exports/%s", e.BaseURL, filepath.Base(expFile)),
		})

	case "spritesheet":
		_, seq, err := ResolveExportFrames(e.Store, pid, ab.ID, strVal(args, "tag", ""), bgColor)
		if err != nil {
			return errorResult(err.Error())
		}
		cols := intVal(args, "columns", len(seq))
		padding := intVal(args, "padding", 0)
		sheetBuf, meta, err := pixel.PackSpriteSheet(seq, ab.ID, ab.Name, cols, padding, scale, ab.Tags)
		if err != nil {
			return errorResult(err.Error())
		}
		pngBytes, err := pixel.EncodePNG(sheetBuf, 1, bgColor, false)
		if err != nil {
			return errorResult(err.Error())
		}
		filename := fmt.Sprintf("%s_%s_sheet_%dx.png", safeName, ab.ID, scale)
		expFile, extraFile, err := saveExportBytes(e.Store.ExportsDir(), filename, pngBytes, outputPath)
		if err != nil {
			return errorResult(err.Error())
		}
		jsonFilename := strings.TrimSuffix(filename, ".png") + ".json"
		extraJSON := ""
		if outputPath != "" {
			extraJSON = strings.TrimSuffix(outputPath, filepath.Ext(outputPath)) + ".json"
		}
		metaBytes, _ := json.MarshalIndent(meta, "", "  ")
		_, _, _ = saveExportBytes(e.Store.ExportsDir(), jsonFilename, metaBytes, extraJSON)

		chosenPath := expFile
		if extraFile != "" {
			chosenPath = extraFile
		}
		payload, _ := json.Marshal(map[string]any{
			"format":      "spritesheet",
			"filePath":    chosenPath,
			"downloadUrl": fmt.Sprintf("%s/api/exports/%s", e.BaseURL, filepath.Base(expFile)),
			"metadata":    meta,
		})
		content := []ContentBlock{{Type: "text", Text: string(payload)}}
		if includeImage {
			content = append(content, ContentBlock{
				Type:     "image",
				Data:     base64.StdEncoding.EncodeToString(pngBytes),
				MimeType: "image/png",
			})
		}
		return ToolResult{Content: content}

	default:
		return errorResult(fmt.Sprintf("unsupported export format: %s", format))
	}
}

func (e *LocalExecutor) handleHistoryManage(args map[string]any) ToolResult {
	pid, err := e.resolveProjectID(args)
	if err != nil {
		return errorResult(err.Error())
	}
	ab, err := e.Store.ResolveArtboard(pid, strVal(args, "artboardId", ""))
	if err != nil {
		return errorResult(err.Error())
	}
	action := strVal(args, "action", "undo")
	var updated pixel.Artboard
	if action == "redo" {
		updated, err = e.Store.Redo(pid, ab.ID)
	} else {
		updated, err = e.Store.Undo(pid, ab.ID)
	}
	if err != nil {
		return errorResult(err.Error())
	}
	canUndo, canRedo := e.Store.GetHistoryState(ab.ID)
	return jsonResult(map[string]any{
		"action":   action,
		"artboard": briefArtboard(updated, 0),
		"history":  map[string]bool{"canUndo": canUndo, "canRedo": canRedo},
	})
}

// HybridStdioExecutor routes MCP calls to a live SpriteForge GUI server discovered
// via SPRITE_MAKER_SERVER_URL or <dataDir>/.runtime.json, falling back to direct disk access.
type HybridStdioExecutor struct {
	dataDir    string
	client     *http.Client
	mu         sync.Mutex
	localStore *store.ProjectStore
}

func NewHybridStdioExecutor(dataDir string) *HybridStdioExecutor {
	return &HybridStdioExecutor{
		dataDir: dataDir,
		client: &http.Client{
			Timeout: 30 * time.Second,
			Transport: &http.Transport{
				DialContext: (&net.Dialer{Timeout: 1500 * time.Millisecond}).DialContext,
			},
		},
	}
}

func (h *HybridStdioExecutor) resolveLiveURL() string {
	if envURL := strings.TrimSpace(os.Getenv("SPRITE_MAKER_SERVER_URL")); envURL != "" {
		return strings.TrimRight(envURL, "/")
	}
	if info := store.ReadRuntimeInfo(h.dataDir); info != nil {
		return strings.TrimRight(info.URL, "/")
	}
	return ""
}

func (h *HybridStdioExecutor) Execute(name string, args map[string]any) ToolResult {
	if args == nil {
		args = map[string]any{}
	}
	if liveURL := h.resolveLiveURL(); liveURL != "" {
		bodyBytes, _ := json.Marshal(map[string]any{
			"name": name,
			"args": args,
		})
		resp, err := h.client.Post(liveURL+"/api/mcp/exec", "application/json", bytes.NewReader(bodyBytes))
		if err == nil {
			defer resp.Body.Close()
			if resp.StatusCode >= 200 && resp.StatusCode < 300 {
				var out ToolResult
				if json.NewDecoder(resp.Body).Decode(&out) == nil && len(out.Content) > 0 {
					return out
				}
			}
		}
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	if h.localStore == nil {
		st, err := store.NewProjectStore(h.dataDir, true)
		if err != nil {
			return errorResult(fmt.Sprintf("failed to open workspace %s: %v", h.dataDir, err))
		}
		h.localStore = st
	}
	return NewLocalExecutor(h.localStore, "").Execute(name, args)
}
