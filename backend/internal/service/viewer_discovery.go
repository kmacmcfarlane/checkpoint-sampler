package service

import (
	"path"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/kmacmcfarlane/checkpoint-sampler/backend/internal/model"
	"github.com/sirupsen/logrus"
)

// ViewerFileSystem defines filesystem operations needed by the viewer discovery service.
type ViewerFileSystem interface {
	ListSubdirectories(root string) ([]string, error)
	DirectoryExists(path string) bool
	// ModTime returns the modification time of the file or directory at path.
	ModTime(path string) (time.Time, error)
}

// ViewerDiscoveryService discovers training runs by scanning the sample directory
// structure instead of checkpoint files. This decouples the viewer from checkpoint
// file discovery — the viewer shows what's been generated, not what could be generated.
//
// Supported directory structures (newest-first priority):
//
//	sample_dir/{training_run_name}/{study_name}/{base_model_name}/{checkpoint.safetensors}/ → LoRA layout
//	sample_dir/{training_run_name}/{study_name}/{checkpoint.safetensors}/                   → new per-training-run layout
//	sample_dir/{study_name}/{checkpoint.safetensors}/                                       → legacy study layout
//	sample_dir/{checkpoint.safetensors}/                                                    → legacy no-study layout
//
// Detection: a non-safetensors directory at root level that contains sub-directories
// that are ALSO non-safetensors (rather than safetensors) is treated as a training_run
// directory (new layout). Otherwise it is treated as a study directory (legacy layout).
// Within the new layout, if a study directory contains non-safetensors subdirectories,
// those are treated as base model directories (LoRA layout) and scanned one level deeper.
//
// A directory is considered a checkpoint directory if its name ends with ".safetensors".
type ViewerDiscoveryService struct {
	fs        ViewerFileSystem
	sampleDir string
	logger    *logrus.Entry
}

// NewViewerDiscoveryService creates a viewer discovery service.
func NewViewerDiscoveryService(fs ViewerFileSystem, sampleDir string, logger *logrus.Logger) *ViewerDiscoveryService {
	return &ViewerDiscoveryService{
		fs:        fs,
		sampleDir: sampleDir,
		logger:    logger.WithField("component", "viewer_discovery"),
	}
}

