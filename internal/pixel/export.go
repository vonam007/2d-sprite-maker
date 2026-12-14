package pixel

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/color/palette"
	"image/draw"
	"image/gif"
	_ "image/jpeg"
	"image/png"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "golang.org/x/image/webp"
)

const maxRemoteImageBytes = 20 * 1024 * 1024

func UpscaleNearest(buf *PixelBuffer, scale int) *PixelBuffer {
	s := max(1, scale)
	if s == 1 {
		return buf.Clone()
	}
	out := NewPixelBuffer(buf.Width*s, buf.Height*s)
	out.Blit(buf, 0, 0, BlitOptions{Scale: s, Opacity: 1, Blend: false})
	return out
}

func ImageToPixelBuffer(img image.Image) *PixelBuffer {
	bounds := img.Bounds()
	w := bounds.Dx()
	h := bounds.Dy()
	nrgba := image.NewNRGBA(image.Rect(0, 0, w, h))
	draw.Draw(nrgba, nrgba.Bounds(), img, bounds.Min, draw.Src)
	return &PixelBuffer{
		Width:  max(1, w),
		Height: max(1, h),
		Data:   nrgba.Pix,
	}
}

func PixelBufferToNRGBA(buf *PixelBuffer) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, buf.Width, buf.Height))
	copy(img.Pix, buf.Data)
	return img
}

func DecodeImageBytes(raw []byte) (*PixelBuffer, error) {
	img, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("failed decoding image (supported: PNG, JPEG, GIF, WebP): %w", err)
	}
	return ImageToPixelBuffer(img), nil
}

func DecodeImageSource(filePath, rawURL, b64 string) (*PixelBuffer, error) {
	var rawBytes []byte
	switch {
	case b64 != "":
		cleaned := b64
		if idx := strings.Index(b64, ","); idx >= 0 {
			cleaned = b64[idx+1:]
		}
		var err error
		rawBytes, err = base64.StdEncoding.DecodeString(cleaned)
		if err != nil {
			return nil, fmt.Errorf("invalid base64 image: %w", err)
		}
	case filePath != "":
		abs, err := filepath.Abs(filePath)
		if err != nil {
			return nil, err
		}
		rawBytes, err = os.ReadFile(abs)
		if err != nil {
			return nil, err
		}
	case rawURL != "":
		u, err := url.Parse(rawURL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
			return nil, errors.New("only http:// and https:// URLs are supported")
		}
		client := &http.Client{Timeout: 15 * time.Second}
		resp, err := client.Get(rawURL)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, fmt.Errorf("failed fetching image: %s", resp.Status)
		}
		limited := io.LimitReader(resp.Body, maxRemoteImageBytes+1)
		rawBytes, err = io.ReadAll(limited)
		if err != nil {
			return nil, err
		}
		if len(rawBytes) > maxRemoteImageBytes {
			return nil, errors.New("remote image exceeds 20MB limit")
		}
	default:
		return nil, errors.New("provide one of filePath, url, or base64")
	}

	return DecodeImageBytes(rawBytes)
}

func drawCheckerRect(canvas *PixelBuffer, rx, ry, rw, rh, cell int) {
	light := RGBA{43, 48, 60, 255}
	dark := RGBA{33, 37, 47, 255}
	cell = max(2, cell)
	for y := 0; y < rh; y++ {
		for x := 0; x < rw; x++ {
			if ((x/cell)+(y/cell))&1 == 0 {
				canvas.SetPixel(rx+x, ry+y, light)
			} else {
				canvas.SetPixel(rx+x, ry+y, dark)
			}
		}
	}
}

