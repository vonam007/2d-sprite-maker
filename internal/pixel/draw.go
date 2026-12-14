package pixel

import (
	"math"
	"sort"
)

type DrawContext struct {
	Legend        map[string]string
	ResolveBuffer func(artboardID string, frameIndex int, layerID string) *PixelBuffer
}

var bayer2x2 = [2][2]float64{
	{0.0 / 4.0, 2.0 / 4.0},
	{3.0 / 4.0, 1.0 / 4.0},
}

var bayer4x4 = [4][4]float64{
	{0.0 / 16.0, 8.0 / 16.0, 2.0 / 16.0, 10.0 / 16.0},
	{12.0 / 16.0, 4.0 / 16.0, 14.0 / 16.0, 6.0 / 16.0},
	{3.0 / 16.0, 11.0 / 16.0, 1.0 / 16.0, 9.0 / 16.0},
	{15.0 / 16.0, 7.0 / 16.0, 13.0 / 16.0, 5.0 / 16.0},
}

func asInt(v any, def int) int {
	switch n := v.(type) {
	case int:
		return n
	case int64:
		return int(n)
	case float64:
		return int(math.Round(n))
	default:
		return def
	}
}

func asFloat(v any, def float64) float64 {
	switch n := v.(type) {
	case float64:
		return n
	case int:
		return float64(n)
	case int64:
		return float64(n)
	default:
		return def
	}
}

func asString(v any, def string) string {
	if s, ok := v.(string); ok {
		return s
	}
	return def
}

func asBool(v any, def bool) bool {
	if b, ok := v.(bool); ok {
		return b
	}
	return def
}

func asStringMap(v any) map[string]string {
	m, ok := v.(map[string]any)
	if !ok {
		if sm, ok2 := v.(map[string]string); ok2 {
			return sm
		}
		return nil
	}
	out := make(map[string]string, len(m))
	for k, val := range m {
		if s, ok := val.(string); ok {
			out[k] = s
		}
	}
	return out
}

func asIntPoints(v any) [][2]int {
	arr, ok := v.([]any)
	if !ok {
		if typed, ok2 := v.([][2]int); ok2 {
			return typed
		}
		return nil
	}
	out := make([][2]int, 0, len(arr))
	for _, item := range arr {
		pair, ok := item.([]any)
		if !ok || len(pair) < 2 {
			continue
		}
		out = append(out, [2]int{asInt(pair[0], 0), asInt(pair[1], 0)})
	}
	return out
}

func stampBrush(buf *PixelBuffer, cx, cy, thickness int, c RGBA) int {
	if thickness <= 1 {
		if buf.SetPixel(cx, cy, c) {
			return 1
		}
		return 0
	}
	changed := 0
	r := thickness / 2
	start := -r
	end := start + thickness - 1
	rad := float64(thickness) * 0.5
	for dy := start; dy <= end; dy++ {
		for dx := start; dx <= end; dx++ {
			if thickness >= 3 && float64(dx*dx+dy*dy) > rad*rad+0.5 {
				continue
			}
			if buf.SetPixel(cx+dx, cy+dy, c) {
				changed++
			}
		}
	}
	return changed
}

func drawBresenhamLine(buf *PixelBuffer, x1, y1, x2, y2 int, c RGBA, thickness int) int {
	dx := absInt(x2 - x1)
	dy := absInt(y2 - y1)
	sx := -1
	if x1 < x2 {
		sx = 1
	}
	sy := -1
	if y1 < y2 {
		sy = 1
	}
	err := dx - dy
	changed := 0
	for {
		changed += stampBrush(buf, x1, y1, thickness, c)
		if x1 == x2 && y1 == y2 {
			break
		}
		e2 := 2 * err
		if e2 > -dy {
			err -= dy
			x1 += sx
		}
		if e2 < dx {
			err += dx
			y1 += sy
		}
	}
	return changed
}

