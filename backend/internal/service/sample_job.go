package service

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"path/filepath"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/kmacmcfarlane/checkpoint-sampler/backend/internal/fileformat"
	"github.com/kmacmcfarlane/checkpoint-sampler/backend/internal/model"
	"github.com/sirupsen/logrus"
)

// SampleJobStore defines the persistence operations the sample job service needs.
type SampleJobStore interface {
	ListSampleJobs() ([]model.SampleJob, error)
	ListSampleJobsDesc() ([]model.SampleJob, error)
	// ListSampleJobsPage returns a single page of jobs ordered created_at DESC,
	// id DESC (stable across pages) for lazy-loaded UI pagination.
	ListSampleJobsPage(limit, offset int) ([]model.SampleJob, error)
	// CountSampleJobs returns the total number of jobs across all pages.
	CountSampleJobs() (int, error)
	GetSampleJob(id string) (model.SampleJob, error)
	HasRunningJob() (bool, error)
	// CreateSampleJobWithItems inserts the job and all of its items atomically in
	// a single transaction. A failure during item insertion leaves no job row and
	// no item rows behind, eliminating orphaned jobs with partial items.
	CreateSampleJobWithItems(j model.SampleJob, items []model.SampleJobItem) error
	UpdateSampleJob(j model.SampleJob) error
	DeleteSampleJob(id string) error
	ListSampleJobItems(jobID string) ([]model.SampleJobItem, error)
	// ListJobsProgress returns per-job item progress (counts + failed details)
	// computed via aggregate queries, keyed by job ID. Used by the list path so
	// that listing N jobs does not load every item row of every job.
	ListJobsProgress() (map[string]model.JobListProgress, error)
	UpdateSampleJobItem(i model.SampleJobItem) error
	GetStudy(id string) (model.Study, error)
}

// JobSampleDataRemover defines the interface for removing generated sample files for a job.
// It removes the per-checkpoint output directory under the job's study directory.
type JobSampleDataRemover interface {
	// RemoveJobSampleDir removes the per-checkpoint output directory for a job.
	// B-164: the deletion root is resolved from the training run name, study, and
	// base model so it matches the actual output layout for checkpoint and LoRA jobs.
	RemoveJobSampleDir(trainingRunName string, studyName string, baseModel string, checkpointFilename string) error
}

// PathMatcher defines the interface for matching checkpoint filenames to ComfyUI model paths.
type PathMatcher interface {
	MatchCheckpointPath(filename string) (string, error)
}

// SampleDirRemover defines the interface for removing sample output directories
// when a job with clear_existing=true first transitions to running.
// Only the per-checkpoint subdirectories for the selected checkpoints are deleted,
// preserving samples for checkpoints that were not included in the job.
type SampleDirRemover interface {
	// RemoveCheckpointOutputDir removes the output directory for a single checkpoint
	// under the study directory: {sampleDir}/{sanitizedRunName}/{studyName}/{checkpointFilename}/
	RemoveCheckpointOutputDir(trainingRunName string, studyName string, checkpointFilename string) error
}

// SampleJobExecutor defines the interface for coordinating job execution.
type SampleJobExecutor interface {
	RequestStop(jobID string) error
	RequestResume(jobID string) error
	IsConnected() bool
}

// OutputFileChecker defines the interface for checking if a sample output file exists on disk.
type OutputFileChecker interface {
	FileExists(path string) bool
}

// WorkflowRoleChecker defines the interface for retrieving a workflow template
// so that its cs_role tags can be inspected during job creation validation.
type WorkflowRoleChecker interface {
	Get(ctx context.Context, name string) (model.WorkflowTemplate, error)
}

// SampleJobService manages sample job creation, state transitions, and progress tracking.
type SampleJobService struct {
	store           SampleJobStore
	pathMatcher     PathMatcher
	loraPathMatcher PathMatcher
	dirRemover      SampleDirRemover
	jobDataRemover  JobSampleDataRemover
	fileChecker     OutputFileChecker
	workflowChecker WorkflowRoleChecker
	sampleDir       string
	executor        SampleJobExecutor
	maxStudyItems   int // maximum total work items allowed per job; 0 means unlimited
	logger          *logrus.Entry
}

// NewSampleJobService creates a SampleJobService backed by the given store.
func NewSampleJobService(store SampleJobStore, pathMatcher PathMatcher, dirRemover SampleDirRemover, sampleDir string, logger *logrus.Logger) *SampleJobService {
	return &SampleJobService{
		store:       store,
		pathMatcher: pathMatcher,
		dirRemover:  dirRemover,
		sampleDir:   sampleDir,
		executor:    nil, // Set later via SetExecutor
		logger:      logger.WithField("component", "sample_job"),
	}
}

// SetLoraPathMatcher sets the LoRA path matcher used for matching LoRA checkpoint
// filenames to ComfyUI LoRA model paths. Required for LoRA job creation.
func (s *SampleJobService) SetLoraPathMatcher(matcher PathMatcher) {
	s.loraPathMatcher = matcher
}

// SetJobDataRemover sets the remover used by Delete(deleteData=true).
// This is optional; if not set, Delete with deleteData=true will skip filesystem cleanup.
func (s *SampleJobService) SetJobDataRemover(remover JobSampleDataRemover) {
	s.jobDataRemover = remover
}

// SetFileChecker sets the output file checker (used for missing-only job creation).
func (s *SampleJobService) SetFileChecker(checker OutputFileChecker) {
	s.fileChecker = checker
}

// SetWorkflowRoleChecker sets the workflow role checker used to validate that
// LoRA workflows contain a lora_loader cs_role. Optional; if not set, the
// lora-capable workflow validation is skipped.
func (s *SampleJobService) SetWorkflowRoleChecker(checker WorkflowRoleChecker) {
	s.workflowChecker = checker
}

// SetExecutor sets the job executor (called after construction to avoid circular dependencies).
func (s *SampleJobService) SetExecutor(executor SampleJobExecutor) {
	s.executor = executor
}

// SetMaxStudyItems sets the maximum total number of work items allowed for a job.
// A value <= 0 disables the limit. When set, Create rejects jobs whose computed
// total (checkpoints × images-per-checkpoint) exceeds the limit with a typed
// *model.TooManyItemsError carrying the computed total and the limit.
func (s *SampleJobService) SetMaxStudyItems(maxStudyItems int) {
	s.maxStudyItems = maxStudyItems
}

