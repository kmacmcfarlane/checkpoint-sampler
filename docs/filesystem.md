# Filesystem Structure

This document describes the directory layout and naming conventions that Checkpoint Sampler expects.

## Overview

The tool reads from two distinct directory trees:

1. **Checkpoint directories** (`checkpoint_dirs`): Where `.safetensors` checkpoint files live. Scanned recursively to discover training runs.
2. **Sample directory** (`sample_dir`): Where ComfyUI outputs sample images. Each subdirectory is named after a checkpoint filename and contains the generated images.

## Checkpoint directories

Each entry in `checkpoint_dirs` is recursively scanned for `.safetensors` files. The relative path within the checkpoint dir (including subdirectories) is preserved for grouping.

```
checkpoint_dirs[0]: ~/ai/models-training/stable-diffusion/checkpoints/
├── qwen/
│   ├── psai4rt-v0.3.0-no-reg.safetensors                     ← final checkpoint
│   ├── psai4rt-v0.3.0-no-reg-step00004500.safetensors         ← intermediate
│   ├── psai4rt-v0.3.0-no-reg-step00004750.safetensors         ← intermediate
│   ├── psai4rt-v0.3.0-no-reg-step00005000.safetensors         ← intermediate
│   └── other-experiment.safetensors
└── flux/
    ├── my-flux-lora.safetensors
    └── my-flux-lora-step00001000.safetensors
```

### Suffix stripping rules

Checkpoint files are grouped into training runs by stripping suffixes from the filename. The rules are applied in order:

1. **Remove `.safetensors` extension** — always present
2. **Remove step suffix**: `-step<NNNNN>` (e.g., `-step00004500`) — variable-length digits
3. **Remove epoch suffix**: `-<NNNNNN>` (e.g., `-000104`) — exactly 6 digits preceded by a hyphen

After stripping, the remaining base name (including the relative directory path) identifies the training run.

**Examples:**

| Filename | After stripping | Training run |
|----------|----------------|--------------|
| `qwen/psai4rt-v0.3.0-no-reg.safetensors` | `qwen/psai4rt-v0.3.0-no-reg` | `qwen/psai4rt-v0.3.0-no-reg` |
| `qwen/psai4rt-v0.3.0-no-reg-step00004500.safetensors` | `qwen/psai4rt-v0.3.0-no-reg` | `qwen/psai4rt-v0.3.0-no-reg` |
| `qwen/psai4rt-v0.3.0-no-reg-000104.safetensors` | `qwen/psai4rt-v0.3.0-no-reg` | `qwen/psai4rt-v0.3.0-no-reg` |
| `flux/my-flux-lora-step00001000.safetensors` | `flux/my-flux-lora` | `flux/my-flux-lora` |

### Checkpoint dimension extraction

The stripped suffix provides the `checkpoint` dimension value for each file:

- `-step00004500` → checkpoint value `4500` (numeric)
- `-000104` → checkpoint value `104` (numeric)
- No suffix (final checkpoint) → assigned `max_train_steps` from the training run name if detectable, otherwise sorted last

Checkpoint values are sorted numerically.

## Sample directory

The `sample_dir` contains subdirectories organized by training run and study. Each checkpoint's sample images are stored in a directory named after the checkpoint filename (exact match, including `.safetensors` extension).

### Per-training-run layout (current)

New jobs output into a hierarchy scoped by training run and study. This scopes samples to the exact training run and study combination, preventing cross-contamination when the same study name is used across multiple training runs.

**Checkpoint jobs** (per-checkpoint UNET, no base model) use a 3-level hierarchy:

```
{sample_dir}/{sanitized_training_run_name}/{study_name}/{checkpoint.safetensors}/
```

**LoRA jobs** (a shared base model with per-checkpoint LoRA weights) insert an additional base-model directory level. `base_model_name` is the filename of the selected base model with its extension stripped:

```
{sample_dir}/{sanitized_training_run_name}/{study_name}/{base_model_name}/{lora_checkpoint.safetensors}/
```