func drawRectOp(buf *PixelBuffer, x0, y0, rw, rh int, c RGBA, fill bool, radius int) int {
	if rw <= 0 || rh <= 0 {
		return 0
	}
	r := max(0, min(min(rw, rh)/2, radius))
	inside := func(px, py int) bool {
		lx := px - x0
		ly := py - y0
		if lx < 0 || ly < 0 || lx >= rw || ly >= rh {
			return false
		}
		if r == 0 {
			return true
		}
		cx := float64(lx)
		if lx < r {
			cx = float64(r) - 0.5
		} else if lx >= rw-r {
			cx = float64(rw-r) - 0.5
		}
		cy := float64(ly)
		if ly < r {
			cy = float64(r) - 0.5
		} else if ly >= rh-r {
			cy = float64(rh-r) - 0.5
		}
		if cx == float64(lx) && cy == float64(ly) {
			return true
		}
		dx := float64(lx) - cx
		dy := float64(ly) - cy
		return dx*dx+dy*dy <= float64(r*r)+0.25
	}
	changed := 0
	for py := y0; py < y0+rh; py++ {
		for px := x0; px < x0+rw; px++ {
			if !inside(px, py) {
				continue
			}
			if fill || !inside(px-1, py) || !inside(px+1, py) || !inside(px, py-1) || !inside(px, py+1) {
				if buf.SetPixel(px, py, c) {
					changed++
				}
			}
		}
	}
	return changed
}

func drawEllipseOp(buf *PixelBuffer, cx, cy, rx, ry int, c RGBA, fill bool) int {
	if rx < 0 {
		rx = 0
	}
	if ry < 0 {
		ry = 0
	}
	if rx == 0 && ry == 0 {
		if buf.SetPixel(cx, cy, c) {
			return 1
		}
		return 0
	}
	if rx == 0 {
		return drawBresenhamLine(buf, cx, cy-ry, cx, cy+ry, c, 1)
	}
	if ry == 0 {
		return drawBresenhamLine(buf, cx-rx, cy, cx+rx, cy, c, 1)
	}
	changed := 0
	if fill {
		rx2 := float64(rx * rx)
		ry2 := float64(ry * ry)
		for dy := -ry; dy <= ry; dy++ {
			for dx := -rx; dx <= rx; dx++ {
				if float64(dx*dx)/rx2+float64(dy*dy)/ry2 <= 1.0001 {
					if buf.SetPixel(cx+dx, cy+dy, c) {
						changed++
					}
				}
			}
		}
		return changed
	}
	plot4 := func(x, y int) {
		if buf.SetPixel(cx+x, cy+y, c) {
			changed++
		}
		if x != 0 && buf.SetPixel(cx-x, cy+y, c) {
			changed++
		}
		if y != 0 && buf.SetPixel(cx+x, cy-y, c) {
			changed++
		}
		if x != 0 && y != 0 && buf.SetPixel(cx-x, cy-y, c) {
			changed++
		}
	}
	x, y := 0, ry
	rx2 := float64(rx * rx)
	ry2 := float64(ry * ry)
	twoRx2 := 2 * rx2
	twoRy2 := 2 * ry2
	px, py := 0.0, twoRx2*float64(y)
	p := math.Round(ry2 - rx2*float64(ry) + 0.25*rx2)
	for px < py {
		plot4(x, y)
		x++
		px += twoRy2
		if p < 0 {
			p += ry2 + px
		} else {
			y--
			py -= twoRx2
			p += ry2 + px - py
		}
	}
	p = math.Round(ry2*(float64(x)+0.5)*(float64(x)+0.5) + rx2*float64((y-1)*(y-1)) - rx2*ry2)
	for y >= 0 {
		plot4(x, y)
		y--
		py -= twoRx2
		if p > 0 {
			p += rx2 - py
		} else {
			x++
			px += twoRy2
			p += rx2 - py + px
		}
	}
	return changed
}