// clearCheckpointOutputDirs removes sample output directories for each selected checkpoint.
// Only the per-checkpoint subdirectories included in the job are deleted, preserving
// samples for checkpoints not part of this job.
// This is called once when a job first transitions from pending to running.
func (s *SampleJobService) clearCheckpointOutputDirs(job model.SampleJob) {
	for _, checkpointFilename := range job.CheckpointFilenames {
		if err := s.dirRemover.RemoveCheckpointOutputDir(job.TrainingRunName, job.StudyName, checkpointFilename); err != nil {
			s.logger.WithFields(logrus.Fields{
				"training_run_name":   job.TrainingRunName,
				"study_name":          job.StudyName,
				"checkpoint_filename": checkpointFilename,
				"error":               err.Error(),
			}).Warn("failed to remove checkpoint output directory, continuing")
		} else {
			s.logger.WithFields(logrus.Fields{
				"training_run_name":   job.TrainingRunName,
				"study_name":          job.StudyName,
				"checkpoint_filename": checkpointFilename,
			}).Info("cleared checkpoint output directory")
		}
	}
}

// List returns a page of sample jobs ordered by creation time (newest first,
// created_at DESC with id DESC tiebreak) for UI display, along with the total
// number of jobs across all pages so the caller can lazy-load additional pages.
//
// limit bounds the page size and offset skips that many jobs from the newest.
// Both are expected to be pre-validated/defaulted by the transport layer.
func (s *SampleJobService) List(limit, offset int) ([]model.SampleJob, int, error) {
	s.logger.WithFields(logrus.Fields{
		"limit":  limit,
		"offset": offset,
	}).Trace("entering List")
	defer s.logger.Trace("returning from List")

	jobs, err := s.store.ListSampleJobsPage(limit, offset)
	if err != nil {
		s.logger.WithError(err).Error("failed to list sample jobs page")
		return nil, 0, fmt.Errorf("listing sample jobs: %w", err)
	}
	total, err := s.store.CountSampleJobs()
	if err != nil {
		s.logger.WithError(err).Error("failed to count sample jobs")
		return nil, 0, fmt.Errorf("counting sample jobs: %w", err)
	}
	s.logger.WithFields(logrus.Fields{
		"job_count": len(jobs),
		"total":     total,
	}).Debug("sample jobs page retrieved from store")
	if jobs == nil {
		jobs = []model.SampleJob{}
	}
	return jobs, total, nil
}

// ListProgress returns per-job item progress for every job, keyed by job ID.
// It is computed from aggregate COUNT queries in the store rather than by
// loading every item row, so the list endpoint no longer pays an O(total items)
// cost per poll. The progress fields are derived from the same item statuses as
// GetProgress, guaranteeing the list and show endpoints report identical
// completed/failed/pending counts and failed-item details for the same data.
//
// Jobs that have no items are absent from the returned map; callers must treat a
// missing entry as all-zero counts with an empty (non-nil) failed-item slice.
func (s *SampleJobService) ListProgress() (map[string]model.JobListProgress, error) {
	s.logger.Trace("entering ListProgress")
	defer s.logger.Trace("returning from ListProgress")

	progress, err := s.store.ListJobsProgress()
	if err != nil {
		s.logger.WithError(err).Error("failed to list aggregate job progress")
		return nil, fmt.Errorf("listing job progress: %w", err)
	}
	s.logger.WithField("job_count", len(progress)).Debug("aggregate job progress retrieved from store")
	return progress, nil
}

// Get returns a sample job by ID, or an error if not found.
func (s *SampleJobService) Get(id string) (model.SampleJob, error) {
	s.logger.WithField("sample_job_id", id).Trace("entering Get")
	defer s.logger.Trace("returning from Get")

	job, err := s.store.GetSampleJob(id)
	if err == sql.ErrNoRows {
		s.logger.WithField("sample_job_id", id).Debug("sample job not found")
		return model.SampleJob{}, fmt.Errorf("sample job %s not found: %w", id, ErrNotFound)
	}
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to fetch sample job")
		return model.SampleJob{}, fmt.Errorf("fetching sample job: %w", err)
	}
	s.logger.WithField("sample_job_id", id).Debug("fetched sample job from store")
	return job, nil
}

// Create creates a new sample job by expanding study parameters across training run checkpoints.
// checkpointFilenames is an optional filter: when non-empty, only the listed checkpoints are included.
// clearExisting: when true, the sample directory for each selected checkpoint is removed before creating job items.
// missingOnly: when true, only items whose output file does not already exist on disk are included.
// trainingRunKind indicates whether this is a checkpoint or LoRA training run.
// Workflow template, VAE, text encoder, and shift are read from the study definition.
func (s *SampleJobService) Create(trainingRunName string, checkpoints []model.Checkpoint, studyID string, checkpointFilenames []string, clearExisting bool, missingOnly bool, baseModel string, trainingRunKind model.TrainingRunKind) (model.SampleJob, error) {
	return s.CreateWithBaseImages(trainingRunName, checkpoints, studyID, checkpointFilenames, clearExisting, missingOnly, baseModel, trainingRunKind, false)
}

