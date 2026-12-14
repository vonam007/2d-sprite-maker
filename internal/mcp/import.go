package mcp

import (
	"encoding/base64"
	"errors"
	"os"

	"github.com/vonam007/2d-sprite-maker/internal/pixel"
	"github.com/vonam007/2d-sprite-maker/internal/store"
)

// importFrames handles the multi-frame forms of import_image: a sprite sheet
// (frameWidth + frameHeight) or an animated GIF (allFrames).
func (e *LocalExecutor) importFrames(pid string, p ImageImportParams, args map[string]any, artboardName string) ToolResult {
	if p.AutoCrop {
		return errorResult("autoCrop would misalign animation frames; omit it for multi-frame imports")
	}
	var frames []*pixel.PixelBuffer
	var durations []int
	var err error
	frameW, frameH := intVal(args, "frameWidth", 0), intVal(args, "frameHeight", 0)
	switch {
	case frameW != 0 || frameH != 0:
		var sheet *pixel.PixelBuffer
		if sheet, err = pixel.DecodeImageSource(p.FilePath, p.URL, p.Base64); err == nil {
			frames, err = pixel.SliceSheet(sheet, frameW, frameH)
		}
	case p.FilePath != "":
		var raw []byte
		if raw, err = os.ReadFile(p.FilePath); err == nil {
			frames, durations, err = pixel.DecodeGifFrames(raw)
		}
	default:
		err = errors.New("allFrames needs a GIF given as filePath")
	}
	if err != nil {
		return errorResult(err.Error())
	}
	if artboardName == "" {
		artboardName = "Imported Sprite"
	}

	target := strVal(args, "targetArtboardId", "")
	start := 0
	if target != "" {
		start = max(0, intVal(args, "frameIndex", 0))
	}
	buffers := make([]*pixel.PixelBuffer, len(frames))
	for i, frame := range frames {
		png, err := pixel.EncodePNG(frame, 1, "", false)
		if err != nil {
			return errorResult(err.Error())
		}
		fp := p
		fp.FilePath, fp.URL, fp.Base64 = "", "", base64.StdEncoding.EncodeToString(png)
		preview, err := PreviewImageImport(e.Store, pid, fp)
		if err != nil {
			return errorResult(err.Error())
		}
		buffers[i] = preview.Buffer
	}
	if d := intVal(args, "durationMs", 0); d > 0 {
		durations = make([]int, len(buffers))
		for i := range durations {
			durations[i] = d
		}
	}

	layerName := strVal(args, "layerName", "Imported")
	var ab pixel.Artboard
	if target == "" {
		ab, err = e.Store.CreateArtboard(pid, store.CreateArtboardInput{
			Name: artboardName, Kind: "sprite", InitialLayerName: layerName,
			Width: buffers[0].Width, Height: buffers[0].Height,
		})
	} else {
		ab, err = e.Store.ResolveArtboard(pid, target)
	}
	if err != nil {
		return errorResult(err.Error())
	}
	if ab, err = e.Store.ImportFrames(pid, ab.ID, layerName, start, buffers, durations); err != nil {
		return errorResult(err.Error())
	}

	content := jsonResult(map[string]any{
		"artboard":       briefArtboard(ab, start),
		"importedFrames": len(frames),
	}).Content
	if strVal(args, "returnPreview", "none") == "image" {
		if res := e.handleInspectArtboard(map[string]any{"projectId": pid, "artboardId": ab.ID, "mode": "contact_sheet"}); !res.IsError {
			content = append(content, res.Content[len(res.Content)-1])
		}
	}
	return ToolResult{Content: content}
}