func drawPolygonOp(buf *PixelBuffer, pts [][2]int, c RGBA, fill bool) int {
	if len(pts) < 2 {
		return 0
	}
	changed := 0
	if fill && len(pts) >= 3 {
		minY, maxY := pts[0][1], pts[0][1]
		for _, pt := range pts {
			if pt[1] < minY {
				minY = pt[1]
			}
			if pt[1] > maxY {
				maxY = pt[1]
			}
		}
		minY = max(0, minY)
		maxY = min(buf.Height-1, maxY)
		for y := minY; y <= maxY; y++ {
			scanY := float64(y) + 0.5
			var xs []float64
			for i := 0; i < len(pts); i++ {
				x1, y1 := float64(pts[i][0]), float64(pts[i][1])
				p2 := pts[(i+1)%len(pts)]
				x2, y2 := float64(p2[0]), float64(p2[1])
				if (y1 <= scanY && y2 > scanY) || (y2 <= scanY && y1 > scanY) {
					t := (scanY - y1) / (y2 - y1)
					xs = append(xs, x1+t*(x2-x1))
				}
			}
			sort.Float64s(xs)
			for k := 0; k+1 < len(xs); k += 2 {
				sx := max(0, int(math.Ceil(xs[k]-0.5)))
				ex := min(buf.Width-1, int(math.Floor(xs[k+1]-0.5)))
				for x := sx; x <= ex; x++ {
					if buf.SetPixel(x, y, c) {
						changed++
					}
				}
			}
		}
	}
	for i := 0; i < len(pts); i++ {
		p2 := pts[(i+1)%len(pts)]
		changed += drawBresenhamLine(buf, pts[i][0], pts[i][1], p2[0], p2[1], c, 1)
	}
	return changed
}

func drawBezierOp(buf *PixelBuffer, pts [][2]int, c RGBA, thickness int) int {
	if len(pts) < 2 {
		return 0
	}
	if len(pts) == 2 {
		return drawBresenhamLine(buf, pts[0][0], pts[0][1], pts[1][0], pts[1][1], c, thickness)
	}
	estLen := 0.0
	for i := 1; i < len(pts); i++ {
		estLen += math.Hypot(float64(pts[i][0]-pts[i-1][0]), float64(pts[i][1]-pts[i-1][1]))
	}
	steps := max(12, int(math.Ceil(estLen*2)))
	eval := func(t float64) (int, int) {
		cur := make([][2]float64, len(pts))
		for i, p := range pts {
			cur[i] = [2]float64{float64(p[0]), float64(p[1])}
		}
		for len(cur) > 1 {
			next := make([][2]float64, len(cur)-1)
			for i := 0; i < len(cur)-1; i++ {
				next[i] = [2]float64{
					cur[i][0] + (cur[i+1][0]-cur[i][0])*t,
					cur[i][1] + (cur[i+1][1]-cur[i][1])*t,
				}
			}
			cur = next
		}
		return int(math.Round(cur[0][0])), int(math.Round(cur[0][1]))
	}
	changed := 0
	px, py := eval(0)
	for s := 1; s <= steps; s++ {
		nx, ny := eval(float64(s) / float64(steps))
		changed += drawBresenhamLine(buf, px, py, nx, ny, c, thickness)
		px, py = nx, ny
	}
	return changed
}

func floodFillOp(buf *PixelBuffer, x0, y0 int, c RGBA, tol float64) int {
	if !buf.InBounds(x0, y0) {
		return 0
	}
	target := buf.GetPixel(x0, y0)
	if target == c {
		return 0
	}
	var targetLab [3]float64
	if target[3] > 0 {
		targetLab = RgbToLab(target[0], target[1], target[2])
	}
	matches := func(p RGBA) bool {
		if target[3] == 0 && p[3] == 0 {
			return true
		}
		if target[3] == 0 || p[3] == 0 {
			return false
		}
		if tol <= 0 {
			return p == target
		}
		return DeltaE(RgbToLab(p[0], p[1], p[2]), targetLab) <= tol
	}

	w, h := buf.Width, buf.Height
	visited := make([]uint8, w*h)
	start := y0*w + x0
	queue := []int{start}
	visited[start] = 1
	changed := 0

	for head := 0; head < len(queue); head++ {
		idx := queue[head]
		x, y := idx%w, idx/w
		if buf.SetPixel(x, y, c) {
			changed++
		}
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
			if n < 0 || visited[n] != 0 {
				continue
			}
			if matches(buf.GetPixel(n%w, n/w)) {
				visited[n] = 1
				queue = append(queue, n)
			}
		}
	}
	return changed
}

