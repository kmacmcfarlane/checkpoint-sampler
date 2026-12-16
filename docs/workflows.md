# Workflow Templates

This document explains how to create ComfyUI workflow templates that are compatible with Checkpoint Sampler.

## Overview

Checkpoint Sampler uses ComfyUI as its inference backend. Rather than running inference itself, it submits parameterized workflows to ComfyUI's HTTP API. To do this, it needs to know which nodes in your workflow correspond to the checkpoint, sampler, prompts, and other configurable parameters.

**Regular ComfyUI exports will not work out of the box.** A compatible workflow requires `cs_role` annotations on specific nodes. These annotations tell Checkpoint Sampler which node inputs to substitute when generating images for each checkpoint and parameter combination.

Workflow template files are stored as ComfyUI API-format JSON files in the `workflow_dir` configured in `config.yaml` (default: `./workflows`).

## How it works

When Checkpoint Sampler generates images, it iterates over every checkpoint in a training run and every combination of parameters defined in the sample preset. For each combination, it:

1. Loads the workflow template JSON.
2. Substitutes values into the annotated nodes (checkpoint path, sampler settings, prompts, etc.).
3. Submits the modified workflow to ComfyUI's `/prompt` API.
4. Waits for completion, downloads the output image, and saves it to `sample_dir`.

The `cs_role` field in each node's `_meta` object identifies what that node does. Nodes without a `cs_role` are passed through to ComfyUI unchanged.

## cs_role reference