**Base-model images (S-188).** A LoRA job created with `include_base_images=true` also renders the study's cells with no LoRA effect on the job's base model. They are stored once, in a pseudo-checkpoint directory inside the base-model directory, next to the real LoRA checkpoint directories:

```
{sample_dir}/{sanitized_training_run_name}/{study_name}/{base_model_name}/__base__.safetensors/
```

The directory holds the same files as a checkpoint directory (query-encoded PNGs, `.json` sidecars, `thumbnails/`), but the filenames carry **no** `strength_model`/`strength_clip` params: one image per prompt x seed x cfg x steps x sampler/scheduler x resolution x VAE x text encoder x shift cell, not one per checkpoint or LoRA strength. The name ends in `.safetensors` so existing discovery treats it as a checkpoint directory; viewer discovery attaches it to every run found in the same base-model directory instead of listing it as a run of its own, and the scanner reports its images as checkpoint value `base` (ordered before the numeric steps), repeating each across the strength tuples of the real checkpoints. Studies without this directory behave exactly as before.

The directory level uses the study's **display name** (`study.Name`), not the study's database UUID. Like training run names, study names are not slash-sanitized here — they are expected to be a single path segment.

A manifest file is written to capture the full job configuration. It lands in
the same directory that contains the checkpoint image subdirectories: the
study directory for checkpoint jobs, or the base-model directory for LoRA jobs
(B-162 — the manifest was previously always written at the study level, which
put it above the base-model directory it actually described):

```
{sample_dir}/{sanitized_training_run_name}/{study_name}/manifest.json                    ← checkpoint jobs
{sample_dir}/{sanitized_training_run_name}/{study_name}/{base_model_name}/manifest.json  ← LoRA jobs
```

#### Per-image companion files

Inside each `{checkpoint.safetensors}/` directory, alongside every generated PNG:

- A JSON **sidecar** with the same base name and a `.json` extension (e.g. `…_00001_.json`) records the generation metadata (prompt, seed, cfg, steps, sampler, scheduler, dimensions, negative prompt, VAE, CLIP, shift, workflow name, job ID, timestamp, commit SHA).
- A `thumbnails/` subdirectory holds a downsized JPEG for each image, named after the source image with a `.jpg` extension (e.g. `…_00001_.jpg`). Thumbnails are only written when thumbnail generation is enabled.

#### Training run name sanitization

