package pixel

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

const keyChars = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ@#$%*+=?"

func KeyForIndex(idx int) string {
	return string(keyChars[idx%len(keyChars)])
}

func ClampByte(v float64) uint8 {
	if v <= 0 {
		return 0
	}
	if v >= 255 {
		return 255
	}
	return uint8(math.Round(v))
}

func ParseColor(input string, legend map[string]string) (RGBA, bool) {
	trimmed := strings.TrimSpace(input)
	if trimmed == "" {
		return RGBA{}, false
	}
	if len([]rune(trimmed)) == 1 && legend != nil {
		if mapped, ok := legend[trimmed]; ok {
			return ParseColor(mapped, nil)
		}
	}

	lower := strings.ToLower(trimmed)
	if lower == "transparent" || lower == "none" || lower == "!" || lower == "erase" {
		return RGBA{0, 0, 0, 0}, true
	}

	if strings.HasPrefix(lower, "#") {
		hex := lower[1:]
		switch len(hex) {
		case 3, 4:
			r, e1 := strconv.ParseUint(hex[0:1]+hex[0:1], 16, 8)
			g, e2 := strconv.ParseUint(hex[1:2]+hex[1:2], 16, 8)
			b, e3 := strconv.ParseUint(hex[2:3]+hex[2:3], 16, 8)
			var a uint64 = 255
			var e4 error
			if len(hex) == 4 {
				a, e4 = strconv.ParseUint(hex[3:4]+hex[3:4], 16, 8)
			}
			if e1 != nil || e2 != nil || e3 != nil || e4 != nil {
				return RGBA{}, false
			}
			return RGBA{uint8(r), uint8(g), uint8(b), uint8(a)}, true
		case 6, 8:
			r, e1 := strconv.ParseUint(hex[0:2], 16, 8)
			g, e2 := strconv.ParseUint(hex[2:4], 16, 8)
			b, e3 := strconv.ParseUint(hex[4:6], 16, 8)
			var a uint64 = 255
			var e4 error
			if len(hex) == 8 {
				a, e4 = strconv.ParseUint(hex[6:8], 16, 8)
			}
			if e1 != nil || e2 != nil || e3 != nil || e4 != nil {
				return RGBA{}, false
			}
			return RGBA{uint8(r), uint8(g), uint8(b), uint8(a)}, true
		}
		return RGBA{}, false
	}

	if strings.HasPrefix(lower, "rgb(") || strings.HasPrefix(lower, "rgba(") {
		inner := strings.TrimSuffix(strings.TrimPrefix(strings.TrimPrefix(lower, "rgba("), "rgb("), ")")
		parts := strings.Split(inner, ",")
		if len(parts) < 3 || len(parts) > 4 {
			return RGBA{}, false
		}
		r, e1 := strconv.ParseFloat(strings.TrimSpace(parts[0]), 64)
		g, e2 := strconv.ParseFloat(strings.TrimSpace(parts[1]), 64)
		b, e3 := strconv.ParseFloat(strings.TrimSpace(parts[2]), 64)
		if e1 != nil || e2 != nil || e3 != nil {
			return RGBA{}, false
		}
		a := 255.0
		if len(parts) == 4 {
			av, e4 := strconv.ParseFloat(strings.TrimSpace(parts[3]), 64)
			if e4 != nil {
				return RGBA{}, false
			}
			if av <= 1 {
				a = av * 255
			} else {
				a = av
			}
		}
		return RGBA{ClampByte(r), ClampByte(g), ClampByte(b), ClampByte(a)}, true
	}

	return RGBA{}, false
}

func RgbaToHex(c RGBA, includeAlpha bool) string {
	if includeAlpha || c[3] < 255 {
		return fmt.Sprintf("#%02x%02x%02x%02x", c[0], c[1], c[2], c[3])
	}
	return fmt.Sprintf("#%02x%02x%02x", c[0], c[1], c[2])
}

func RgbToHsl(r, g, b uint8) (float64, float64, float64) {
	rn := float64(r) / 255
	gn := float64(g) / 255
	bn := float64(b) / 255
	maxV := math.Max(rn, math.Max(gn, bn))
	minV := math.Min(rn, math.Min(gn, bn))
	l := (maxV + minV) / 2
	if maxV == minV {
		return 0, 0, l
	}
	d := maxV - minV
	var s float64
	if l > 0.5 {
		s = d / (2 - maxV - minV)
	} else {
		s = d / (maxV + minV)
	}
	var h float64
	switch maxV {
	case rn:
		h = (gn - bn) / d
		if gn < bn {
			h += 6
		}
	case gn:
		h = (bn-rn)/d + 2
	default:
		h = (rn-gn)/d + 4
	}
	return (h / 6) * 360, s, l
}

