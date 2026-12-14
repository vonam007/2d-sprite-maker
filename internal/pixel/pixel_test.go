package pixel

import (
	"bytes"
	"image/jpeg"
	"testing"
)

func TestRleRoundTripAndCompatibility(t *testing.T) {
	empty := NewPixelBuffer(16, 16)
	if enc := empty.ToEncoded(); enc != "" {
		t.Fatalf("expected empty encoded string, got %q", enc)
	}
	if !NewPixelBufferFromEncoded(16, 16, "").IsEmpty() {
		t.Fatal("expected decoded empty buffer to be empty")
	}

	solid := NewPixelBuffer(12, 10)
	c := RGBA{255, 100, 40, 255}
	solid.Clear(&c)
	enc := solid.ToEncoded()
	if len(enc) < 6 || enc[:5] != "rle1:" {
		t.Fatalf("expected rle1 prefix, got %q", enc)
	}
	dec := NewPixelBufferFromEncoded(12, 10, enc)
	if got := dec.GetPixel(5, 5); got != c {
		t.Fatalf("expected %v, got %v", c, got)
	}

	noisy := NewPixelBuffer(17, 13)
	for y := 0; y < 13; y++ {
		for x := 0; x < 17; x++ {
			if (x+y)%3 != 0 {
				noisy.SetPixel(x, y, RGBA{uint8((x * 15) % 255), uint8((y * 19) % 255), uint8((x * y * 7) % 255), 255})
			}
		}
	}
	decNoisy := NewPixelBufferFromEncoded(17, 13, noisy.ToEncoded())
	if !bytes.Equal(decNoisy.Data, noisy.Data) {
		t.Fatal("noisy buffer round-trip mismatch")
	}
}

func TestDrawBatchAsciiMirrorOutlineShadeText(t *testing.T) {
	buf := NewPixelBuffer(16, 16)
	ops := []DrawOpMap{
		{
			"op":           "ascii",
			"x":            2,
			"y":            3,
			"rle":          true,
			"mirrorX":      true,
			"mirrorCenter": "even",
			"legend":       map[string]string{"g": "#00e436", "w": "#fff1e8", "k": "#000000"},
			"rows":         []string{"4.2g", "2.4g", "1.gwk2g", "1.5g", "1.5g", "2.4g"},
		},
		{"op": "outline", "color": "#000000", "connectivity": 4},
	}
	executed, changed, _ := ExecuteDrawBatch(buf, ops, DrawContext{})
	if executed != 2 || changed <= 20 {
		t.Fatalf("unexpected batch result: executed=%d changed=%d", executed, changed)
	}
	if p := buf.GetPixel(4, 5); p != (RGBA{255, 241, 232, 255}) {
		t.Fatalf("expected left eye white, got %v", p)
	}
	if p := buf.GetPixel(11, 5); p != (RGBA{255, 241, 232, 255}) {
		t.Fatalf("expected mirrored eye white, got %v", p)
	}
	if p := buf.GetPixel(7, 2); p != (RGBA{0, 0, 0, 255}) {
		t.Fatalf("expected outline black at (7,2), got %v", p)
	}

	_, shadeChanged, _ := ExecuteDrawBatch(buf, []DrawOpMap{{"op": "shade", "light": "top-left", "strength": 0.3}}, DrawContext{})
	if shadeChanged <= 5 {
		t.Fatalf("expected shade to change >5 pixels, got %d", shadeChanged)
	}
	if buf.GetPixel(6, 3)[1] <= buf.GetPixel(9, 8)[1] {
		t.Fatal("expected top-left green rim to be brighter than bottom-right")
	}

	ascii := BufferToAscii(buf, nil, true, nil, true)
	if ascii.Width != 12 || len(ascii.Rows) != 8 {
		t.Fatalf("unexpected ascii bbox %dx%d", ascii.Width, len(ascii.Rows))
	}

	txt := NewPixelBuffer(32, 16)
	ExecuteDrawBatch(txt, []DrawOpMap{{"op": "text", "x": 1, "y": 1, "text": "HI!", "color": "#ff004d", "font": "3x5"}}, DrawContext{})
	if txt.BoundingBox() == nil {
		t.Fatal("expected bitmap text bbox to be non-nil")
	}
}

