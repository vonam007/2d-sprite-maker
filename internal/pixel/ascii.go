package pixel

import (
	"fmt"
	"strconv"
	"strings"
)

const asciiKeyPool = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ@#$%*+=?0123456789"

func ExpandAsciiRle(row string) string {
	var b strings.Builder
	i := 0
	for i < len(row) {
		ch := row[i]
		if ch >= '0' && ch <= '9' {
			j := i
			for j < len(row) && row[j] >= '0' && row[j] <= '9' {
				j++
			}
			if j < len(row) {
				charIdx := j
				if row[j] == '*' && j+1 < len(row) {
					charIdx = j + 1
				}
				count, err := strconv.Atoi(row[i:j])
				if err == nil && count > 0 && count <= 4096 {
					token := row[charIdx : charIdx+1]
					b.WriteString(strings.Repeat(token, count))
					i = charIdx + 1
					continue
				}
			}
		}
		b.WriteByte(ch)
		i++
	}
	return b.String()
}

func CompressAsciiRle(row string) string {
	if row == "" {
		return ""
	}
	var b strings.Builder
	i := 0
	for i < len(row) {
		ch := row[i]
		run := 1
		for i+run < len(row) && row[i+run] == ch {
			run++
		}
		isDigit := ch >= '0' && ch <= '9'
		if run >= 3 || (isDigit && run >= 2) {
			if isDigit {
				b.WriteString(fmt.Sprintf("%d*%c", run, ch))
			} else {
				b.WriteString(fmt.Sprintf("%d%c", run, ch))
			}
		} else {
			b.WriteString(strings.Repeat(string(ch), run))
		}
		i += run
	}
	return b.String()
}

type AsciiInspectResult struct {
	X              int               `json:"x"`
	Y              int               `json:"y"`
	Width          int               `json:"width"`
	Height         int               `json:"height"`
	Legend         map[string]string `json:"legend"`
	Rows           []string          `json:"rows"`
	NonEmptyPixels int               `json:"nonEmptyPixels"`
}

func BufferToAscii(buf *PixelBuffer, palette []PaletteColor, crop bool, region *BBox, rle bool) AsciiInspectResult {
	rx, ry, rw, rh := 0, 0, buf.Width, buf.Height
	if region != nil {
		rx = max(0, min(buf.Width-1, region.X))
		ry = max(0, min(buf.Height-1, region.Y))
		rw = max(1, min(buf.Width-rx, region.W))
		rh = max(1, min(buf.Height-ry, region.H))
	} else if crop {
		bbox := buf.BoundingBox()
		if bbox == nil {
			return AsciiInspectResult{Legend: map[string]string{}, Rows: []string{}}
		}
		rx, ry, rw, rh = bbox.X, bbox.Y, bbox.W, bbox.H
	}

	hexToKey := make(map[string]string)
	usedKeys := map[string]bool{".": true, "!": true, " ": true, "*": true}
	legend := make(map[string]string)

	for _, p := range palette {
		k := p.Key
		if len(k) == 1 && !usedKeys[k] && !(k[0] >= '0' && k[0] <= '9' && rle) {
			hexToKey[strings.ToLower(p.Hex)] = k
			usedKeys[k] = true
		}
	}

	poolIdx := 0
	allocKey := func(hex string) string {
		if existing, ok := hexToKey[hex]; ok {
			legend[existing] = hex
			return existing
		}
		for poolIdx < len(asciiKeyPool) && usedKeys[asciiKeyPool[poolIdx:poolIdx+1]] {
			poolIdx++
		}
		key := "?"
		if poolIdx < len(asciiKeyPool) {
			key = asciiKeyPool[poolIdx : poolIdx+1]
			poolIdx++
		}
		usedKeys[key] = true
		hexToKey[hex] = key
		legend[key] = hex
		return key
	}

	rows := make([]string, 0, rh)
	nonEmpty := 0
	for y := ry; y < ry+rh; y++ {
		var rowB strings.Builder
		for x := rx; x < rx+rw; x++ {
			c := buf.GetPixel(x, y)
			if c[3] == 0 {
				rowB.WriteByte('.')
			} else {
				nonEmpty++
				rowB.WriteString(allocKey(RgbaToHex(c, false)))
			}
		}
		rowStr := rowB.String()
		if rle {
			rowStr = CompressAsciiRle(rowStr)
		}
		rows = append(rows, rowStr)
	}

	return AsciiInspectResult{
		X:              rx,
		Y:              ry,
		Width:          rw,
		Height:         rh,
		Legend:         legend,
		Rows:           rows,
		NonEmptyPixels: nonEmpty,
	}
}
