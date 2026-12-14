package design

import (
	. "goa.design/goa/v3/dsl"
)

var _ = Service("sample_jobs", func() {
	Description("Sample job orchestration service")

	Method("list", func() {
		Description("List sample jobs (newest first) with limit/offset pagination. " +
			"Jobs are ordered by created_at DESC with id DESC as a stable tiebreak. " +
			"The total count of jobs across all pages is returned in the X-Total-Count " +
			"response header so the UI can lazy-load additional pages. List entries omit " +
			"the per-item Python traceback blobs (retained on the show endpoint).")
		Payload(func() {
			Attribute("limit", Int, "Maximum number of jobs to return in this page", func() {
				Minimum(1)
				Maximum(200)
				Default(50)
				Example(50)
			})
			Attribute("offset", Int, "Number of jobs to skip before this page (0-based)", func() {
				Minimum(0)
				Default(0)
				Example(0)
			})
		})
		Result(SampleJobListResponse)
		Error("internal_error", ErrorResult, "Internal server error")
		HTTP(func() {
			GET("/api/v1/sample-jobs")
			Param("limit")
			Param("offset")
			Response(StatusOK, func() {
				// The response body is the bare jobs array (backward compatible with
				// pre-pagination clients); the total count travels in a header so the
				// body shape does not change.
				Body("jobs")
				Header("total:X-Total-Count")
			})
			Response("internal_error", StatusInternalServerError)
		})
	})

	Method("show", func() {
		Description("Get a sample job by ID with progress metrics")
		Payload(func() {
			Attribute("id", String, "Sample job ID", func() {
				Example("550e8400-e29b-41d4-a716-446655440000")
			})
			Required("id")
		})
		Result(SampleJobDetailResponse)
		Error("not_found", ErrorResult, "Sample job not found")
		Error("internal_error", ErrorResult, "Internal server error")
		HTTP(func() {
			GET("/api/v1/sample-jobs/{id}")
			Response(StatusOK)
			Response("not_found", StatusNotFound)
			Response("internal_error", StatusInternalServerError)
		})
	})

	Method("create", func() {
		Description("Create and start a new sample job")
		Payload(CreateSampleJobPayload)
		Result(SampleJobResponse)
		Error("not_found", ErrorResult, "Training run or study not found")
		Error("invalid_payload", ErrorResult, "Invalid sample job data")
		Error("too_many_items", ErrorResult, "Computed total work items exceeds the configured maximum")
		Error("internal_error", ErrorResult, "Internal server error")
		HTTP(func() {
			POST("/api/v1/sample-jobs")
			Response(StatusCreated)
			Response("not_found", StatusNotFound)
			Response("invalid_payload", StatusBadRequest)
			Response("too_many_items", StatusUnprocessableEntity)
			Response("internal_error", StatusInternalServerError)
		})
	})

	Method("start", func() {
		Description("Start a pending sample job")
		Payload(func() {
			Attribute("id", String, "Sample job ID", func() {
				Example("550e8400-e29b-41d4-a716-446655440000")
			})
			Required("id")
		})
		Result(SampleJobResponse)
		Error("not_found", ErrorResult, "Sample job not found")
		Error("invalid_state", ErrorResult, "Cannot start job in current state")
		Error("service_unavailable", ErrorResult, "ComfyUI service unavailable")
		HTTP(func() {
			POST("/api/v1/sample-jobs/{id}/start")
			Response(StatusOK)
			Response("not_found", StatusNotFound)
			Response("invalid_state", StatusBadRequest)
			Response("service_unavailable", StatusServiceUnavailable)
		})
	})

	Method("stop", func() {
		Description("Stop a running sample job (stops after current item)")
		Payload(func() {
			Attribute("id", String, "Sample job ID", func() {
				Example("550e8400-e29b-41d4-a716-446655440000")
			})
			Required("id")
		})
		Result(SampleJobResponse)
		Error("not_found", ErrorResult, "Sample job not found")
		Error("invalid_state", ErrorResult, "Cannot stop job in current state")
		HTTP(func() {
			POST("/api/v1/sample-jobs/{id}/stop")
			Response(StatusOK)
			Response("not_found", StatusNotFound)
			Response("invalid_state", StatusBadRequest)
		})
	})

	Method("resume", func() {
		Description("Resume a stopped sample job")
		Payload(func() {
			Attribute("id", String, "Sample job ID", func() {
				Example("550e8400-e29b-41d4-a716-446655440000")
			})
			Required("id")
		})
		Result(SampleJobResponse)
		Error("not_found", ErrorResult, "Sample job not found")
		Error("invalid_state", ErrorResult, "Cannot resume job in current state")
		Error("service_unavailable", ErrorResult, "ComfyUI service unavailable")
		HTTP(func() {
			POST("/api/v1/sample-jobs/{id}/resume")
			Response(StatusOK)
			Response("not_found", StatusNotFound)
			Response("invalid_state", StatusBadRequest)
			Response("service_unavailable", StatusServiceUnavailable)
		})
	})

	Method("retry_failed", func() {
		Description("Retry failed items in a completed_with_errors job by re-queuing only the failed and skipped items")
		Payload(func() {
			Attribute("id", String, "Sample job ID", func() {
				Example("550e8400-e29b-41d4-a716-446655440000")
			})
			Required("id")
		})
		Result(SampleJobResponse)
		Error("not_found", ErrorResult, "Sample job not found")
		Error("invalid_state", ErrorResult, "Cannot retry job in current state")
		Error("service_unavailable", ErrorResult, "ComfyUI service unavailable")
		HTTP(func() {
			POST("/api/v1/sample-jobs/{id}/retry-failed")
			Response(StatusOK)
			Response("not_found", StatusNotFound)
			Response("invalid_state", StatusBadRequest)
			Response("service_unavailable", StatusServiceUnavailable)
		})
	})

	Method("delete", func() {
		Description("Delete a sample job and all its items. When delete_data is true, also removes the generated sample files from disk.")
		Payload(func() {
			Attribute("id", String, "Sample job ID", func() {
				Example("550e8400-e29b-41d4-a716-446655440000")
			})
			Attribute("delete_data", Boolean, "When true, also deletes the generated sample files from disk", func() {
				Default(false)
			})
			Required("id")
		})
		Error("not_found", ErrorResult, "Sample job not found")
		Error("internal_error", ErrorResult, "Internal server error")
		HTTP(func() {
			DELETE("/api/v1/sample-jobs/{id}")
			Param("delete_data")
			Response(StatusNoContent)
			Response("not_found", StatusNotFound)
			Response("internal_error", StatusInternalServerError)
		})
	})
})