// CreateWithBaseImages is Create plus S-188's includeBaseImages option: for a
// LoRA run, the job also renders the study's cells once with no LoRA effect on
// the job's base model (see model.BaseCheckpointFilename). It is ignored for
// checkpoint runs, which have no separate base model.
func (s *SampleJobService) CreateWithBaseImages(trainingRunName string, checkpoints []model.Checkpoint, studyID string, checkpointFilenames []string, clearExisting bool, missingOnly bool, baseModel string, trainingRunKind model.TrainingRunKind, includeBaseImages bool) (model.SampleJob, error) {
	s.logger.WithFields(logrus.Fields{
		"training_run_name":     trainingRunName,
		"study_id":              studyID,
		"checkpoint_filter_len": len(checkpointFilenames),
		"clear_existing":        clearExisting,
		"missing_only":          missingOnly,
	}).Trace("entering Create")
	defer s.logger.Trace("returning from Create")

	// Filter checkpoints when a specific list is provided
	if len(checkpointFilenames) > 0 {
		filterSet := make(map[string]struct{}, len(checkpointFilenames))
		for _, fn := range checkpointFilenames {
			filterSet[fn] = struct{}{}
		}
		filtered := checkpoints[:0:0]
		for _, cp := range checkpoints {
			if _, ok := filterSet[cp.Filename]; ok {
				filtered = append(filtered, cp)
			}
		}
		checkpoints = filtered
		s.logger.WithFields(logrus.Fields{
			"training_run_name": trainingRunName,
			"filtered_count":    len(checkpoints),
		}).Debug("filtered checkpoints by filename list")
	}

	// Fetch the study
	study, err := s.store.GetStudy(studyID)
	if err == sql.ErrNoRows {
		s.logger.WithField("study_id", studyID).Debug("study not found")
		return model.SampleJob{}, fmt.Errorf("study %s not found: %w", studyID, ErrNotFound)
	}
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"study_id": studyID,
			"error":    err.Error(),
		}).Error("failed to fetch study")
		return model.SampleJob{}, fmt.Errorf("fetching study: %w", err)
	}
	s.logger.WithField("study_id", studyID).Debug("fetched study from store")

	// B-104: Validate that the study has a workflow template configured.
	// Without a workflow template, the job executor cannot load a ComfyUI workflow,
	// resulting in every item failing with "workflow not found: .json".
	if study.WorkflowTemplate == "" {
		s.logger.WithField("study_id", studyID).Warn("study has no workflow template configured")
		return model.SampleJob{}, fmt.Errorf("study %q has no workflow template configured", study.Name)
	}

	// S-145: Validate LoRA-specific requirements.
	isLoRA := trainingRunKind == model.TrainingRunKindLoRA
	if isLoRA && baseModel == "" {
		s.logger.WithFields(logrus.Fields{
			"training_run_name": trainingRunName,
			"study_id":          studyID,
		}).Warn("LoRA training run requires a base model")
		return model.SampleJob{}, fmt.Errorf("LoRA training runs require a base model selection")
	}

	// S-145: Validate that LoRA workflows contain a lora_loader cs_role.
	if isLoRA && s.workflowChecker != nil {
		wf, err := s.workflowChecker.Get(context.Background(), study.WorkflowTemplate)
		if err != nil {
			s.logger.WithFields(logrus.Fields{
				"training_run_name": trainingRunName,
				"workflow_template": study.WorkflowTemplate,
				"error":             err.Error(),
			}).Warn("failed to load workflow for LoRA validation")
			return model.SampleJob{}, fmt.Errorf("loading workflow for LoRA validation: %w", err)
		}
		if _, hasLoraLoader := wf.Roles[string(model.CSRoleLoraLoader)]; !hasLoraLoader {
			s.logger.WithFields(logrus.Fields{
				"training_run_name": trainingRunName,
				"workflow_template": study.WorkflowTemplate,
			}).Warn("workflow does not contain a lora_loader node")
			return model.SampleJob{}, fmt.Errorf("workflow %q does not contain a lora_loader node; LoRA runs require a lora-capable workflow", study.WorkflowTemplate)
		}
		// S-181: a template with a polish phase needs more steps than it polishes.
		if err := checkPolishSteps(wf, study.Steps); err != nil {
			s.logger.WithFields(logrus.Fields{
				"training_run_name": trainingRunName,
				"workflow_template": study.WorkflowTemplate,
				"error":             err.Error(),
			}).Warn("study steps too few for the workflow's polish phase")
			return model.SampleJob{}, err
		}
	}
	// S-181: checkpoint runs get the same polish-steps check. The workflow was
	// never loaded at creation for them, so a load failure skips the check
	// (items fail at execution, as before) rather than rejecting the job.
	if !isLoRA && s.workflowChecker != nil {
		if wf, err := s.workflowChecker.Get(context.Background(), study.WorkflowTemplate); err == nil {
			if err := checkPolishSteps(wf, study.Steps); err != nil {
				s.logger.WithFields(logrus.Fields{
					"training_run_name": trainingRunName,
					"workflow_template": study.WorkflowTemplate,
					"error":             err.Error(),
				}).Warn("study steps too few for the workflow's polish phase")
				return model.SampleJob{}, err
			}
		} else {
			s.logger.WithFields(logrus.Fields{
				"workflow_template": study.WorkflowTemplate,
				"error":             err.Error(),
			}).Debug("workflow not loadable at creation; polish-steps check skipped")
		}
	}

	// Calculate total items: checkpoints × images per checkpoint
	// LoRA runs include the strength pair dimension in the Cartesian product.
	var imagesPerCheckpoint int
	if isLoRA {
		imagesPerCheckpoint = study.ImagesPerCheckpointLoRA()
	} else {
		imagesPerCheckpoint = study.ImagesPerCheckpoint()
	}
	totalItems := len(checkpoints) * imagesPerCheckpoint
	// S-188: base-model images are only meaningful for LoRA runs and only when
	// the job has checkpoints; one extra set of cells (no strength dimension).
	includeBase := includeBaseImages && isLoRA && len(checkpoints) > 0
	if includeBase {
		totalItems += study.ImagesPerCheckpoint()
	}

	// S-153: Reject jobs whose total work items exceed the configured maximum.
	// This guards against an unbounded Cartesian product (checkpoints ×
	// images-per-checkpoint) creating millions of rows. The check uses the full
	// computed total (before missing-only filtering) so the rejection reflects the
	// study's true size. A typed error carries the computed total and the limit so
	// the API/transport layer can surface a stable too_many_items code.
	if s.maxStudyItems > 0 && totalItems > s.maxStudyItems {
		s.logger.WithFields(logrus.Fields{
			"study_id":        studyID,
			"total_items":     totalItems,
			"max_study_items": s.maxStudyItems,
		}).Warn("rejecting job: total work items exceed configured maximum")
		return model.SampleJob{}, &model.TooManyItemsError{Total: totalItems, Limit: s.maxStudyItems}
	}

	// Capture the checkpoint filenames selected for this job.
	selectedFilenames := make([]string, len(checkpoints))
	for i, cp := range checkpoints {
		selectedFilenames[i] = cp.Filename
	}

	// Create the job — workflow, VAE, text encoder, and shift come from the study definition.
	now := time.Now().UTC()
	jobID := uuid.New().String()
	job := model.SampleJob{
		ID:                  jobID,
		TrainingRunName:     trainingRunName,
		StudyID:             studyID,
		StudyName:           study.Name,
		WorkflowName:        study.WorkflowTemplate,
		VAE:                 study.VAE,
		CLIP:                study.TextEncoder,
		Shift:               study.Shift,
		BaseModel:           baseModel,
		CheckpointFilenames: selectedFilenames,
		ClearExisting:       clearExisting,
		Status:              model.SampleJobStatusPending,
		TotalItems:          totalItems,
		CompletedItems:      0,
		CreatedAt:           now,
		UpdatedAt:           now,
	}

	// Expand items: for each checkpoint, iterate over all parameter combinations.
	// All item assembly (expansion, missing-only filtering, path matching) happens
	// in memory first; the job and its items are then persisted atomically in a
	// single transaction below. This prevents an orphaned job row from being left
	// behind if any individual item insert fails mid-loop (B-147).
	// S-181: apply the study's prompt prefix up front, JSON-aware, so a prompt
	// that cannot take the prefix rejects the job instead of failing every item.
	promptTexts, err := s.resolvePromptTexts(study)
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"study_id":          studyID,
			"workflow_template": study.WorkflowTemplate,
			"error":             err.Error(),
		}).Warn("study prompts cannot take the prompt prefix")
		return model.SampleJob{}, err
	}
	items := s.expandJobItems(jobID, checkpoints, study, isLoRA, promptTexts)
	if includeBase {
		items = append(items, s.expandBaseItems(jobID, study, promptTexts)...)
	}
	s.logger.WithFields(logrus.Fields{
		"sample_job_id": jobID,
		"item_count":    len(items),
	}).Debug("expanded job items")

	// When missingOnly is true, filter out items whose output file already exists on disk
	if missingOnly && s.fileChecker != nil {
		var filtered []model.SampleJobItem
		skipped := 0
		fnDims := filenameDimensionsForStudy(study)
		// B-163: LoRA strength params are keyed on the job being a LoRA job (isLoRA),
		// not on the per-item LoraModelPath — that path is intentionally empty at
		// creation time (S-161) and only resolved lazily at execution. Keying on
		// isLoRA makes the creation-time filename match the executor-written one.
		fnDims.LoRA = isLoRA
		// B-163: resolve expected output paths via the SAME layout the executor
		// writes to (fileformat.StudyOutputDir → {sanitizedRun}/{study}[/{baseModel}]
		// + {checkpoint basename}). The previous {sampleDir}/{study}/{checkpoint}
		// layout never matched on-disk files, so missing-only jobs regenerated
		// everything.
		studyOutputDir := fileformat.StudyOutputDir(trainingRunName, study.Name, baseModel)
		for _, item := range items {
			itemDims := fnDims
			if model.IsBaseCheckpoint(item.CheckpointFilename) {
				// S-188: base images carry no LoRA strength params.
				itemDims.LoRA = false
			}
			outputFilename := GenerateOutputFilenameWithDims(item, itemDims)
			outputPath := filepath.Join(s.sampleDir, studyOutputDir, filepath.Base(item.CheckpointFilename), outputFilename)
			if s.fileChecker.FileExists(outputPath) {
				skipped++
				continue
			}
			filtered = append(filtered, item)
		}
		s.logger.WithFields(logrus.Fields{
			"sample_job_id":    jobID,
			"total_expanded":   len(items),
			"skipped_existing": skipped,
			"remaining":        len(filtered),
		}).Info("filtered items for missing-only job")
		items = filtered
		// Reflect the filtered count on the job before it is persisted.
		totalItems = len(items)
		job.TotalItems = totalItems
	}

	// S-161: Checkpoint/LoRA path matching is intentionally NOT performed here.
	// Items are persisted with empty ComfyUIModelPath/LoraModelPath and resolved
	// lazily at execution time (in the job executor's processItem). This lets a
	// job be queued while ComfyUI is unreachable — creation no longer depends on
	// ComfyUI's live model list, so a temporary outage never rejects a job with a
	// misleading "no checkpoints could be resolved" error. When ComfyUI is up but
	// a checkpoint is genuinely absent, only that item fails at execution time and
	// the job finishes as completed_with_errors.

	// Persist the job and all of its items atomically. If any insert fails, the
	// transaction is rolled back, leaving no job row and no item rows behind.
	if err := s.store.CreateSampleJobWithItems(job, items); err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id":     jobID,
			"training_run_name": trainingRunName,
			"item_count":        len(items),
			"error":             err.Error(),
		}).Error("failed to create sample job with items")
		return model.SampleJob{}, fmt.Errorf("creating sample job with items: %w", err)
	}

	s.logger.WithFields(logrus.Fields{
		"sample_job_id":     jobID,
		"training_run_name": trainingRunName,
		"total_items":       totalItems,
		"item_count":        len(items),
	}).Info("sample job and items created atomically")

	return job, nil
}

