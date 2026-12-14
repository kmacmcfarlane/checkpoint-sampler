package service

import (
	"fmt"
	"net/url"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/kmacmcfarlane/checkpoint-sampler/backend/internal/model"
	"github.com/sirupsen/logrus"
)

// batchPattern matches the _NNNNN_ suffix in ComfyUI filenames.
var batchPattern = regexp.MustCompile(`_(\d+)_$`)

// ScannerFileSystem defines the operations the scanner needs from the filesystem.
type ScannerFileSystem interface {
	ListPNGFiles(dir string) ([]string, error)
	DirectoryExists(path string) bool
	FileExists(path string) bool
}

// Scanner scans sample directories for a training run's checkpoints and discovers
// images with dimensions.
type Scanner struct {
	fs                  ScannerFileSystem
	sampleDir           string
	thumbnailsEnabled   bool
	logger              *logrus.Entry
}

// NewScanner creates a Scanner backed by the given filesystem and sample directory.
func NewScanner(fs ScannerFileSystem, sampleDir string, logger *logrus.Logger) *Scanner {
	return &Scanner{
		fs:        fs,
		sampleDir: sampleDir,
		logger:    logger.WithField("component", "scanner"),
	}
}

// NewScannerWithThumbnails creates a Scanner that also checks for thumbnails.
func NewScannerWithThumbnails(fs ScannerFileSystem, sampleDir string, thumbnailsEnabled bool, logger *logrus.Logger) *Scanner {
	return &Scanner{
		fs:                fs,
		sampleDir:         sampleDir,
		thumbnailsEnabled: thumbnailsEnabled,
		logger:            logger.WithField("component", "scanner"),
	}
}

