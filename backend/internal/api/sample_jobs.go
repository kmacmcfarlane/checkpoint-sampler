package api

import (
	"context"
	"errors"
	"fmt"
	"time"

	gensamplejobs "github.com/kmacmcfarlane/checkpoint-sampler/backend/internal/api/gen/sample_jobs"
	"github.com/kmacmcfarlane/checkpoint-sampler/backend/internal/model"
	"github.com/kmacmcfarlane/checkpoint-sampler/backend/internal/service"
	"github.com/sirupsen/logrus"
)

// SampleJobsService implements the generated sample_jobs service interface.
type SampleJobsService struct {
	svc       *service.SampleJobService
	discovery *service.DiscoveryService
	enabled   bool
	fsState   *service.FSState
	logger    *logrus.Entry
}

// SetFSState configures the service to serve training run lists from the
// in-memory FSState snapshot instead of re-scanning the filesystem on each request.
func (s *SampleJobsService) SetFSState(state *service.FSState) {
	s.fsState = state
}

// SetLogger overrides the default logger with the application's configured one.
func (s *SampleJobsService) SetLogger(logger *logrus.Logger) {
	s.logger = logrus.NewEntry(logger)
}

// NewSampleJobsService returns a new SampleJobsService.
// If svc is nil (ComfyUI not configured), all methods return empty results or
// a service_unavailable error rather than panicking.
func NewSampleJobsService(svc *service.SampleJobService, discovery *service.DiscoveryService) *SampleJobsService {
	return &SampleJobsService{
		svc:       svc,
		discovery: discovery,
		enabled:   svc != nil,
		logger:    logrus.NewEntry(logrus.StandardLogger()),
	}
}

// itemCounts fetches on-the-fly item status counts for a job.
//
// A failure here is not fatal to the surrounding request — the job state
// transition already succeeded and the counts are a display-only detail — so we
// degrade to zero counts. R-022: the error was previously discarded entirely,
// which made zero counts indistinguishable from a store failure. Log at WARN so
// the degradation is visible without failing the request.
func (s *SampleJobsService) itemCounts(id string) model.ItemStatusCounts {
	counts, err := s.svc.GetItemCounts(id)
	if err != nil {
		s.logger.WithFields(logrus.Fields{
			"sample_job_id": id,
			"error":         err.Error(),
		}).Warn("failed to compute item counts; reporting zero counts")
		return model.ItemStatusCounts{}
	}
	return counts
}

// List returns a page of sample jobs ordered by creation time (newest first,
// created_at DESC with id DESC tiebreak). The total number of jobs across all
// pages is returned in Total (mapped to the X-Total-Count header) so the UI can
// lazily prefetch additional pages. List entries omit per-item tracebacks; the
// full traceback is retained on the show endpoint.
func (s *SampleJobsService) List(ctx context.Context, p *gensamplejobs.ListPayload) (*gensamplejobs.SampleJobListResponse, error) {
	if !s.enabled {
		return &gensamplejobs.SampleJobListResponse{
			Jobs:  []*gensamplejobs.SampleJobSummaryResponse{},
			Total: 0,
		}, nil
	}
	jobs, total, err := s.svc.List(p.Limit, p.Offset)
	if err != nil {
		return nil, gensamplejobs.MakeInternalError(fmt.Errorf("listing sample jobs: %w", err))
	}

	// Fetch per-job progress for all jobs in a single set of aggregate COUNT
	// queries rather than loading every item row of every job (B-149). The list
	// path must never trigger full item-row loading. If the aggregate lookup
	// fails, fall back to empty progress per job so the list still renders.
	progressByJob, err := s.svc.ListProgress()
	if err != nil {
		progressByJob = map[string]model.JobListProgress{}
	}

	summaries := make([]*gensamplejobs.SampleJobSummaryResponse, len(jobs))
	for i, j := range jobs {
		p, ok := progressByJob[j.ID]
		failedDetails := p.FailedItemDetails
		if !ok || failedDetails == nil {
			failedDetails = []model.FailedItemDetail{}
		}
		summaries[i] = sampleJobToSummaryResponse(j, p.ItemCounts, failedDetails)
	}
	return &gensamplejobs.SampleJobListResponse{
		Jobs:  summaries,
		Total: total,
	}, nil
}