// checkPolishSteps rejects study steps that leave a sigma_split template no main
// phase: every steps value must exceed the node's cs_polish_steps (S-181).
func checkPolishSteps(wf model.WorkflowTemplate, steps []int) error {
	for _, nodeID := range wf.Roles[string(model.CSRoleSigmaSplit)] {
		polish, err := PolishSteps(wf.Workflow, nodeID)
		if err != nil {
			return fmt.Errorf("workflow %q: %w", wf.Name, err)
		}
		for _, st := range steps {
			if st <= polish {
				return fmt.Errorf("workflow %q polishes the last %d steps, so every steps value must be greater than %d (got %d)", wf.Name, polish, polish, st)
			}
		}
	}
	return nil
}

// resolvePromptTexts returns each study prompt with the study's prompt prefix
// applied (S-181). Plain-text prompts get the prefix in front, as before; a JSON
// prompt gets it inside the string field named by the workflow template's
// cs_prompt_json_path. The template is only loaded when a JSON prompt meets a
// non-empty prefix.
func (s *SampleJobService) resolvePromptTexts(study model.Study) ([]string, error) {
	needsPath := false
	if study.PromptPrefix != "" {
		for _, prompt := range study.Prompts {
			if model.IsJSONPrompt(prompt.Text) {
				needsPath = true
				break
			}
		}
	}

	jsonPath := ""
	if needsPath && s.workflowChecker != nil {
		wf, err := s.workflowChecker.Get(context.Background(), study.WorkflowTemplate)
		if err != nil {
			return nil, fmt.Errorf("loading workflow for the prompt prefix: %w", err)
		}
		jsonPath = PromptJSONPath(wf)
	}

	texts := make([]string, len(study.Prompts))
	for i, prompt := range study.Prompts {
		text, err := model.JoinPromptPrefixAtPath(study.PromptPrefix, prompt.Text, jsonPath)
		if err != nil {
			return nil, fmt.Errorf("prompt %q: %w", prompt.Name, err)
		}
		texts[i] = text
	}
	return texts, nil
}

