package pixel

import "encoding/json"

type RGBA [4]uint8

type PaletteColor struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
	Hex  string `json:"hex"`
	Key  string `json:"key,omitempty"`
}

type Layer struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	Visible        bool    `json:"visible"`
	Locked         bool    `json:"locked"`
	Opacity        float64 `json:"opacity"`
	AboveInstances bool    `json:"aboveInstances,omitempty"`
	Pixels         string  `json:"pixels"`
}

type Frame struct {
	ID         string  `json:"id"`
	Name       string  `json:"name,omitempty"`
	DurationMs int     `json:"durationMs"`
	Layers     []Layer `json:"layers"`
}

type AnimationTag struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	FromFrame int    `json:"fromFrame"`
	ToFrame   int    `json:"toFrame"`
	Direction string `json:"direction"`
	Color     string `json:"color,omitempty"`
}

type ArtboardInstance struct {
	ID               string  `json:"id"`
	SourceArtboardID string  `json:"sourceArtboardId"`
	Name             string  `json:"name,omitempty"`
	X                int     `json:"x"`
	Y                int     `json:"y"`
	Scale            int     `json:"scale"`
	FlipX            bool    `json:"flipX"`
	FlipY            bool    `json:"flipY"`
	Rotation         int     `json:"rotation"`
	Opacity          float64 `json:"opacity"`
	Visible          bool    `json:"visible"`
	Locked           bool    `json:"locked"`
	ZIndex           int     `json:"zIndex"`
	FrameMode        string  `json:"frameMode"`
	FrameIndex       int     `json:"frameIndex"`
}

type Artboard struct {
	ID              string             `json:"id"`
	ProjectID       string             `json:"projectId"`
	Name            string             `json:"name"`
	Kind            string             `json:"kind"`
	Width           int                `json:"width"`
	Height          int                `json:"height"`
	Folder          string             `json:"folder,omitempty"`
	BackgroundColor string             `json:"backgroundColor,omitempty"`
	Frames          []Frame            `json:"frames"`
	Tags            []AnimationTag     `json:"tags"`
	Instances       []ArtboardInstance `json:"instances"`
	CreatedAt       int64              `json:"createdAt"`
	UpdatedAt       int64              `json:"updatedAt"`
}

type Project struct {
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Description   string         `json:"description,omitempty"`
	Palette       []PaletteColor `json:"palette"`
	DefaultWidth  int            `json:"defaultWidth"`
	DefaultHeight int            `json:"defaultHeight"`
	GridSize      int            `json:"gridSize"`
	ArtboardOrder []string       `json:"artboardOrder"`
	CreatedAt     int64          `json:"createdAt"`
	UpdatedAt     int64          `json:"updatedAt"`
}

type ProjectBundle struct {
	Version   int        `json:"version"`
	Project   Project    `json:"project"`
	Artboards []Artboard `json:"artboards"`
}

type BBox struct {
	X int `json:"x"`
	Y int `json:"y"`
	W int `json:"w"`
	H int `json:"h"`
}

type BgRemovalOptions struct {
	Mode                string   `json:"mode"`
	Tolerance           float64  `json:"tolerance,omitempty"`
	KeyColor            string   `json:"keyColor,omitempty"`
	SeedPoints          [][2]int `json:"seedPoints,omitempty"`
	Contiguous          *bool    `json:"contiguous,omitempty"`
	RemoveInteriorHoles *bool    `json:"removeInteriorHoles,omitempty"`
	Defringe            *bool    `json:"defringe,omitempty"`
	ErodeEdges          int      `json:"erodeEdges,omitempty"`
}

type ImportPixelOptions struct {
	TargetWidth   int
	TargetHeight  int
	KeepAspect    bool
	Fit           string
	DownscaleMode string
	MaxColors     int
	SnapPalette   []RGBA
	Dither        string
	AutoCrop      bool
	CropPadding   int
	PreserveAlpha bool
	RemoveBg      *BgRemovalOptions
}

type AnimationEffectOptions struct {
	Effect      string   `json:"effect"`
	FrameCount  int      `json:"frameCount,omitempty"`
	Offsets     []int    `json:"offsets,omitempty"`
	DurationMs  int      `json:"durationMs,omitempty"`
	Amplitude   int      `json:"amplitude,omitempty"`
	FlashColor  string   `json:"flashColor,omitempty"`
	DxPerFrame  int      `json:"dxPerFrame,omitempty"`
	DyPerFrame  int      `json:"dyPerFrame,omitempty"`
	Colors      []string `json:"colors,omitempty"`
	FromOpacity *float64 `json:"fromOpacity,omitempty"`
	ToOpacity   *float64 `json:"toOpacity,omitempty"`
}

type SpriteSheetFrameMeta struct {
	Index      int    `json:"index"`
	Name       string `json:"name"`
	X          int    `json:"x"`
	Y          int    `json:"y"`
	W          int    `json:"w"`
	H          int    `json:"h"`
	DurationMs int    `json:"durationMs"`
}

type SpriteSheetMetadata struct {
	ArtboardID  string                 `json:"artboardId"`
	Name        string                 `json:"name"`
	Width       int                    `json:"width"`
	Height      int                    `json:"height"`
	FrameWidth  int                    `json:"frameWidth"`
	FrameHeight int                    `json:"frameHeight"`
	Scale       int                    `json:"scale"`
	Columns     int                    `json:"columns"`
	Padding     int                    `json:"padding"`
	Frames      []SpriteSheetFrameMeta `json:"frames"`
	Tags        []AnimationTag         `json:"tags"`
}

// DrawOpMap holds flexible JSON draw operation fields matching the TS discriminated union.
type DrawOpMap map[string]any

// NormalizeArtboard ensures slices are non-nil so JSON serialization never emits null.
func NormalizeArtboard(ab *Artboard) {
	if ab.Frames == nil {
		ab.Frames = []Frame{}
	}
	for i := range ab.Frames {
		if ab.Frames[i].Layers == nil {
			ab.Frames[i].Layers = []Layer{}
		}
	}
	if ab.Tags == nil {
		ab.Tags = []AnimationTag{}
	}
	if ab.Instances == nil {
		ab.Instances = []ArtboardInstance{}
	}
}

func NormalizeProject(p *Project) {
	if p.Palette == nil {
		p.Palette = []PaletteColor{}
	}
	if p.ArtboardOrder == nil {
		p.ArtboardOrder = []string{}
	}
}

func CloneArtboard(ab Artboard) Artboard {
	raw, _ := json.Marshal(ab)
	var out Artboard
	_ = json.Unmarshal(raw, &out)
	NormalizeArtboard(&out)
	return out
}
