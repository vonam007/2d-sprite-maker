package store

import (
	"encoding/json"
	"os"
	"path/filepath"
)

type AppSettings struct {
	WorkspaceDir string `json:"workspaceDir,omitempty"`
}

func AppConfigDir() string {
	dir, err := os.UserConfigDir()
	if err != nil || dir == "" {
		home, _ := os.UserHomeDir()
		dir = filepath.Join(home, ".config")
	}
	return filepath.Join(dir, "SpriteForge")
}

func DefaultWorkspaceDir() string {
	return filepath.Join(AppConfigDir(), "workspace")
}

func SettingsFilePath() string {
	return filepath.Join(AppConfigDir(), "settings.json")
}

func LoadSettings() AppSettings {
	raw, err := os.ReadFile(SettingsFilePath())
	if err != nil {
		return AppSettings{}
	}
	var s AppSettings
	_ = json.Unmarshal(raw, &s)
	return s
}

func SaveSettings(s AppSettings) error {
	p := SettingsFilePath()
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(p, raw, 0o644)
}