func HslToRgb(h, s, l float64) (uint8, uint8, uint8) {
	hn := math.Mod(math.Mod(h, 360)+360, 360) / 360
	if s == 0 {
		v := ClampByte(l * 255)
		return v, v, v
	}
	hue2rgb := func(p, q, t float64) float64 {
		tt := t
		if tt < 0 {
			tt += 1
		}
		if tt > 1 {
			tt -= 1
		}
		if tt < 1.0/6.0 {
			return p + (q-p)*6*tt
		}
		if tt < 0.5 {
			return q
		}
		if tt < 2.0/3.0 {
			return p + (q-p)*(2.0/3.0-tt)*6
		}
		return p
	}
	var q float64
	if l < 0.5 {
		q = l * (1 + s)
	} else {
		q = l + s - l*s
	}
	p := 2*l - q
	return ClampByte(hue2rgb(p, q, hn+1.0/3.0) * 255),
		ClampByte(hue2rgb(p, q, hn) * 255),
		ClampByte(hue2rgb(p, q, hn-1.0/3.0) * 255)
}

func RelativeLuminance(r, g, b uint8) float64 {
	return (0.2126*float64(r) + 0.7152*float64(g) + 0.0722*float64(b)) / 255.0
}

func RgbToLab(r, g, b uint8) [3]float64 {
	lin := func(c uint8) float64 {
		n := float64(c) / 255.0
		if n <= 0.04045 {
			return n / 12.92
		}
		return math.Pow((n+0.055)/1.055, 2.4)
	}
	rl := lin(r)
	gl := lin(g)
	bl := lin(b)

	x := (rl*0.4124564 + gl*0.3575761 + bl*0.1804375) / 0.95047
	y := (rl*0.2126729 + gl*0.7151522 + bl*0.072175) / 1.0
	z := (rl*0.0193339 + gl*0.119192 + bl*0.9503041) / 1.08883

	f := func(t float64) float64 {
		if t > 0.008856 {
			return math.Cbrt(t)
		}
		return 7.787*t + 16.0/116.0
	}
	fx := f(x)
	fy := f(y)
	fz := f(z)
	return [3]float64{116*fy - 16, 500 * (fx - fy), 200 * (fy - fz)}
}

func DeltaE(lab1, lab2 [3]float64) float64 {
	dl := lab1[0] - lab2[0]
	da := lab1[1] - lab2[1]
	db := lab1[2] - lab2[2]
	return math.Sqrt(dl*dl + da*da + db*db)
}

func HueShiftColor(c RGBA, direction string, strength float64) RGBA {
	if c[3] == 0 {
		return RGBA{0, 0, 0, 0}
	}
	h, s, l := RgbToHsl(c[0], c[1], c[2])
	moveToward := func(targetHue, amount float64) float64 {
		diff := targetHue - h
		if diff > 180 {
			diff -= 360
		}
		if diff < -180 {
			diff += 360
		}
		return h + diff*amount
	}

	if direction == "highlight" {
		nextH := h
		if s > 0.06 {
			nextH = moveToward(52, strength*0.65)
		}
		nextS := math.Max(0, math.Min(1, s*(1-strength*0.18)))
		nextL := math.Max(0, math.Min(0.96, l+(1-l)*strength*0.55))
		nr, ng, nb := HslToRgb(nextH, nextS, nextL)
		return RGBA{nr, ng, nb, c[3]}
	}

	nextH := h
	if s > 0.06 {
		nextH = moveToward(255, strength*0.65)
	}
	nextS := math.Max(0, math.Min(1, s+(1-s)*strength*0.22))
	nextL := math.Max(0.05, math.Min(1, l*(1-strength*0.55)))
	nr, ng, nb := HslToRgb(nextH, nextS, nextL)
	return RGBA{nr, ng, nb, c[3]}
}

func BuildPaletteFromHexes(hexes []string, prefix string) []PaletteColor {
	out := make([]PaletteColor, len(hexes))
	for i, hex := range hexes {
		out[i] = PaletteColor{
			ID:  fmt.Sprintf("%s-%d", prefix, i),
			Hex: strings.ToLower(hex),
			Key: KeyForIndex(i),
		}
	}
	return out
}

