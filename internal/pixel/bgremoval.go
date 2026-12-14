package pixel

import (
	"math"
	"sort"
)

type labCluster struct {
	lab           [3]float64
	rgb           [3]uint8
	count         int
	touchesCorner bool
	sidesMask     int
}

func buildLabField(buf *PixelBuffer) []float64 {
	count := buf.Width * buf.Height
	field := make([]float64, count*3)
	for i := 0; i < count; i++ {
		o := i * 4
		if buf.Data[o+3] == 0 {
			continue
		}
		lab := RgbToLab(buf.Data[o], buf.Data[o+1], buf.Data[o+2])
		field[i*3] = lab[0]
		field[i*3+1] = lab[1]
		field[i*3+2] = lab[2]
	}
	return field
}

func labAt(field []float64, idx int) [3]float64 {
	o := idx * 3
	return [3]float64{field[o], field[o+1], field[o+2]}
}

func isCornerPixel(x, y, w, h int) bool {
	return (x <= 1 || x >= w-2) && (y <= 1 || y >= h-2)
}

func sideBits(x, y, w, h int) int {
	mask := 0
	if y <= 1 {
		mask |= 1
	}
	if y >= h-2 {
		mask |= 2
	}
	if x <= 1 {
		mask |= 4
	}
	if x >= w-2 {
		mask |= 8
	}
	return mask
}

func countBits(n int) int {
	c := 0
	for n > 0 {
		c += n & 1
		n >>= 1
	}
	return c
}

func kMeansBorderClusters(buf *PixelBuffer, labField []float64, maxClusters int) []labCluster {
	w, h := buf.Width, buf.Height
	type sample struct {
		lab    [3]float64
		rgb    [3]uint8
		corner bool
		sides  int
	}
	samples := make([]sample, 0, (w+h)*4)
	band := min(2, min(w, h)/4)

	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			if !(x <= band || x >= w-1-band || y <= band || y >= h-1-band) {
				continue
			}
			idx := y*w + x
			if buf.Data[idx*4+3] < 128 {
				continue
			}
			samples = append(samples, sample{
				lab:    labAt(labField, idx),
				rgb:    [3]uint8{buf.Data[idx*4], buf.Data[idx*4+1], buf.Data[idx*4+2]},
				corner: isCornerPixel(x, y, w, h),
				sides:  sideBits(x, y, w, h),
			})
		}
	}
	if len(samples) == 0 {
		return nil
	}

	centroids := [][3]float64{samples[0].lab}
	k := min(maxClusters, len(samples))
	for len(centroids) < k {
		bestDist := -1.0
		var bestLab [3]float64
		found := false
		for _, s := range samples {
			minD := math.Inf(1)
			for _, c := range centroids {
				if d := DeltaE(s.lab, c); d < minD {
					minD = d
				}
			}
			if minD > bestDist {
				bestDist = minD
				bestLab = s.lab
				found = true
			}
		}
		if !found || bestDist < 12 {
			break
		}
		centroids = append(centroids, bestLab)
	}

	assignments := make([]int, len(samples))
	for iter := 0; iter < 8; iter++ {
		for i, s := range samples {
			bestC := 0
			bestD := math.Inf(1)
			for c, cent := range centroids {
				if d := DeltaE(s.lab, cent); d < bestD {
					bestD = d
					bestC = c
				}
			}
			assignments[i] = bestC
		}
		sums := make([][4]float64, len(centroids))
		for i, s := range samples {
			c := assignments[i]
			sums[c][0] += s.lab[0]
			sums[c][1] += s.lab[1]
			sums[c][2] += s.lab[2]
			sums[c][3]++
		}
		for c := range centroids {
			if sums[c][3] > 0 {
				centroids[c] = [3]float64{
					sums[c][0] / sums[c][3],
					sums[c][1] / sums[c][3],
					sums[c][2] / sums[c][3],
				}
			}
		}
	}

	clusters := make([]labCluster, len(centroids))
	rgbSums := make([][3]int, len(centroids))
	for i, cent := range centroids {
		clusters[i].lab = cent
	}
	for i, s := range samples {
		c := assignments[i]
		clusters[c].count++
		if s.corner {
			clusters[c].touchesCorner = true
		}
		clusters[c].sidesMask |= s.sides
		rgbSums[c][0] += int(s.rgb[0])
		rgbSums[c][1] += int(s.rgb[1])
		rgbSums[c][2] += int(s.rgb[2])
	}
	out := make([]labCluster, 0, len(clusters))
	for c := range clusters {
		if clusters[c].count == 0 {
			continue
		}
		clusters[c].rgb = [3]uint8{
			uint8(rgbSums[c][0] / clusters[c].count),
			uint8(rgbSums[c][1] / clusters[c].count),
			uint8(rgbSums[c][2] / clusters[c].count),
		}
		out = append(out, clusters[c])
	}
	sort.Slice(out, func(i, j int) bool { return out[i].count > out[j].count })
	return out
}