// Show returns a sample job by ID with progress metrics.
func (s *SampleJobsService) Show(ctx context.Context, p *gensamplejobs.ShowPayload) (*gensamplejobs.SampleJobDetailResponse, error) {
	if !s.enabled {
		return nil, gensamplejobs.MakeServiceUnavailable(fmt.Errorf("sample jobs not available: ComfyUI is not configured"))
	}
	job, err := s.svc.Get(p.ID)
	if err != nil {
		if isNotFound(err) {
			return nil, gensamplejobs.MakeNotFound(err)
		}
		return nil, gensamplejobs.MakeInternalError(fmt.Errorf("fetching sample job: %w", err))
	}

	progress, err := s.svc.GetProgress(p.ID)
	if err != nil {
		return nil, gensamplejobs.MakeInternalError(fmt.Errorf("computing job progress: %w", err))
	}

	return &gensamplejobs.SampleJobDetailResponse{
		Job:      sampleJobToResponse(job, progress.ItemCounts, progress.FailedItemDetails),
		Progress: jobProgressToResponse(progress),
	}, nil
}

// Create creates a new sample job by expanding preset parameters across training run checkpoints.
func (s *SampleJobsService) Create(ctx context.Context, p *gensamplejobs.CreateSampleJobPayload) (*gensamplejobs.SampleJobResponse, error) {
	if !s.enabled {
		return nil, gensamplejobs.MakeInvalidPayload(fmt.Errorf("sample jobs not available: ComfyUI is not configured"))
	}
	// Discover training runs to get checkpoints (from snapshot when available).
	var runs []model.TrainingRun
	if s.fsState != nil {
		runs = s.fsState.CheckpointRuns()
	} else {
		var discErr error
		runs, discErr = s.discovery.Discover()
		if discErr != nil {
			return nil, gensamplejobs.MakeInternalError(fmt.Errorf("discovering training runs: %w", discErr))
		}
	}

	// Find the training run by name
	var trainingRun *model.TrainingRun
	for i := range runs {
		if runs[i].Name == p.TrainingRunName {
			trainingRun = &runs[i]
			break
		}
	}
	if trainingRun == nil {
		return nil, gensamplejobs.MakeNotFound(fmt.Errorf("training run %s not found", p.TrainingRunName))
	}

	// Create the job — workflow, VAE, text encoder, and shift are read from the study definition.
	var baseModel string
	if p.BaseModel != nil {
		baseModel = *p.BaseModel
	}
	job, err := s.svc.CreateWithBaseImages(
		p.TrainingRunName,
		trainingRun.Checkpoints,
		p.StudyID,
		p.CheckpointFilenames,
		p.ClearExisting,
		p.MissingOnly,
		baseModel,
		trainingRun.Kind,
		p.IncludeBaseImages,
	)
	if err != nil {
		if isNotFound(err) {
			return nil, gensamplejobs.MakeNotFound(err)
		}
		// S-153: surface the stable too_many_items code when the computed total
		// exceeds the configured maximum, preserving the typed error message that
		// carries both the computed total and the limit.
		var tooMany *model.TooManyItemsError
		if errors.As(err, &tooMany) {
			return nil, gensamplejobs.MakeTooManyItems(tooMany)
		}
		return nil, gensamplejobs.MakeInvalidPayload(fmt.Errorf("creating sample job: %w", err))
	}

	// New job: all items are pending, none completed/failed
	counts := model.ItemStatusCounts{Pending: job.TotalItems}
	return sampleJobToResponse(job, counts, []model.FailedItemDetail{}), nil
}

// Start transitions a pending job to running status.
func (s *SampleJobsService) Start(ctx context.Context, p *gensamplejobs.StartPayload) (*gensamplejobs.SampleJobResponse, error) {
	if !s.enabled {
		return nil, gensamplejobs.MakeServiceUnavailable(fmt.Errorf("sample jobs not available: ComfyUI is not configured"))
	}
	job, err := s.svc.Start(p.ID)
	if err != nil {
		if isNotFound(err) {
			return nil, gensamplejobs.MakeNotFound(err)
		}
		if isServiceUnavailable(err) {
			return nil, gensamplejobs.MakeServiceUnavailable(err)
		}
		// Check if error is about invalid state
		return nil, gensamplejobs.MakeInvalidState(err)
	}
	counts := s.itemCounts(p.ID)
	return sampleJobToResponse(job, counts, []model.FailedItemDetail{}), nil
}