var PresetPalettes = map[string][]string{
	"pico8": {
		"#000000", "#1d2b53", "#7e2553", "#008751",
		"#ab5236", "#5f574f", "#c2c3c7", "#fff1e8",
		"#ff004d", "#ffa300", "#ffec27", "#00e436",
		"#29adff", "#83769c", "#ff77a8", "#ffccaa",
	},
	"sweetie16": {
		"#1a1c2c", "#5d275d", "#b13e53", "#ef7d57",
		"#ffcd75", "#a7f070", "#38b764", "#257179",
		"#29366f", "#3b5dc9", "#41a6f6", "#73eff7",
		"#f4f4f4", "#94b0c2", "#566c86", "#333c57",
	},
	"endesga32": {
		"#be4a2f", "#d77643", "#ead4aa", "#e4a672",
		"#b86f50", "#733e39", "#3e2731", "#a22633",
		"#e43b44", "#f77622", "#feae34", "#fee761",
		"#63c74d", "#3e8948", "#265c42", "#193c3e",
		"#124e89", "#0099db", "#2ce8f5", "#ffffff",
		"#c0cbdc", "#8b9bb4", "#5a6988", "#3a4466",
		"#262b44", "#181425", "#ff0044", "#68386c",
		"#b55088", "#f6757a", "#e8b796", "#c28569",
	},
	"dawnbringer16": {
		"#140c1c", "#442434", "#30346d", "#4e4a4e",
		"#854c30", "#346524", "#d04648", "#757161",
		"#597dce", "#d27d2c", "#8595a1", "#6daa2c",
		"#d2aa99", "#6dc2ca", "#dad45e", "#deeed6",
	},
	"gameboy": {
		"#0f380f", "#306230", "#8bac0f", "#9bbc0f",
	},
	"nes": {
		"#000000", "#fcfcfc", "#f8f8f8", "#bcbcbc",
		"#7c7c7c", "#a4e4fc", "#3cbcfc", "#0078f8",
		"#0000fc", "#b8b8f8", "#6888fc", "#0058f8",
		"#0000bc", "#d8b8f8", "#9878f8", "#6844fc",
		"#4428bc", "#f8b8f8", "#f878f8", "#d800cc",
		"#940084", "#f8a4c0", "#f85898", "#e40058",
		"#a80020", "#f0d0b0", "#f87858", "#f83800",
		"#a81000", "#fce0a8", "#fca044", "#e45c10",
		"#881400", "#f8d878", "#f8b800", "#ac7c00",
		"#503000", "#d8f878", "#b8f818", "#00b800",
		"#007800", "#b8f8b8", "#58d854", "#00a800",
		"#006800", "#b8f8d8", "#58f898", "#00a844",
		"#005800", "#00fcfc", "#00e8d8", "#008888",
		"#004058",
	},
	"apollo": {
		"#172038", "#253a5e", "#3c5e8b", "#4f8fba",
		"#73bed3", "#a4dddb", "#19332d", "#25562e",
		"#468232", "#75a743", "#a8ca58", "#d0da91",
		"#4d2b32", "#7a4841", "#ad7757", "#c09473",
		"#d7b594", "#e7d5b3", "#341c27", "#602c2c",
		"#884b2b", "#be772b", "#de9e41", "#e8c170",
		"#241527", "#411d31", "#752438", "#a53030",
		"#cf573c", "#da863e", "#1e1d39", "#402751",
		"#7a367b", "#a23e8c", "#c65197", "#df84a5",
		"#090a14", "#10141f", "#151d28", "#202e37",
		"#394a50", "#577277", "#819796", "#a8b5b2",
		"#c7cfcc", "#ebede9",
	},
	"pastel16": {
		"#2b2838", "#4d455d", "#7a6f9b", "#b8b2d8",
		"#f4f1ea", "#f9c5d1", "#f694c1", "#e47297",
		"#ffd8be", "#ffe9b8", "#cdeac0", "#8fd694",
		"#9be8e0", "#89c2d9", "#6c91bf", "#a389d4",
	},
}

func GetPresetPalette(name string) ([]PaletteColor, bool) {
	key := strings.ToLower(strings.TrimSpace(name))
	hexes, ok := PresetPalettes[key]
	if !ok {
		return nil, false
	}
	return BuildPaletteFromHexes(hexes, key), true
}
