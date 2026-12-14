package pixel

import (
	"fmt"
	"math"
	"sort"
)

var quantBayer4x4 = [4][4]float64{
	{0.0/16.0 - 0.5, 8.0/16.0 - 0.5, 2.0/16.0 - 0.5, 10.0/16.0 - 0.5},
	{12.0/16.0 - 0.5, 4.0/16.0 - 0.5, 14.0/16.0 - 0.5, 6.0/16.0 - 0.5},
	{3.0/16.0 - 0.5, 11.0/16.0 - 0.5, 1.0/16.0 - 0.5, 9.0/16.0 - 0.5},
	{15.0/16.0 - 0.5, 7.0/16.0 - 0.5, 13.0/16.0 - 0.5, 5.0/16.0 - 0.5},
}

func cropBufferToContent(buf *PixelBuffer, padding int) *PixelBuffer {
	bbox := buf.BoundingBox()
	if bbox == nil {
		return buf.Clone()
	}
	pad := max(0, padding)
	out := NewPixelBuffer(bbox.W+pad*2, bbox.H+pad*2)
	for y := 0; y < bbox.H; y++ {
		for x := 0; x < bbox.W; x++ {
			out.SetPixel(x+pad, y+pad, buf.GetPixel(bbox.X+x, bbox.Y+y))
		}
	}
	return out
}

func resizePixelArt(src *PixelBuffer, targetW, targetH int, fit, mode string, preserveAlpha bool) *PixelBuffer {
	dst := NewPixelBuffer(targetW, targetH)
	drawW, drawH := targetW, targetH
	offX, offY := 0, 0
	if fit != "stretch" {
		sx := float64(targetW) / float64(src.Width)
		sy := float64(targetH) / float64(src.Height)
		scale := math.Min(sx, sy)
		if fit == "cover" {
			scale = math.Max(sx, sy)
		}
		drawW = max(1, roundInt(float64(src.Width)*scale))
		drawH = max(1, roundInt(float64(src.Height)*scale))
		offX = (targetW - drawW) / 2
		offY = (targetH - drawH) / 2
	}

	for dy := 0; dy < targetH; dy++ {
		for dx := 0; dx < targetW; dx++ {
			lx, ly := dx-offX, dy-offY
			if lx < 0 || ly < 0 || lx >= drawW || ly >= drawH {
				continue
			}
			x0 := max(0, int(math.Floor((float64(lx)/float64(drawW))*float64(src.Width))))
			x1 := min(src.Width, max(x0+1, int(math.Floor((float64(lx+1)/float64(drawW))*float64(src.Width)))))
			y0 := max(0, int(math.Floor((float64(ly)/float64(drawH))*float64(src.Height))))
			y1 := min(src.Height, max(y0+1, int(math.Floor((float64(ly+1)/float64(drawH))*float64(src.Height)))))

			if mode == "nearest" || (x1-x0 == 1 && y1-y0 == 1) {
				sx := min(src.Width-1, int(math.Floor(((float64(lx)+0.5)/float64(drawW))*float64(src.Width))))
				sy := min(src.Height-1, int(math.Floor(((float64(ly)+0.5)/float64(drawH))*float64(src.Height))))
				p := src.GetPixel(sx, sy)
				if !preserveAlpha {
					if p[3] >= 128 {
						dst.SetPixel(dx, dy, RGBA{p[0], p[1], p[2], 255})
					}
				} else {
					dst.SetPixel(dx, dy, p)
				}
				continue
			}

			if mode == "mode" {
				type entry struct {
					count int
					rgba  RGBA
				}
				counts := make(map[string]*entry)
				totalCount, transCount := 0, 0
				for sy := y0; sy < y1; sy++ {
					for sx := x0; sx < x1; sx++ {
						p := src.GetPixel(sx, sy)
						totalCount++
						if p[3] < 128 {
							transCount++
							continue
						}
						key := fmt.Sprintf("%d,%d,%d", p[0]>>2, p[1]>>2, p[2]>>2)
						if e, ok := counts[key]; ok {
							e.count++
						} else {
							counts[key] = &entry{1, RGBA{p[0], p[1], p[2], 255}}
						}
					}
				}
				if transCount > totalCount/2 || len(counts) == 0 {
					continue
				}
				var best *entry
				for _, e := range counts {
					if best == nil || e.count > best.count {
						best = e
					}
				}
				if best != nil {
					dst.SetPixel(dx, dy, best.rgba)
				}
				continue
			}

			var sumR, sumG, sumB, sumA, opaqueW float64
			totalSamples := 0
			for sy := y0; sy < y1; sy++ {
				for sx := x0; sx < x1; sx++ {
					p := src.GetPixel(sx, sy)
					totalSamples++
					sumA += float64(p[3])
					if p[3] > 0 {
						wt := float64(p[3]) / 255.0
						sumR += float64(p[0]) * wt
						sumG += float64(p[1]) * wt
						sumB += float64(p[2]) * wt
						opaqueW += wt
					}
				}
			}
			if totalSamples == 0 || opaqueW == 0 {
				continue
			}
			avgA := sumA / float64(totalSamples)
			if !preserveAlpha && avgA < 128 {
				continue
			}
			a := uint8(255)
			if preserveAlpha {
				a = ClampByte(avgA)
			}
			dst.SetPixel(dx, dy, RGBA{
				ClampByte(sumR / opaqueW),
				ClampByte(sumG / opaqueW),
				ClampByte(sumB / opaqueW),
				a,
			})
		}
	}
	return dst
}