// expandJobItems generates all work items for a job by expanding the study parameters across checkpoints.
// For LoRA training runs, lora_strength_pairs are included in the Cartesian product.
// For non-LoRA runs, strength is treated as a single [{1.0, 1.0}] (no expansion).
// promptTexts holds each study prompt's final text, prefix applied, in
// study.Prompts order (see resolvePromptTexts).
func (s *SampleJobService) expandJobItems(jobID string, checkpoints []model.Checkpoint, study model.Study, isLoRA bool, promptTexts []string) []model.SampleJobItem {
	var items []model.SampleJobItem
	now := time.Now().UTC()

	// Determine strength pairs to iterate over.
	// For LoRA runs, use the study's LoRA strength pairs.
	// For non-LoRA runs, use a single default pair (no expansion).
	strengthPairs := []model.LoraStrengthPair{{StrengthModel: 1.0, StrengthClip: 1.0}}
	if isLoRA && len(study.LoraStrengthPairs) > 0 {
		strengthPairs = study.LoraStrengthPairs
	}

	// S-157: build the iteration lists for the four promoted dimensions. Empty
	// lists collapse to a single implicit "no substitution" value so the
	// cross-product is unaffected and no spurious dimension is emitted.
	resolutions := study.Resolutions
	if len(resolutions) == 0 {
		resolutions = []model.ResolutionPair{{Width: study.Width, Height: study.Height}}
	}
	vaes := study.VAEs
	if len(vaes) == 0 {
		vaes = []string{""}
	}
	textEncoders := study.TextEncoders
	if len(textEncoders) == 0 {
		textEncoders = []string{""}
	}
	// A nil entry means "do not substitute a shift for this item".
	shifts := make([]*float64, 0, len(study.Shifts))
	for i := range study.Shifts {
		v := study.Shifts[i]
		shifts = append(shifts, &v)
	}
	if len(shifts) == 0 {
		shifts = []*float64{nil}
	}

	for _, checkpoint := range checkpoints {
		// Iterate over all parameter combinations using sampler/scheduler pairs
		for promptIdx, prompt := range study.Prompts {
			promptText := promptTexts[promptIdx]
			for _, steps := range study.Steps {
				for _, cfg := range study.CFGs {
					for _, pair := range study.SamplerSchedulerPairs {
						for _, seed := range study.Seeds {
							for _, strength := range strengthPairs {
								for _, res := range resolutions {
									for _, vae := range vaes {
										for _, te := range textEncoders {
											for _, shift := range shifts {
												item := model.SampleJobItem{
													ID:                 uuid.New().String(),
													JobID:              jobID,
													CheckpointFilename: checkpoint.Filename,
													ComfyUIModelPath:   "", // Will be filled by path matching
													StrengthModel:      strength.StrengthModel,
													StrengthClip:       strength.StrengthClip,
													PromptName:         prompt.Name,
													PromptText:         promptText,
													NegativePrompt:     study.NegativePrompt,
													Steps:              steps,
													CFG:                cfg,
													SamplerName:        pair.Sampler,
													Scheduler:          pair.Scheduler,
													Seed:               seed,
													Width:              res.Width,
													Height:             res.Height,
													VAE:                vae,
													TextEncoder:        te,
													Shift:              shift,
													Status:             model.SampleJobItemStatusPending,
													CreatedAt:          now,
													UpdatedAt:          now,
												}
												items = append(items, item)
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
	}

	return items
}

// expandBaseItems generates the S-188 base-model items: the study's cells
// (prompt x seed x cfg x steps x sampler/scheduler x resolution x VAE x text
// encoder x shift) once, on the pseudo-checkpoint model.BaseCheckpointFilename,
// with no LoRA strength dimension. The executor renders them with the LoRA
// loader bypassed.
func (s *SampleJobService) expandBaseItems(jobID string, study model.Study, promptTexts []string) []model.SampleJobItem {
	return s.expandJobItems(jobID, []model.Checkpoint{{Filename: model.BaseCheckpointFilename}}, study, false, promptTexts)
}

// Start transitions a pending job to running status.
func (s *SampleJobService) Start(id string) (model.SampleJob, error) {
	s.logger.WithField("sample_job_id", id).Trace("entering Start")
	defer s.logger.Trace("returning from Start")

	// Check if executor is available and connected
	if s.executor == nil || !s.executor.IsConnected() {
		s.logger.Warn("cannot start job: ComfyUI not connected")
		return model.SampleJob{}, fmt.Errorf("ComfyUI not connected: %w", ErrServiceUnavailable)
	}

	// Guard: reject if another job is already running
	hasRunning, err := s.store.HasRunningJob()
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to check for running jobs")
		return model.SampleJob{}, fmt.Errorf("checking for running jobs: %w", err)
	}
	if hasRunning {
		s.logger.WithField("sample_job_id", id).Warn("cannot start job: another job is already running")
		return model.SampleJob{}, fmt.Errorf("another job is already running")
	}

	job, err := s.store.GetSampleJob(id)
	if err == sql.ErrNoRows {
		s.logger.WithField("sample_job_id", id).Debug("sample job not found")
		return model.SampleJob{}, fmt.Errorf("sample job %s not found: %w", id, ErrNotFound)
	}
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to fetch sample job")
		return model.SampleJob{}, fmt.Errorf("fetching sample job: %w", err)
	}
	s.logger.WithField("sample_job_id", id).Debug("fetched sample job from store")

	// Validate state transition
	if job.Status != model.SampleJobStatusPending {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id":  id,
			"current_status": job.Status,
		}).Warn("cannot start job: job is not pending")
		return model.SampleJob{}, fmt.Errorf("cannot start job in status %s", job.Status)
	}

	// B-131: Clear only the selected checkpoint output directories when the job
	// first transitions to running (not at queue time). After clearing, reset
	// the flag so that resuming a stopped/failed job does not re-clear.
	// Only the per-checkpoint subdirectories for job.CheckpointFilenames are
	// deleted; samples for other checkpoints in the study are preserved.
	if job.ClearExisting && s.dirRemover != nil {
		s.clearCheckpointOutputDirs(job)
	}

	// Update status to running; reset ClearExisting so resume never re-clears
	job.Status = model.SampleJobStatusRunning
	job.ClearExisting = false
	job.UpdatedAt = time.Now().UTC()

	if err := s.store.UpdateSampleJob(job); err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to update sample job status")
		return model.SampleJob{}, fmt.Errorf("updating sample job: %w", err)
	}

	// B-165: Request the executor to adopt the job immediately after the status
	// write, mirroring Resume. Without this, a started job sits in "running"
	// status until the next poll tick (or forever, if the API write wins the race).
	if s.executor != nil {
		if err := s.executor.RequestResume(id); err != nil {
			s.logger.WithError(err).Warn("executor resume request failed")
		}
	}

	s.logger.WithField("sample_job_id", id).Info("sample job started")
	return job, nil
}

// Stop transitions a running job to stopped status.
// The executor owns the DB status update to stopped (via RequestStop), so the service
// layer fetches the job for validation only and delegates the actual transition to
// the executor. This eliminates the window where the DB and executor state diverge.
func (s *SampleJobService) Stop(id string) (model.SampleJob, error) {
	s.logger.WithField("sample_job_id", id).Trace("entering Stop")
	defer s.logger.Trace("returning from Stop")

	job, err := s.store.GetSampleJob(id)
	if err == sql.ErrNoRows {
		s.logger.WithField("sample_job_id", id).Debug("sample job not found")
		return model.SampleJob{}, fmt.Errorf("sample job %s not found: %w", id, ErrNotFound)
	}
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to fetch sample job")
		return model.SampleJob{}, fmt.Errorf("fetching sample job: %w", err)
	}
	s.logger.WithField("sample_job_id", id).Debug("fetched sample job from store")

	// Validate state transition
	if job.Status != model.SampleJobStatusRunning {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id":  id,
			"current_status": job.Status,
		}).Warn("cannot stop job: job is not running")
		return model.SampleJob{}, fmt.Errorf("cannot stop job in status %s", job.Status)
	}

	// Delegate to executor: it cancels the in-flight ComfyUI prompt and atomically
	// updates the DB status to stopped before clearing its own active state.
	// If the executor rejects the stop (e.g. the job is not actively tracked by the
	// executor because it hasn't been picked up yet or already finished), fall back
	// to a direct DB update so the user can always stop a running job.
	if s.executor != nil {
		if err := s.executor.RequestStop(id); err != nil {
			s.logger.WithError(err).Warn("executor stop request failed, falling back to direct DB update")
			// Fall through to direct DB update below
			job.Status = model.SampleJobStatusStopped
			job.UpdatedAt = time.Now().UTC()
			if err := s.store.UpdateSampleJob(job); err != nil {
				s.logger.WithFields(logrus.Fields{
					"sample_job_id": id,
					"error":         err.Error(),
				}).Error("failed to update sample job status")
				return model.SampleJob{}, fmt.Errorf("updating sample job: %w", err)
			}
		}
	} else {
		// No executor configured (e.g. tests without executor); update DB directly as fallback.
		job.Status = model.SampleJobStatusStopped
		job.UpdatedAt = time.Now().UTC()
		if err := s.store.UpdateSampleJob(job); err != nil {
			s.logger.WithFields(logrus.Fields{
				"sample_job_id": id,
				"error":         err.Error(),
			}).Error("failed to update sample job status")
			return model.SampleJob{}, fmt.Errorf("updating sample job: %w", err)
		}
	}

	// Re-fetch the job so the caller gets the post-stop state that the executor wrote.
	updatedJob, err := s.store.GetSampleJob(id)
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Warn("failed to re-fetch job after stop, returning pre-stop snapshot")
		// Return a best-effort snapshot with the expected stopped status.
		job.Status = model.SampleJobStatusStopped
		s.logger.WithField("sample_job_id", id).Info("sample job stopped")
		return job, nil
	}

	s.logger.WithField("sample_job_id", id).Info("sample job stopped")
	return updatedJob, nil
}

// RetryFailed re-queues all failed and skipped items in a completed_with_errors job,
// resets the job status to running, and requests the executor to resume processing.
func (s *SampleJobService) RetryFailed(id string) (model.SampleJob, error) {
	s.logger.WithField("sample_job_id", id).Trace("entering RetryFailed")
	defer s.logger.Trace("returning from RetryFailed")

	// Check if executor is available and connected
	if s.executor == nil || !s.executor.IsConnected() {
		s.logger.Warn("cannot retry job: ComfyUI not connected")
		return model.SampleJob{}, fmt.Errorf("ComfyUI not connected: %w", ErrServiceUnavailable)
	}

	// Guard: reject if another job is already running
	hasRunning, err := s.store.HasRunningJob()
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to check for running jobs")
		return model.SampleJob{}, fmt.Errorf("checking for running jobs: %w", err)
	}
	if hasRunning {
		s.logger.WithField("sample_job_id", id).Warn("cannot retry job: another job is already running")
		return model.SampleJob{}, fmt.Errorf("another job is already running")
	}

	job, err := s.store.GetSampleJob(id)
	if err == sql.ErrNoRows {
		s.logger.WithField("sample_job_id", id).Debug("sample job not found")
		return model.SampleJob{}, fmt.Errorf("sample job %s not found: %w", id, ErrNotFound)
	}
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to fetch sample job")
		return model.SampleJob{}, fmt.Errorf("fetching sample job: %w", err)
	}
	s.logger.WithField("sample_job_id", id).Debug("fetched sample job from store")

	// Validate state transition: only completed_with_errors jobs can be retried
	if job.Status != model.SampleJobStatusCompletedWithErrors {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id":  id,
			"current_status": job.Status,
		}).Warn("cannot retry job: job is not completed_with_errors")
		return model.SampleJob{}, fmt.Errorf("cannot retry job in status %s", job.Status)
	}

	// Fetch all items and reset failed/skipped ones to pending
	items, err := s.store.ListSampleJobItems(id)
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to list sample job items")
		return model.SampleJob{}, fmt.Errorf("listing sample job items: %w", err)
	}

	// B-141: Determine if this is a LoRA job (BaseModel is set) to select the correct path matcher.
	isLoRA := job.BaseModel != ""
	matcher := s.pathMatcher
	if isLoRA && s.loraPathMatcher != nil {
		matcher = s.loraPathMatcher
	}

	retriedCount := 0
	rematchedCount := 0
	now := time.Now().UTC()
	for _, item := range items {
		if item.Status == model.SampleJobItemStatusFailed || item.Status == model.SampleJobItemStatusSkipped {
			// B-141: Re-run path matching for items with empty model paths.
			// For LoRA jobs, re-match items with empty LoraModelPath.
			// For checkpoint jobs, re-match items with empty ComfyUIModelPath.
			needsRematch := (isLoRA && item.LoraModelPath == "") || (!isLoRA && item.ComfyUIModelPath == "")
			if needsRematch && matcher != nil {
				comfyuiPath, matchErr := matcher.MatchCheckpointPath(item.CheckpointFilename)
				if matchErr != nil {
					s.logger.WithFields(logrus.Fields{
						"sample_job_id":       id,
						"sample_job_item_id":  item.ID,
						"checkpoint_filename": item.CheckpointFilename,
						"error":               matchErr.Error(),
					}).Warn("re-match failed during retry, item remains skipped")
					// Leave item as skipped with updated error message
					item.ErrorMessage = fmt.Sprintf("retry re-match failed: %v", matchErr)
					item.UpdatedAt = now
					if updateErr := s.store.UpdateSampleJobItem(item); updateErr != nil {
						s.logger.WithFields(logrus.Fields{
							"sample_job_id":      id,
							"sample_job_item_id": item.ID,
							"error":              updateErr.Error(),
						}).Error("failed to update item after re-match failure")
						return model.SampleJob{}, fmt.Errorf("updating item %s after re-match failure: %w", item.ID, updateErr)
					}
					continue
				}
				if isLoRA {
					item.LoraModelPath = comfyuiPath
				} else {
					item.ComfyUIModelPath = comfyuiPath
				}
				rematchedCount++
				s.logger.WithFields(logrus.Fields{
					"sample_job_item_id":  item.ID,
					"checkpoint_filename": item.CheckpointFilename,
					"comfyui_path":        comfyuiPath,
					"is_lora":             isLoRA,
				}).Debug("re-matched checkpoint to ComfyUI path during retry")
			}

			item.Status = model.SampleJobItemStatusPending
			item.ErrorMessage = ""
			item.ExceptionType = ""
			item.NodeType = ""
			item.Traceback = ""
			item.ComfyUIPromptID = ""
			item.UpdatedAt = now
			if updateErr := s.store.UpdateSampleJobItem(item); updateErr != nil {
				s.logger.WithFields(logrus.Fields{
					"sample_job_id":      id,
					"sample_job_item_id": item.ID,
					"error":              updateErr.Error(),
				}).Error("failed to reset item status to pending")
				return model.SampleJob{}, fmt.Errorf("resetting item %s: %w", item.ID, updateErr)
			}
			retriedCount++
		}
	}

	// B-141: After re-matching, check if any items are now viable (have a resolved path).
	// Re-read items from store to get the updated state after re-matching.
	updatedItems, err := s.store.ListSampleJobItems(id)
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to re-list items after retry reset")
		return model.SampleJob{}, fmt.Errorf("re-listing items after retry: %w", err)
	}
	viableCount := 0
	for _, item := range updatedItems {
		if item.Status == model.SampleJobItemStatusPending {
			viableCount++
		}
	}
	if viableCount == 0 {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id":   id,
			"rematched_count": rematchedCount,
		}).Error("retry produced zero viable items after re-matching")
		return model.SampleJob{}, fmt.Errorf("retry failed: all items still have unresolvable model paths")
	}

	s.logger.WithFields(logrus.Fields{
		"sample_job_id":   id,
		"retried_count":   retriedCount,
		"rematched_count": rematchedCount,
	}).Info("reset failed/skipped items to pending")

	// Update job status to running
	job.Status = model.SampleJobStatusRunning
	job.UpdatedAt = now

	if err := s.store.UpdateSampleJob(job); err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to update sample job status")
		return model.SampleJob{}, fmt.Errorf("updating sample job: %w", err)
	}

	// Request the executor to resume
	if s.executor != nil {
		if err := s.executor.RequestResume(id); err != nil {
			s.logger.WithError(err).Warn("executor resume request failed")
		}
	}

	s.logger.WithField("sample_job_id", id).Info("sample job retry started")
	return job, nil
}

