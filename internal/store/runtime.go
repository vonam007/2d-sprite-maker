package store

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
)

type RuntimeInfo struct {
	PID       int    `json:"pid"`
	Port      int    `json:"port"`
	Host      string `json:"host"`
	URL       string `json:"url"`
	DataDir   string `json:"dataDir"`
	StartedAt int64  `json:"startedAt"`
}

func RuntimeFilePath(dataDir string) string {
	abs, err := filepath.Abs(dataDir)
	if err != nil {
		abs = dataDir
	}
	return filepath.Join(abs, ".runtime.json")
}

func WriteRuntimeInfo(info RuntimeInfo) error {
	target := RuntimeFilePath(info.DataDir)
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(info, "", "  ")
	if err != nil {
		return err
	}
	tmp := fmt.Sprintf("%s.%d.tmp", target, os.Getpid())
	if err := os.WriteFile(tmp, raw, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, target)
}

func ReadRuntimeInfo(dataDir string) *RuntimeInfo {
	raw, err := os.ReadFile(RuntimeFilePath(dataDir))
	if err != nil {
		return nil
	}
	var info RuntimeInfo
	if err := json.Unmarshal(raw, &info); err != nil {
		return nil
	}
	if info.URL == "" || info.Port <= 0 {
		return nil
	}
	return &info
}

func RemoveRuntimeInfo(dataDir string, expectedPID int) {
	target := RuntimeFilePath(dataDir)
	if expectedPID > 0 {
		if existing := ReadRuntimeInfo(dataDir); existing != nil && existing.PID != expectedPID {
			return
		}
	}
	_ = os.Remove(target)
}
