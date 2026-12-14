package mcp

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
)

const ProtocolVersion = "2024-11-05"

type ToolDefinition struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
}

func prop(t, desc string, extra ...map[string]any) map[string]any {
	m := map[string]any{"type": t}
	if desc != "" {
		m["description"] = desc
	}
	for _, ex := range extra {
		for k, v := range ex {
			m[k] = v
		}
	}
	return m
}

func objSchema(props map[string]any, required ...string) map[string]any {
	s := map[string]any{
		"type":       "object",
		"properties": props,
	}
	if len(required) > 0 {
		s["required"] = required
	}
	return s
}

func ToolDefinitions() []ToolDefinition {
	return []ToolDefinition{
		{
			Name:        "project_manage",
			Description: "Manage pixel-art projects and shared palettes. Actions: list, create, get, update, delete, set_palette, apply_preset_palette (presets: pico8, sweetie16, endesga32, dawnbringer16, gameboy, nes, apollo, pastel16).",
			InputSchema: objSchema(map[string]any{
				"action":        prop("string", "Action to perform", map[string]any{"enum": []string{"list", "create", "get", "update", "delete", "set_palette", "apply_preset_palette"}}),
				"projectId":     prop("string", "Project ID (defaults to first project)"),
				"name":          prop("string", "Project name"),
				"description":   prop("string", "Project description"),
				"defaultWidth":  prop("integer", "Default sprite width"),
				"defaultHeight": prop("integer", "Default sprite height"),
				"gridSize":      prop("integer", "Canvas grid step"),
				"presetPalette": prop("string", "Preset palette name"),
				"palette":       prop("array", "Array of hex strings or {id, name, hex, key} palette entries"),
			}, "action"),
		},
		{
			Name:        "artboard_manage",
			Description: "Create, inspect, resize, duplicate, or delete sprite or composite artboards in a project.",
			InputSchema: objSchema(map[string]any{
				"action":          prop("string", "Action to perform", map[string]any{"enum": []string{"create", "get", "update", "resize", "duplicate", "delete"}}),
				"projectId":       prop("string", "Project ID"),
				"artboardId":      prop("string", "Artboard ID or exact name"),
				"name":            prop("string", "Artboard name"),
				"kind":            prop("string", "Artboard kind", map[string]any{"enum": []string{"sprite", "composite"}}),
				"width":           prop("integer", "Width in pixels (1-2048)"),
				"height":          prop("integer", "Height in pixels (1-2048)"),
				"anchor":          prop("string", "Resize anchor", map[string]any{"enum": []string{"top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"}}),
				"folder":          prop("string", "Sidebar folder path"),
				"backgroundColor": prop("string", "Optional background hex color"),
			}, "action"),
		},
		{
			Name:        "layer_manage",
			Description: "Manage artboard layers (including aboveInstances foreground flag on composite artboards).",
			InputSchema: objSchema(map[string]any{
				"action":         prop("string", "Layer action", map[string]any{"enum": []string{"add", "update", "delete", "reorder", "duplicate", "merge_down", "flatten"}}),
				"projectId":      prop("string", "Project ID"),
				"artboardId":     prop("string", "Artboard ID or exact name"),
				"frameIndex":     prop("integer", "Frame index (default 0)"),
				"layerId":        prop("string", "Target layer ID"),
				"name":           prop("string", "Layer name"),
				"visible":        prop("boolean", "Visibility flag"),
				"locked":         prop("boolean", "Locked flag"),
				"opacity":        prop("number", "Opacity 0.0-1.0"),
				"aboveInstances": prop("boolean", "Render above composite instances"),
				"allFrames":      prop("boolean", "Apply add across all frames"),
				"orderIds":       prop("array", "Layer IDs bottom-to-top", map[string]any{"items": prop("string", "")}),
			}, "action", "artboardId"),
		},
		{
			Name:        "frame_manage",
			Description: "Manage animation frames, tags, and procedural animation generators (bob, shake, blink, scroll, palette_cycle, fade, rotate_90).",
			InputSchema: objSchema(map[string]any{
				"action":         prop("string", "Frame action", map[string]any{"enum": []string{"add", "duplicate", "delete", "reorder", "update", "set_tags", "generate_animation"}}),
				"projectId":      prop("string", "Project ID"),
				"artboardId":     prop("string", "Artboard ID or exact name"),
				"frameIndex":     prop("integer", "Frame index"),
				"insertAt":       prop("integer", "Insertion index"),
				"cloneFromIndex": prop("integer", "Frame index to clone"),
				"fromIndex":      prop("integer", "Source frame index for reorder"),
				"toIndex":        prop("integer", "Destination frame index for reorder"),
				"name":           prop("string", "Frame name"),
				"durationMs":     prop("integer", "Frame duration in milliseconds (>= 20)"),
				"tags":           prop("array", "Animation tag objects {name, fromFrame, toFrame, direction, color}"),
				"baseFrameIndex": prop("integer", "Base frame for generate_animation"),
				"replaceAll":     prop("boolean", "Replace existing frames in generate_animation"),
				"tagName":        prop("string", "Tag name to create for generated frames"),
				"effect":         prop("object", "Procedural effect options {effect, frameCount, amplitude, offsets, durationMs, flashColor, dxPerFrame, dyPerFrame, colors, fromOpacity, toOpacity}"),
			}, "action", "artboardId"),
		},
		{
			Name: "draw_batch",
			Description: "Execute an atomic batch of drawing ops on a layer. Each op is {op, ...fields}; colors are hex or a palette key. " +
				"clear{color?} pixels{points} line{x1,y1,x2,y2,color,thickness?} rect{x,y,w,h,color,fill?,radius?} ellipse{cx,cy,rx,ry,color,fill?} " +
				"polygon{points,color,fill?} bezier{points,color,thickness?} fill{x,y,color,tolerance?} ascii{x,y,rows,legend?,rle?,mirrorX?} " +
				"gradient{from,to,x?,y?,w?,h?,direction?,dither?} dither_fill{colorA,colorB,x?,y?,w?,h?,pattern?} outline{color,connectivity?,inside?} " +
				"shade{light?,strength?} replace_color{from,to} mirror{axis,sourceHalf?} shift{dx,dy,wrap?} flip{axis} rotate90{steps} " +
				"copy_region{sourceArtboardId,sx,sy,sw,sh,dx,dy} text{x,y,text,color,scale?} remove_bg{mode?,tolerance?}.",
			InputSchema: objSchema(map[string]any{
				"projectId":            prop("string", "Project ID"),
				"artboardId":           prop("string", "Artboard ID or exact name"),
				"frameIndex":           map[string]any{"description": "Frame index (0-based) or 'new'"},
				"layerId":              prop("string", "Target layer ID"),
				"layerName":            prop("string", "Target layer name (created if missing when createLayerIfMissing is true)"),
				"createLayerIfMissing": prop("boolean", "Auto-create missing named layer"),
				"palette":              prop("object", `Local 1-char legend e.g. {"g":"#38b764","k":"#1a1c2c"}`),
				"ops":                  prop("array", "List of DrawOp objects", map[string]any{"items": prop("object", "")}),
				"returnPreview":        prop("string", "Optional preview after drawing", map[string]any{"enum": []string{"none", "ascii", "image"}}),
			}, "artboardId", "ops"),
		},
		{
			Name:        "paint_ascii",
			Description: `Ultra-compact token-minimal ASCII sprite painter with optional RLE ("4.3a"), horizontal symmetry (mirrorX), autoOutlineColor, and autoShade ("top-left"). "." skips, "!" erases.`,
			InputSchema: objSchema(map[string]any{
				"projectId":        prop("string", "Project ID"),
				"artboardId":       prop("string", "Artboard ID or exact name"),
				"frameIndex":       map[string]any{"description": "Frame index or 'new'"},
				"layerId":          prop("string", "Layer ID"),
				"layerName":        prop("string", "Layer name"),
				"x":                prop("integer", "Top-left X offset"),
				"y":                prop("integer", "Top-left Y offset"),
				"legend":           prop("object", "1-character color legend mapping symbol to hex"),
				"rows":             prop("array", "Rows of ASCII pixel art strings", map[string]any{"items": prop("string", "")}),
				"rle":              prop("boolean", `Enable RLE row decoding e.g. "4.3a"`),
				"mirrorX":          prop("boolean", "Mirror left-half rows onto right side"),
				"mirrorCenter":     prop("string", "Mirror axis parity", map[string]any{"enum": []string{"even", "odd"}}),
				"clearFirst":       prop("boolean", "Clear target layer before painting"),
				"autoOutlineColor": prop("string", "Automatically trace 4-connected outline with hex color"),
				"autoShade":        map[string]any{"description": "Auto-shade sprite (true or light direction top-left/top/top-right/left/right)"},
				"returnPreview":    prop("string", "Optional preview", map[string]any{"enum": []string{"none", "ascii", "image"}}),
			}, "artboardId", "legend", "rows"),
		},
		{
			Name:        "batch_frames_draw",
			Description: "Create/clone/draw multiple animation frames in one round-trip for ultra-fast animation authoring.",
			InputSchema: objSchema(map[string]any{
				"projectId":     prop("string", "Project ID"),
				"artboardId":    prop("string", "Artboard ID or exact name"),
				"palette":       prop("object", "Shared 1-char color legend"),
				"frames":        prop("array", "Per-frame specs: {frameIndex?, cloneFrom?, durationMs?, layerId?, layerName?, ops}", map[string]any{"items": prop("object", "")}),
				"returnPreview": prop("string", "Optional contact_sheet image preview", map[string]any{"enum": []string{"none", "image"}}),
			}, "artboardId", "frames"),
		},
		{
			Name:        "composite_manage",
			Description: "Place, batch-place, transform, arrange (grid/row/column/tile), or flatten other artboards inside a composite scene artboard.",
			InputSchema: objSchema(map[string]any{
				"action":           prop("string", "Composite action", map[string]any{"enum": []string{"place", "batch_place", "update", "remove", "layout", "flatten"}}),
				"projectId":        prop("string", "Project ID"),
				"artboardId":       prop("string", "Target composite artboard ID or name"),
				"sourceArtboardId": prop("string", "Child artboard ID or name"),
				"instanceId":       prop("string", "Placed instance ID"),
				"name":             prop("string", "Instance label"),
				"x":                prop("integer", "X position"),
				"y":                prop("integer", "Y position"),
				"scale":            prop("integer", "Integer pixel scale (>= 1)"),
				"flipX":            prop("boolean", "Flip horizontally"),
				"flipY":            prop("boolean", "Flip vertically"),
				"rotation":         prop("integer", "Right-angle rotation: 0, 90, 180, or 270"),
				"opacity":          prop("number", "Opacity 0.0-1.0"),
				"visible":          prop("boolean", "Visibility"),
				"locked":           prop("boolean", "Lock flag"),
				"zIndex":           prop("integer", "Draw order z-index"),
				"frameMode":        prop("string", "fixed or animate", map[string]any{"enum": []string{"fixed", "animate"}}),
				"frameIndex":       prop("integer", "Pinned frame index or flatten target frame"),
				"instances":        prop("array", "Instances list for batch_place"),
				"layoutMode":       prop("string", "Layout mode", map[string]any{"enum": []string{"grid", "row", "column", "tile"}}),
				"instanceIds":      prop("array", "Optional instance IDs subset to arrange"),
				"startX":           prop("integer", "Layout start X"),
				"startY":           prop("integer", "Layout start Y"),
				"gapX":             prop("integer", "Horizontal gap"),
				"gapY":             prop("integer", "Vertical gap"),
				"columns":          prop("integer", "Grid columns"),
				"keepInstances":    prop("boolean", "Keep instances after flatten"),
			}, "action", "artboardId"),
		},
		{
			Name:        "inspect_artboard",
			Description: "Inspect an artboard as compact summary, cropped RLE ASCII grid, upscaled PNG with coordinate ruler grid, or multi-frame contact_sheet.",
			InputSchema: objSchema(map[string]any{
				"projectId":  prop("string", "Project ID"),
				"artboardId": prop("string", "Artboard ID or exact name"),
				"mode":       prop("string", "Inspection format", map[string]any{"enum": []string{"summary", "ascii", "image", "contact_sheet"}}),
				"frameIndex": prop("integer", "Frame index"),
				"layerId":    prop("string", "Inspect single layer ID in ascii mode"),
				"showGrid":   prop("boolean", "Include pixel coordinate grid overlay in image mode"),
				"scale":      prop("integer", "PNG scale factor (1-32)"),
				"crop":       prop("boolean", "Crop ASCII output to non-transparent bounding box"),
				"rle":        prop("boolean", "Compress ASCII rows with RLE"),
				"region":     prop("object", "Sub-region {x, y, w, h}"),
			}, "artboardId"),
		},
		{
			Name:        "import_image",
			Description: "Import PNG/JPEG/WebP/GIF from filePath, url, or base64 with optional background removal (auto, color-key, checkerboard, saliency), pixel-art downscaling, quantization, and dithering. Set frameWidth+frameHeight to import a sprite sheet, or allFrames for an animated GIF, as animation frames in one call.",
			InputSchema: objSchema(map[string]any{
				"projectId":           prop("string", "Project ID"),
				"filePath":            prop("string", "Local file path"),
				"url":                 prop("string", "HTTP(S) image URL"),
				"base64":              prop("string", "Raw or data-URL base64 encoded image"),
				"targetArtboardId":    prop("string", "Optional existing artboard to import onto as a layer"),
				"artboardName":        prop("string", "New artboard name"),
				"layerName":           prop("string", "Layer name"),
				"frameIndex":          prop("integer", "Target frame index (first frame for multi-frame imports)"),
				"frameWidth":          prop("integer", "Sprite sheet cell width; slices the sheet into frames"),
				"frameHeight":         prop("integer", "Sprite sheet cell height"),
				"allFrames":           prop("boolean", "Import every frame of an animated GIF (filePath only)"),
				"durationMs":          prop("integer", "Frame duration for multi-frame imports"),
				"removeBg":            prop("string", "Background removal mode", map[string]any{"enum": []string{"none", "auto", "color-key", "checkerboard", "saliency"}}),
				"bgTolerance":         prop("number", "CIELAB DeltaE background tolerance (1-100)"),
				"bgColor":             prop("string", "Hex color key for color-key mode"),
				"removeInteriorHoles": prop("boolean", "Remove interior holes matching key color"),
				"defringe":            prop("boolean", "Defringe semi-transparent boundary pixels"),
				"targetWidth":         prop("integer", "Target pixel width (1-1024)"),
				"targetHeight":        prop("integer", "Target pixel height (1-1024)"),
				"keepAspect":          prop("boolean", "Preserve aspect ratio"),
				"fit":                 prop("string", "Fit mode", map[string]any{"enum": []string{"contain", "cover", "stretch"}}),
				"downscaleMode":       prop("string", "Resampling algorithm", map[string]any{"enum": []string{"area", "nearest", "mode"}}),
				"maxColors":           prop("integer", "Median-cut palette color limit (2-256)"),
				"snapToPalette":       prop("boolean", "Snap colors to project palette"),
				"dither":              prop("string", "Dithering algorithm", map[string]any{"enum": []string{"none", "bayer", "floyd-steinberg"}}),
				"autoCrop":            prop("boolean", "Crop transparent margins before resizing"),
				"returnPreview":       prop("string", "Optional preview", map[string]any{"enum": []string{"none", "ascii", "image"}}),
			}),
		},
		{
			Name:        "remove_background",
			Description: "Remove background from an existing artboard layer or all frames using auto, color-key, magic-wand, checkerboard, or saliency mode.",
			InputSchema: objSchema(map[string]any{
				"projectId":           prop("string", "Project ID"),
				"artboardId":          prop("string", "Artboard ID or exact name"),
				"frameIndex":          prop("integer", "Frame index"),
				"layerId":             prop("string", "Target layer ID"),
				"allFrames":           prop("boolean", "Apply to all frames"),
				"mode":                prop("string", "Background removal mode", map[string]any{"enum": []string{"auto", "color-key", "magic-wand", "checkerboard", "saliency"}}),
				"tolerance":           prop("number", "CIELAB tolerance"),
				"keyColor":            prop("string", "Hex key color"),
				"seedPoints":          prop("array", "List of [x, y] seed points for magic-wand"),
				"contiguous":          prop("boolean", "Flood-fill contiguous from edges/seeds"),
				"removeInteriorHoles": prop("boolean", "Remove interior enclosed holes"),
				"defringe":            prop("boolean", "Remove background halo along edges"),
				"erodeEdges":          prop("integer", "Erode edge pixels (0-3)"),
				"returnPreview":       prop("string", "Optional preview", map[string]any{"enum": []string{"none", "ascii", "image"}}),
			}, "artboardId"),
		},
		{
			Name:        "export_artboard",
			Description: "Export artboard or animation as PNG, Animated GIF, or Sprite Sheet (PNG + JSON). Saves to exports/ and optional outputPath.",
			InputSchema: objSchema(map[string]any{
				"projectId":       prop("string", "Project ID"),
				"artboardId":      prop("string", "Artboard ID or exact name"),
				"format":          prop("string", "Export format", map[string]any{"enum": []string{"png", "gif", "spritesheet"}}),
				"scale":           prop("integer", "Integer pixel upscale factor (1-32)"),
				"frameIndex":      prop("integer", "Single frame index for PNG export"),
				"tag":             prop("string", "Animation tag name to export"),
				"columns":         prop("integer", "Sprite sheet column count"),
				"padding":         prop("integer", "Sprite sheet padding in px"),
				"backgroundColor": prop("string", "Optional solid background hex"),
				"outputPath":      prop("string", "Optional extra filesystem destination path"),
				"includeImage":    prop("boolean", "Also include base64 PNG block in MCP response"),
			}, "artboardId"),
		},
		{
			Name:        "history_manage",
			Description: "Undo or redo the last change on an artboard.",
			InputSchema: objSchema(map[string]any{
				"action":     prop("string", "undo or redo", map[string]any{"enum": []string{"undo", "redo"}}),
				"projectId":  prop("string", "Project ID"),
				"artboardId": prop("string", "Artboard ID or exact name"),
			}, "action", "artboardId"),
		},
	}
}