var SampleJobResponse = Type("SampleJobResponse", func() {
	Description("A sample job")
	Attribute("id", String, "Job ID (UUID)", func() {
		Example("550e8400-e29b-41d4-a716-446655440000")
	})
	Attribute("training_run_name", String, "Training run identifier", func() {
		Example("qwen/psai4rt-v0.3.0-no-reg")
	})
	Attribute("study_id", String, "Study ID (UUID)", func() {
		Example("550e8400-e29b-41d4-a716-446655440000")
	})
	Attribute("study_name", String, "Study display name (denormalized)", func() {
		Example("My Study")
	})
	Attribute("workflow_name", String, "Workflow template filename", func() {
		Example("qwen-image.json")
	})
	Attribute("vae", String, "Selected VAE (ComfyUI path)", func() {
		Example("ae.safetensors")
	})
	Attribute("clip", String, "Selected CLIP (ComfyUI path)", func() {
		Example("clip_l.safetensors")
	})
	Attribute("shift", Float64, "AuraFlow shift value (nullable)")
	Attribute("base_model", String, "Base model path for LoRA jobs (empty for checkpoint jobs)", func() {
		Example("flux1-dev.safetensors")
	})
	Attribute("status", String, "Job status: pending, running, stopped, completed, completed_with_errors, failed", func() {
		Example("running")
		Enum("pending", "running", "stopped", "completed", "completed_with_errors", "failed")
	})
	Attribute("total_items", Int, "Total work items", func() {
		Example(540)
	})
	Attribute("completed_items", Int, "Completed work items", func() {
		Example(120)
	})
	Attribute("failed_items", Int, "Failed work items (computed on-the-fly from item statuses)", func() {
		Example(5)
	})
	Attribute("pending_items", Int, "Pending work items (computed on-the-fly from item statuses)", func() {
		Example(390)
	})
	Attribute("failed_item_details", ArrayOf(FailedItemDetailResponse), "Details of failed checkpoints (populated only when job has failed items)")
	Attribute("checkpoint_filenames", ArrayOf(String), "List of checkpoint filenames selected at job creation (empty means all checkpoints were included)", func() {
		Example([]string{"psai4rt-v0.3.0-no-reg-step00004500.safetensors", "psai4rt-v0.3.0-no-reg-step00004750.safetensors"})
	})
	Attribute("error_message", String, "Error details if failed")
	Attribute("created_at", String, "Creation timestamp (RFC3339)", func() {
		Example("2025-01-01T00:00:00Z")
	})
	Attribute("updated_at", String, "Last update timestamp (RFC3339)", func() {
		Example("2025-01-01T00:00:00Z")
	})
	Required("id", "training_run_name", "study_id", "study_name", "workflow_name", "status", "total_items", "completed_items", "failed_items", "pending_items", "checkpoint_filenames", "created_at", "updated_at")
})