// ScanTrainingRun discovers images and dimensions for a training run by scanning
// the sample directories for each checkpoint that has samples.
// When studyName is non-empty, images are scanned from {sampleDir}/{studyName}/{checkpoint}/;
// when empty, the legacy path {sampleDir}/{checkpoint}/ is scanned for backward compatibility.
func (s *Scanner) ScanTrainingRun(tr model.TrainingRun, studyName string) (*model.ScanResult, error) {
	s.logger.WithFields(logrus.Fields{
		"training_run": tr.Name,
		"study_name":   studyName,
	}).Trace("entering ScanTrainingRun")
	defer s.logger.Trace("returning from ScanTrainingRun")

	// Track unique dimension values: dimName → set of values
	dimValues := make(map[string]map[string]struct{})
	dimTypes := make(map[string]model.DimensionType)

	// The checkpoint dimension is always int type
	dimTypes["checkpoint"] = model.DimensionTypeInt

	// key → image for deduplication (highest batch number wins)
	type imageEntry struct {
		image    model.Image
		batchNum int
	}
	imageMap := make(map[string]imageEntry)

	// Count checkpoints eligible for scanning (HasSamples=true) and those with existing dirs.
	eligibleCheckpoints := 0
	foundDirs := 0

	for _, cp := range tr.Checkpoints {
		if !cp.HasSamples {
			continue
		}
		eligibleCheckpoints++

		// Scan the sample directory for this checkpoint
		var sampleDirPath string
		if studyName != "" {
			sampleDirPath = filepath.Join(s.sampleDir, studyName, cp.Filename)
		} else {
			sampleDirPath = filepath.Join(s.sampleDir, cp.Filename)
		}
		s.logger.WithFields(logrus.Fields{
			"checkpoint": cp.Filename,
			"path":       sampleDirPath,
		}).Debug("scanning checkpoint sample directory")

		// Guard against TOCTOU races: viewer discovery marks all checkpoints HasSamples=true,
		// but between discovery and scan a concurrent reset may have removed the directory.
		// Treat a missing directory as 0 images rather than a fatal error.
		if !s.fs.DirectoryExists(sampleDirPath) {
			s.logger.WithFields(logrus.Fields{
				"checkpoint":   cp.Filename,
				"path":         sampleDirPath,
				"training_run": tr.Name,
			}).Warn("checkpoint sample directory does not exist during scan, skipping")
			continue
		}
		foundDirs++

		// Checkpoint dimension value — tracked only after confirming the directory exists.
		checkpointValue := strconv.Itoa(cp.StepNumber)
		if model.IsBaseCheckpoint(cp.Filename) {
			// S-188: base-model images show as a "base" value of the checkpoint dimension.
			checkpointValue = model.BaseCheckpointDimensionValue
		}

		// Track checkpoint dimension value
		if dimValues["checkpoint"] == nil {
			dimValues["checkpoint"] = make(map[string]struct{})
		}
		dimValues["checkpoint"][checkpointValue] = struct{}{}

		files, err := s.fs.ListPNGFiles(sampleDirPath)
		if err != nil {
			s.logger.WithFields(logrus.Fields{
				"checkpoint": cp.Filename,
				"error":      err.Error(),
			}).Error("failed to list PNG files")
			return nil, fmt.Errorf("listing PNG files for checkpoint %q: %w", cp.Filename, err)
		}
		s.logger.WithFields(logrus.Fields{
			"checkpoint": cp.Filename,
			"file_count": len(files),
		}).Debug("found PNG files")

		for _, filename := range files {
			fileDims, batchNum := parseFilename(filename)
			if fileDims == nil {
				continue
			}

			// Merge checkpoint dimension + file dimensions
			allDims := make(map[string]string)
			allDims["checkpoint"] = checkpointValue
			for k, v := range fileDims {
				allDims[k] = v
			}

			// Track file dimension values and types
			for name, val := range fileDims {
				if dimValues[name] == nil {
					dimValues[name] = make(map[string]struct{})
				}
				dimValues[name][val] = struct{}{}
				if _, exists := dimTypes[name]; !exists {
					if _, err := strconv.Atoi(val); err == nil {
						dimTypes[name] = model.DimensionTypeInt
					} else {
						dimTypes[name] = model.DimensionTypeString
					}
				}
			}

			// Build dedup key from all dimensions except batch
			dedupKey := buildDedupKey(allDims)

			// Relative path: [study_name/]checkpoint_filename/image_filename
			// When a study name is provided, include it as a prefix so that the
			// path matches the actual filesystem layout under sampleDir.
			var relPath string
			if studyName != "" {
				relPath = filepath.Join(studyName, cp.Filename, filename)
			} else {
				relPath = filepath.Join(cp.Filename, filename)
			}

			// Check for an existing thumbnail
			var thumbRelPath string
			if s.thumbnailsEnabled {
				thumbRelPath = ThumbnailRelativePathURLSafe(relPath)
				thumbAbsPath := filepath.Join(s.sampleDir, filepath.FromSlash(thumbRelPath))
				if !s.fs.FileExists(thumbAbsPath) {
					thumbRelPath = ""
				}
			}

			existing, found := imageMap[dedupKey]
			if !found || batchNum > existing.batchNum {
				imageMap[dedupKey] = imageEntry{
					image: model.Image{
						RelativePath:  relPath,
						Dimensions:    allDims,
						ThumbnailPath: thumbRelPath,
					},
					batchNum: batchNum,
				}
			}
		}
	}

	// Warn when no checkpoint sample directories were found for eligible checkpoints.
	// This typically means the training run's samples have not been generated yet,
	// or the sample directories were removed after discovery.
	if eligibleCheckpoints > 0 && foundDirs == 0 {
		s.logger.WithFields(logrus.Fields{
			"training_run":         tr.Name,
			"eligible_checkpoints": eligibleCheckpoints,
			"study_name":           studyName,
		}).Warn("no checkpoint sample directories found for training run; returning empty results")
	}

	// S-188: base-model images are stored once, without the LoRA strength
	// dimensions, so replicate each across the dimension tuples the real
	// checkpoints have (the files stay shared; only the cells repeat).
	var baseKeys []string
	var realDims []map[string]string
	for key, entry := range imageMap {
		if entry.image.Dimensions["checkpoint"] == model.BaseCheckpointDimensionValue {
			baseKeys = append(baseKeys, key)
		} else {
			realDims = append(realDims, entry.image.Dimensions)
		}
	}
	for _, baseKey := range baseKeys {
		baseEntry := imageMap[baseKey]
		var missing []string
		for name := range dimValues {
			if _, has := baseEntry.image.Dimensions[name]; !has {
				missing = append(missing, name)
			}
		}
		if len(missing) == 0 || len(realDims) == 0 {
			continue
		}
		sort.Strings(missing)
		tuples := make(map[string]map[string]string)
		for _, dims := range realDims {
			tuple := make(map[string]string, len(missing))
			complete := true
			for _, name := range missing {
				v, has := dims[name]
				if !has {
					complete = false
					break
				}
				tuple[name] = v
			}
			if complete {
				tuples[buildDedupKey(tuple)] = tuple
			}
		}
		if len(tuples) == 0 {
			continue
		}
		delete(imageMap, baseKey)
		for _, tuple := range tuples {
			merged := make(map[string]string, len(baseEntry.image.Dimensions)+len(tuple))
			for k, v := range baseEntry.image.Dimensions {
				merged[k] = v
			}
			for k, v := range tuple {
				merged[k] = v
			}
			img := baseEntry.image
			img.Dimensions = merged
			imageMap[buildDedupKey(merged)] = imageEntry{image: img, batchNum: baseEntry.batchNum}
		}
	}

	// Collect images
	images := make([]model.Image, 0, len(imageMap))
	for _, entry := range imageMap {
		images = append(images, entry.image)
	}
	sort.Slice(images, func(i, j int) bool {
		if images[i].RelativePath != images[j].RelativePath {
			return images[i].RelativePath < images[j].RelativePath
		}
		return buildDedupKey(images[i].Dimensions) < buildDedupKey(images[j].Dimensions)
	})

	// Build dimension list
	dimensions := buildDimensions(dimValues, dimTypes)

	s.logger.WithFields(logrus.Fields{
		"image_count":     len(images),
		"dimension_count": len(dimensions),
	}).Debug("scan result prepared")

	return &model.ScanResult{
		Images:     images,
		Dimensions: dimensions,
	}, nil
}

