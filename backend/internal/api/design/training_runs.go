package design

import (
	. "goa.design/goa/v3/dsl"
)

var _ = Service("training_runs", func() {
	Description("Training run discovery and scanning service")

	Method("list", func() {
		Description("List auto-discovered training runs")
		Payload(func() {
			Attribute("source", String, "Discovery source: 'samples' discovers from sample output directories (viewer), 'checkpoints' discovers from checkpoint files (job creation)", func() {
				Default("samples")
				Enum("samples", "checkpoints")
			})
			Attribute("refresh", Boolean, "When true, force a fresh filesystem rescan before returning results, bypassing the in-memory FSState cache. Used by the manual refresh button to pick up files added on NFS mounts where fsnotify does not fire (B-142).", func() {
				Default(false)
			})
		})
		Result(ArrayOf(TrainingRunResponse))
		// internal_error: canonical 500 (see errors.go for the shared vocabulary).
		Error("internal_error", ErrorResult, "Internal server error")
		HTTP(func() {
			GET("/api/v1/training-runs")
			Param("source")
			Param("refresh")
			Response(StatusOK)
			Response("internal_error", StatusInternalServerError)
		})
	})

	Method("validate", func() {
		Description("Validate sample set completeness for a training run by comparing PNG file counts per checkpoint. When study_id is provided, uses the study's expected images-per-checkpoint for comparison instead of the max-file-count heuristic.")
		Payload(func() {
			Attribute("id", String, "Stable opaque training run id (URL-safe base64 of the run's relative path; see TrainingRunResponse.id)")
			Attribute("study_id", String, "Optional study ID for study-aware validation (uses study images_per_checkpoint as expected count)")
			Attribute("study_output_dir", String, "Study output directory for legacy validation scoping")
			Required("id")
		})
		Result(ValidationResultResponse)
		Error("not_found", ErrorResult, "Training run or study not found")
		Error("internal_error", ErrorResult, "Internal server error")
		HTTP(func() {
			POST("/api/v1/training-runs/{id}/validate")
			Param("study_id")
			Param("study_output_dir")
			Response(StatusOK)
			Response("not_found", StatusNotFound)
			Response("internal_error", StatusInternalServerError)
		})
	})

	Method("scan", func() {
		Description("Scan a training run's sample directories and return image metadata with discovered dimensions")
		Payload(func() {
			Attribute("id", String, "Stable opaque training run id (URL-safe base64 of the run's relative path; see TrainingRunResponse.id)")
			Attribute("study_name", String, "Study name to scope the scan to a study subdirectory", func() {
				Default("")
			})
			Required("id")
		})
		Result(ScanResultResponse)
		Error("not_found", ErrorResult, "Training run not found")
		Error("internal_error", ErrorResult, "Internal server error")
		HTTP(func() {
			GET("/api/v1/training-runs/{id}/scan")
			Param("study_name")
			Response(StatusOK)
			Response("not_found", StatusNotFound)
			Response("internal_error", StatusInternalServerError)
		})
	})
})

var TrainingRunResponse = Type("TrainingRunResponse", func() {
	Description("An auto-discovered training run")
	Attribute("id", String, "Stable opaque training run id (URL-safe base64 of the run's relative path). Survives rescans/reordering; treat as an opaque string.", func() {
		Example("cXdlbi9wc2FpNHJ0LXYwLjMuMC1uby1yZWc")
	})
	Attribute("name", String, "Training run base name (after stripping checkpoint suffixes)", func() {
		Example("qwen/psai4rt-v0.3.0-no-reg")
	})
	Attribute("checkpoint_count", Int, "Number of checkpoint files in this training run", func() {
		Example(3)
	})
	Attribute("kind", String, "Training run kind: checkpoint or lora", func() {
		Example("checkpoint")
		Enum("checkpoint", "lora")
	})
	Attribute("has_samples", Boolean, "Whether at least one checkpoint has a matching sample directory", func() {
		Example(true)
	})
	Attribute("checkpoints", ArrayOf(CheckpointResponse), "Checkpoints in this training run (sorted by step number)")
	Attribute("training_run_dir", String, "Top-level sample directory name (viewer source only)")
	Attribute("study_label", String, "Study directory name (viewer source only)")
	Attribute("study_output_dir", String, "Full study output directory prefix for scan/validation scoping (viewer source only)")
	Attribute("modified_at", String, "RFC3339 timestamp of the run's most recent activity: newest checkpoint file mtime (source=checkpoints) or newest sample checkpoint-directory mtime (source=samples). Omitted when unknown. Used by clients to sort newest first.", func() {
		Format(FormatDateTime)
		Example("2026-03-01T12:00:00Z")
	})
	Required("id", "name", "kind", "checkpoint_count", "has_samples", "checkpoints")
})