func applyOutlineOp(buf *PixelBuffer, c RGBA, connectivity int, inside bool) int {
	snap := buf.Clone()
	dirs := [][2]int{{-1, 0}, {1, 0}, {0, -1}, {0, 1}}
	if connectivity == 8 {
		dirs = append(dirs, [2]int{-1, -1}, [2]int{1, -1}, [2]int{-1, 1}, [2]int{1, 1})
	}
	changed := 0
	for y := 0; y < buf.Height; y++ {
		for x := 0; x < buf.Width; x++ {
			alpha := snap.GetPixel(x, y)[3]
			if !inside {
				if alpha > 0 {
					continue
				}
				hit := false
				for _, d := range dirs {
					if snap.GetPixel(x+d[0], y+d[1])[3] > 0 {
						hit = true
						break
					}
				}
				if hit && buf.SetPixel(x, y, c) {
					changed++
				}
			} else {
				if alpha == 0 {
					continue
				}
				edge := false
				for _, d := range dirs {
					nx, ny := x+d[0], y+d[1]
					if !snap.InBounds(nx, ny) || snap.GetPixel(nx, ny)[3] == 0 {
						edge = true
						break
					}
				}
				if edge && buf.SetPixel(x, y, c) {
					changed++
				}
			}
		}
	}
	return changed
}

func applyShadeOp(buf *PixelBuffer, light string, strength, hlStr, shStr float64, skipDark bool) int {
	snap := buf.Clone()
	lightVecs := map[string][][2]int{
		"top-left":  {{0, -1}, {-1, 0}},
		"top":       {{0, -1}},
		"top-right": {{0, -1}, {1, 0}},
		"left":      {{-1, 0}},
		"right":     {{1, 0}},
	}
	lDirs, ok := lightVecs[light]
	if !ok {
		lDirs = lightVecs["top-left"]
	}
	sDirs := make([][2]int, len(lDirs))
	for i, d := range lDirs {
		sDirs[i] = [2]int{-d[0], -d[1]}
	}

	isBoundary := func(x, y int) bool {
		if !snap.InBounds(x, y) {
			return true
		}
		p := snap.GetPixel(x, y)
		if p[3] == 0 {
			return true
		}
		if skipDark && RelativeLuminance(p[0], p[1], p[2]) < 0.14 {
			return true
		}
		return false
	}

	changed := 0
	for y := 0; y < buf.Height; y++ {
		for x := 0; x < buf.Width; x++ {
			p := snap.GetPixel(x, y)
			if p[3] == 0 {
				continue
			}
			if skipDark && RelativeLuminance(p[0], p[1], p[2]) < 0.14 {
				continue
			}
			litEdge, shadowEdge := false, false
			for _, d := range lDirs {
				if isBoundary(x+d[0], y+d[1]) {
					litEdge = true
					break
				}
			}
			for _, d := range sDirs {
				if isBoundary(x+d[0], y+d[1]) {
					shadowEdge = true
					break
				}
			}
			if litEdge && !shadowEdge {
				s := hlStr
				if s <= 0 {
					s = strength
				}
				if buf.SetPixel(x, y, HueShiftColor(p, "highlight", s)) {
					changed++
				}
			} else if shadowEdge && !litEdge {
				s := shStr
				if s <= 0 {
					s = strength
				}
				if buf.SetPixel(x, y, HueShiftColor(p, "shadow", s)) {
					changed++
				}
			}
		}
	}
	return changed
}