func TestBackgroundRemovalModes(t *testing.T) {
	noisyBg := NewPixelBuffer(24, 24)
	for y := 0; y < 24; y++ {
		for x := 0; x < 24; x++ {
			jitter := ((x*7 + y*13) % 9) - 4
			noisyBg.SetPixel(x, y, RGBA{uint8(245 + jitter), uint8(245 + jitter), uint8(248 + jitter), 255})
		}
	}
	for y := 6; y < 18; y++ {
		for x := 6; x < 18; x++ {
			noisyBg.SetPixel(x, y, RGBA{30, 200, 70, 255})
		}
	}
	autoBuf, removed, _ := RemoveBackgroundRGBA(noisyBg, BgRemovalOptions{Mode: "auto", Tolerance: 24})
	if removed == 0 || autoBuf.GetPixel(0, 0)[3] != 0 || autoBuf.GetPixel(12, 12) != (RGBA{30, 200, 70, 255}) {
		t.Fatalf("auto bg removal unexpected result: removed=%d corner=%v center=%v", removed, autoBuf.GetPixel(0, 0), autoBuf.GetPixel(12, 12))
	}

	checker := NewPixelBuffer(20, 20)
	for y := 0; y < 20; y++ {
		for x := 0; x < 20; x++ {
			c := uint8(204)
			if ((x>>1)+(y>>1))%2 == 0 {
				c = 255
			}
			checker.SetPixel(x, y, RGBA{c, c, c, 255})
		}
	}
	for y := 6; y < 14; y++ {
		for x := 6; x < 14; x++ {
			checker.SetPixel(x, y, RGBA{220, 40, 60, 255})
		}
	}
	chkBuf, _, _ := RemoveBackgroundRGBA(checker, BgRemovalOptions{Mode: "checkerboard", Tolerance: 20})
	if chkBuf.GetPixel(1, 1)[3] != 0 || chkBuf.GetPixel(10, 10) != (RGBA{220, 40, 60, 255}) {
		t.Fatal("checkerboard removal failed")
	}

	photo := NewPixelBuffer(24, 24)
	for y := 0; y < 24; y++ {
		for x := 0; x < 24; x++ {
			photo.SetPixel(x, y, RGBA{uint8(40 + (x%4)*5), uint8(90 + (y%4)*5), 160, 255})
		}
	}
	for y := 6; y < 18; y++ {
		for x := 7; x < 17; x++ {
			photo.SetPixel(x, y, RGBA{235, 110, 35, 255})
		}
	}
	salBuf, _, _ := RemoveBackgroundRGBA(photo, BgRemovalOptions{Mode: "saliency", Tolerance: 24})
	if salBuf.GetPixel(0, 0)[3] != 0 || salBuf.GetPixel(12, 12)[3] != 255 {
		t.Fatal("saliency cutout failed")
	}
}