// Resume transitions a stopped job back to running status.
func (s *SampleJobService) Resume(id string) (model.SampleJob, error) {
	s.logger.WithField("sample_job_id", id).Trace("entering Resume")
	defer s.logger.Trace("returning from Resume")

	// Check if executor is available and connected
	if s.executor == nil || !s.executor.IsConnected() {
		s.logger.Warn("cannot resume job: ComfyUI not connected")
		return model.SampleJob{}, fmt.Errorf("ComfyUI not connected: %w", ErrServiceUnavailable)
	}

	job, err := s.store.GetSampleJob(id)
	if err == sql.ErrNoRows {
		s.logger.WithField("sample_job_id", id).Debug("sample job not found")
		return model.SampleJob{}, fmt.Errorf("sample job %s not found: %w", id, ErrNotFound)
	}
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to fetch sample job")
		return model.SampleJob{}, fmt.Errorf("fetching sample job: %w", err)
	}
	s.logger.WithField("sample_job_id", id).Debug("fetched sample job from store")

	// Validate state transition
	if job.Status != model.SampleJobStatusStopped {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id":  id,
			"current_status": job.Status,
		}).Warn("cannot resume job: job is not stopped")
		return model.SampleJob{}, fmt.Errorf("cannot resume job in status %s", job.Status)
	}

	// Update status to running
	job.Status = model.SampleJobStatusRunning
	job.UpdatedAt = time.Now().UTC()

	if err := s.store.UpdateSampleJob(job); err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to update sample job status")
		return model.SampleJob{}, fmt.Errorf("updating sample job: %w", err)
	}

	// Request the executor to resume
	if s.executor != nil {
		if err := s.executor.RequestResume(id); err != nil {
			s.logger.WithError(err).Warn("executor resume request failed")
		}
	}

	s.logger.WithField("sample_job_id", id).Info("sample job resumed")
	return job, nil
}

