package pixel

import (
	"encoding/base64"
	"math"
	"sort"
	"strings"
)

type PixelBuffer struct {
	Width  int
	Height int
	Data   []uint8
}

func NewPixelBuffer(width, height int) *PixelBuffer {
	if width < 1 {
		width = 1
	}
	if height < 1 {
		height = 1
	}
	return &PixelBuffer{
		Width:  width,
		Height: height,
		Data:   make([]uint8, width*height*4),
	}
}

func NewPixelBufferFromEncoded(width, height int, encoded string) *PixelBuffer {
	data := DecodePixelsRle(encoded, width, height)
	return &PixelBuffer{
		Width:  max(1, width),
		Height: max(1, height),
		Data:   data,
	}
}

func (b *PixelBuffer) ToEncoded() string {
	return EncodePixelsRle(b.Data)
}

func (b *PixelBuffer) Clone() *PixelBuffer {
	cp := make([]uint8, len(b.Data))
	copy(cp, b.Data)
	return &PixelBuffer{Width: b.Width, Height: b.Height, Data: cp}
}

func (b *PixelBuffer) Clear(rgba *RGBA) {
	if rgba == nil || rgba[3] == 0 {
		clear(b.Data)
		return
	}
	for i := 0; i < len(b.Data); i += 4 {
		b.Data[i] = rgba[0]
		b.Data[i+1] = rgba[1]
		b.Data[i+2] = rgba[2]
		b.Data[i+3] = rgba[3]
	}
}

func (b *PixelBuffer) InBounds(x, y int) bool {
	return x >= 0 && y >= 0 && x < b.Width && y < b.Height
}

func (b *PixelBuffer) GetPixel(x, y int) RGBA {
	if !b.InBounds(x, y) {
		return RGBA{0, 0, 0, 0}
	}
	idx := (y*b.Width + x) * 4
	return RGBA{b.Data[idx], b.Data[idx+1], b.Data[idx+2], b.Data[idx+3]}
}

func (b *PixelBuffer) SetPixel(x, y int, c RGBA) bool {
	if !b.InBounds(x, y) {
		return false
	}
	idx := (y*b.Width + x) * 4
	if c[3] == 0 {
		changed := b.Data[idx+3] != 0
		b.Data[idx] = 0
		b.Data[idx+1] = 0
		b.Data[idx+2] = 0
		b.Data[idx+3] = 0
		return changed
	}
	changed := b.Data[idx] != c[0] || b.Data[idx+1] != c[1] || b.Data[idx+2] != c[2] || b.Data[idx+3] != c[3]
	b.Data[idx] = c[0]
	b.Data[idx+1] = c[1]
	b.Data[idx+2] = c[2]
	b.Data[idx+3] = c[3]
	return changed
}

func (b *PixelBuffer) BlendPixel(x, y int, c RGBA, opacity float64) {
	if !b.InBounds(x, y) {
		return
	}
	if opacity < 0 {
		opacity = 0
	} else if opacity > 1 {
		opacity = 1
	}
	srcA := (float64(c[3]) / 255.0) * opacity
	if srcA <= 0 {
		return
	}
	idx := (y*b.Width + x) * 4
	if srcA >= 0.999 {
		b.Data[idx] = c[0]
		b.Data[idx+1] = c[1]
		b.Data[idx+2] = c[2]
		b.Data[idx+3] = 255
		return
	}
	dstA := float64(b.Data[idx+3]) / 255.0
	outA := srcA + dstA*(1-srcA)
	if outA <= 0 {
		return
	}
	b.Data[idx] = ClampByte((float64(c[0])*srcA + float64(b.Data[idx])*dstA*(1-srcA)) / outA)
	b.Data[idx+1] = ClampByte((float64(c[1])*srcA + float64(b.Data[idx+1])*dstA*(1-srcA)) / outA)
	b.Data[idx+2] = ClampByte((float64(c[2])*srcA + float64(b.Data[idx+2])*dstA*(1-srcA)) / outA)
	b.Data[idx+3] = ClampByte(outA * 255)
}

type BlitOptions struct {
	Scale    int
	FlipX    bool
	FlipY    bool
	Rotation int
	Opacity  float64
	Blend    bool
}

func (b *PixelBuffer) Blit(src *PixelBuffer, dx, dy int, opts BlitOptions) {
	scale := opts.Scale
	if scale < 1 {
		scale = 1
	}
	opacity := opts.Opacity
	if opacity == 0 {
		return
	}
	if opacity < 0 {
		opacity = 1
	}

	sw, sh := src.Width, src.Height
	rotW, rotH := sw, sh
	if opts.Rotation == 90 || opts.Rotation == 270 {
		rotW, rotH = sh, sw
	}

	for ry := 0; ry < rotH; ry++ {
		for rx := 0; rx < rotW; rx++ {
			sx, sy := rx, ry
			switch opts.Rotation {
			case 90:
				sx = ry
				sy = sh - 1 - rx
			case 180:
				sx = sw - 1 - rx
				sy = sh - 1 - ry
			case 270:
				sx = sw - 1 - ry
				sy = rx
			}
			if opts.FlipX {
				sx = sw - 1 - sx
			}
			if opts.FlipY {
				sy = sh - 1 - sy
			}
			c := src.GetPixel(sx, sy)
			if c[3] == 0 && opts.Blend {
				continue
			}
			for oy := 0; oy < scale; oy++ {
				py := dy + ry*scale + oy
				if py < 0 || py >= b.Height {
					continue
				}
				for ox := 0; ox < scale; ox++ {
					px := dx + rx*scale + ox
					if px < 0 || px >= b.Width {
						continue
					}
					if opts.Blend {
						b.BlendPixel(px, py, c, opacity)
					} else {
						b.SetPixel(px, py, c)
					}
				}
			}
		}
	}
}