func TestQuantizeCompositeAndExports(t *testing.T) {
	src := NewPixelBuffer(48, 48)
	for y := 0; y < 48; y++ {
		for x := 0; x < 48; x++ {
			inBox := x >= 12 && x < 36 && y >= 12 && y < 36
			if inBox {
				src.SetPixel(x, y, RGBA{220, 45, 60, 255})
			} else {
				src.SetPixel(x, y, RGBA{250, 250, 250, 255})
			}
		}
	}
	var jpgBuf bytes.Buffer
	if err := jpeg.Encode(&jpgBuf, PixelBufferToNRGBA(src), &jpeg.Options{Quality: 90}); err != nil {
		t.Fatal(err)
	}
	decoded, err := DecodeImageBytes(jpgBuf.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	qBuf, pal, removed := PixelateAndQuantize(decoded, ImportPixelOptions{
		TargetWidth:   16,
		TargetHeight:  16,
		KeepAspect:    true,
		DownscaleMode: "area",
		MaxColors:     6,
		Dither:        "bayer",
		RemoveBg:      &BgRemovalOptions{Mode: "auto", Tolerance: 24},
	})
	if qBuf.Width != 16 || len(pal) > 6 || removed < 100 {
		t.Fatalf("unexpected quantize result: w=%d pal=%d removed=%d", qBuf.Width, len(pal), removed)
	}

	b1 := NewPixelBuffer(4, 4)
	b1.SetPixel(0, 0, RGBA{255, 0, 0, 255})
	b2 := NewPixelBuffer(4, 4)
	b2.SetPixel(0, 0, RGBA{0, 255, 0, 255})
	spr := &Artboard{
		ID: "spr", Kind: "sprite", Width: 4, Height: 4,
		Frames: []Frame{
			{ID: "f0", DurationMs: 100, Layers: []Layer{{ID: "l0", Visible: true, Opacity: 1, Pixels: b1.ToEncoded()}}},
			{ID: "f1", DurationMs: 100, Layers: []Layer{{ID: "l1", Visible: true, Opacity: 1, Pixels: b2.ToEncoded()}}},
		},
	}
	fg := NewPixelBuffer(16, 16)
	fg.SetPixel(2, 2, RGBA{0, 0, 255, 255})
	scene := &Artboard{
		ID: "scene", Kind: "composite", Width: 16, Height: 16,
		Frames:    []Frame{{ID: "sf0", DurationMs: 100, Layers: []Layer{{ID: "fg", Visible: true, Opacity: 1, AboveInstances: true, Pixels: fg.ToEncoded()}}}},
		Instances: []ArtboardInstance{{ID: "i1", SourceArtboardID: "spr", X: 2, Y: 2, Scale: 2, Opacity: 1, Visible: true, FrameMode: "animate"}},
	}
	abMap := map[string]*Artboard{"spr": spr, "scene": scene}
	resolver := func(id string) *Artboard { return abMap[id] }
	if !WouldCreateCycle("spr", "scene", resolver) {
		t.Fatal("expected cycle detection")
	}
	tm := 120
	comp := CompositeArtboardFrame(scene, 0, resolver, CompositeOptions{TimeMs: &tm})
	if comp.GetPixel(2, 2) != (RGBA{0, 0, 255, 255}) || comp.GetPixel(3, 3) != (RGBA{0, 255, 0, 255}) {
		t.Fatalf("unexpected composite pixels: (2,2)=%v (3,3)=%v", comp.GetPixel(2, 2), comp.GetPixel(3, 3))
	}

	seq := 0
	gen := GenerateAnimationFrames(spr.Frames[0], 4, 4, AnimationEffectOptions{Effect: "bob", FrameCount: 4}, func() string {
		seq++
		return string(rune('a' + seq))
	})
	var gifIn []GifFrameInput
	for _, fr := range gen {
		gifIn = append(gifIn, GifFrameInput{Buffer: NewPixelBufferFromEncoded(4, 4, fr.Layers[0].Pixels), Name: fr.Name, DurationMs: fr.DurationMs})
	}
	gifBytes, err := EncodeAnimatedGIF(gifIn, 2, "", 0)
	if err != nil || len(gifBytes) < 30 || string(gifBytes[:6]) != "GIF89a" {
		t.Fatalf("invalid gif export: err=%v len=%d", err, len(gifBytes))
	}
	sheetBuf, meta, err := PackSpriteSheet(gifIn, "spr", "spr", 2, 1, 2, nil)
	if err != nil || sheetBuf.Width != 17 || len(meta.Frames) != 4 {
		t.Fatalf("invalid spritesheet: err=%v w=%d frames=%d", err, sheetBuf.Width, len(meta.Frames))
	}
	pngBytes, err := EncodePNG(sheetBuf, 1, "", true)
	if err != nil || len(pngBytes) < 30 {
		t.Fatalf("invalid grid PNG: err=%v", err)
	}
}