func ExecuteDrawOp(buf *PixelBuffer, op DrawOpMap, ctx DrawContext) int {
	opName := asString(op["op"], "")
	legend := ctx.Legend

	switch opName {
	case "clear":
		if cStr := asString(op["color"], ""); cStr != "" {
			if c, ok := ParseColor(cStr, legend); ok {
				buf.Clear(&c)
				return buf.Width * buf.Height
			}
		}
		buf.Clear(nil)
		return buf.Width * buf.Height

	case "pixels":
		pts, _ := op["points"].([]any)
		changed := 0
		for _, item := range pts {
			arr, ok := item.([]any)
			if !ok || len(arr) < 3 {
				continue
			}
			if c, ok := ParseColor(asString(arr[2], ""), legend); ok {
				if buf.SetPixel(asInt(arr[0], 0), asInt(arr[1], 0), c) {
					changed++
				}
			}
		}
		return changed

	case "line":
		c, ok := ParseColor(asString(op["color"], ""), legend)
		if !ok {
			return 0
		}
		return drawBresenhamLine(
			buf,
			asInt(op["x1"], 0),
			asInt(op["y1"], 0),
			asInt(op["x2"], 0),
			asInt(op["y2"], 0),
			c,
			max(1, asInt(op["thickness"], 1)),
		)

	case "rect":
		c, ok := ParseColor(asString(op["color"], ""), legend)
		if !ok {
			return 0
		}
		return drawRectOp(
			buf,
			asInt(op["x"], 0),
			asInt(op["y"], 0),
			asInt(op["w"], 0),
			asInt(op["h"], 0),
			c,
			asBool(op["fill"], true),
			asInt(op["radius"], 0),
		)

	case "ellipse":
		c, ok := ParseColor(asString(op["color"], ""), legend)
		if !ok {
			return 0
		}
		return drawEllipseOp(
			buf,
			asInt(op["cx"], 0),
			asInt(op["cy"], 0),
			asInt(op["rx"], 0),
			asInt(op["ry"], 0),
			c,
			asBool(op["fill"], true),
		)

	case "polygon":
		c, ok := ParseColor(asString(op["color"], ""), legend)
		if !ok {
			return 0
		}
		return drawPolygonOp(buf, asIntPoints(op["points"]), c, asBool(op["fill"], true))

	case "bezier":
		c, ok := ParseColor(asString(op["color"], ""), legend)
		if !ok {
			return 0
		}
		return drawBezierOp(buf, asIntPoints(op["points"]), c, max(1, asInt(op["thickness"], 1)))

	case "fill":
		c, ok := ParseColor(asString(op["color"], ""), legend)
		if !ok {
			return 0
		}
		return floodFillOp(buf, asInt(op["x"], 0), asInt(op["y"], 0), c, asFloat(op["tolerance"], 0))

	case "ascii":
		merged := make(map[string]string, len(legend)+8)
		for k, v := range legend {
			merged[k] = v
		}
		for k, v := range asStringMap(op["legend"]) {
			merged[k] = v
		}
		ox, oy := asInt(op["x"], 0), asInt(op["y"], 0)
		useRle := asBool(op["rle"], false)
		mirrorX := asBool(op["mirrorX"], false)
		mirrorOdd := asString(op["mirrorCenter"], "even") == "odd"
		rowsRaw, _ := op["rows"].([]any)
		var rows []string
		if len(rowsRaw) > 0 {
			for _, r := range rowsRaw {
				rows = append(rows, asString(r, ""))
			}
		} else if typedRows, ok := op["rows"].([]string); ok {
			rows = typedRows
		}
		changed := 0
		for rowIdx, row := range rows {
			if useRle {
				row = ExpandAsciiRle(row)
			}
			if mirrorX && len(row) > 0 {
				limit := len(row)
				if mirrorOdd {
					limit--
				}
				rev := make([]byte, limit)
				for i := 0; i < limit; i++ {
					rev[i] = row[limit-1-i]
				}
				row += string(rev)
			}
			for colIdx := 0; colIdx < len(row); colIdx++ {
				ch := row[colIdx]
				if ch == '.' || ch == ' ' {
					continue
				}
				if ch == '!' {
					if buf.SetPixel(ox+colIdx, oy+rowIdx, RGBA{0, 0, 0, 0}) {
						changed++
					}
					continue
				}
				if c, ok := ParseColor(string(ch), merged); ok {
					if buf.SetPixel(ox+colIdx, oy+rowIdx, c) {
						changed++
					}
				}
			}
		}
		return changed

	case "gradient":
		fromC, ok1 := ParseColor(asString(op["from"], ""), legend)
		toC, ok2 := ParseColor(asString(op["to"], ""), legend)
		if !ok1 || !ok2 {
			return 0
		}
		rx := asInt(op["x"], 0)
		ry := asInt(op["y"], 0)
		rw := asInt(op["w"], buf.Width)
		rh := asInt(op["h"], buf.Height)
		dir := asString(op["direction"], "vertical")
		dither := asString(op["dither"], "none")
		maskOpaque := asBool(op["maskToNonTransparent"], false)
		changed := 0
		for py := ry; py < ry+rh; py++ {
			for px := rx; px < rx+rw; px++ {
				if !buf.InBounds(px, py) {
					continue
				}
				if maskOpaque && buf.GetPixel(px, py)[3] == 0 {
					continue
				}
				nx, ny := 0.0, 0.0
				if rw > 1 {
					nx = float64(px-rx) / float64(rw-1)
				}
				if rh > 1 {
					ny = float64(py-ry) / float64(rh-1)
				}
				t := ny
				switch dir {
				case "horizontal":
					t = nx
				case "diagonal":
					t = (nx + ny) / 2.0
				case "radial":
					t = math.Min(1.0, math.Hypot(nx*2-1, ny*2-1))
				}
				var c RGBA
				if dither == "bayer2" {
					if t > bayer2x2[((py%2)+2)%2][((px%2)+2)%2] {
						c = toC
					} else {
						c = fromC
					}
				} else if dither == "bayer4" {
					if t > bayer4x4[((py%4)+4)%4][((px%4)+4)%4] {
						c = toC
					} else {
						c = fromC
					}
				} else {
					c = RGBA{
						ClampByte(float64(fromC[0]) + float64(int(toC[0])-int(fromC[0]))*t),
						ClampByte(float64(fromC[1]) + float64(int(toC[1])-int(fromC[1]))*t),
						ClampByte(float64(fromC[2]) + float64(int(toC[2])-int(fromC[2]))*t),
						ClampByte(float64(fromC[3]) + float64(int(toC[3])-int(fromC[3]))*t),
					}
				}
				if buf.SetPixel(px, py, c) {
					changed++
				}
			}
		}
		return changed

	case "dither_fill":
		colorA, ok := ParseColor(asString(op["colorA"], ""), legend)
		if !ok {
			return 0
		}
		colorB, hasB := ParseColor(asString(op["colorB"], ""), legend)
		rx := asInt(op["x"], 0)
		ry := asInt(op["y"], 0)
		rw := asInt(op["w"], buf.Width)
		rh := asInt(op["h"], buf.Height)
		pattern := asString(op["pattern"], "checker")
		maskOpaque := asBool(op["maskToNonTransparent"], false)
		changed := 0
		for py := ry; py < ry+rh; py++ {
			for px := rx; px < rx+rw; px++ {
				if !buf.InBounds(px, py) {
					continue
				}
				if maskOpaque && buf.GetPixel(px, py)[3] == 0 {
					continue
				}
				mx := ((px % 4) + 4) % 4
				my := ((py % 4) + 4) % 4
				hitA := false
				switch pattern {
				case "bayer25":
					hitA = bayer4x4[my][mx] < 0.25
				case "bayer75":
					hitA = bayer4x4[my][mx] < 0.75
				case "hstripe":
					hitA = (py & 1) == 0
				case "vstripe":
					hitA = (px & 1) == 0
				case "brick":
					hitA = my == 0 || (my < 2 && mx == 0) || (my >= 2 && mx == 2)
				default:
					hitA = ((px + py) & 1) == 0
				}
				if hitA {
					if buf.SetPixel(px, py, colorA) {
						changed++
					}
				} else if hasB {
					if buf.SetPixel(px, py, colorB) {
						changed++
					}
				}
			}
		}
		return changed

	case "outline":
		c, ok := ParseColor(asString(op["color"], ""), legend)
		if !ok {
			return 0
		}
		conn := asInt(op["connectivity"], 4)
		return applyOutlineOp(buf, c, conn, asBool(op["inside"], false))

	case "shade":
		return applyShadeOp(
			buf,
			asString(op["light"], "top-left"),
			asFloat(op["strength"], 0.25),
			asFloat(op["highlightStrength"], 0),
			asFloat(op["shadowStrength"], 0),
			asBool(op["skipDarkOutlines"], true),
		)

	case "replace_color":
		type pair struct {
			from    RGBA
			fromLab [3]float64
			to      RGBA
		}
		var pairs []pair
		for k, v := range asStringMap(op["map"]) {
			fc, ok1 := ParseColor(k, legend)
			tc, ok2 := ParseColor(v, legend)
			if ok1 && ok2 {
				pairs = append(pairs, pair{fc, RgbToLab(fc[0], fc[1], fc[2]), tc})
			}
		}
		if fStr, tStr := asString(op["from"], ""), asString(op["to"], ""); fStr != "" && tStr != "" {
			fc, ok1 := ParseColor(fStr, legend)
			tc, ok2 := ParseColor(tStr, legend)
			if ok1 && ok2 {
				pairs = append(pairs, pair{fc, RgbToLab(fc[0], fc[1], fc[2]), tc})
			}
		}
		if len(pairs) == 0 {
			return 0
		}
		tol := asFloat(op["tolerance"], 0)
		changed := 0
		for y := 0; y < buf.Height; y++ {
			for x := 0; x < buf.Width; x++ {
				p := buf.GetPixel(x, y)
				for _, pr := range pairs {
					if p[3] == 0 && pr.from[3] == 0 {
						if buf.SetPixel(x, y, pr.to) {
							changed++
						}
						break
					}
					if p[3] == 0 || pr.from[3] == 0 {
						continue
					}
					hit := (tol <= 0 && p == pr.from) || (tol > 0 && DeltaE(RgbToLab(p[0], p[1], p[2]), pr.fromLab) <= tol)
					if hit {
						if buf.SetPixel(x, y, pr.to) {
							changed++
						}
						break
					}
				}
			}
		}
		return changed

	case "mirror":
		axis := asString(op["axis"], "x")
		changed := 0
		if axis == "x" {
			fromRight := asString(op["sourceHalf"], "left") == "right"
			for y := 0; y < buf.Height; y++ {
				for x := 0; x < buf.Width/2; x++ {
					mx := buf.Width - 1 - x
					if fromRight {
						if buf.SetPixel(x, y, buf.GetPixel(mx, y)) {
							changed++
						}
					} else {
						if buf.SetPixel(mx, y, buf.GetPixel(x, y)) {
							changed++
						}
					}
				}
			}
		} else {
			fromBottom := asString(op["sourceHalf"], "top") == "bottom"
			for y := 0; y < buf.Height/2; y++ {
				my := buf.Height - 1 - y
				for x := 0; x < buf.Width; x++ {
					if fromBottom {
						if buf.SetPixel(x, y, buf.GetPixel(x, my)) {
							changed++
						}
					} else {
						if buf.SetPixel(x, my, buf.GetPixel(x, y)) {
							changed++
						}
					}
				}
			}
		}
		return changed

	case "shift":
		snap := buf.Clone()
		dx, dy := asInt(op["dx"], 0), asInt(op["dy"], 0)
		wrap := asBool(op["wrap"], false)
		buf.Clear(nil)
		changed := 0
		for y := 0; y < buf.Height; y++ {
			for x := 0; x < buf.Width; x++ {
				p := snap.GetPixel(x, y)
				if p[3] == 0 {
					continue
				}
				tx, ty := x+dx, y+dy
				if wrap {
					tx = ((tx % buf.Width) + buf.Width) % buf.Width
					ty = ((ty % buf.Height) + buf.Height) % buf.Height
				}
				if buf.SetPixel(tx, ty, p) {
					changed++
				}
			}
		}
		return changed

	case "flip":
		snap := buf.Clone()
		axis := asString(op["axis"], "x")
		changed := 0
		for y := 0; y < buf.Height; y++ {
			for x := 0; x < buf.Width; x++ {
				sx, sy := x, y
				if axis == "x" {
					sx = buf.Width - 1 - x
				} else {
					sy = buf.Height - 1 - y
				}
				if buf.SetPixel(x, y, snap.GetPixel(sx, sy)) {
					changed++
				}
			}
		}
		return changed

	case "rotate90":
		steps := asInt(op["steps"], 1)
		norm := ((steps % 4) + 4) % 4
		if norm == 0 {
			return 0
		}
		snap := buf.Clone()
		buf.Clear(nil)
		cx := float64(buf.Width-1) / 2.0
		cy := float64(buf.Height-1) / 2.0
		changed := 0
		for y := 0; y < buf.Height; y++ {
			for x := 0; x < buf.Width; x++ {
				p := snap.GetPixel(x, y)
				if p[3] == 0 {
					continue
				}
				lx, ly := float64(x)-cx, float64(y)-cy
				rx, ry := lx, ly
				switch norm {
				case 1:
					rx, ry = -ly, lx
				case 2:
					rx, ry = -lx, -ly
				case 3:
					rx, ry = ly, -lx
				}
				if buf.SetPixel(roundInt(cx+rx), roundInt(cy+ry), p) {
					changed++
				}
			}
		}
		return changed

	case "copy_region":
		var src *PixelBuffer
		if ctx.ResolveBuffer != nil {
			src = ctx.ResolveBuffer(asString(op["sourceArtboardId"], ""), asInt(op["sourceFrameIndex"], 0), asString(op["sourceLayerId"], ""))
		}
		if src == nil {
			src = buf.Clone()
		}
		sx0, sy0 := asInt(op["sx"], 0), asInt(op["sy"], 0)
		sw, sh := asInt(op["sw"], 0), asInt(op["sh"], 0)
		dx0, dy0 := asInt(op["dx"], 0), asInt(op["dy"], 0)
		blend := asBool(op["blend"], true)
		changed := 0
		for py := 0; py < sh; py++ {
			for px := 0; px < sw; px++ {
				p := src.GetPixel(sx0+px, sy0+py)
				if blend {
					if p[3] > 0 {
						buf.BlendPixel(dx0+px, dy0+py, p, 1)
						changed++
					}
				} else if buf.SetPixel(dx0+px, dy0+py, p) {
					changed++
				}
			}
		}
		return changed

	case "text":
		c, ok := ParseColor(asString(op["color"], ""), legend)
		if !ok {
			return 0
		}
		return DrawBitmapText(buf, asInt(op["x"], 0), asInt(op["y"], 0), asString(op["text"], ""), c, asString(op["font"], "3x5"), max(1, asInt(op["scale"], 1)))

	case "remove_bg":
		contig := asBool(op["contiguous"], true)
		holes := asBool(op["removeInteriorHoles"], false)
		defringe := asBool(op["defringe"], true)
		out, removed, _ := RemoveBackgroundRGBA(buf, BgRemovalOptions{
			Mode:                asString(op["mode"], "auto"),
			Tolerance:           asFloat(op["tolerance"], 24),
			KeyColor:            asString(op["keyColor"], ""),
			SeedPoints:          asIntPoints(op["seedPoints"]),
			Contiguous:          &contig,
			RemoveInteriorHoles: &holes,
			Defringe:            &defringe,
			ErodeEdges:          asInt(op["erodeEdges"], 0),
		})
		copy(buf.Data, out.Data)
		return removed
	}

	return 0
}

func ExecuteDrawBatch(buf *PixelBuffer, ops []DrawOpMap, ctx DrawContext) (int, int, *BBox) {
	changed := 0
	for _, op := range ops {
		changed += ExecuteDrawOp(buf, op, ctx)
	}
	return len(ops), changed, buf.BoundingBox()
}

func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}