// SampleJobSummaryResponse is the list-view representation of a sample job. It
// mirrors SampleJobResponse but its failed_item_details omit the full Python
// traceback blob (FailedItemSummaryResponse), so paginated list responses do not
// carry unbounded traceback payloads. The full traceback is retained on the show
// endpoint (SampleJobDetailResponse.job uses SampleJobResponse).
var SampleJobSummaryResponse = Type("SampleJobSummaryResponse", func() {
	Description("A sample job summary for list views (omits per-item tracebacks)")
	Reference(SampleJobResponse)
	Attribute("id")
	Attribute("training_run_name")
	Attribute("study_id")
	Attribute("study_name")
	Attribute("workflow_name")
	Attribute("vae")
	Attribute("clip")
	Attribute("shift")
	Attribute("base_model")
	Attribute("status")
	Attribute("total_items")
	Attribute("completed_items")
	Attribute("failed_items")
	Attribute("pending_items")
	Attribute("failed_item_details", ArrayOf(FailedItemSummaryResponse), "Details of failed checkpoints without tracebacks (populated only when job has failed items)")
	Attribute("checkpoint_filenames")
	Attribute("error_message")
	Attribute("created_at")
	Attribute("updated_at")
	Required("id", "training_run_name", "study_id", "study_name", "workflow_name", "status", "total_items", "completed_items", "failed_items", "pending_items", "checkpoint_filenames", "created_at", "updated_at")
})

// SampleJobListResponse is a page of sample jobs. The jobs array is serialized as
// the HTTP response body (see Body("jobs") in the list method) while total is
// returned in the X-Total-Count header for pagination.
var SampleJobListResponse = Type("SampleJobListResponse", func() {
	Description("A page of sample jobs with the total count for lazy pagination")
	Attribute("jobs", ArrayOf(SampleJobSummaryResponse), "The page of sample jobs, newest first (created_at DESC, id DESC)")
	Attribute("total", Int, "Total number of sample jobs across all pages", func() {
		Example(1234)
	})
	Required("jobs", "total")
})

// FailedItemSummaryResponse is the list-view representation of a failed checkpoint.
// It intentionally omits the traceback field carried by FailedItemDetailResponse
// so that list responses do not embed full Python stack traces.
var FailedItemSummaryResponse = Type("FailedItemSummaryResponse", func() {
	Description("Details of a failed checkpoint for list views (omits the full Python traceback)")
	Attribute("checkpoint_filename", String, "Checkpoint filename that failed", func() {
		Example("psai4rt-v0.3.0-no-reg-step00004500.safetensors")
	})
	Attribute("error_message", String, "Error message describing the failure", func() {
		Example("[RuntimeError] VAEDecode: sizes must match")
	})
	Attribute("exception_type", String, "Python exception type from ComfyUI (e.g. RuntimeError)", func() {
		Example("RuntimeError")
	})
	Attribute("node_type", String, "ComfyUI node type that failed (e.g. VAEDecode)", func() {
		Example("VAEDecode")
	})
	Required("checkpoint_filename", "error_message")
})