// Delete removes a sample job and all its items. When deleteData is true, also
// removes the generated sample files for each checkpoint covered by the job
// (if a JobSampleDataRemover has been configured).
func (s *SampleJobService) Delete(id string, deleteData bool) error {
	s.logger.WithFields(logrus.Fields{
		"sample_job_id": id,
		"delete_data":   deleteData,
	}).Trace("entering Delete")
	defer s.logger.Trace("returning from Delete")

	// Fetch the job first so we know its study name and can list its items for
	// filesystem cleanup before removing the database record.
	job, err := s.store.GetSampleJob(id)
	if err == sql.ErrNoRows {
		s.logger.WithField("sample_job_id", id).Debug("sample job not found for deletion")
		return fmt.Errorf("sample job %s not found: %w", id, ErrNotFound)
	}
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to fetch sample job for deletion")
		return fmt.Errorf("fetching sample job: %w", err)
	}

	// Remove generated sample files before deleting the database record so
	// a filesystem error does not leave a dangling database entry.
	if deleteData && s.jobDataRemover != nil {
		// Collect unique checkpoint filenames from job items
		items, err := s.store.ListSampleJobItems(id)
		if err != nil {
			s.logger.WithFields(logrus.Fields{
				"sample_job_id": id,
				"error":         err.Error(),
			}).Error("failed to list job items for data deletion")
			return fmt.Errorf("listing job items: %w", err)
		}

		seen := make(map[string]struct{})
		for _, item := range items {
			if _, ok := seen[item.CheckpointFilename]; ok {
				continue
			}
			seen[item.CheckpointFilename] = struct{}{}

			if removeErr := s.jobDataRemover.RemoveJobSampleDir(job.TrainingRunName, job.StudyName, job.BaseModel, item.CheckpointFilename); removeErr != nil {
				s.logger.WithFields(logrus.Fields{
					"sample_job_id":       id,
					"training_run_name":   job.TrainingRunName,
					"study_name":          job.StudyName,
					"base_model":          job.BaseModel,
					"checkpoint_filename": item.CheckpointFilename,
					"error":               removeErr.Error(),
				}).Error("failed to remove job sample directory")
				return fmt.Errorf("removing job sample directory: %w", removeErr)
			}
			s.logger.WithFields(logrus.Fields{
				"sample_job_id":       id,
				"study_name":          job.StudyName,
				"checkpoint_filename": item.CheckpointFilename,
			}).Info("job sample directory removed")
		}
	}

	if err := s.store.DeleteSampleJob(id); err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to delete sample job")
		return fmt.Errorf("deleting sample job: %w", err)
	}
	s.logger.WithField("sample_job_id", id).Info("sample job deleted")
	return nil
}

