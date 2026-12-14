package store

import (
	"fmt"

	"github.com/vonam007/2d-sprite-maker/internal/pixel"
)

// EmptyLayerID returns a blank layer of the frame that an import may draw into,
// or "" when the frame has none.
func EmptyLayerID(width, height int, frame pixel.Frame) string {
	for _, l := range frame.Layers {
		if l.Visible && !l.Locked && l.Opacity == 1 &&
			pixel.NewPixelBufferFromEncoded(width, height, l.Pixels).BoundingBox() == nil {
			return l.ID
		}
	}
	return ""
}

// ImportFrames writes one buffer per frame from start, extending the artboard as
// needed. The whole import is a single undo step and a single save. A duration of
// 0 keeps the frame's current one.
func (s *ProjectStore) ImportFrames(pid, aid, layerName string, start int, buffers []*pixel.PixelBuffer, durations []int) (pixel.Artboard, error) {
	s.mu.Lock()
	ab, err := s.requireArtboardLocked(pid, aid)
	if err != nil {
		s.mu.Unlock()
		return pixel.Artboard{}, err
	}
	s.pushHistoryLocked(ab)

	for len(ab.Frames) < start+len(buffers) {
		var layers []pixel.Layer
		if len(ab.Frames) > 0 {
			for _, l := range ab.Frames[0].Layers {
				l.ID, l.Pixels = NewID(4), ""
				layers = append(layers, l)
			}
		}
		ab.Frames = append(ab.Frames, pixel.Frame{ID: NewID(4), Name: fmt.Sprintf("Frame %d", len(ab.Frames)+1), DurationMs: 120, Layers: layers})
	}

	for i, src := range buffers {
		f := &ab.Frames[start+i]
		lid := EmptyLayerID(ab.Width, ab.Height, *f)
		if lid == "" {
			lid = NewID(4)
			f.Layers = append(f.Layers, pixel.Layer{ID: lid, Name: layerName, Visible: true, Opacity: 1})
		}
		fit := pixel.NewPixelBuffer(ab.Width, ab.Height)
		fit.Blit(src, 0, 0, pixel.BlitOptions{Scale: 1, Opacity: 1, Blend: false})
		for j := range f.Layers {
			if f.Layers[j].ID == lid {
				f.Layers[j].Pixels = fit.ToEncoded()
			}
		}
		if i < len(durations) && durations[i] > 0 {
			f.DurationMs = max(20, durations[i])
		}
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