func minClusterDeltaE(lab [3]float64, clusters []labCluster) float64 {
	best := math.Inf(1)
	for _, c := range clusters {
		if d := DeltaE(lab, c.lab); d < best {
			best = d
		}
	}
	return best
}

func floodRemoveFromSeeds(buf *PixelBuffer, seedIndices []int, bgMask []uint8, isTarget func(idx, prev int) bool) {
	w, h := buf.Width, buf.Height
	queue := make([]int, 0, w*h/4)
	for _, idx := range seedIndices {
		if bgMask[idx] != 0 {
			continue
		}
		if buf.Data[idx*4+3] == 0 || isTarget(idx, -1) {
			bgMask[idx] = 1
			queue = append(queue, idx)
		}
	}
	dirs := [4]int{-1, 1, -w, w}
	for head := 0; head < len(queue); head++ {
		curr := queue[head]
		cx := curr % w
		cy := curr / w
		for d := 0; d < 4; d++ {
			if d == 0 && cx == 0 {
				continue
			}
			if d == 1 && cx == w-1 {
				continue
			}
			if d == 2 && cy == 0 {
				continue
			}
			if d == 3 && cy == h-1 {
				continue
			}
			next := curr + dirs[d]
			if bgMask[next] != 0 {
				continue
			}
			if buf.Data[next*4+3] == 0 || isTarget(next, curr) {
				bgMask[next] = 1
				queue = append(queue, next)
			}
		}
	}
}

func runSaliencyCutout(buf *PixelBuffer, labField []float64, bgMask []uint8, tolerance float64) []labCluster {
	w, h := buf.Width, buf.Height
	total := w * h
	const bins = 8
	histBg := make([]float64, bins*bins*bins)
	histFg := make([]float64, bins*bins*bins)
	bgSamples, fgSamples := 0.0, 0.0

	binOf := func(lab [3]float64) int {
		bl := max(0, min(bins-1, int((lab[0]/100.0)*bins)))
		ba := max(0, min(bins-1, int(((lab[1]+128)/256.0)*bins)))
		bb := max(0, min(bins-1, int(((lab[2]+128)/256.0)*bins)))
		return (bl*bins+ba)*bins + bb
	}

	marginX := max(2, int(float64(w)*0.12))
	marginY := max(2, int(float64(h)*0.12))
	cx := float64(w-1) / 2.0
	cy := float64(h-1) / 2.0

	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			idx := y*w + x
			if buf.Data[idx*4+3] < 128 {
				continue
			}
			b := binOf(labAt(labField, idx))
			if x < marginX || x >= w-marginX || y < marginY || y >= h-marginY {
				histBg[b]++
				bgSamples++
			} else {
				dx := (float64(x) - cx) / math.Max(1, float64(w)*0.36)
				dy := (float64(y) - cy) / math.Max(1, float64(h)*0.36)
				if dx*dx+dy*dy <= 1.0 {
					histFg[b]++
					fgSamples++
				}
			}
		}
	}
	if bgSamples == 0 || fgSamples == 0 {
		return nil
	}

	fgScore := make([]float64, total)
	tolBias := (tolerance - 24) * 0.04
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			idx := y*w + x
			if buf.Data[idx*4+3] < 128 {
				fgScore[idx] = -10
				continue
			}
			b := binOf(labAt(labField, idx))
			pBg := (histBg[b] + 0.5) / (bgSamples + bins)
			pFg := (histFg[b] + 0.5) / (fgSamples + bins)
			nx := (float64(x) - cx) / math.Max(1, float64(w)*0.5)
			ny := (float64(y) - cy) / math.Max(1, float64(h)*0.5)
			radialPrior := 0.9 * (1 - (nx*nx + ny*ny))
			fgScore[idx] = math.Log(pFg/pBg) + radialPrior - tolBias
		}
	}

	for iter := 0; iter < 3; iter++ {
		next := make([]float64, total)
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				idx := y*w + x
				centerLab := labAt(labField, idx)
				sum := fgScore[idx] * 2
				wSum := 2.0
				ns := [4]int{-1, -1, -1, -1}
				if x > 0 {
					ns[0] = idx - 1
				}
				if x < w-1 {
					ns[1] = idx + 1
				}
				if y > 0 {
					ns[2] = idx - w
				}
				if y < h-1 {
					ns[3] = idx + w
				}
				for _, n := range ns {
					if n < 0 {
						continue
					}
					d := DeltaE(centerLab, labAt(labField, n))
					wt := math.Exp(-(d * d) / 360.0)
					sum += fgScore[n] * wt
					wSum += wt
				}
				next[idx] = sum / wSum
			}
		}
		fgScore = next
	}

	for i := 0; i < total; i++ {
		if fgScore[i] <= 0 || buf.Data[i*4+3] < 128 {
			bgMask[i] = 1
		}
	}

	visited := make([]uint8, total)
	minKeep := max(4, int(float64(total)*0.015))
	for i := 0; i < total; i++ {
		if bgMask[i] != 0 || visited[i] != 0 {
			continue
		}
		comp := []int{i}
		visited[i] = 1
		for head := 0; head < len(comp); head++ {
			curr := comp[head]
			cxp, cyp := curr%w, curr/w
			ns := [4]int{-1, -1, -1, -1}
			if cxp > 0 {
				ns[0] = curr - 1
			}
			if cxp < w-1 {
				ns[1] = curr + 1
			}
			if cyp > 0 {
				ns[2] = curr - w
			}
			if cyp < h-1 {
				ns[3] = curr + w
			}
			for _, n := range ns {
				if n >= 0 && bgMask[n] == 0 && visited[n] == 0 {
					visited[n] = 1
					comp = append(comp, n)
				}
			}
		}
		if len(comp) < minKeep {
			for _, idx := range comp {
				bgMask[idx] = 1
			}
		}
	}

	return kMeansBorderClusters(buf, labField, 2)
}

