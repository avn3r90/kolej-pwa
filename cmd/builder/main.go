package main

import (
	"archive/tar"
	"compress/gzip"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

type Target struct {
	OS    string
	Arch  string
	Arm   string
	Out   string
}

var targets = []Target{
	{OS: "linux", Arch: "amd64", Out: "kolej-server-linux-amd64"},
	{OS: "linux", Arch: "arm64", Out: "kolej-server-linux-arm64"},
	{OS: "linux", Arch: "arm", Arm: "7", Out: "kolej-server-linux-armv7"},
	{OS: "windows", Arch: "amd64", Out: "kolej-server.exe"},
}

var itemsToPack = []string{
	"main.go",
	"main_test.go",
	"go.mod",
	"go.sum",
	"internal",
	"cmd",
	"data",
	"static",
	"Dockerfile",
	"Dockerfile.source",
	"docker-compose.yml",
	".dockerignore",
	".gitignore",
	".env.example",
	"Caddyfile",
	"README.md",
	"LICENSE",
	"kolej-server-linux-amd64",
	"kolej-server-linux-arm64",
	"kolej-server-linux-armv7",
	"kolej-server.exe",
}

func buildTarget(t Target) error {
	fmt.Printf("Building %s (GOOS=%s, GOARCH=%s", t.Out, t.OS, t.Arch)
	if t.Arm != "" {
		fmt.Printf(", GOARM=%s", t.Arm)
	}
	fmt.Println(")...")

	cmd := exec.Command("go", "build", "-ldflags=-s -w", "-o", t.Out, ".")
	cmd.Env = os.Environ()
	cmd.Env = append(cmd.Env, "CGO_ENABLED=0")
	cmd.Env = append(cmd.Env, "GOOS="+t.OS)
	cmd.Env = append(cmd.Env, "GOARCH="+t.Arch)
	if t.Arm != "" {
		cmd.Env = append(cmd.Env, "GOARM="+t.Arm)
	}
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr

	if err := cmd.Run(); err != nil {
		return fmt.Errorf("failed to build %s: %w", t.Out, err)
	}

	fi, err := os.Stat(t.Out)
	if err == nil {
		fmt.Printf("  OK: %s (%d bytes)\n", t.Out, fi.Size())
	}
	return nil
}

func packTarGz(outName string) error {
	fmt.Printf("Packing %s...\n", outName)
	tarFile, err := os.Create(outName)
	if err != nil {
		return err
	}
	defer tarFile.Close()

	gw := gzip.NewWriter(tarFile)
	defer gw.Close()

	tw := tar.NewWriter(gw)
	defer tw.Close()

	for _, item := range itemsToPack {
		fi, err := os.Stat(item)
		if err != nil {
			log.Printf("Warning: item %s not found, skipping", item)
			continue
		}

		if fi.IsDir() {
			err = filepath.Walk(item, func(path string, info os.FileInfo, walkErr error) error {
				if walkErr != nil {
					return walkErr
				}
				relPath := filepath.ToSlash(path)
				if strings.HasSuffix(relPath, ".db") || strings.HasSuffix(relPath, ".db-wal") || strings.HasSuffix(relPath, ".db-shm") || strings.HasSuffix(relPath, "~") {
					return nil
				}
				if strings.Contains(relPath, ".git") || strings.Contains(relPath, "__pycache__") {
					return nil
				}

				header, err := tar.FileInfoHeader(info, info.Name())
				if err != nil {
					return err
				}
				header.Name = relPath

				if err := tw.WriteHeader(header); err != nil {
					return err
				}

				if !info.IsDir() {
					f, err := os.Open(path)
					if err != nil {
						return err
					}
					defer f.Close()
					if _, err := io.Copy(tw, f); err != nil {
						return err
					}
				}
				return nil
			})
			if err != nil {
				return err
			}
			fmt.Printf("  Added directory %s\n", item)
		} else {
			header, err := tar.FileInfoHeader(fi, fi.Name())
			if err != nil {
				return err
			}
			header.Name = filepath.ToSlash(item)
			if err := tw.WriteHeader(header); err != nil {
				return err
			}
			f, err := os.Open(item)
			if err != nil {
				return err
			}
			if _, err := io.Copy(tw, f); err != nil {
				f.Close()
				return err
			}
			f.Close()
			fmt.Printf("  Added file %s\n", item)
		}
	}

	return nil
}

func main() {
	fmt.Println("=== Kolej Live Go Native Build Tool ===")
	for _, t := range targets {
		if err := buildTarget(t); err != nil {
			log.Fatalf("Build error: %v", err)
		}
	}

	outTar := "kolej-pwa-v0.9.9999.tar.gz"
	if err := packTarGz(outTar); err != nil {
		log.Fatalf("Pack error: %v", err)
	}

	fi, err := os.Stat(outTar)
	if err == nil {
		fmt.Printf("SUCCESS: Created %s (%d bytes)\n", outTar, fi.Size())
	}
}