func EncodePNG(buf *PixelBuffer, scale int, backgroundColor string, showGrid bool) ([]byte, error) {
	s := max(1, min(32, scale))
	working := buf
	if backgroundColor != "" {
		if bg, ok := ParseColor(backgroundColor, nil); ok && bg[3] > 0 {
			bgBuf := NewPixelBuffer(buf.Width, buf.Height)
			bgBuf.Clear(&bg)
			bgBuf.Blit(buf, 0, 0, BlitOptions{Scale: 1, Opacity: 1, Blend: true})
			working = bgBuf
		}
	}

	var outBuf *PixelBuffer
	if !showGrid {
		outBuf = UpscaleNearest(working, s)
	} else {
		effScale := s
		if working.Width <= 32 && effScale < 12 {
			effScale = 12
		} else if effScale < 6 {
			effScale = 6
		}
		scaled := UpscaleNearest(working, effScale)
		const margin = 20
		totalW := scaled.Width + margin
		totalH := scaled.Height + margin
		canvas := NewPixelBuffer(totalW, totalH)
		bg := RGBA{20, 23, 31, 255}
		canvas.Clear(&bg)

		drawCheckerRect(canvas, margin, margin, scaled.Width, scaled.Height, max(4, effScale/2))
		canvas.Blit(scaled, margin, margin, BlitOptions{Scale: 1, Opacity: 1, Blend: true})

		step := 8
		if working.Width <= 24 && working.Height <= 24 {
			step = 2
		} else if working.Width <= 64 {
			step = 4
		}
		minor := RGBA{255, 255, 255, 36}
		major := RGBA{255, 255, 255, 108}
		for x := 0; x <= working.Width; x++ {
			px := min(totalW-1, margin+x*effScale)
			col := minor
			if x%step == 0 {
				col = major
			}
			for py := margin; py < totalH; py++ {
				canvas.BlendPixel(px, py, col, 1)
			}
		}
		for y := 0; y <= working.Height; y++ {
			py := min(totalH-1, margin+y*effScale)
			col := minor
			if y%step == 0 {
				col = major
			}
			for px := margin; px < totalW; px++ {
				canvas.BlendPixel(px, py, col, 1)
			}
		}
		labelC := RGBA{226, 232, 240, 255}
		for x := 0; x < working.Width; x += step {
			DrawBitmapText(canvas, margin+x*effScale+2, 7, fmt.Sprintf("%d", x), labelC, "3x5", 1)
		}
		for y := 0; y < working.Height; y += step {
			DrawBitmapText(canvas, 2, margin+y*effScale+2, fmt.Sprintf("%d", y), labelC, "3x5", 1)
		}
		outBuf = canvas
	}

	var b bytes.Buffer
	if err := png.Encode(&b, PixelBufferToNRGBA(outBuf)); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}

type ContactFrame struct {
	Buffer     *PixelBuffer
	Index      int
	DurationMs int
}

func RenderContactSheetPNG(frames []ContactFrame, scale, columns int) ([]byte, error) {
	if len(frames) == 0 {
		return nil, errors.New("no frames to render")
	}
	fw, fh := frames[0].Buffer.Width, frames[0].Buffer.Height
	if scale <= 0 {
		if fw <= 24 {
			scale = 6
		} else if fw <= 64 {
			scale = 3
		} else {
			scale = 2
		}
	}
	scale = max(1, min(16, scale))
	if columns <= 0 {
		columns = min(8, len(frames))
	}
	cols := max(1, min(len(frames), columns))
	rows := (len(frames) + cols - 1) / cols
	const pad, headerH = 10, 16
	cellW := fw*scale + pad
	cellH := fh*scale + headerH + pad
	totalW := cols*cellW + pad
	totalH := rows*cellH + pad

	canvas := NewPixelBuffer(totalW, totalH)
	bg := RGBA{19, 22, 30, 255}
	canvas.Clear(&bg)

	for i, fr := range frames {
		col := i % cols
		row := i / cols
		x := pad + col*cellW
		y := pad + row*cellH
		cardW := fw * scale
		cardH := fh*scale + headerH
		ExecuteDrawOp(canvas, DrawOpMap{"op": "rect", "x": x, "y": y, "w": cardW, "h": cardH, "color": "#1e2330", "fill": true}, DrawContext{})
		drawCheckerRect(canvas, x, y+headerH, fw*scale, fh*scale, max(4, scale))
		canvas.Blit(UpscaleNearest(fr.Buffer, scale), x, y+headerH, BlitOptions{Scale: 1, Opacity: 1, Blend: true})
		ExecuteDrawOp(canvas, DrawOpMap{"op": "rect", "x": x, "y": y, "w": cardW, "h": cardH, "color": "#334155", "fill": false}, DrawContext{})
		DrawBitmapText(canvas, x+3, y+5, fmt.Sprintf("#%d %dMS", fr.Index, fr.DurationMs), RGBA{203, 213, 225, 255}, "3x5", 1)
	}
	return EncodePNG(canvas, 1, "", false)
}

