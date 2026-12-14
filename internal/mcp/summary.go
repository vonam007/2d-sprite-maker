package mcp

import "github.com/vonam007/2d-sprite-maker/internal/pixel"

// briefArtboard is what mutating tools return: the layers of the one frame that
// was touched, instead of every layer of every frame. artboard_manage(get) still
// returns the full structure.
func briefArtboard(ab pixel.Artboard, frameIndex int) map[string]any {
	out := map[string]any{
		"id":         ab.ID,
		"name":       ab.Name,
		"kind":       ab.Kind,
		"width":      ab.Width,
		"height":     ab.Height,
		"frameCount": len(ab.Frames),
	}
	if len(ab.Frames) > 0 {
		fi := max(0, min(len(ab.Frames)-1, frameIndex))
		layers := make([]map[string]any, len(ab.Frames[fi].Layers))
		for i, l := range ab.Frames[fi].Layers {
			m := map[string]any{"id": l.ID, "name": l.Name}
			if !l.Visible {
				m["visible"] = false
			}
			if l.Locked {
				m["locked"] = true
			}
			if l.Opacity != 1 {
				m["opacity"] = l.Opacity
			}
			if l.AboveInstances {
				m["aboveInstances"] = true
			}
			layers[i] = m
		}
		out["frameIndex"] = fi
		out["layers"] = layers
	}
	if len(ab.Frames) > 1 {
		durations := make([]int, len(ab.Frames))
		for i, f := range ab.Frames {
			durations[i] = f.DurationMs
		}
		out["durationsMs"] = durations
	}
	if len(ab.Tags) > 0 {
		out["tags"] = ab.Tags
	}
	if len(ab.Instances) > 0 {
		out["instanceCount"] = len(ab.Instances)
	}
	return out
}