// Stop stops a running sample job.
func (s *SampleJobsService) Stop(ctx context.Context, p *gensamplejobs.StopPayload) (*gensamplejobs.SampleJobResponse, error) {
	if !s.enabled {
		return nil, gensamplejobs.MakeInternalError(fmt.Errorf("sample jobs not available: ComfyUI is not configured"))
	}
	job, err := s.svc.Stop(p.ID)
	if err != nil {
		if isNotFound(err) {
			return nil, gensamplejobs.MakeNotFound(err)
		}
		// Check if error is about invalid state
		return nil, gensamplejobs.MakeInvalidState(err)
	}
	counts := s.itemCounts(p.ID)
	return sampleJobToResponse(job, counts, []model.FailedItemDetail{}), nil
}

// Resume resumes a stopped sample job.
func (s *SampleJobsService) Resume(ctx context.Context, p *gensamplejobs.ResumePayload) (*gensamplejobs.SampleJobResponse, error) {
	if !s.enabled {
		return nil, gensamplejobs.MakeServiceUnavailable(fmt.Errorf("sample jobs not available: ComfyUI is not configured"))
	}
	job, err := s.svc.Resume(p.ID)
	if err != nil {
		if isNotFound(err) {
			return nil, gensamplejobs.MakeNotFound(err)
		}
		if isServiceUnavailable(err) {
			return nil, gensamplejobs.MakeServiceUnavailable(err)
		}
		// Check if error is about invalid state
		return nil, gensamplejobs.MakeInvalidState(err)
	}
	counts := s.itemCounts(p.ID)
	return sampleJobToResponse(job, counts, []model.FailedItemDetail{}), nil
}

// RetryFailed re-queues all failed and skipped items in a completed_with_errors job.
func (s *SampleJobsService) RetryFailed(ctx context.Context, p *gensamplejobs.RetryFailedPayload) (*gensamplejobs.SampleJobResponse, error) {
	if !s.enabled {
		return nil, gensamplejobs.MakeServiceUnavailable(fmt.Errorf("sample jobs not available: ComfyUI is not configured"))
	}
	job, err := s.svc.RetryFailed(p.ID)
	if err != nil {
		if isNotFound(err) {
			return nil, gensamplejobs.MakeNotFound(err)
		}
		if isServiceUnavailable(err) {
			return nil, gensamplejobs.MakeServiceUnavailable(err)
		}
		return nil, gensamplejobs.MakeInvalidState(err)
	}
	counts := s.itemCounts(p.ID)
	return sampleJobToResponse(job, counts, []model.FailedItemDetail{}), nil
}

// Delete removes a sample job and all its items.
// When p.DeleteData is true, also removes the generated sample files from disk.
func (s *SampleJobsService) Delete(ctx context.Context, p *gensamplejobs.DeletePayload) error {
	if !s.enabled {
		return gensamplejobs.MakeInternalError(fmt.Errorf("sample jobs not available: ComfyUI is not configured"))
	}
	err := s.svc.Delete(p.ID, p.DeleteData)
	if err != nil {
		if isNotFound(err) {
			return gensamplejobs.MakeNotFound(err)
		}
		return gensamplejobs.MakeInternalError(fmt.Errorf("deleting sample job: %w", err))
	}
	return nil
}

func sampleJobToResponse(j model.SampleJob, counts model.ItemStatusCounts, failedDetails []model.FailedItemDetail) *gensamplejobs.SampleJobResponse {
	checkpointFilenames := j.CheckpointFilenames
	if checkpointFilenames == nil {
		checkpointFilenames = []string{}
	}

	resp := &gensamplejobs.SampleJobResponse{
		ID:                  j.ID,
		TrainingRunName:     j.TrainingRunName,
		StudyID:             j.StudyID,
		StudyName:           j.StudyName,
		WorkflowName:        j.WorkflowName,
		CheckpointFilenames: checkpointFilenames,
		Status:              string(j.Status),
		TotalItems:          j.TotalItems,
		// CompletedItems is derived from the live item counts (same source as
		// FailedItems/PendingItems) rather than the stored j.CompletedItems counter.
		// This guarantees the list and show endpoints report identical progress and
		// that the reported value never diverges from the actual completed-item count.
		CompletedItems: counts.Completed,
		FailedItems:    counts.Failed,
		PendingItems:   counts.Pending,
		CreatedAt:      j.CreatedAt.UTC().Format(time.RFC3339),
		UpdatedAt:      j.UpdatedAt.UTC().Format(time.RFC3339),
	}

	if j.VAE != "" {
		resp.Vae = &j.VAE
	}

	if j.CLIP != "" {
		resp.Clip = &j.CLIP
	}

	if j.Shift != nil {
		resp.Shift = j.Shift
	}

	if j.BaseModel != "" {
		resp.BaseModel = &j.BaseModel
	}

	if j.ErrorMessage != "" {
		resp.ErrorMessage = &j.ErrorMessage
	}

	// Populate failed item details with structured error info
	resp.FailedItemDetails = make([]*gensamplejobs.FailedItemDetailResponse, len(failedDetails))
	for i, d := range failedDetails {
		fd := &gensamplejobs.FailedItemDetailResponse{
			CheckpointFilename: d.CheckpointFilename,
			ErrorMessage:       d.ErrorMessage,
		}
		if d.ExceptionType != "" {
			fd.ExceptionType = &d.ExceptionType
		}
		if d.NodeType != "" {
			fd.NodeType = &d.NodeType
		}
		if d.Traceback != "" {
			fd.Traceback = &d.Traceback
		}
		resp.FailedItemDetails[i] = fd
	}

	return resp
}

