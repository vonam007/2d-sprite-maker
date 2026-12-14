package pixel

import "sort"

type ArtboardResolver func(id string) *Artboard

func WouldCreateCycle(targetID, sourceID string, getArtboard ArtboardResolver) bool {
	if targetID == sourceID {
		return true
	}
	visited := make(map[string]bool)
	stack := []string{sourceID}
	for len(stack) > 0 {
		currID := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if currID == targetID {
			return true
		}
		if visited[currID] {
			continue
		}
		visited[currID] = true
		if ab := getArtboard(currID); ab != nil {
			for _, inst := range ab.Instances {
				stack = append(stack, inst.SourceArtboardID)
			}
		}
	}
	return false
}

func ResolveAnimatedFrameIndex(ab *Artboard, timeMs int) int {
	count := len(ab.Frames)
	if count <= 1 {
		return 0
	}
	totalMs := 0
	for _, f := range ab.Frames {
		totalMs += max(10, f.DurationMs)
	}
	if totalMs <= 0 {
		return 0
	}
	rem := ((timeMs % totalMs) + totalMs) % totalMs
	for i, f := range ab.Frames {
		dur := max(10, f.DurationMs)
		if rem < dur {
			return i
		}
		rem -= dur
	}
	return count - 1
}

type CompositeOptions struct {
	TimeMs                 *int
	Visited                map[string]bool
	BackgroundColor        string
	IncludeBackgroundColor bool
}

func CompositeArtboardFrame(ab *Artboard, frameIndex int, getArtboard ArtboardResolver, opts CompositeOptions) *PixelBuffer {
	out := NewPixelBuffer(ab.Width, ab.Height)
	bgHex := opts.BackgroundColor
	if bgHex == "" && opts.IncludeBackgroundColor {
		bgHex = ab.BackgroundColor
	}
	if bgHex != "" {
		if bg, ok := ParseColor(bgHex, nil); ok && bg[3] > 0 {
			out.Clear(&bg)
		}
	}

	visited := make(map[string]bool, len(opts.Visited)+1)
	for k, v := range opts.Visited {
		visited[k] = v
	}
	visited[ab.ID] = true

	var frame *Frame
	clampedIdx := -1
	if len(ab.Frames) > 0 {
		clampedIdx = max(0, min(len(ab.Frames)-1, frameIndex))
		frame = &ab.Frames[clampedIdx]
	}

	elapsedMs := 0
	if opts.TimeMs != nil {
		elapsedMs = *opts.TimeMs
	} else if len(ab.Frames) > 0 {
		for i := 0; i < clampedIdx; i++ {
			elapsedMs += max(10, ab.Frames[i].DurationMs)
		}
	}

	blendLayer := func(layer Layer) {
		if !layer.Visible || layer.Opacity <= 0 || layer.Pixels == "" {
			return
		}
		lb := NewPixelBufferFromEncoded(ab.Width, ab.Height, layer.Pixels)
		out.Blit(lb, 0, 0, BlitOptions{Scale: 1, Opacity: layer.Opacity, Blend: true})
	}

	if frame != nil {
		for _, layer := range frame.Layers {
			if !layer.AboveInstances {
				blendLayer(layer)
			}
		}
	}

	if len(ab.Instances) > 0 && getArtboard != nil {
		sorted := make([]ArtboardInstance, 0, len(ab.Instances))
		for _, inst := range ab.Instances {
			if inst.Visible && inst.Opacity > 0 {
				sorted = append(sorted, inst)
			}
		}
		sort.SliceStable(sorted, func(i, j int) bool {
			return sorted[i].ZIndex < sorted[j].ZIndex
		})

		for _, inst := range sorted {
			if visited[inst.SourceArtboardID] {
				continue
			}
			child := getArtboard(inst.SourceArtboardID)
			if child == nil {
				continue
			}
			childFrameIdx := max(0, min(len(child.Frames)-1, inst.FrameIndex))
			if inst.FrameMode == "animate" {
				childFrameIdx = ResolveAnimatedFrameIndex(child, elapsedMs)
			}
			t := elapsedMs
			childBuf := CompositeArtboardFrame(child, childFrameIdx, getArtboard, CompositeOptions{
				TimeMs:  &t,
				Visited: visited,
			})
			out.Blit(childBuf, inst.X, inst.Y, BlitOptions{
				Scale:    inst.Scale,
				FlipX:    inst.FlipX,
				FlipY:    inst.FlipY,
				Rotation: inst.Rotation,
				Opacity:  inst.Opacity,
				Blend:    true,
			})
		}
	}

	if frame != nil {
		for _, layer := range frame.Layers {
			if layer.AboveInstances {
				blendLayer(layer)
			}
		}
	}
	return out
}

type TimelineStep struct {
	FrameIndex int
	TimeMs     int
	DurationMs int
}

func ComputeCompositeTimeline(ab *Artboard, getArtboard ArtboardResolver, maxFrames int) []TimelineStep {
	if maxFrames <= 0 {
		maxFrames = 60
	}
	var animChildren []*Artboard
	if getArtboard != nil {
		for _, inst := range ab.Instances {
			if !inst.Visible || inst.FrameMode != "animate" {
				continue
			}
			if child := getArtboard(inst.SourceArtboardID); child != nil && len(child.Frames) > 1 {
				animChildren = append(animChildren, child)
			}
		}
	}

	if len(ab.Frames) > 1 && len(animChildren) == 0 {
		out := make([]TimelineStep, len(ab.Frames))
		t := 0
		for i, f := range ab.Frames {
			dur := max(20, f.DurationMs)
			out[i] = TimelineStep{FrameIndex: i, TimeMs: t, DurationMs: dur}
			t += dur
		}
		return out
	}

	if len(animChildren) == 0 {
		dur := 100
		if len(ab.Frames) > 0 && ab.Frames[0].DurationMs > 0 {
			dur = max(20, ab.Frames[0].DurationMs)
		}
		return []TimelineStep{{FrameIndex: 0, TimeMs: 0, DurationMs: dur}}
	}

	minDur := 100000
	maxCycle := 0
	for _, f := range ab.Frames {
		d := max(20, f.DurationMs)
		if d < minDur {
			minDur = d
		}
	}
	ownSum := 0
	for _, f := range ab.Frames {
		ownSum += max(20, f.DurationMs)
	}
	maxCycle = ownSum

	for _, c := range animChildren {
		cSum := 0
		for _, f := range c.Frames {
			d := max(20, f.DurationMs)
			if d < minDur {
				minDur = d
			}
			cSum += d
		}
		if cSum > maxCycle {
			maxCycle = cSum
		}
	}

	stepMs := max(30, minDur)
	count := max(1, min(maxFrames, roundInt(float64(maxCycle)/float64(stepMs))))
	out := make([]TimelineStep, count)
	for i := 0; i < count; i++ {
		t := i * stepMs
		fi := 0
		if len(ab.Frames) > 1 {
			fi = ResolveAnimatedFrameIndex(ab, t)
		}
		out[i] = TimelineStep{FrameIndex: fi, TimeMs: t, DurationMs: stepMs}
	}
	return out
}