type Server struct {
	Executor ToolExecutor
	Version  string
}

func NewServer(exec ToolExecutor, version string) *Server {
	if version == "" {
		version = "2.0.0"
	}
	return &Server{Executor: exec, Version: version}
}

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

func (s *Server) HandleMessage(raw []byte) ([]byte, bool) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" {
		return nil, false
	}

	if strings.HasPrefix(trimmed, "[") {
		var batch []rpcRequest
		if err := json.Unmarshal([]byte(trimmed), &batch); err != nil {
			errResp, _ := json.Marshal(rpcResponse{
				JSONRPC: "2.0",
				ID:      json.RawMessage("null"),
				Error:   &rpcError{Code: -32700, Message: "parse error"},
			})
			return errResp, true
		}
		var out []rpcResponse
		for _, req := range batch {
			if resp := s.handleSingle(req); resp != nil {
				out = append(out, *resp)
			}
		}
		if len(out) == 0 {
			return nil, false
		}
		b, _ := json.Marshal(out)
		return b, true
	}

	var req rpcRequest
	if err := json.Unmarshal([]byte(trimmed), &req); err != nil {
		errResp, _ := json.Marshal(rpcResponse{
			JSONRPC: "2.0",
			ID:      json.RawMessage("null"),
			Error:   &rpcError{Code: -32700, Message: "parse error"},
		})
		return errResp, true
	}
	resp := s.handleSingle(req)
	if resp == nil {
		return nil, false
	}
	b, _ := json.Marshal(resp)
	return b, true
}