| cs_role | Required | Fields substituted | Source |
|---------|----------|--------------------|--------|
| `save_image` | Yes | `filename_prefix` | Controlled by Checkpoint Sampler (not user-configurable) |
| `unet_loader` | No | `unet_name` | Checkpoint jobs: per-checkpoint path (auto-matched). LoRA jobs: the job's base model, resolved to ComfyUI's `unet_name`. |
| `lora_loader` | No | `lora_name`, `strength_model`, `strength_clip` (each strength only when the node has it, e.g. a model-only loader has no `strength_clip`) | LoRA jobs: per-checkpoint LoRA path (auto-matched) and the strengths configured on the job |
| `clip_loader` | No | `clip_name` | Job-level setting (user selects from ComfyUI's available CLIPs) |
| `vae_loader` | No | `vae_name` | Job-level setting (user selects from ComfyUI's available VAEs) |
| `sampler` | No | `seed` (or `noise_seed`), `steps`, `cfg`, `sampler_name`, `scheduler` | Sample preset (iterated across all combinations) |
| `positive_prompt` | No | `text` | Sample preset (iterated across prompt list) |
| `negative_prompt` | No | `text` | Sample preset (single negative prompt, same for all images) |
| `shift` | No | `shift` | Job-level setting (e.g., AuraFlow shift parameter) |
| `latent_image` | No | `width`, `height`, `batch_size` | Sample preset (width and height fields); `batch_size` is always forced to `1` |
| `sigma_split` | No | `step` | Item steps minus the node's `cs_polish_steps` (see [Two-phase sampling](#two-phase-sampling-sigma_split-and-polish_guider)) |
| `polish_guider` | No | `cfg` | min(item CFG, the node's own `cfg` in the template) |

### Roles fill in only the inputs a node has

A role may tag several nodes, and one node may carry several roles: `cs_role` is either a string or a list of strings (e.g. `["sampler", "latent_image"]` on an `Ideogram4Scheduler`, which takes both `steps` and `width`/`height`).

The `sampler`, `latent_image` and `lora_loader` roles set only the inputs the node already has. This lets them tag the separate nodes of a custom-sampler graph — `RandomNoise` gets the seed as `noise_seed`, a scheduler gets `steps`, `KSamplerSelect` gets `sampler_name`, a guider gets `cfg` — and a model-only LoRA loader gets no `strength_clip`. A node that has none of a role's inputs gets all of them, so a template that leaves those inputs out for Checkpoint Sampler to add keeps working (`noise_seed` is only ever set when present).

### Required role: save_image

Every workflow template must have at least one node with `cs_role: "save_image"`. This is the only required annotation. Checkpoint Sampler sets the `filename_prefix` input on this node to control where ComfyUI saves the output file.

### Optional roles

All other roles are optional. When a role is absent from a workflow:

- The corresponding job-level setting is hidden in the UI when launching a sample job (e.g., no VAE selector if `vae_loader` is absent, no shift field if `shift` is absent).
- The corresponding inputs are left at whatever values are in the workflow JSON.

This means you can use a workflow template that hard-codes certain settings (for example, a fixed VAE or a static positive prompt) and Checkpoint Sampler will leave those nodes untouched.

### unet_loader and checkpoint path matching

The `unet_loader` role controls which checkpoint is loaded. When Checkpoint Sampler processes each checkpoint in a training run, it queries ComfyUI for its available model list and matches the checkpoint filename to find the ComfyUI-relative path (as configured in ComfyUI's `extra_model_paths.yaml`). This matched path is substituted into the `unet_name` input.

Checkpoints that cannot be matched in ComfyUI's model list are skipped with an error logged on the job item. The checkpoint files must be accessible to both Checkpoint Sampler (via `checkpoint_dirs`) and ComfyUI (via `extra_model_paths.yaml`).

Note: The role is named `unet_loader` but it supports any model loader node (including `CheckpointLoader` nodes that set `ckpt_name`). The substitution sets `unet_name` — if your workflow uses a `CheckpointLoader` that expects `ckpt_name`, rename the input field in your workflow or use a `UNETLoader` node instead.

### lora_loader and LoRA jobs

The `lora_loader` role is used for LoRA training runs, where a single base model is loaded by the `unet_loader` node and a per-checkpoint LoRA is layered on top. For each checkpoint in the run, Checkpoint Sampler substitutes:

- `lora_name` — the ComfyUI-relative path to the LoRA `.safetensors` for that checkpoint (auto-matched against ComfyUI's model list, same as `unet_loader` matching).
- `strength_model` and `strength_clip` — the LoRA strengths configured on the job.

If the LoRA path cannot be matched (empty `lora_name`), the checkpoint is failed rather than submitted to ComfyUI with an invalid value. For LoRA jobs the `unet_loader` node receives the job's base model (resolved to ComfyUI's `unet_name`) instead of a per-checkpoint path.

### negative_prompt

The `negative_prompt` role marks the negative conditioning node. When the sample preset's negative prompt is non-empty, Checkpoint Sampler substitutes it into the node's `text` input. If the preset has no negative prompt, the value in the workflow template JSON is left untouched, so you can hard-code a default negative prompt directly in the template. The negative prompt is also stored in the sidecar metadata file alongside each generated image for reference.

### Two-phase sampling: sigma_split and polish_guider

Some models sample in two phases: a main phase at the study's CFG, then a few "polish" steps at a lower CFG (Ideogram 4's presets: 18 steps at CFG 7, then 2 at CFG 3). Build this in the template with one scheduler, a `SplitSigmas` node, two guiders and two `SamplerCustomAdvanced` nodes (the second with `DisableNoise`, continuing from the first's output), and annotate:

- the `SplitSigmas` node with `"cs_role": "sigma_split"` and `"cs_polish_steps": <n>` in `_meta`. Its `step` is set to the item's steps minus `n`, so the last `n` steps are the polish phase. A study whose steps value is not greater than `n` is rejected when the job is created (for checkpoint runs, only when the workflow can be loaded at that point; otherwise the items fail when they run). A `sigma_split` node without a positive whole-number `cs_polish_steps` makes the template invalid.
- the polish-phase guider with `"cs_role": "polish_guider"` and a numeric `cfg` in the template (a missing or linked `cfg`, or the node also carrying `sampler`, makes the template invalid). Its `cfg` is set to min(the item's CFG, the `cfg` written in the template), so the template's value is the polish cap and a CFG of 1 (a conditional-only check) stays 1 in both phases.
- the main-phase guider with `"cs_role": "sampler"` (it gets the item's CFG).

`polish_guider` also fits a one-pass graph that lowers the CFG late instead of splitting the schedule: tag a `CFGOverride` node (between the model and the guider) with it, and it gets min(item CFG, its template `cfg`) while its `start_percent`/`end_percent` window stays as written. No `sigma_split` is needed then, and any steps value works.

### JSON caption prompts and the prompt prefix

Some models (Ideogram 4) take a structured JSON caption as the prompt. A study prompt that is a JSON object is passed through unchanged. When the study also has a prompt prefix (a trigger word), the prefix cannot go in front of the JSON, so the template's `positive_prompt` node names the string field to put it in with `"cs_prompt_json_path"` in `_meta` (dot-separated keys, e.g. `"high_level_description"`). The prefix goes at the start of that field with the usual separator logic, the caption's key order is kept and the result is minified; a field that already starts with the prefix is left alone. A JSON prompt with a prefix and no `cs_prompt_json_path` on the template rejects the job rather than breaking the JSON. Plain-text prompts get the prefix in front, as before. The grid's prompt tooltip and the lightbox show JSON prompts pretty-printed.

## Ideogram 4 LoRA templates

Two template families sample Ideogram 4 LoRA checkpoints, each with one template per Ideogram sampling preset:

- **`ideogram4-lora-<preset>.json` (the default)**: ComfyUI's own Ideogram 4 graph, as used for reviews in ComfyUI: one sampling pass at the study's CFG, with a `CFGOverride` (the `polish_guider`) dropping the CFG to min(CFG, 3) from 70% of the schedule (measured in sigma, not steps) to the end.
- **`ideogram4-lora-<preset>-musubi.json`**: musubi-tuner's presets, for comparing with musubi's own sample grids: the schedule split at an exact step (`sigma_split`), the main phase at the study's CFG and the polish phase at min(CFG, 3).

| Preset | Steps | Musubi split (main + polish) | Scheduler mu / std |
|---|---|---|---|
| `default-20` | 20 | 18 + 2 | 0.0 / 1.75 |
| `quality-48` | 48 | 45 + 3 | 0.0 / 1.5 |
| `turbo-12` | 12 | 11 + 1 | 0.5 / 1.75 |

The study's steps axis is the total steps and its CFG axis the main guidance (the preset value is 7); the late or polish CFG is min(CFG, 3), so CFG 1 gives the conditional-only overfit check in both families.

CFG axis values on these templates, in practice:

| Study CFG | Default family (`CFGOverride`) | `-musubi` family |
|---|---|---|
| 7 | 7, then 3 from 70% of the schedule (the production setting) | 7 for the main steps, 3 for the polish steps |
| 3 | constant 3 (min(3, 3) leaves no tail) | constant 3 |
| 1 | conditional pass only (the unconditional DiT is skipped, about twice as fast) | conditional pass only |

Both families differ from ComfyUI's own Ideogram 4 template in two places. The unconditional DiT runs image-only, as the ideogram-oss reference does (`DualModelGuider` with no `negative` input; `ConditioningZeroOut` would feed it zeroed text tokens). And a `SetFirstSigma` node starts the schedule at sigma 1.004, which is musubi-tuner's `--initial_sigma` default, not the reference (the reference and `Ideogram4Scheduler` start at ~0.99988). At ~0.99988 the model drew its "Image blocked by safety filter" card on 9 of 12 test images, at 1.004 on 1 of 12 (B-180); whether the default templates keep 1.004 is an open decision. Two more fixes live in ComfyUI itself and cannot be expressed in a template: the full Qwen3-VL-8B text encoder must take its last layer before the final norm, and Ideogram latents must be decoded with the official latent normalisation rather than the Flux2 VAE's batch-norm statistics. Stock ComfyUI (as of 2026-11) does neither; see `docs/spike-ideogram4-support.md` for the patch. Each template loads the conditional DiT (`unet_loader`, replaced by the job's base model; pick the conditional `ideogram4_fp8_scaled.safetensors`), applies the LoRA to it in **bypass mode** (`LoraLoaderBypassModelOnly`: the LoRA runs at inference time instead of being merged into the FP8 weights, as musubi-tuner applies it, so early checkpoints and low strengths are not lost to FP8 re-quantisation), and uses the fixed unconditional DiT as the negative model of a `DualModelGuider`. The text encoder is Qwen3-VL 8B (`clip_loader`, type `ideogram4`) and the VAE is Flux2. Prompts are Ideogram JSON captions; a trigger prefix goes into `high_level_description`. Negative prompts do not apply. Width and height must be multiples of 16. The study's scheduler and LoRA clip strength have no effect (no node takes them): use a single scheduler and a single clip strength, or the sweep produces identical images under different filenames.

**Keep captions at training-like length (about 300 Qwen tokens or more).** Ideogram 4 can draw a literal "Image blocked by safety filter" card for short or thin captions; in ComfyUI this happens for most captions under ~200 tokens (see `docs/spike-ideogram4-support.md`).

### Ideogram 4.6: `ideogram46-lora-12.json`

A template for Ideogram 4.6 LoRAs (for example ai-toolkit runs). It loads the bf16 DiT `ideogram-4.6/ideogram_4.6_bf16.safetensors` and the bf16 Qwen3-VL text encoder `qwen/qwen3vl_8b_bf16.safetensors`, and applies the LoRA in bypass mode, model-only, on the DiT. Sampling uses a `BasicGuider`, so it is CFG-free: the study's CFG axis has no effect, use `cfgs: [1]`. It runs 12 steps with the euler sampler and `Ideogram4Scheduler` (mu 1.25, std 2.25, alpha 0.25), with no magic prompt. This template is hand-written (not generated by the script below).

The templates are generated by `scripts/workflows/gen_ideogram4_templates.py`; change that script and rerun it rather than editing the JSON by hand.

## Exporting a compatible workflow from ComfyUI

ComfyUI has two export formats:

- **Workflow (GUI format)**: The default export from the Save/Load menu. This is for use within ComfyUI's visual editor.
- **API format**: The format Checkpoint Sampler requires. This can be exported by enabling the "Dev mode options" in ComfyUI's settings and then clicking "Save (API Format)".

To enable API format export in ComfyUI:
1. Open ComfyUI settings (gear icon).
2. Enable "Dev mode options".
3. A "Save (API Format)" button will appear in the queue/export controls.

The API format JSON has nodes keyed by their node ID (a string like `"1"` or `"75:37"`). This is the format Checkpoint Sampler parses.

## Adding a workflow template

### Step 1: Build and test your workflow in ComfyUI

Set up your complete generation pipeline in ComfyUI and verify it produces images correctly with a single checkpoint. Use the nodes and settings you want to parameterize.

### Step 2: Export as API format

Once the workflow produces the expected output, export it using "Save (API Format)" as described above. Save the file as `<workflow-name>.json`.

### Step 3: Annotate nodes with cs_role

Open the exported JSON in a text editor and add `"cs_role"` entries to the `"_meta"` objects of the nodes you want Checkpoint Sampler to control. A `"_meta"` object already exists on every node in the API export (it holds the node title visible in ComfyUI's UI). Add `"cs_role"` as a new field inside it.

Nodes that do not need to be controlled by Checkpoint Sampler do not need any annotation — leave them exactly as exported.

### Step 4: Add the file to the workflow directory

Copy the annotated JSON file to your `workflow_dir` (default: `./workflows/`). The directory is created automatically on first startup if it does not exist.

Checkpoint Sampler scans the directory at startup and on each API call to the `/api/v1/workflows` endpoint. Subdirectories are not scanned — only `.json` files at the top level of the directory are loaded.

### Step 5: Verify in the UI

Open the "Generate Samples" dialog in Checkpoint Sampler. The workflow should appear in the workflow selector. If it does not appear or shows an error indicator, check the backend logs for validation messages.

## Example: annotated workflow

The following is an abbreviated example showing how to annotate a workflow. This is based on the `qwen-image.json` template included in the repository.

```json
{
  "75:37": {
    "inputs": {
      "unet_name": "checkpoints/qwen/qwen_image_2512_bf16.safetensors",
      "weight_dtype": "default"
    },
    "class_type": "UNETLoader",
    "_meta": {
      "title": "Load Diffusion Model",
      "cs_role": "unet_loader"
    }
  },
  "75:38": {
    "inputs": {
      "clip_name": "qwen/qwen_2.5_vl_7b.safetensors",
      "type": "qwen_image",
      "device": "default"
    },
    "class_type": "CLIPLoader",
    "_meta": {
      "title": "Load CLIP",
      "cs_role": "clip_loader"
    }
  },
  "75:39": {
    "inputs": {
      "vae_name": "qwen/qwen_image_vae_comfy.safetensors"
    },
    "class_type": "VAELoader",
    "_meta": {
      "title": "Load VAE",
      "cs_role": "vae_loader"
    }
  },
  "75:6": {
    "inputs": {
      "text": "my prompt",
      "clip": ["75:38", 0]
    },
    "class_type": "CLIPTextEncode",
    "_meta": {
      "title": "CLIP Text Encode (Positive Prompt)",
      "cs_role": "positive_prompt"
    }
  },
  "75:7": {
    "inputs": {
      "text": "",
      "clip": ["75:38", 0]
    },
    "class_type": "CLIPTextEncode",
    "_meta": {
      "title": "CLIP Text Encode (Negative Prompt)",
      "cs_role": "negative_prompt"
    }
  },
  "75:58": {
    "inputs": {
      "width": 1344,
      "height": 1344,
      "batch_size": 1
    },
    "class_type": "EmptySD3LatentImage",
    "_meta": {
      "title": "EmptySD3LatentImage",
      "cs_role": "latent_image"
    }
  },
  "75:3": {
    "inputs": {
      "seed": 420,
      "steps": 1,
      "cfg": 3,
      "sampler_name": "res_multistep",
      "scheduler": "simple",
      "denoise": 1,
      "model": ["75:81", 0],
      "positive": ["75:6", 0],
      "negative": ["75:7", 0],
      "latent_image": ["75:58", 0]
    },
    "class_type": "KSampler",
    "_meta": {
      "title": "KSampler",
      "cs_role": "sampler"
    }
  },
  "75:81": {
    "inputs": {
      "shift": 3,
      "model": ["75:37", 0]
    },
    "class_type": "ModelSamplingAuraFlow",
    "_meta": {
      "title": "ModelSamplingAuraFlow",
      "cs_role": "shift"
    }
  },
  "75:8": {
    "inputs": {
      "samples": ["75:3", 0],
      "vae": ["75:39", 0]
    },
    "class_type": "VAEDecode",
    "_meta": {
      "title": "VAE Decode"
    }
  },
  "95": {
    "inputs": {
      "filename_prefix": "ComfyUI",
      "images": ["75:8", 0]
    },
    "class_type": "SaveImage",
    "_meta": {
      "title": "Save Image",
      "cs_role": "save_image"
    }
  }
}
```

Key points visible in this example:

- The `VAEDecode` node (`75:8`) has no `cs_role` — it passes through to ComfyUI unchanged.
- The `SaveImage` node (`95`) has `cs_role: "save_image"`. The `filename_prefix` value in the JSON (`"ComfyUI"`) is replaced at runtime.
- The values present in `inputs` for annotated nodes (e.g., `"seed": 420` in the sampler node) are placeholder defaults from when the workflow was exported. They are replaced by Checkpoint Sampler at execution time.
- Node IDs like `"75:37"` are ComfyUI API-format identifiers. Their exact format does not matter — Checkpoint Sampler treats them as opaque keys.

## Validation

When Checkpoint Sampler loads a workflow file, it performs the following checks:

- The file is valid JSON.
- The JSON is a top-level object (not an array or scalar).
- At least one node has `cs_role: "save_image"`.

If any of these checks fail, the workflow is marked as invalid. Invalid workflows still appear in the UI with an error indicator so you know they are present but unusable.

Additionally, any `cs_role` value that is not in the known list (see the table above) generates a warning in the backend logs, but the workflow is still considered valid. This allows custom or future roles to be added without breaking existing installations.

Non-JSON files and subdirectories in `workflow_dir` are ignored silently.

## Troubleshooting

**Workflow does not appear in the UI**

- Confirm the file is in the `workflow_dir` directory (not a subdirectory).
- Confirm the file has a `.json` extension.
- Check backend logs for JSON parse errors or load failures.

**Workflow appears with an error indicator**

- The workflow is missing the required `save_image` role.
- Add `"cs_role": "save_image"` to the `_meta` object of your `SaveImage` node.

**Generated images are saved but use wrong settings**

- Verify the `cs_role` annotations are on the correct nodes. In workflows with multiple nodes of the same `class_type`, confirm the role is on the node that should be controlled.
- Each `cs_role` value should appear on exactly one node (with the exception of unusual workflows that require the same role on multiple nodes — Checkpoint Sampler will substitute into all of them).

**Checkpoint is skipped with an error**

- The checkpoint file is not accessible to ComfyUI. Verify the checkpoint directory is in ComfyUI's `extra_model_paths.yaml`.
- The checkpoint filename must match between Checkpoint Sampler's scan and ComfyUI's model list. Path matching is by filename, not full path.