func (b *PixelBuffer) IsEmpty() bool {
	for i := 3; i < len(b.Data); i += 4 {
		if b.Data[i] != 0 {
			return false
		}
	}
	return true
}

func (b *PixelBuffer) BoundingBox() *BBox {
	minX, minY := b.Width, b.Height
	maxX, maxY := -1, -1
	for y := 0; y < b.Height; y++ {
		for x := 0; x < b.Width; x++ {
			if b.Data[(y*b.Width+x)*4+3] > 0 {
				if x < minX {
					minX = x
				}
				if y < minY {
					minY = y
				}
				if x > maxX {
					maxX = x
				}
				if y > maxY {
					maxY = y
				}
			}
		}
	}
	if maxX < minX || maxY < minY {
		return nil
	}
	return &BBox{X: minX, Y: minY, W: maxX - minX + 1, H: maxY - minY + 1}
}

type ColorHistEntry struct {
	Hex   string `json:"hex"`
	Count int    `json:"count"`
}

func (b *PixelBuffer) ColorHistogram(maxEntries int) []ColorHistEntry {
	if maxEntries <= 0 {
		maxEntries = 32
	}
	counts := make(map[string]int)
	for i := 0; i < len(b.Data); i += 4 {
		a := b.Data[i+3]
		if a == 0 {
			continue
		}
		hex := RgbaToHex(RGBA{b.Data[i], b.Data[i+1], b.Data[i+2], a}, false)
		counts[hex]++
	}
	entries := make([]ColorHistEntry, 0, len(counts))
	for hex, count := range counts {
		entries = append(entries, ColorHistEntry{Hex: hex, Count: count})
	}
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Count != entries[j].Count {
			return entries[i].Count > entries[j].Count
		}
		return entries[i].Hex < entries[j].Hex
	})
	if len(entries) > maxEntries {
		entries = entries[:maxEntries]
	}
	return entries
}

// EncodePixelsRle encodes RGBA pixel data using the PackBits rle1:<base64> format compatible with @sprite-maker/core.
func EncodePixelsRle(data []uint8) string {
	pixelCount := len(data) / 4
	if pixelCount == 0 {
		return ""
	}
	hasVisible := false
	for i := 3; i < len(data); i += 4 {
		if data[i] != 0 {
			hasVisible = true
			break
		}
	}
	if !hasVisible {
		return ""
	}

	pixelEq := func(aIdx, bIdx int) bool {
		o1 := aIdx * 4
		o2 := bIdx * 4
		a1 := data[o1+3]
		a2 := data[o2+3]
		if a1 == 0 && a2 == 0 {
			return true
		}
		return data[o1] == data[o2] && data[o1+1] == data[o2+1] && data[o1+2] == data[o2+2] && a1 == a2
	}

	out := make([]byte, 0, len(data)/2)
	i := 0
	for i < pixelCount {
		runLen := 1
		for i+runLen < pixelCount && runLen < 128 && pixelEq(i, i+runLen) {
			runLen++
		}
		if runLen >= 2 {
			o := i * 4
			out = append(out, byte(0x80|(runLen-1)))
			if data[o+3] == 0 {
				out = append(out, 0, 0, 0, 0)
			} else {
				out = append(out, data[o], data[o+1], data[o+2], data[o+3])
			}
			i += runLen
		} else {
			litStart := i
			litLen := 0
			for i+litLen < pixelCount && litLen < 128 {
				if i+litLen+1 < pixelCount && pixelEq(i+litLen, i+litLen+1) {
					break
				}
				litLen++
			}
			if litLen == 0 {
				litLen = 1
			}
			out = append(out, byte(litLen-1))
			for k := 0; k < litLen; k++ {
				o := (litStart + k) * 4
				if data[o+3] == 0 {
					out = append(out, 0, 0, 0, 0)
				} else {
					out = append(out, data[o], data[o+1], data[o+2], data[o+3])
				}
			}
			i += litLen
		}
	}
	return "rle1:" + base64.StdEncoding.EncodeToString(out)
}

func DecodePixelsRle(encoded string, width, height int) []uint8 {
	if width < 1 {
		width = 1
	}
	if height < 1 {
		height = 1
	}
	totalBytes := width * height * 4
	out := make([]uint8, totalBytes)
	if encoded == "" {
		return out
	}
	if strings.HasPrefix(encoded, "rle1:") {
		raw, err := base64.StdEncoding.DecodeString(encoded[5:])
		if err != nil {
			return out
		}
		src := 0
		dst := 0
		for src < len(raw) && dst < totalBytes {
			header := raw[src]
			src++
			if header&0x80 != 0 {
				count := int(header&0x7f) + 1
				var r, g, b, a uint8
				if src+3 < len(raw) {
					r, g, b, a = raw[src], raw[src+1], raw[src+2], raw[src+3]
				}
				src += 4
				for k := 0; k < count && dst+3 < totalBytes; k++ {
					out[dst] = r
					out[dst+1] = g
					out[dst+2] = b
					out[dst+3] = a
					dst += 4
				}
			} else {
				count := int(header) + 1
				for k := 0; k < count && dst+3 < totalBytes; k++ {
					if src+3 < len(raw) {
						out[dst] = raw[src]
						out[dst+1] = raw[src+1]
						out[dst+2] = raw[src+2]
						out[dst+3] = raw[src+3]
					}
					src += 4
					dst += 4
				}
			}
		}
		return out
	}

	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err == nil {
		copy(out, raw)
	}
	return out
}

func roundInt(v float64) int {
	return int(math.Round(v))
}