// parseFilename parses a query-encoded filename like
// "index=5&prompt_name=portal_hub&seed=422&cfg=3&_00001_.png"
// Returns the dimension key-value pairs and the batch number.
// The _NNNNN_ batch suffix is not treated as a dimension.
func parseFilename(filename string) (dims map[string]string, batchNum int) {
	ext := filepath.Ext(filename)
	if !strings.EqualFold(ext, ".png") {
		return nil, 0
	}

	name := strings.TrimSuffix(filename, ext)

	// Extract batch number from _NNNNN_ suffix
	batchNum = 0
	if m := batchPattern.FindStringSubmatch(name); m != nil {
		batchNum, _ = strconv.Atoi(m[1])
		name = name[:len(name)-len(m[0])]
	}

	// Remove trailing & if present after batch removal
	name = strings.TrimRight(name, "&")

	if name == "" {
		return nil, batchNum
	}

	// Parse query-encoded key=value pairs
	values, err := url.ParseQuery(name)
	if err != nil {
		return nil, batchNum
	}

	dims = make(map[string]string)
	for key, vals := range values {
		if len(vals) > 0 && key != "" {
			dims[key] = vals[0]
		}
	}

	if len(dims) == 0 {
		return nil, batchNum
	}

	return dims, batchNum
}

// buildDedupKey creates a stable deduplication key from dimension values.
func buildDedupKey(dims map[string]string) string {
	keys := make([]string, 0, len(dims))
	for k := range dims {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	parts := make([]string, len(keys))
	for i, k := range keys {
		parts[i] = k + "=" + dims[k]
	}
	return strings.Join(parts, "&")
}

// buildDimensions creates sorted Dimension objects from collected dimension values.
func buildDimensions(dimValues map[string]map[string]struct{}, dimTypes map[string]model.DimensionType) []model.Dimension {
	dimensions := make([]model.Dimension, 0, len(dimValues))
	for name, valSet := range dimValues {
		vals := make([]string, 0, len(valSet))
		for v := range valSet {
			vals = append(vals, v)
		}

		dimType := dimTypes[name]
		sortValues(vals, dimType)

		dimensions = append(dimensions, model.Dimension{
			Name:   name,
			Type:   dimType,
			Values: vals,
		})
	}
	sort.Slice(dimensions, func(i, j int) bool {
		return dimensions[i].Name < dimensions[j].Name
	})
	return dimensions
}

// sortValues sorts dimension values according to their type.
func sortValues(vals []string, dimType model.DimensionType) {
	if dimType == model.DimensionTypeInt {
		sort.Slice(vals, func(i, j int) bool {
			vi, ei := strconv.Atoi(vals[i])
			vj, ej := strconv.Atoi(vals[j])
			// S-188: the non-numeric "base" checkpoint value sorts before numbers.
			if ei != nil && ej == nil {
				return vals[i] == model.BaseCheckpointDimensionValue
			}
			if ei == nil && ej != nil {
				return vals[j] != model.BaseCheckpointDimensionValue
			}
			if ei != nil || ej != nil {
				return vals[i] < vals[j]
			}
			return vi < vj
		})
	} else {
		sort.Strings(vals)
	}
}