// DiscoverViewable scans sample_dir for checkpoint directories (with optional study
// subdirectories) and returns training runs derived from the directory names.
// All discovered checkpoints have samples by definition since they exist under sample_dir.
func (d *ViewerDiscoveryService) DiscoverViewable() ([]model.TrainingRun, error) {
	d.logger.Trace("entering DiscoverViewable")
	defer d.logger.Trace("returning from DiscoverViewable")

	// Map: training run name → list of checkpoints
	runMap := make(map[string][]model.Checkpoint)

	// Map: training run name → newest checkpoint sample directory mtime (zero when unknown)
	modMap := make(map[string]time.Time)

	// Map: training run name → decomposed metadata [trainingRunDir, studyLabel, studyOutputDir]
	type runMeta struct {
		trainingRunDir string
		studyLabel     string
		studyOutputDir string
	}
	metaMap := make(map[string]runMeta)

	// S-188: LoRA study output dirs (…/{study}/{base_model}) that hold a
	// base-model pseudo-checkpoint directory. The base images are not a run of
	// their own; they join every run found in the same study output dir.
	baseDirs := make(map[string]struct{})

	// List top-level entries under sample_dir
	topEntries, err := d.fs.ListSubdirectories(d.sampleDir)
	if err != nil {
		d.logger.WithFields(logrus.Fields{
			"path":  d.sampleDir,
			"error": err.Error(),
		}).Error("failed to list sample directory entries")
		return nil, err
	}
	d.logger.WithField("entry_count", len(topEntries)).Debug("listed sample_dir entries")

	for _, entry := range topEntries {
		if isCheckpointDirName(entry) {
			// Legacy: checkpoint dir at root of sample_dir (no study)
			d.addCheckpointDir(runMap, modMap, "", entry)
			// Legacy root: all decomposed fields empty (set on first encounter via addCheckpointDir key)
		} else {
			// Non-safetensors dir: either training_run dir (new layout) or study dir (legacy).
			// Scan one level down to determine which layout it is.
			level1Dir := filepath.Join(d.sampleDir, entry)
			level1Entries, err := d.fs.ListSubdirectories(level1Dir)
			if err != nil {
				d.logger.WithFields(logrus.Fields{
					"dir":   entry,
					"error": err.Error(),
				}).Error("failed to list level-1 directory entries")
				return nil, err
			}

			// Check whether level-1 entries are checkpoint dirs (legacy study layout)
			// or non-checkpoint dirs (new training_run layout with study_name subdirs).
			hasCheckpointSubdir := slices.ContainsFunc(level1Entries, isCheckpointDirName)

			if hasCheckpointSubdir {
				// Legacy study layout: {study_name}/{checkpoint.safetensors}/
				// entry = study_name, l1Entry = checkpoint filename
				for _, cpEntry := range level1Entries {
					if isCheckpointDirName(cpEntry) {
						d.addCheckpointDir(runMap, modMap, entry, cpEntry)
						// Store metadata on first encounter (addCheckpointDir builds the key)
						baseName := stripCheckpointSuffixes(cpEntry)
						runName := entry + "/" + baseName
						if _, ok := metaMap[runName]; !ok {
							metaMap[runName] = runMeta{
								trainingRunDir: "",
								studyLabel:     entry,
								studyOutputDir: entry,
							}
						}
					}
				}
			} else {
				// New layout: {training_run_name}/{study_name}/{checkpoint.safetensors}/
				// LoRA layout: {training_run_name}/{study_name}/{base_model_name}/{checkpoint.safetensors}/
				// entry = training_run_name, l1Entry = study_name
				for _, studyNameEntry := range level1Entries {
					// Each study_name dir should contain checkpoint dirs (non-LoRA)
					// or base_model dirs (LoRA) that in turn contain checkpoint dirs.
					level2Dir := filepath.Join(d.sampleDir, entry, studyNameEntry)
					level2Entries, err := d.fs.ListSubdirectories(level2Dir)
					if err != nil {
						d.logger.WithFields(logrus.Fields{
							"training_run": entry,
							"study_name":   studyNameEntry,
							"error":        err.Error(),
						}).Error("failed to list level-2 directory entries")
						return nil, err
					}

					for _, l2Entry := range level2Entries {
						if isCheckpointDirName(l2Entry) {
							// Non-LoRA: {training_run}/{study}/{checkpoint.safetensors}/
							studyOutputDir := entry + "/" + studyNameEntry
							d.addCheckpointDir(runMap, modMap, studyOutputDir, l2Entry)
							baseName := stripCheckpointSuffixes(l2Entry)
							runName := studyOutputDir + "/" + baseName
							if _, ok := metaMap[runName]; !ok {
								metaMap[runName] = runMeta{
									trainingRunDir: entry,
									studyLabel:     studyNameEntry,
									studyOutputDir: studyOutputDir,
								}
							}
						} else {
							// LoRA: {training_run}/{study}/{base_model_name}/{checkpoint.safetensors}/
							// l2Entry = base_model_name
							level3Dir := filepath.Join(d.sampleDir, entry, studyNameEntry, l2Entry)
							level3Entries, err := d.fs.ListSubdirectories(level3Dir)
							if err != nil {
								d.logger.WithFields(logrus.Fields{
									"training_run":    entry,
									"study_name":      studyNameEntry,
									"base_model_name": l2Entry,
									"error":           err.Error(),
								}).Error("failed to list level-3 directory entries (LoRA base model)")
								return nil, err
							}
							// studyOutputDir for LoRA includes base_model_name
							loraStudyOutputDir := entry + "/" + studyNameEntry + "/" + l2Entry
							for _, cpEntry := range level3Entries {
								if model.IsBaseCheckpoint(cpEntry) {
									baseDirs[loraStudyOutputDir] = struct{}{}
									continue
								}
								if isCheckpointDirName(cpEntry) {
									d.addCheckpointDir(runMap, modMap, loraStudyOutputDir, cpEntry)
									baseName := stripCheckpointSuffixes(cpEntry)
									runName := loraStudyOutputDir + "/" + baseName
									if _, ok := metaMap[runName]; !ok {
										metaMap[runName] = runMeta{
											trainingRunDir: entry,
											studyLabel:     studyNameEntry,
											studyOutputDir: loraStudyOutputDir,
										}
									}
								}
							}
						}
					}
				}
			}
		}
	}

	// S-188: attach the base-model pseudo-checkpoint to each run of its study.
	for name, meta := range metaMap {
		if _, ok := baseDirs[meta.studyOutputDir]; ok {
			runMap[name] = append(runMap[name], model.Checkpoint{
				Filename:     model.BaseCheckpointFilename,
				RelativePath: model.BaseCheckpointFilename,
				StepNumber:   0,
				HasSamples:   true,
			})
		}
	}

	// Build training runs from the map
	runs := make([]model.TrainingRun, 0, len(runMap))
	for name, checkpoints := range runMap {
		// Sort checkpoints by step number (final checkpoint sorted last)
		sort.Slice(checkpoints, func(i, j int) bool {
			// S-188: the base-model pseudo-checkpoint sorts before every real one.
			bi, bj := model.IsBaseCheckpoint(checkpoints[i].Filename), model.IsBaseCheckpoint(checkpoints[j].Filename)
			if bi != bj {
				return bi
			}
			si, sj := checkpoints[i].StepNumber, checkpoints[j].StepNumber
			if si == -1 && sj == -1 {
				return checkpoints[i].Filename < checkpoints[j].Filename
			}
			if si == -1 {
				return false // -1 means final, sorts last
			}
			if sj == -1 {
				return true
			}
			return si < sj
		})

		// Assign max step value to final checkpoint if detectable
		assignFinalCheckpointStep(checkpoints, name)

		meta := metaMap[name]
		runs = append(runs, model.TrainingRun{
			Name:           name,
			Checkpoints:    checkpoints,
			HasSamples:     true, // Always true for viewer-discovered runs
			TrainingRunDir: meta.trainingRunDir,
			StudyLabel:     meta.studyLabel,
			StudyOutputDir: meta.studyOutputDir,
			ModifiedAt:     modMap[name],
		})
	}

	// Sort runs by name for deterministic output
	sort.Slice(runs, func(i, j int) bool {
		return runs[i].Name < runs[j].Name
	})

	d.logger.WithField("run_count", len(runs)).Debug("viewable training runs discovered")
	return runs, nil
}