func medianCutPalette(buf *PixelBuffer, maxColors int) []RGBA {
	type colorCount struct {
		r, g, b uint8
		count   int
	}
	colorMap := make(map[int]*colorCount)
	for i := 0; i < len(buf.Data); i += 4 {
		if buf.Data[i+3] < 128 {
			continue
		}
		r, g, b := buf.Data[i], buf.Data[i+1], buf.Data[i+2]
		key := (int(r) << 16) | (int(g) << 8) | int(b)
		if e, ok := colorMap[key]; ok {
			e.count++
		} else {
			colorMap[key] = &colorCount{r, g, b, 1}
		}
	}
	unique := make([]colorCount, 0, len(colorMap))
	for _, v := range colorMap {
		unique = append(unique, *v)
	}
	if len(unique) == 0 {
		return nil
	}
	if len(unique) <= maxColors {
		out := make([]RGBA, len(unique))
		for i, u := range unique {
			out[i] = RGBA{u.r, u.g, u.b, 255}
		}
		return out
	}

	buckets := [][]colorCount{unique}
	rangeOf := func(bucket []colorCount) (int, byte) {
		minR, maxR := uint8(255), uint8(0)
		minG, maxG := uint8(255), uint8(0)
		minB, maxB := uint8(255), uint8(0)
		for _, c := range bucket {
			if c.r < minR {
				minR = c.r
			}
			if c.r > maxR {
				maxR = c.r
			}
			if c.g < minG {
				minG = c.g
			}
			if c.g > maxG {
				maxG = c.g
			}
			if c.b < minB {
				minB = c.b
			}
			if c.b > maxB {
				maxB = c.b
			}
		}
		rR := int(maxR) - int(minR)
		gR := int(maxG) - int(minG)
		bR := int(maxB) - int(minB)
		span := max(rR, max(gR, bR))
		ch := byte('b')
		if rR >= gR && rR >= bR {
			ch = 'r'
		} else if gR >= bR {
			ch = 'g'
		}
		return span, ch
	}

	for len(buckets) < maxColors {
		splitIdx, bestSpan := -1, 0
		var bestCh byte = 'r'
		for i, b := range buckets {
			if len(b) < 2 {
				continue
			}
			span, ch := rangeOf(b)
			if span > bestSpan {
				bestSpan = span
				bestCh = ch
				splitIdx = i
			}
		}
		if splitIdx < 0 {
			break
		}
		target := buckets[splitIdx]
		buckets = append(buckets[:splitIdx], buckets[splitIdx+1:]...)
		sort.Slice(target, func(i, j int) bool {
			switch bestCh {
			case 'r':
				return target[i].r < target[j].r
			case 'g':
				return target[i].g < target[j].g
			default:
				return target[i].b < target[j].b
			}
		})
		totalCount := 0
		for _, c := range target {
			totalCount += c.count
		}
		acc, mid := 0, 1
		for i := 0; i < len(target)-1; i++ {
			acc += target[i].count
			if acc >= totalCount/2 {
				mid = max(1, i+1)
				break
			}
		}
		buckets = append(buckets, target[:mid], target[mid:])
	}

	out := make([]RGBA, len(buckets))
	for i, b := range buckets {
		var sr, sg, sb, w int
		for _, c := range b {
			sr += int(c.r) * c.count
			sg += int(c.g) * c.count
			sb += int(c.b) * c.count
			w += c.count
		}
		if w > 0 {
			out[i] = RGBA{ClampByte(float64(sr) / float64(w)), ClampByte(float64(sg) / float64(w)), ClampByte(float64(sb) / float64(w)), 255}
		}
	}
	return out
}

func nearestPaletteColor(r, g, b uint8, palette []RGBA) RGBA {
	best := palette[0]
	bestDist := math.Inf(1)
	for _, c := range palette {
		dr := float64(r) - float64(c[0])
		dg := float64(g) - float64(c[1])
		db := float64(b) - float64(c[2])
		d := dr*dr*0.299 + dg*dg*0.587 + db*db*0.114
		if d < bestDist {
			bestDist = d
			best = c
		}
	}
	return best
}