func (s *Server) handleSingle(req rpcRequest) *rpcResponse {
	isNotification := len(req.ID) == 0 || string(req.ID) == "null"

	if strings.HasPrefix(req.Method, "notifications/") {
		return nil
	}

	okResp := func(res any) *rpcResponse {
		if isNotification {
			return nil
		}
		return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: res}
	}
	errResp := func(code int, msg string) *rpcResponse {
		if isNotification {
			return nil
		}
		return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Error: &rpcError{Code: code, Message: msg}}
	}

	switch req.Method {
	case "initialize":
		return okResp(map[string]any{
			"protocolVersion": ProtocolVersion,
			"capabilities": map[string]any{
				"tools":     map[string]any{},
				"resources": map[string]any{},
				"prompts":   map[string]any{},
			},
			"serverInfo": map[string]any{
				"name":    "sprite-maker",
				"version": s.Version,
			},
		})

	case "ping":
		return okResp(map[string]any{})

	case "tools/list":
		return okResp(map[string]any{
			"tools": ToolDefinitions(),
		})

	case "tools/call":
		var params struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &params); err != nil {
			return errResp(-32602, "invalid params for tools/call")
		}
		if params.Name == "" {
			return errResp(-32602, "missing tool name")
		}
		res := s.Executor.Execute(params.Name, params.Arguments)
		return okResp(res)

	case "resources/list":
		return okResp(map[string]any{
			"resources": []map[string]any{
				{
					"uri":         "sprite-maker://guide",
					"name":        "sprite-maker-guide",
					"title":       "SpriteForge AI Pixel Art Guide",
					"description": "Low-token workflows and conventions for drawing pixel art via MCP.",
					"mimeType":    "text/markdown",
				},
			},
		})

	case "resources/read":
		var params struct {
			URI string `json:"uri"`
		}
		_ = json.Unmarshal(req.Params, &params)
		if params.URI != "sprite-maker://guide" {
			return errResp(-32602, fmt.Sprintf("unknown resource uri: %s", params.URI))
		}
		return okResp(map[string]any{
			"contents": []map[string]any{
				{
					"uri":      "sprite-maker://guide",
					"mimeType": "text/markdown",
					"text": `# SpriteForge Low-Token Pixel Art Guide
1. Reuse project palette keys or pass a compact 1-char legend in ` + "`paint_ascii`" + ` / ` + "`draw_batch`" + `.
2. For symmetric characters, pass ` + "`mirrorX: true`" + ` + only the left half rows (+ ` + "`rle: true`" + ` like ` + "`\"4.3g\"`" + `).
3. Use ` + "`autoOutlineColor: \"#140c1c\"`" + ` and ` + "`autoShade: \"top-left\"`" + ` inside ` + "`paint_ascii`" + ` or ` + "`draw_batch`" + ` so you don't paint shading/outlines manually.
4. Use ` + "`batch_frames_draw`" + ` with ` + "`cloneFrom: 0`" + ` + ` + "`shift`" + `/` + "`pixels`" + ` patches for smooth multi-frame animations in 1 call.
5. Use ` + "`composite_manage`" + ` to place multiple sprites onto a larger scene artboard (` + "`scale`" + `, ` + "`flipX`" + `, ` + "`rotation`" + `, ` + "`frameMode: \"animate\"`" + `).
6. Inspect with ` + "`inspect_artboard(mode: \"ascii\")`" + ` for minimal tokens or ` + "`mode: \"image\", showGrid: true`" + ` / ` + "`mode: \"contact_sheet\"`" + ` for visual verification.`,
				},
			},
		})

	case "prompts/list":
		return okResp(map[string]any{
			"prompts": []map[string]any{
				{
					"name":        "pixel_art_workflow",
					"title":       "Low-Token Pixel Art Creation Workflow",
					"description": "Best-practice prompt template for drawing sprites, animations, and composite scenes.",
					"arguments": []map[string]any{
						{
							"name":        "subject",
							"description": "What sprite or scene to create",
							"required":    true,
						},
					},
				},
			},
		})

	case "prompts/get":
		var params struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		_ = json.Unmarshal(req.Params, &params)
		if params.Name != "pixel_art_workflow" {
			return errResp(-32602, fmt.Sprintf("unknown prompt: %s", params.Name))
		}
		subject := strVal(params.Arguments, "subject", "pixel art sprite")
		return okResp(map[string]any{
			"messages": []map[string]any{
				{
					"role": "user",
					"content": map[string]any{
						"type": "text",
						"text": fmt.Sprintf(
							`Create pixel art for: %s. Use project_manage to inspect palette, artboard_manage to create the canvas, paint_ascii (with rle, mirrorX when symmetric, autoOutlineColor, and autoShade) or draw_batch in a single call, batch_frames_draw if animated, and verify via inspect_artboard(mode="image", showGrid=true) or contact_sheet.`,
							subject,
						),
					},
				},
			},
		})

	default:
		return errResp(-32601, fmt.Sprintf("method not found: %s", req.Method))
	}
}

func (s *Server) ServeStdio(in io.Reader, out io.Writer) error {
	scanner := bufio.NewScanner(in)
	scanner.Buffer(make([]byte, 64*1024), 32*1024*1024)
	for scanner.Scan() {
		line := scanner.Bytes()
		respBytes, hasResp := s.HandleMessage(line)
		if !hasResp {
			continue
		}
		if _, err := fmt.Fprintf(out, "%s\n", respBytes); err != nil {
			return err
		}
	}
	return scanner.Err()
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Accept, Mcp-Session-Id")
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method == http.MethodDelete {
		w.WriteHeader(http.StatusOK)
		return
	}
	if r.Method == http.MethodGet {
		w.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprintf(w, `{"name":"sprite-maker","version":%q,"protocolVersion":%q}`, s.Version, ProtocolVersion)
		return
	}
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	body, err := io.ReadAll(io.LimitReader(r.Body, 32*1024*1024))
	if err != nil {
		http.Error(w, "failed to read request body", http.StatusBadRequest)
		return
	}
	respBytes, hasResp := s.HandleMessage(body)
	if !hasResp {
		w.WriteHeader(http.StatusAccepted)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(respBytes)
}