// addCheckpointDir adds a checkpoint directory to the training run map.
// studyOutputDir is the path prefix between sample_dir and the checkpoint dir.
// For new layout: "{training_run_name}/{study_name}" (e.g., "my-model/my-study")
// For legacy layout: "{study_name}" or "" (root-level checkpoints).
// cpDirName is the checkpoint directory name (e.g., "model-step00001000.safetensors").
func (d *ViewerDiscoveryService) addCheckpointDir(runMap map[string][]model.Checkpoint, modMap map[string]time.Time, studyOutputDir string, cpDirName string) {
	filename := cpDirName // The directory name IS the checkpoint filename
	baseName := stripCheckpointSuffixes(filename)

	// Include study output dir in the run name for scoping.
	// StudyNameForRun(runName) returns studyOutputDir by extracting path.Dir(runName).
	var runName string
	if studyOutputDir != "" {
		runName = studyOutputDir + "/" + baseName
	} else {
		runName = baseName
	}

	stepNum := extractStepNumber(filename)

	checkpoint := model.Checkpoint{
		Filename:           filename,
		RelativePath:       filename, // relative within checkpoint_dir (not applicable here, use filename)
		CheckpointDirIndex: 0,        // Not relevant for viewer discovery
		StepNumber:         stepNum,
		HasSamples:         true, // Always true — discovered from sample dir
	}

	runMap[runName] = append(runMap[runName], checkpoint)

	// S-190: the checkpoint sample directory's mtime advances whenever images are
	// added or removed, so it approximates "newest sample image" with a single stat
	// instead of stat-ing every image. A stat failure leaves the mtime unknown.
	mt, err := d.fs.ModTime(filepath.Join(d.sampleDir, filepath.FromSlash(studyOutputDir), cpDirName))
	if err != nil {
		d.logger.WithFields(logrus.Fields{"run": runName, "error": err.Error()}).Debug("failed to stat checkpoint sample directory")
	} else if mt.After(modMap[runName]) {
		modMap[runName] = mt
	}
}

// isCheckpointDirName returns true if the directory name ends with ".safetensors",
// indicating it's a checkpoint sample directory rather than a study directory.
func isCheckpointDirName(name string) bool {
	return strings.HasSuffix(strings.ToLower(name), ".safetensors")
}

// StudyNameForRun extracts the study output directory prefix from a viewer-discovered
// training run name. This is the portion of the path between sample_dir and the
// checkpoint base name, used to scope validation and scanning to the correct subdirectory.
//
// For new-layout runs like "training_run/study_name/model_base", returns "training_run/study_name".
// For legacy study-scoped runs like "study_name/model_base", returns "study_name".
// For legacy (root-level) runs like "model_base", returns "".
func StudyNameForRun(runName string) string {
	dir := path.Dir(runName)
	if dir == "." {
		return ""
	}
	return dir
}