type GifFrameInput struct {
	Buffer     *PixelBuffer
	Name       string
	DurationMs int
}

func collectExactPalette(frames []*PixelBuffer, maxColors int) ([]color.Color, bool) {
	seen := make(map[uint32]color.RGBA)
	order := make([]color.RGBA, 0, maxColors)
	for _, f := range frames {
		d := f.Data
		for i := 0; i < len(d); i += 4 {
			if d[i+3] < 128 {
				continue
			}
			key := (uint32(d[i]) << 16) | (uint32(d[i+1]) << 8) | uint32(d[i+2])
			if _, ok := seen[key]; !ok {
				c := color.RGBA{R: d[i], G: d[i+1], B: d[i+2], A: 255}
				seen[key] = c
				order = append(order, c)
				if len(order) > maxColors {
					return nil, false
				}
			}
		}
	}
	out := make([]color.Color, len(order))
	for i, c := range order {
		out[i] = c
	}
	return out, true
}

func EncodeAnimatedGIF(frames []GifFrameInput, scale int, backgroundColor string, repeat int) ([]byte, error) {
	if len(frames) == 0 {
		return nil, errors.New("cannot encode GIF with zero frames")
	}
	s := max(1, scale)
	bgRgba, hasBg := ParseColor(backgroundColor, nil)
	if backgroundColor == "" {
		hasBg = false
	}

	prepared := make([]*PixelBuffer, len(frames))
	hasTrans := false
	for i, fr := range frames {
		scaled := UpscaleNearest(fr.Buffer, s)
		if hasBg && bgRgba[3] > 0 {
			bg := NewPixelBuffer(scaled.Width, scaled.Height)
			bg.Clear(&bgRgba)
			bg.Blit(scaled, 0, 0, BlitOptions{Scale: 1, Opacity: 1, Blend: true})
			scaled = bg
		}
		prepared[i] = scaled
		if !hasTrans {
			for p := 3; p < len(scaled.Data); p += 4 {
				if scaled.Data[p] < 128 {
					hasTrans = true
					break
				}
			}
		}
	}

	w, h := prepared[0].Width, prepared[0].Height
	maxExact := 255
	if hasTrans {
		maxExact = 254
	}
	exactPal, okExact := collectExactPalette(prepared, maxExact)

	var pal color.Palette
	if okExact {
		if hasTrans {
			pal = append(pal, color.RGBA{0, 0, 0, 0})
		}
		pal = append(pal, exactPal...)
		if len(pal) == 0 {
			pal = append(pal, color.RGBA{0, 0, 0, 255})
		}
		if len(pal) < 2 {
			pal = append(pal, color.RGBA{0, 0, 0, 255})
		}
	} else {
		if hasTrans {
			pal = append(pal, color.RGBA{0, 0, 0, 0})
			pal = append(pal, palette.Plan9[:255]...)
		} else {
			pal = append(pal, palette.Plan9...)
		}
	}

	g := &gif.GIF{
		LoopCount: repeat,
		Config: image.Config{
			ColorModel: pal,
			Width:      w,
			Height:     h,
		},
	}

	colorToIdx := make(map[uint32]uint8, len(pal))
	startIdx := 0
	if hasTrans {
		startIdx = 1
	}
	for i := startIdx; i < len(pal); i++ {
		r, gC, b, _ := pal[i].RGBA()
		key := (uint32(r>>8) << 16) | (uint32(gC>>8) << 8) | uint32(b>>8)
		colorToIdx[key] = uint8(i)
	}

	for i, buf := range prepared {
		pImg := image.NewPaletted(image.Rect(0, 0, w, h), pal)
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				px := buf.GetPixel(x, y)
				if hasTrans && px[3] < 128 {
					pImg.SetColorIndex(x, y, 0)
					continue
				}
				key := (uint32(px[0]) << 16) | (uint32(px[1]) << 8) | uint32(px[2])
				if idx, ok := colorToIdx[key]; ok {
					pImg.SetColorIndex(x, y, idx)
				} else {
					bestI := uint8(startIdx)
					bestD := math.Inf(1)
					for ci := startIdx; ci < len(pal); ci++ {
						pr, pg, pb, _ := pal[ci].RGBA()
						dr := float64(px[0]) - float64(pr>>8)
						dg := float64(px[1]) - float64(pg>>8)
						db := float64(px[2]) - float64(pb>>8)
						d := dr*dr + dg*dg + db*db
						if d < bestD {
							bestD = d
							bestI = uint8(ci)
						}
					}
					pImg.SetColorIndex(x, y, bestI)
				}
			}
		}

		delay := max(2, roundInt(float64(max(20, frames[i].DurationMs))/10.0))
		disposal := byte(gif.DisposalNone)
		if hasTrans {
			disposal = gif.DisposalBackground
		}
		g.Image = append(g.Image, pImg)
		g.Delay = append(g.Delay, delay)
		g.Disposal = append(g.Disposal, disposal)
	}

	var out bytes.Buffer
	if err := gif.EncodeAll(&out, g); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func PackSpriteSheet(frames []GifFrameInput, artboardID, artboardName string, columns, padding, scale int, tags []AnimationTag) (*PixelBuffer, SpriteSheetMetadata, error) {
	if len(frames) == 0 {
		return nil, SpriteSheetMetadata{}, errors.New("cannot pack sprite sheet with zero frames")
	}
	s := max(1, scale)
	pad := max(0, padding)
	if columns <= 0 {
		columns = len(frames)
	}
	cols := max(1, min(len(frames), columns))
	rows := (len(frames) + cols - 1) / cols

	frameW := frames[0].Buffer.Width * s
	frameH := frames[0].Buffer.Height * s
	sheetW := cols*frameW + max(0, cols-1)*pad
	sheetH := rows*frameH + max(0, rows-1)*pad
	out := NewPixelBuffer(sheetW, sheetH)

	metaFrames := make([]SpriteSheetFrameMeta, len(frames))
	for i, fr := range frames {
		col := i % cols
		row := i / cols
		x := col * (frameW + pad)
		y := row * (frameH + pad)
		out.Blit(fr.Buffer, x, y, BlitOptions{Scale: s, Opacity: 1, Blend: false})
		name := fr.Name
		if name == "" {
			name = fmt.Sprintf("frame_%d", i)
		}
		metaFrames[i] = SpriteSheetFrameMeta{
			Index:      i,
			Name:       name,
			X:          x,
			Y:          y,
			W:          frameW,
			H:          frameH,
			DurationMs: fr.DurationMs,
		}
	}
	if tags == nil {
		tags = []AnimationTag{}
	}
	if artboardName == "" {
		artboardName = "spritesheet"
	}
	return out, SpriteSheetMetadata{
		ArtboardID:  artboardID,
		Name:        artboardName,
		Width:       sheetW,
		Height:      sheetH,
		FrameWidth:  frameW,
		FrameHeight: frameH,
		Scale:       s,
		Columns:     cols,
		Padding:     pad,
		Frames:      metaFrames,
		Tags:        tags,
	}, nil
}