// sampleJobToSummaryResponse builds the list-view representation of a job. It
// mirrors sampleJobToResponse but emits SampleJobSummaryResponse, whose failed
// item details omit the per-item Python traceback so paginated list payloads do
// not carry unbounded traceback blobs. The full traceback remains available on
// the show endpoint.
func sampleJobToSummaryResponse(j model.SampleJob, counts model.ItemStatusCounts, failedDetails []model.FailedItemDetail) *gensamplejobs.SampleJobSummaryResponse {
	checkpointFilenames := j.CheckpointFilenames
	if checkpointFilenames == nil {
		checkpointFilenames = []string{}
	}

	resp := &gensamplejobs.SampleJobSummaryResponse{
		ID:                  j.ID,
		TrainingRunName:     j.TrainingRunName,
		StudyID:             j.StudyID,
		StudyName:           j.StudyName,
		WorkflowName:        j.WorkflowName,
		CheckpointFilenames: checkpointFilenames,
		Status:              string(j.Status),
		TotalItems:          j.TotalItems,
		CompletedItems:      counts.Completed,
		FailedItems:         counts.Failed,
		PendingItems:        counts.Pending,
		CreatedAt:           j.CreatedAt.UTC().Format(time.RFC3339),
		UpdatedAt:           j.UpdatedAt.UTC().Format(time.RFC3339),
	}

	if j.VAE != "" {
		resp.Vae = &j.VAE
	}
	if j.CLIP != "" {
		resp.Clip = &j.CLIP
	}
	if j.Shift != nil {
		resp.Shift = j.Shift
	}
	if j.BaseModel != "" {
		resp.BaseModel = &j.BaseModel
	}
	if j.ErrorMessage != "" {
		resp.ErrorMessage = &j.ErrorMessage
	}

	// Populate failed item details WITHOUT the traceback field (stripped from list views).
	resp.FailedItemDetails = make([]*gensamplejobs.FailedItemSummaryResponse, len(failedDetails))
	for i, d := range failedDetails {
		fd := &gensamplejobs.FailedItemSummaryResponse{
			CheckpointFilename: d.CheckpointFilename,
			ErrorMessage:       d.ErrorMessage,
		}
		if d.ExceptionType != "" {
			fd.ExceptionType = &d.ExceptionType
		}
		if d.NodeType != "" {
			fd.NodeType = &d.NodeType
		}
		resp.FailedItemDetails[i] = fd
	}

	return resp
}

func jobProgressToResponse(p model.JobProgress) *gensamplejobs.JobProgressResponse {
	resp := &gensamplejobs.JobProgressResponse{
		CheckpointsCompleted: p.CheckpointsCompleted,
		TotalCheckpoints:     p.TotalCheckpoints,
	}

	if p.CurrentCheckpoint != "" {
		resp.CurrentCheckpoint = &p.CurrentCheckpoint
	}

	if p.CurrentCheckpointTotal > 0 {
		resp.CurrentCheckpointProgress = &p.CurrentCheckpointProgress
		resp.CurrentCheckpointTotal = &p.CurrentCheckpointTotal
	}

	if p.EstimatedCompletionTime != nil {
		t := p.EstimatedCompletionTime.UTC().Format(time.RFC3339)
		resp.EstimatedCompletionTime = &t
	}

	return resp
}

// isServiceUnavailable reports whether err (or any error it wraps) is the
// service-layer ErrServiceUnavailable sentinel (e.g. ComfyUI not connected).
// Classification is by errors.Is, not message text.
func isServiceUnavailable(err error) bool {
	return errors.Is(err, service.ErrServiceUnavailable)
}