func quantizeWithPalette(buf *PixelBuffer, palette []RGBA, dither string) *PixelBuffer {
	if len(palette) == 0 {
		return buf.Clone()
	}
	out := buf.Clone()
	w, h := out.Width, out.Height

	if dither == "floyd-steinberg" {
		work := make([]float64, w*h*3)
		for i := 0; i < w*h; i++ {
			work[i*3] = float64(out.Data[i*4])
			work[i*3+1] = float64(out.Data[i*4+1])
			work[i*3+2] = float64(out.Data[i*4+2])
		}
		addErr := func(x, y int, er, eg, eb, wt float64) {
			if x < 0 || y < 0 || x >= w || y >= h {
				return
			}
			idx := y*w + x
			if out.Data[idx*4+3] < 128 {
				return
			}
			work[idx*3] += er * wt
			work[idx*3+1] += eg * wt
			work[idx*3+2] += eb * wt
		}
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				idx := y*w + x
				a := out.Data[idx*4+3]
				if a == 0 {
					continue
				}
				or := ClampByte(work[idx*3])
				og := ClampByte(work[idx*3+1])
				ob := ClampByte(work[idx*3+2])
				q := nearestPaletteColor(or, og, ob, palette)
				out.SetPixel(x, y, RGBA{q[0], q[1], q[2], a})
				er := float64(or) - float64(q[0])
				eg := float64(og) - float64(q[1])
				eb := float64(ob) - float64(q[2])
				addErr(x+1, y, er, eg, eb, 7.0/16.0)
				addErr(x-1, y+1, er, eg, eb, 3.0/16.0)
				addErr(x, y+1, er, eg, eb, 5.0/16.0)
				addErr(x+1, y+1, er, eg, eb, 1.0/16.0)
			}
		}
		return out
	}

	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			p := out.GetPixel(x, y)
			if p[3] == 0 {
				continue
			}
			r, g, b := p[0], p[1], p[2]
			if dither == "bayer" {
				bias := quantBayer4x4[y%4][x%4] * 48.0
				r = ClampByte(float64(r) + bias)
				g = ClampByte(float64(g) + bias)
				b = ClampByte(float64(b) + bias)
			}
			q := nearestPaletteColor(r, g, b, palette)
			out.SetPixel(x, y, RGBA{q[0], q[1], q[2], p[3]})
		}
	}
	return out
}

func PixelateAndQuantize(source *PixelBuffer, opts ImportPixelOptions) (*PixelBuffer, []string, int) {
	working := source.Clone()
	bgRemoved := 0
	if opts.RemoveBg != nil && opts.RemoveBg.Mode != "" && opts.RemoveBg.Mode != "none" {
		working, bgRemoved, _ = RemoveBackgroundRGBA(working, *opts.RemoveBg)
	}
	if opts.AutoCrop {
		working = cropBufferToContent(working, opts.CropPadding)
	}
	targetW, targetH := opts.TargetWidth, opts.TargetHeight
	if targetW <= 0 && targetH <= 0 {
		targetW, targetH = working.Width, working.Height
	} else if targetW > 0 && targetH <= 0 {
		targetH = max(1, roundInt((float64(working.Height)/float64(working.Width))*float64(targetW)))
	} else if targetW <= 0 && targetH > 0 {
		targetW = max(1, roundInt((float64(working.Width)/float64(working.Height))*float64(targetH)))
	}

	fit := opts.Fit
	if !opts.KeepAspect {
		fit = "stretch"
	} else if fit == "" {
		fit = "contain"
	}
	downscaleMode := opts.DownscaleMode
	if downscaleMode == "" {
		downscaleMode = "area"
	}
	if targetW != working.Width || targetH != working.Height || !opts.PreserveAlpha {
		working = resizePixelArt(working, max(1, targetW), max(1, targetH), fit, downscaleMode, opts.PreserveAlpha)
	}

	dither := opts.Dither
	if dither == "" {
		dither = "none"
	}
	var pal []RGBA
	if len(opts.SnapPalette) > 0 {
		pal = opts.SnapPalette
		working = quantizeWithPalette(working, pal, dither)
	} else if opts.MaxColors > 0 {
		pal = medianCutPalette(working, opts.MaxColors)
		working = quantizeWithPalette(working, pal, dither)
	}

	var extracted []string
	if len(pal) > 0 {
		extracted = make([]string, len(pal))
		for i, c := range pal {
			extracted[i] = RgbaToHex(c, false)
		}
	} else {
		for _, h := range working.ColorHistogram(32) {
			extracted = append(extracted, h.Hex)
		}
	}
	return working, extracted, bgRemoved
}