var CheckpointResponse = Type("CheckpointResponse", func() {
	Description("A checkpoint file within a training run")
	Attribute("filename", String, "Checkpoint filename", func() {
		Example("psai4rt-v0.3.0-no-reg-step00004500.safetensors")
	})
	Attribute("step_number", Int, "Extracted step/epoch number (-1 if not parseable)", func() {
		Example(4500)
	})
	Attribute("has_samples", Boolean, "Whether a matching sample directory exists", func() {
		Example(true)
	})
	Required("filename", "step_number", "has_samples")
})

var ScanResultResponse = Type("ScanResultResponse", func() {
	Description("Result of scanning a training run's sample directories")
	Attribute("images", ArrayOf(ImageResponse), "Discovered images with dimension values")
	Attribute("dimensions", ArrayOf(DimensionResponse), "Discovered dimensions with unique values")
	Required("images", "dimensions")
})

var ImageResponse = Type("ImageResponse", func() {
	Description("A discovered image with its dimension values")
	Attribute("relative_path", String, "Image path relative to sample directory", func() {
		Example("psai4rt-v0.3.0-no-reg-step00004500.safetensors/index=0&prompt_name=forest&seed=420&cfg=1&_00001_.png")
	})
	Attribute("dimensions", MapOf(String, String), "Dimension key-value pairs for this image", func() {
		Example(map[string]string{"checkpoint": "4500", "prompt_name": "forest", "seed": "420"})
	})
	Attribute("thumbnail_path", String, "Thumbnail path relative to sample directory (empty if thumbnails disabled or not yet generated)", func() {
		Example("psai4rt-v0.3.0-no-reg-step00004500.safetensors/thumbnails/index=0&prompt_name=forest&seed=420&cfg=1&_00001_.jpg")
	})
	Required("relative_path", "dimensions", "thumbnail_path")
})

var DimensionResponse = Type("DimensionResponse", func() {
	Description("A discovered dimension with its unique values")
	Attribute("name", String, "Dimension name", func() {
		Example("checkpoint")
	})
	Attribute("type", String, "Dimension type (int or string)", func() {
		Example("int")
		Enum("int", "string")
	})
	Attribute("values", ArrayOf(String), "Sorted unique values for this dimension", func() {
		Example([]string{"4500", "4750", "5000"})
	})
	Required("name", "type", "values")
})

var ValidationResultResponse = Type("ValidationResultResponse", func() {
	Description("Result of validating sample set completeness for a training run")
	Attribute("checkpoints", ArrayOf(CheckpointCompletenessResponse), "Per-checkpoint completeness counts")
	Attribute("expected_per_checkpoint", Int, "Study-derived expected images per checkpoint (0 when no study context)", func() {
		Example(54)
	})
	Attribute("total_expected", Int, "Total expected images across all checkpoints", func() {
		Example(270)
	})
	Attribute("total_verified", Int, "Total verified images across all checkpoints", func() {
		Example(216)
	})
	Attribute("total_actual", Int, "Total sample images found on disk across all checkpoints", func() {
		Example(240)
	})
	Attribute("total_missing", Int, "Total missing sample images across all checkpoints (total_expected - total_actual)", func() {
		Example(30)
	})
	Attribute("total_extra", Int, "Total sample images beyond the expected count across all checkpoints", func() {
		Example(0)
	})
	Attribute("total_invalid_params", Int, "Total sample images whose sidecar params do not match the manifest", func() {
		Example(0)
	})
	Required("checkpoints", "expected_per_checkpoint", "total_expected", "total_verified", "total_actual", "total_missing", "total_extra", "total_invalid_params")
})

var CheckpointCompletenessResponse = Type("CheckpointCompletenessResponse", func() {
	Description("Completeness info for a single checkpoint's sample directory")
	Attribute("checkpoint", String, "Checkpoint filename", func() {
		Example("model-step00001000.safetensors")
	})
	Attribute("expected", Int, "Expected number of sample images (max count across all checkpoints)", func() {
		Example(54)
	})
	Attribute("verified", Int, "Number of sample images found on disk", func() {
		Example(54)
	})
	Attribute("missing", Int, "Number of missing sample images (expected - verified)", func() {
		Example(0)
	})
	Attribute("extra", Int, "Number of sample images beyond the expected count (verified - expected when verified > expected)", func() {
		Example(0)
	})
	Attribute("invalid_params", Int, "Number of sample images whose sidecar params do not match the manifest", func() {
		Example(0)
	})
	Required("checkpoint", "expected", "verified", "missing", "extra", "invalid_params")
})
