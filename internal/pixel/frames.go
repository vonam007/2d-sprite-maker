package pixel

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/draw"
	"image/gif"
)

// MaxImportFrames caps how many animation frames one import may create.
const MaxImportFrames = 256

// SliceSheet cuts a sprite sheet into frameW x frameH cells, row by row.
// Fully transparent cells at the end of the sheet are dropped.
func SliceSheet(sheet *PixelBuffer, frameW, frameH int) ([]*PixelBuffer, error) {
	if frameW <= 0 || frameH <= 0 {
		return nil, errors.New("frameWidth and frameHeight must both be positive")
	}
	if sheet.Width%frameW != 0 || sheet.Height%frameH != 0 {
		return nil, fmt.Errorf("sheet %dx%d is not divisible into %dx%d frames", sheet.Width, sheet.Height, frameW, frameH)
	}
	count := (sheet.Width / frameW) * (sheet.Height / frameH)
	if count > MaxImportFrames {
		return nil, fmt.Errorf("sheet holds %d frames, limit is %d", count, MaxImportFrames)
	}
	src := PixelBufferToNRGBA(sheet)
	frames := make([]*PixelBuffer, 0, count)
	used := 0
	for y := 0; y < sheet.Height; y += frameH {
		for x := 0; x < sheet.Width; x += frameW {
			cell := src.SubImage(image.Rect(x, y, x+frameW, y+frameH))
			buf := ImageToPixelBuffer(cell)
			frames = append(frames, buf)
			for i := 3; i < len(buf.Data); i += 4 {
				if buf.Data[i] != 0 {
					used = len(frames)
					break
				}
			}
		}
	}
	return frames[:max(1, used)], nil
}

// DecodeGifFrames returns every frame of a GIF as a full canvas, with durations in ms.
func DecodeGifFrames(raw []byte) ([]*PixelBuffer, []int, error) {
	g, err := gif.DecodeAll(bytes.NewReader(raw))
	if err != nil {
		return nil, nil, fmt.Errorf("failed decoding GIF: %w", err)
	}
	if len(g.Image) > MaxImportFrames {
		return nil, nil, fmt.Errorf("GIF holds %d frames, limit is %d", len(g.Image), MaxImportFrames)
	}
	canvas := image.NewNRGBA(image.Rect(0, 0, g.Config.Width, g.Config.Height))
	frames := make([]*PixelBuffer, len(g.Image))
	durations := make([]int, len(g.Image))
	for i, img := range g.Image {
		var previous []byte
		if g.Disposal[i] == gif.DisposalPrevious {
			previous = append(previous, canvas.Pix...)
		}
		draw.Draw(canvas, img.Bounds(), img, img.Bounds().Min, draw.Over)
		frames[i] = ImageToPixelBuffer(canvas)
		durations[i] = g.Delay[i] * 10
		switch g.Disposal[i] {
		case gif.DisposalBackground:
			draw.Draw(canvas, img.Bounds(), image.Transparent, image.Point{}, draw.Src)
		case gif.DisposalPrevious:
			copy(canvas.Pix, previous)
		}
	}
	return frames, durations, nil
}