// GetItemCounts computes item status counts for a job on-the-fly.
func (s *SampleJobService) GetItemCounts(id string) (model.ItemStatusCounts, error) {
	s.logger.WithField("sample_job_id", id).Trace("entering GetItemCounts")
	defer s.logger.Trace("returning from GetItemCounts")

	items, err := s.store.ListSampleJobItems(id)
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to list sample job items")
		return model.ItemStatusCounts{}, fmt.Errorf("listing sample job items: %w", err)
	}

	counts := model.AggregateItemProgress(items).Progress.ItemCounts

	s.logger.WithFields(logrus.Fields{
		"sample_job_id": id,
		"completed":     counts.Completed,
		"failed":        counts.Failed,
		"pending":       counts.Pending,
	}).Debug("computed item status counts")

	return counts, nil
}

// GetProgress computes the current progress metrics for a job.
func (s *SampleJobService) GetProgress(id string) (model.JobProgress, error) {
	s.logger.WithField("sample_job_id", id).Trace("entering GetProgress")
	defer s.logger.Trace("returning from GetProgress")

	_, err := s.store.GetSampleJob(id)
	if err == sql.ErrNoRows {
		s.logger.WithField("sample_job_id", id).Debug("sample job not found")
		return model.JobProgress{}, fmt.Errorf("sample job %s not found: %w", id, ErrNotFound)
	}
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to fetch sample job")
		return model.JobProgress{}, fmt.Errorf("fetching sample job: %w", err)
	}
	s.logger.WithField("sample_job_id", id).Debug("fetched sample job from store")

	items, err := s.store.ListSampleJobItems(id)
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Error("failed to list sample job items")
		return model.JobProgress{}, fmt.Errorf("listing sample job items: %w", err)
	}
	s.logger.WithFields(logrus.Fields{
		"sample_job_id": id,
		"item_count":    len(items),
	}).Debug("fetched sample job items from store")

	// Aggregate via the shared helper so this path, the executor's progress
	// broadcast, and the store's list path can never drift apart.
	progress := model.AggregateItemProgress(items).Progress

	// Estimated completion time: not implemented in this story
	progress.EstimatedCompletionTime = nil

	s.logger.WithFields(logrus.Fields{
		"sample_job_id":         id,
		"checkpoints_completed": progress.CheckpointsCompleted,
		"total_checkpoints":     progress.TotalCheckpoints,
		"completed_items":       progress.ItemCounts.Completed,
		"failed_items":          progress.ItemCounts.Failed,
		"pending_items":         progress.ItemCounts.Pending,
	}).Debug("computed job progress")

	return progress, nil
}

// GenerateOutputFilename generates the query-encoded output filename for a sample job item.
// This is the canonical filename format used both during job execution and for
// missing-sample detection. The format matches what the job executor writes to disk.
// For LoRA runs, strength_model and strength_clip are also included.
func GenerateOutputFilename(item model.SampleJobItem) string {
	return GenerateOutputFilenameWithDims(item, FilenameDimensions{})
}

// FilenameDimensions selects which S-157 multi-value dimensions are encoded into
// an output filename. A dimension is only encoded when the study actually sweeps
// more than one value for it, so single-value studies keep identical filenames
// (and single-value dimensions never surface as spurious grid axes).
type FilenameDimensions struct {
	Resolution  bool
	VAE         bool
	TextEncoder bool
	Shift       bool
	// LoRA indicates the job is a LoRA job, so strength_model/strength_clip must
	// be encoded into the filename. B-163: this is keyed on the job (job.BaseModel
	// / isLoRA) rather than the per-item LoraModelPath, which is empty at creation
	// time (S-161) and only resolved lazily at execution — keying on it there made
	// the creation-time missing-only filename diverge from the executor-written one.
	LoRA bool
}

// GenerateOutputFilenameWithDims builds the query-encoded output filename,
// additionally encoding the swept S-157 dimensions selected by dims. The
// scanner parses these query params back into assignable grid dimensions.
func GenerateOutputFilenameWithDims(item model.SampleJobItem, dims FilenameDimensions) string {
	params := url.Values{}
	params.Set("prompt", item.PromptName)
	params.Set("steps", fmt.Sprintf("%d", item.Steps))
	params.Set("cfg", fmt.Sprintf("%.1f", item.CFG))
	params.Set("sampler", item.SamplerName)
	params.Set("scheduler", item.Scheduler)
	params.Set("seed", fmt.Sprintf("%d", item.Seed))
	// Include LoRA strength values for LoRA jobs. B-163: keyed on dims.LoRA (derived
	// from job.BaseModel / isLoRA) rather than item.LoraModelPath, which is empty at
	// creation time (S-161) — keying on it made the creation-time missing-only
	// filename omit strength params while the executor wrote them, so no on-disk
	// file ever matched and missing-only LoRA jobs regenerated everything.
	if dims.LoRA {
		params.Set("strength_model", fmt.Sprintf("%.2f", item.StrengthModel))
		params.Set("strength_clip", fmt.Sprintf("%.2f", item.StrengthClip))
	}
	// S-157: encode the swept dimensions so the scanner surfaces them as grid axes.
	if dims.Resolution && item.Width > 0 && item.Height > 0 {
		params.Set("resolution", fmt.Sprintf("%dx%d", item.Width, item.Height))
	}
	if dims.VAE && item.VAE != "" {
		params.Set("vae", filepath.Base(item.VAE))
	}
	if dims.TextEncoder && item.TextEncoder != "" {
		params.Set("text_encoder", filepath.Base(item.TextEncoder))
	}
	if dims.Shift && item.Shift != nil {
		params.Set("shift", strconv.FormatFloat(*item.Shift, 'g', -1, 64))
	}
	return fmt.Sprintf("%s.png", params.Encode())
}

// filenameDimensionsForStudy returns which promoted dimensions a study sweeps
// (more than one value), controlling filename encoding.
func filenameDimensionsForStudy(study model.Study) FilenameDimensions {
	return FilenameDimensions{
		Resolution:  len(study.Resolutions) > 1,
		VAE:         len(study.VAEs) > 1,
		TextEncoder: len(study.TextEncoders) > 1,
		Shift:       len(study.Shifts) > 1,
	}
}
