package store

import (
	"github.com/vonam007/2d-sprite-maker/internal/pixel"
)

func intPtr(v int) *int {
	return &v
}

func (s *ProjectStore) seedStarterProject() error {
	proj, err := s.CreateProject(CreateProjectInput{
		Name:          "Starter Pixel Studio",
		Description:   "Sample animated sprites and a composite meadow scene",
		DefaultWidth:  16,
		DefaultHeight: 16,
		PresetPalette: "sweetie16",
		GridSize:      1,
	})
	if err != nil {
		return err
	}

	legend := map[string]string{
		"o": "#1a1c2c", // dark outline / pupil
		"g": "#38b764", // slime green
		"l": "#a7f070", // highlight lime
		"d": "#257179", // shadow teal
		"w": "#f4f4f4", // white specular
		"b": "#5d275d", // bark shadow
		"r": "#b13e53", // bark warm
		"y": "#ffcd75", // coin gold
		"a": "#ef7d57", // coin shadow
	}

	// 1. Animated Slime (16x16, 3 frames, pingpong idle)
	slime, err := s.CreateArtboard(proj.ID, CreateArtboardInput{
		Name:   "Slime",
		Kind:   "sprite",
		Width:  16,
		Height: 16,
		Folder: "Characters",
	})
	if err != nil {
		return err
	}
	slimeLayerID := slime.Frames[0].Layers[0].ID

	slimeFrame0 := []string{
		"........",
		"........",
		"........",
		"........",
		"......oo",
		"....ooll",
		"...ollgg",
		"..olgggg",
		"..ogggwg",
		".oggggog",
		".ogggggg",
		".odddddg",
		"..oddddd",
		"...ooooo",
		"........",
		"........",
	}
	slimeFrame1 := []string{
		"........",
		"........",
		"........",
		"......oo",
		"....ooll",
		"...ollgg",
		"..olgggg",
		"..ogggwg",
		".oggggog",
		".ogggggg",
		".ogggggg",
		".odddddd",
		"..oddddd",
		"...ooooo",
		"........",
		"........",
	}
	slimeFrame2 := []string{
		"........",
		"........",
		"........",
		"........",
		"........",
		".....ooo",
		"...oolll",
		"..ollggg",
		".olggggg",
		".ogggwog",
		"oggggggg",
		"oddddddd",
		".odddddd",
		"..oooooo",
		"........",
		"........",
	}

	_, _, err = s.BatchFramesDraw(proj.ID, slime.ID, legend, []FrameDrawSpec{
		{
			FrameIndex: intPtr(0),
			DurationMs: 180,
			LayerID:    slimeLayerID,
			Ops: []pixel.DrawOpMap{
				{"op": "ascii", "x": 0, "y": 0, "mirrorX": true, "rows": slimeFrame0},
			},
		},
		{
			DurationMs: 160,
			LayerName:  "Layer 1",
			Ops: []pixel.DrawOpMap{
				{"op": "ascii", "x": 0, "y": 0, "mirrorX": true, "rows": slimeFrame1},
			},
		},
		{
			DurationMs: 180,
			LayerName:  "Layer 1",
			Ops: []pixel.DrawOpMap{
				{"op": "ascii", "x": 0, "y": 0, "mirrorX": true, "rows": slimeFrame2},
			},
		},
	})
	if err != nil {
		return err
	}
	if _, err := s.SetAnimationTags(proj.ID, slime.ID, []pixel.AnimationTag{
		{
			ID:        NewID(4),
			Name:      "idle",
			FromFrame: 0,
			ToFrame:   2,
			Direction: "pingpong",
			Color:     "#38b764",
		},
	}); err != nil {
		return err
	}

	// 2. Pine Tree (16x24)
	tree, err := s.CreateArtboard(proj.ID, CreateArtboardInput{
		Name:   "Pine Tree",
		Kind:   "sprite",
		Width:  16,
		Height: 24,
		Folder: "Props",
	})
	if err != nil {
		return err
	}
	treeRows := []string{
		"........",
		".......o",
		"......ol",
		".....olg",
		"....olgg",
		"....oddd",
		"......oo",
		".....oll",
		"....olgg",
		"...olggg",
		"..olgggg",
		"..oddddd",
		".....ooo",
		"....ollg",
		"...olggg",
		"..olgggg",
		".olggggg",
		".odddddd",
		"......oo",
		"......ob",
		"......ob",
		"......ob",
		".....oob",
		"........",
	}
	if _, err := s.DrawBatch(proj.ID, tree.ID, 0, false, tree.Frames[0].Layers[0].ID, "", false, legend, []pixel.DrawOpMap{
		{"op": "ascii", "x": 0, "y": 0, "mirrorX": true, "rows": treeRows},
	}); err != nil {
		return err
	}

	// 3. Gold Coin (12x12, 4 frames spinning)
	coin, err := s.CreateArtboard(proj.ID, CreateArtboardInput{
		Name:   "Gold Coin",
		Kind:   "sprite",
		Width:  12,
		Height: 12,
		Folder: "Items",
	})
	if err != nil {
		return err
	}
	coinF0 := []string{
		"......",
		"....oo",
		"...oyy",
		"..oywy",
		"..oywy",
		"..oywy",
		"..oywy",
		"..oyay",
		"...oaa",
		"....oo",
		"......",
		"......",
	}
	coinF1 := []string{
		"......",
		"....oo",
		"....oy",
		"...oyw",
		"...oyw",
		"...oyw",
		"...oyw",
		"...oya",
		"....oa",
		"....oo",
		"......",
		"......",
	}
	coinF2 := []string{
		"......",
		".....o",
		".....o",
		".....y",
		".....w",
		".....w",
		".....w",
		".....a",
		".....o",
		".....o",
		"......",
		"......",
	}
	if _, _, err := s.BatchFramesDraw(proj.ID, coin.ID, legend, []FrameDrawSpec{
		{
			FrameIndex: intPtr(0),
			DurationMs: 130,
			LayerID:    coin.Frames[0].Layers[0].ID,
			Ops:        []pixel.DrawOpMap{{"op": "ascii", "x": 0, "y": 0, "mirrorX": true, "rows": coinF0}},
		},
		{
			DurationMs: 120,
			LayerName:  "Layer 1",
			Ops:        []pixel.DrawOpMap{{"op": "ascii", "x": 0, "y": 0, "mirrorX": true, "rows": coinF1}},
		},
		{
			DurationMs: 110,
			LayerName:  "Layer 1",
			Ops:        []pixel.DrawOpMap{{"op": "ascii", "x": 0, "y": 0, "mirrorX": true, "rows": coinF2}},
		},
		{
			DurationMs: 120,
			LayerName:  "Layer 1",
			Ops:        []pixel.DrawOpMap{{"op": "ascii", "x": 0, "y": 0, "mirrorX": true, "rows": coinF1}},
		},
	}); err != nil {
		return err
	}
	if _, err := s.SetAnimationTags(proj.ID, coin.ID, []pixel.AnimationTag{
		{
			ID:        NewID(4),
			Name:      "spin",
			FromFrame: 0,
			ToFrame:   3,
			Direction: "forward",
			Color:     "#ffcd75",
		},
	}); err != nil {
		return err
	}

	// 4. Composite Meadow Scene (128x80)
	scene, err := s.CreateArtboard(proj.ID, CreateArtboardInput{
		Name:             "Meadow Scene",
		Kind:             "composite",
		Width:            128,
		Height:           80,
		Folder:           "Scenes",
		InitialLayerName: "Sky & Ground",
	})
	if err != nil {
		return err
	}
	if _, err := s.DrawBatch(proj.ID, scene.ID, 0, false, scene.Frames[0].Layers[0].ID, "", false, legend, []pixel.DrawOpMap{
		{"op": "gradient", "x": 0, "y": 0, "w": 128, "h": 54, "from": "#3b5dc9", "to": "#73eff7", "direction": "vertical", "dither": "bayer4x4"},
		{"op": "ellipse", "cx": 30, "cy": 56, "rx": 36, "ry": 14, "color": "#257179", "fill": true},
		{"op": "ellipse", "cx": 96, "cy": 56, "rx": 42, "ry": 16, "color": "#257179", "fill": true},
		{"op": "rect", "x": 0, "y": 54, "w": 128, "h": 4, "color": "#38b764", "fill": true},
		{"op": "dither_fill", "x": 0, "y": 58, "w": 128, "h": 22, "colorA": "#257179", "colorB": "#1a1c2c", "pattern": "bayer25"},
	}); err != nil {
		return err
	}

	if _, _, err := s.AddLayer(proj.ID, scene.ID, 0, "Clouds", true, true); err != nil {
		return err
	}
	if _, err := s.DrawBatch(proj.ID, scene.ID, 0, false, "", "Clouds", false, legend, []pixel.DrawOpMap{
		{"op": "ellipse", "cx": 26, "cy": 16, "rx": 12, "ry": 5, "color": "#f4f4f4", "fill": true},
		{"op": "ellipse", "cx": 36, "cy": 18, "rx": 10, "ry": 4, "color": "#94b0c2", "fill": true},
		{"op": "ellipse", "cx": 88, "cy": 12, "rx": 14, "ry": 5, "color": "#f4f4f4", "fill": true},
	}); err != nil {
		return err
	}

	if _, _, err := s.BatchPlaceInstances(proj.ID, scene.ID, []PlaceInstanceInput{
		{SourceArtboardID: tree.ID, Name: "Pine Left", X: intPtr(10), Y: intPtr(34), Scale: 1, ZIndex: intPtr(1)},
		{SourceArtboardID: tree.ID, Name: "Pine Right", X: intPtr(100), Y: intPtr(32), Scale: 1, ZIndex: intPtr(1), FlipX: true},
		{SourceArtboardID: slime.ID, Name: "Slime A", X: intPtr(38), Y: intPtr(44), Scale: 1, ZIndex: intPtr(2)},
		{SourceArtboardID: slime.ID, Name: "Slime B", X: intPtr(74), Y: intPtr(44), Scale: 1, ZIndex: intPtr(2), FlipX: true, FrameIndex: 1},
		{SourceArtboardID: coin.ID, Name: "Bonus Coin", X: intPtr(58), Y: intPtr(36), Scale: 1, ZIndex: intPtr(3)},
	}); err != nil {
		return err
	}

	return nil
}