var FailedItemDetailResponse = Type("FailedItemDetailResponse", func() {
	Description("Details of a failed checkpoint")
	Attribute("checkpoint_filename", String, "Checkpoint filename that failed", func() {
		Example("psai4rt-v0.3.0-no-reg-step00004500.safetensors")
	})
	Attribute("error_message", String, "Error message describing the failure", func() {
		Example("[RuntimeError] VAEDecode: sizes must match")
	})
	Attribute("exception_type", String, "Python exception type from ComfyUI (e.g. RuntimeError)", func() {
		Example("RuntimeError")
	})
	Attribute("node_type", String, "ComfyUI node type that failed (e.g. VAEDecode)", func() {
		Example("VAEDecode")
	})
	Attribute("traceback", String, "Full Python stack trace from ComfyUI execution error", func() {
		Example("Traceback (most recent call last):\n  File ...")
	})
	Required("checkpoint_filename", "error_message")
})

var SampleJobDetailResponse = Type("SampleJobDetailResponse", func() {
	Description("A sample job with progress metrics")
	Attribute("job", SampleJobResponse, "Job metadata")
	Attribute("progress", JobProgressResponse, "Progress metrics")
	Required("job", "progress")
})

var JobProgressResponse = Type("JobProgressResponse", func() {
	Description("Job progress metrics")
	Attribute("checkpoints_completed", Int, "Fully completed checkpoints", func() {
		Example(2)
	})
	Attribute("total_checkpoints", Int, "Total checkpoints in job", func() {
		Example(5)
	})
	Attribute("current_checkpoint", String, "Filename of checkpoint currently being processed", func() {
		Example("psai4rt-v0.3.0-no-reg-step00004500.safetensors")
	})
	Attribute("current_checkpoint_progress", Int, "Completed items in current checkpoint", func() {
		Example(30)
	})
	Attribute("current_checkpoint_total", Int, "Total items in current checkpoint", func() {
		Example(108)
	})
	Attribute("estimated_completion_time", String, "Estimated completion timestamp (RFC3339, nullable)")
	Required("checkpoints_completed", "total_checkpoints")
})

var CreateSampleJobPayload = Type("CreateSampleJobPayload", func() {
	Description("Payload for creating a new sample job. Workflow template, VAE, text encoder, and shift are read from the study definition.")
	Attribute("training_run_name", String, "Training run identifier", func() {
		Example("qwen/psai4rt-v0.3.0-no-reg")
		MinLength(1)
	})
	Attribute("study_id", String, "Study ID (UUID)", func() {
		Example("550e8400-e29b-41d4-a716-446655440000")
	})
	Attribute("checkpoint_filenames", ArrayOf(String), "Optional list of checkpoint filenames to include; when omitted all checkpoints are included", func() {
		Example([]string{"psai4rt-v0.3.0-no-reg-step00004500.safetensors"})
	})
	Attribute("base_model", String, "Base model path for LoRA jobs (optional, only used for LoRA training runs)", func() {
		Example("flux1-dev.safetensors")
	})
	Attribute("clear_existing", Boolean, "When true, delete existing sample directories for selected checkpoints before creating job items", func() {
		Default(false)
	})
	Attribute("missing_only", Boolean, "When true, only generate samples that are missing on disk (skips items whose output file already exists)", func() {
		Default(false)
	})
	Attribute("include_base_images", Boolean, "S-188: LoRA runs only. When true, the job also renders the study's cells once with no LoRA effect on the base model, stored in the base-model folder under the __base__.safetensors pseudo-checkpoint. Ignored for checkpoint runs.", func() {
		Default(false)
	})
	Required("training_run_name", "study_id")
})