func RemoveBackgroundRGBA(source *PixelBuffer, opts BgRemovalOptions) (*PixelBuffer, int, []string) {
	buf := source.Clone()
	w, h := buf.Width, buf.Height
	total := w * h
	tol := opts.Tolerance
	if tol <= 0 {
		tol = 24
	}
	bgMask := make([]uint8, total)
	labField := buildLabField(buf)

	borderSeeds := make([]int, 0, (w+h)*2)
	for x := 0; x < w; x++ {
		borderSeeds = append(borderSeeds, x)
		if h > 1 {
			borderSeeds = append(borderSeeds, (h-1)*w+x)
		}
	}
	for y := 1; y < h-1; y++ {
		borderSeeds = append(borderSeeds, y*w)
		if w > 1 {
			borderSeeds = append(borderSeeds, y*w+(w-1))
		}
	}

	var detected []labCluster

	switch opts.Mode {
	case "auto":
		allClusters := kMeansBorderClusters(buf, labField, 4)
		totalBorder := 0
		for _, c := range allClusters {
			totalBorder += c.count
		}
		if totalBorder > 0 {
			primary := allClusters[0]
			for idx, c := range allClusters {
				share := float64(c.count) / float64(totalBorder)
				if idx == 0 ||
					(c.touchesCorner && share >= 0.08) ||
					(DeltaE(c.lab, primary.lab) <= tol*1.35 && share >= 0.05) ||
					(share >= 0.22 && countBits(c.sidesMask) >= 2) {
					detected = append(detected, c)
				}
			}
			floodRemoveFromSeeds(buf, borderSeeds, bgMask, func(idx, prev int) bool {
				lab := labAt(labField, idx)
				dc := minClusterDeltaE(lab, detected)
				if dc <= tol {
					return true
				}
				if prev >= 0 && buf.Data[prev*4+3] > 0 {
					stepD := DeltaE(lab, labAt(labField, prev))
					if stepD <= tol*0.6 && dc <= tol*1.4 {
						return true
					}
				}
				return false
			})
		}

	case "color-key":
		keyRgba, ok := ParseColor(opts.KeyColor, nil)
		if !ok {
			keyRgba = buf.GetPixel(0, 0)
			if keyRgba[3] == 0 {
				cl := kMeansBorderClusters(buf, labField, 1)
				if len(cl) > 0 {
					keyRgba = RGBA{cl[0].rgb[0], cl[0].rgb[1], cl[0].rgb[2], 255}
				}
			}
		}
		if keyRgba[3] > 0 {
			keyLab := RgbToLab(keyRgba[0], keyRgba[1], keyRgba[2])
			detected = []labCluster{{
				lab:           keyLab,
				rgb:           [3]uint8{keyRgba[0], keyRgba[1], keyRgba[2]},
				count:         1,
				touchesCorner: true,
				sidesMask:     15,
			}}
			if opts.Contiguous != nil && !*opts.Contiguous {
				for i := 0; i < total; i++ {
					if buf.Data[i*4+3] > 0 && DeltaE(labAt(labField, i), keyLab) <= tol {
						bgMask[i] = 1
					}
				}
			} else {
				floodRemoveFromSeeds(buf, borderSeeds, bgMask, func(idx, _ int) bool {
					return DeltaE(labAt(labField, idx), keyLab) <= tol
				})
			}
		}

	case "magic-wand":
		seeds := opts.SeedPoints
		if len(seeds) == 0 {
			seeds = [][2]int{{0, 0}}
		}
		for _, pt := range seeds {
			sx := max(0, min(w-1, pt[0]))
			sy := max(0, min(h-1, pt[1]))
			seedIdx := sy*w + sx
			if buf.Data[seedIdx*4+3] == 0 {
				continue
			}
			seedLab := labAt(labField, seedIdx)
			detected = append(detected, labCluster{
				lab:   seedLab,
				rgb:   [3]uint8{buf.Data[seedIdx*4], buf.Data[seedIdx*4+1], buf.Data[seedIdx*4+2]},
				count: 1,
			})
			floodRemoveFromSeeds(buf, []int{seedIdx}, bgMask, func(idx, prev int) bool {
				lab := labAt(labField, idx)
				if DeltaE(lab, seedLab) <= tol {
					return true
				}
				if prev >= 0 && buf.Data[prev*4+3] > 0 {
					return DeltaE(lab, labAt(labField, prev)) <= tol*0.5 && DeltaE(lab, seedLab) <= tol*1.25
				}
				return false
			})
		}

	case "checkerboard":
		clusters := kMeansBorderClusters(buf, labField, 4)
		for _, c := range clusters {
			chroma := math.Hypot(c.lab[1], c.lab[2])
			if chroma < 18 && c.lab[0] >= 38 {
				detected = append(detected, c)
			}
		}
		if len(detected) > 2 {
			detected = detected[:2]
		} else if len(detected) == 0 && len(clusters) > 0 {
			limit := min(2, len(clusters))
			detected = clusters[:limit]
		}
		if len(detected) > 0 {
			floodRemoveFromSeeds(buf, borderSeeds, bgMask, func(idx, _ int) bool {
				lab := labAt(labField, idx)
				return math.Hypot(lab[1], lab[2]) < 22 && minClusterDeltaE(lab, detected) <= tol
			})
		}

	case "saliency":
		detected = runSaliencyCutout(buf, labField, bgMask, tol)
	}

	if opts.RemoveInteriorHoles != nil && *opts.RemoveInteriorHoles && len(detected) > 0 {
		holeTol := tol * 0.9
		for i := 0; i < total; i++ {
			if bgMask[i] == 0 && buf.Data[i*4+3] > 0 && minClusterDeltaE(labAt(labField, i), detected) <= holeTol {
				bgMask[i] = 1
			}
		}
	}

	defringe := opts.Defringe == nil || *opts.Defringe
	if defringe && len(detected) > 0 {
		var toClear []int
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				idx := y*w + x
				if bgMask[idx] != 0 || buf.Data[idx*4+3] == 0 {
					continue
				}
				touchesBg := false
				innerFg := -1
				ns := [4]int{-1, -1, -1, -1}
				if x > 0 {
					ns[0] = idx - 1
				}
				if x < w-1 {
					ns[1] = idx + 1
				}
				if y > 0 {
					ns[2] = idx - w
				}
				if y < h-1 {
					ns[3] = idx + w
				}
				for _, n := range ns {
					if n < 0 {
						continue
					}
					if bgMask[n] != 0 || buf.Data[n*4+3] == 0 {
						touchesBg = true
					} else if innerFg < 0 {
						innerFg = n
					}
				}
				if !touchesBg {
					continue
				}
				lab := labAt(labField, idx)
				distBg := minClusterDeltaE(lab, detected)
				if distBg <= tol*1.45 {
					if innerFg >= 0 {
						if distBg < DeltaE(lab, labAt(labField, innerFg)) {
							toClear = append(toClear, idx)
						}
					} else {
						toClear = append(toClear, idx)
					}
				}
			}
		}
		for _, idx := range toClear {
			bgMask[idx] = 1
		}
	}

	for p := 0; p < min(3, max(0, opts.ErodeEdges)); p++ {
		var strip []int
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				idx := y*w + x
				if bgMask[idx] != 0 {
					continue
				}
				if x == 0 || x == w-1 || y == 0 || y == h-1 ||
					bgMask[idx-1] != 0 || bgMask[idx+1] != 0 || bgMask[idx-w] != 0 || bgMask[idx+w] != 0 {
					strip = append(strip, idx)
				}
			}
		}
		for _, idx := range strip {
			bgMask[idx] = 1
		}
	}

	removed := 0
	for i := 0; i < total; i++ {
		if bgMask[i] != 0 && buf.Data[i*4+3] > 0 {
			o := i * 4
			buf.Data[o] = 0
			buf.Data[o+1] = 0
			buf.Data[o+2] = 0
			buf.Data[o+3] = 0
			removed++
		}
	}

	colors := make([]string, len(detected))
	for i, c := range detected {
		colors[i] = RgbaToHex(RGBA{c.rgb[0], c.rgb[1], c.rgb[2], 255}, false)
	}
	return buf, removed, colors
}