Training run names can contain directory-separator characters (e.g. `qwen/Qwen2-VL`) because they are derived from the relative path of checkpoint files within a checkpoint directory. When used as a filesystem directory name, all forward slashes (`/`) and backward slashes (`\`) are replaced with underscores (`_`) to ensure the name forms exactly **one** directory level.

This sanitization is **filesystem-only**: the DB and API continue to store and return training run names with their original slashes intact.

| Training run name (DB/API) | Filesystem directory name |
|---------------------------|--------------------------|
| `qwen/psai4rt-v0.3.0-no-reg` | `qwen_psai4rt-v0.3.0-no-reg` |
| `qwen/Qwen2-VL` | `qwen_Qwen2-VL` |
| `flux/my-flux-lora` | `flux_my-flux-lora` |
| `simple-model` | `simple-model` (unchanged) |

**Checkpoint job** (no base model):

```
sample_dir: ~/ai/outputs/stable-diffusion/comfyui/
└── qwen_psai4rt-v0.3.0-no-reg/          ← sanitized from "qwen/psai4rt-v0.3.0-no-reg"
    └── My Study/                         ← study display name
        ├── manifest.json                 ← job manifest (study level)
        ├── psai4rt-v0.3.0-no-reg.safetensors/
        │   ├── prompt_name=forest_portals&seed=420&cfg=1&_00001_.png
        │   ├── prompt_name=forest_portals&seed=420&cfg=1&_00001_.json   ← sidecar metadata
        │   └── thumbnails/
        │       └── prompt_name=forest_portals&seed=420&cfg=1&_00001_.jpg
        └── psai4rt-v0.3.0-no-reg-step00004500.safetensors/
            └── ...
```

**LoRA job** (shared base model + per-checkpoint LoRA), with the extra `base_model_name` level (and the optional `__base__.safetensors/` base-model images directory, S-188):

```
sample_dir: ~/ai/outputs/stable-diffusion/comfyui/
└── flux_my-flux-lora/                    ← sanitized from "flux/my-flux-lora"
    └── My Study/
        └── flux1-dev/                     ← base_model_name (extension stripped)
            ├── manifest.json              ← job manifest (inside the base-model dir, per B-162)
            ├── __base__.safetensors/      ← base-model images (no LoRA), only with include_base_images
            │   └── prompt_name=forest_portals&seed=420&cfg=1&_00001_.png
            └── my-flux-lora-step00001000.safetensors/
                ├── prompt_name=forest_portals&seed=420&cfg=1&_00001_.png
                ├── prompt_name=forest_portals&seed=420&cfg=1&_00001_.json
                └── thumbnails/
                    └── prompt_name=forest_portals&seed=420&cfg=1&_00001_.jpg
```

### Demo dataset layout

The bundled demo dataset uses the per-training-run layout (study name `demo-study`, no base-model level since it is a checkpoint dataset):

```
sample_dir: ~/ai/outputs/stable-diffusion/comfyui/
└── demo-model/
    └── demo-study/
        ├── demo-model-step00001000.safetensors/
        │   ├── prompt_name=landscape&seed=42&cfg=1&_00001_.png
        │   └── ...
        ├── demo-model-step00002000.safetensors/
        │   └── ...
        └── demo-model-step00003000.safetensors/
            └── ...
```

### Legacy layouts

Older sample directories may use these layouts which are still supported for viewing (read-only):

```
sample_dir: ~/ai/outputs/stable-diffusion/comfyui/
├── psai4rt-v0.3.0-no-reg.safetensors/           ← legacy: no study, root-level
│   ├── prompt_name=forest_portals&seed=420&cfg=1&_00001_.png
│   └── ...
├── My Study/                                      ← legacy: study-scoped without training run
│   └── psai4rt-v0.3.0-no-reg.safetensors/
│       └── ...
└── my-flux-lora.safetensors/                      ← legacy: no study, root-level
    └── ...
```

### Checkpoint-to-sample mapping (legacy layout)

This describes the root-level legacy layout above, where checkpoint-to-sample
mapping uses **exact filename matching** directly under `sample_dir` (no
training-run/study scoping):

- Checkpoint file: `qwen/psai4rt-v0.3.0-no-reg-step00004500.safetensors`
- Expected sample directory: `<sample_dir>/psai4rt-v0.3.0-no-reg-step00004500.safetensors/`

Note: Only the checkpoint filename (not the relative path within checkpoint_dirs) is used for matching against sample_dir. The sample directory name includes the `.safetensors` extension. Current-layout (per-training-run) samples are matched by scanning the `{sample_dir}/{sanitized_training_run_name}/{study_name}/` hierarchy described above, not by this root-level rule.

### Image filename encoding

Image filenames use query-string encoding to embed dimension values:

```
index=0&prompt_name=forest_portals&seed=420&cfg=1&_00001_.png
```

Parsed dimensions from this filename:
- `index` = `0`
- `prompt_name` = `forest_portals`
- `seed` = `420`
- `cfg` = `1`

### Batch counter

The `_NNNNN_` suffix (e.g., `_00001_`) is a ComfyUI batch counter. It is **not** treated as a dimension. When multiple batch files exist for the same parameter combination, the highest-numbered file is used (latest batch wins).

## Configuration example

```yaml
checkpoint_dirs:
  - /path/to/models-training/stable-diffusion/checkpoints

sample_dir: /path/to/outputs/stable-diffusion/comfyui

port: 8080
db_path: ./data/checkpoint-sampler.db
```

## Security

- The backend only reads files within the configured `checkpoint_dirs` and `sample_dir`.
- Path traversal outside these directories is rejected.
- Checkpoint directories are scanned for `.safetensors` files only (no other file types are read from these directories).
- Image files are only served from within `sample_dir`.
