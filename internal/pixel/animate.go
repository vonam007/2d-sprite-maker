package pixel

import "fmt"

func cloneLayersForFrame(layers []Layer, w, h int, idFn func() string, transform func(*PixelBuffer, Layer)) []Layer {
	out := make([]Layer, len(layers))
	for i, l := range layers {
		buf := NewPixelBufferFromEncoded(w, h, l.Pixels)
		if transform != nil && !l.Locked {
			transform(buf, l)
		}
		cp := l
		cp.ID = idFn()
		cp.Pixels = buf.ToEncoded()
		out[i] = cp
	}
	return out
}

func GenerateAnimationFrames(base Frame, width, height int, opts AnimationEffectOptions, idFn func() string) []Frame {
	dur := opts.DurationMs
	if dur <= 0 {
		dur = base.DurationMs
	}
	if dur < 20 {
		dur = 120
	}

	switch opts.Effect {
	case "bob":
		offsets := opts.Offsets
		if len(offsets) == 0 {
			cnt := max(2, opts.FrameCount)
			if opts.FrameCount <= 0 {
				cnt = 4
			}
			offsets = make([]int, cnt)
			for i := 1; i < cnt-1; i++ {
				offsets[i] = -1
			}
		}
		out := make([]Frame, len(offsets))
		for idx, dy := range offsets {
			out[idx] = Frame{
				ID:         idFn(),
				Name:       fmt.Sprintf("Bob %d", idx+1),
				DurationMs: dur,
				Layers: cloneLayersForFrame(base.Layers, width, height, idFn, func(buf *PixelBuffer, _ Layer) {
					if dy != 0 {
						ExecuteDrawOp(buf, DrawOpMap{"op": "shift", "dx": 0, "dy": dy, "wrap": false}, DrawContext{})
					}
				}),
			}
		}
		return out

	case "shake":
		cnt := max(2, opts.FrameCount)
		if opts.FrameCount <= 0 {
			cnt = 4
		}
		amp := max(1, opts.Amplitude)
		pat := []int{0, -amp, amp, -amp, amp, 0}
		out := make([]Frame, cnt)
		for i := 0; i < cnt; i++ {
			dx := pat[i%len(pat)]
			dy := 0
			if i%2 == 1 {
				dy = max(-1, min(1, dx))
			}
			out[i] = Frame{
				ID:         idFn(),
				Name:       fmt.Sprintf("Shake %d", i+1),
				DurationMs: dur,
				Layers: cloneLayersForFrame(base.Layers, width, height, idFn, func(buf *PixelBuffer, _ Layer) {
					if dx != 0 || dy != 0 {
						ExecuteDrawOp(buf, DrawOpMap{"op": "shift", "dx": dx, "dy": dy, "wrap": false}, DrawContext{})
					}
				}),
			}
		}
		return out

	case "blink":
		cnt := max(2, opts.FrameCount)
		if opts.FrameCount <= 0 {
			cnt = 4
		}
		flash, ok := ParseColor(opts.FlashColor, nil)
		if !ok {
			flash = RGBA{255, 255, 255, 255}
		}
		out := make([]Frame, cnt)
		for i := 0; i < cnt; i++ {
			isFlash := i%2 == 1
			out[i] = Frame{
				ID:         idFn(),
				Name:       fmt.Sprintf("Blink %d", i+1),
				DurationMs: dur,
				Layers: cloneLayersForFrame(base.Layers, width, height, idFn, func(buf *PixelBuffer, _ Layer) {
					if !isFlash {
						return
					}
					for p := 0; p < len(buf.Data); p += 4 {
						if buf.Data[p+3] == 0 {
							continue
						}
						buf.Data[p] = ClampByte(float64(int(buf.Data[p])+int(flash[0])*2) / 3.0)
						buf.Data[p+1] = ClampByte(float64(int(buf.Data[p+1])+int(flash[1])*2) / 3.0)
						buf.Data[p+2] = ClampByte(float64(int(buf.Data[p+2])+int(flash[2])*2) / 3.0)
					}
				}),
			}
		}
		return out

	case "scroll":
		cnt := max(2, opts.FrameCount)
		if opts.FrameCount <= 0 {
			cnt = 4
		}
		dxStep := opts.DxPerFrame
		if dxStep == 0 && opts.DyPerFrame == 0 {
			dxStep = 1
		}
		out := make([]Frame, cnt)
		for i := 0; i < cnt; i++ {
			dx, dy := dxStep*i, opts.DyPerFrame*i
			out[i] = Frame{
				ID:         idFn(),
				Name:       fmt.Sprintf("Scroll %d", i+1),
				DurationMs: dur,
				Layers: cloneLayersForFrame(base.Layers, width, height, idFn, func(buf *PixelBuffer, _ Layer) {
					if dx != 0 || dy != 0 {
						ExecuteDrawOp(buf, DrawOpMap{"op": "shift", "dx": dx, "dy": dy, "wrap": true}, DrawContext{})
					}
				}),
			}
		}
		return out

	case "palette_cycle":
		colors := opts.Colors
		if len(colors) < 2 {
			return []Frame{{
				ID:         idFn(),
				Name:       "Cycle 1",
				DurationMs: dur,
				Layers:     cloneLayersForFrame(base.Layers, width, height, idFn, nil),
			}}
		}
		out := make([]Frame, len(colors))
		for shift := range colors {
			cmap := make(map[string]string, len(colors))
			for k := range colors {
				cmap[colors[k]] = colors[(k+shift)%len(colors)]
			}
			out[shift] = Frame{
				ID:         idFn(),
				Name:       fmt.Sprintf("Cycle %d", shift+1),
				DurationMs: dur,
				Layers: cloneLayersForFrame(base.Layers, width, height, idFn, func(buf *PixelBuffer, _ Layer) {
					if shift > 0 {
						ExecuteDrawOp(buf, DrawOpMap{"op": "replace_color", "map": cmap, "tolerance": 2}, DrawContext{})
					}
				}),
			}
		}
		return out

	case "fade":
		cnt := max(2, opts.FrameCount)
		if opts.FrameCount <= 0 {
			cnt = 4
		}
		fromOp, toOp := 1.0, 0.2
		if opts.FromOpacity != nil {
			fromOp = *opts.FromOpacity
		}
		if opts.ToOpacity != nil {
			toOp = *opts.ToOpacity
		}
		out := make([]Frame, cnt)
		for i := 0; i < cnt; i++ {
			t := float64(i) / float64(cnt-1)
			mult := fromOp + (toOp-fromOp)*t
			layers := make([]Layer, len(base.Layers))
			for li, l := range base.Layers {
				cp := l
				cp.ID = idFn()
				op := cp.Opacity * mult
				if op < 0 {
					op = 0
				} else if op > 1 {
					op = 1
				}
				cp.Opacity = op
				layers[li] = cp
			}
			out[i] = Frame{
				ID:         idFn(),
				Name:       fmt.Sprintf("Fade %d", i+1),
				DurationMs: dur,
				Layers:     layers,
			}
		}
		return out

	case "rotate_90":
		out := make([]Frame, 4)
		for step := 0; step < 4; step++ {
			out[step] = Frame{
				ID:         idFn(),
				Name:       fmt.Sprintf("Rot %d°", step*90),
				DurationMs: dur,
				Layers: cloneLayersForFrame(base.Layers, width, height, idFn, func(buf *PixelBuffer, _ Layer) {
					if step > 0 {
						ExecuteDrawOp(buf, DrawOpMap{"op": "rotate90", "steps": step}, DrawContext{})
					}
				}),
			}
		}
		return out
	}

	return []Frame{{
		ID:         idFn(),
		Name:       base.Name,
		DurationMs: dur,
		Layers:     cloneLayersForFrame(base.Layers, width, height, idFn, nil),
	}}
}
