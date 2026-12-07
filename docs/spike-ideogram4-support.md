# Spike: Ideogram 4 LoRA Sampling Support (S-181)

Sampling Ideogram 4 LoRA checkpoints (trained with musubi-tuner) through ComfyUI, so a study can
sweep them like any other LoRA run.

## Decision Summary

Decisions marked *operator* were made by the operator during the spike; the rest are
implementation choices made under them and are up for review.

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Preset representation (*operator*) | One workflow template per Ideogram preset: `ideogram4-lora-default-20`, `-quality-48`, `-turbo-12` | No new study axis, DB column or filename dimension; the study's steps and CFG axes keep their meaning |
| Polish phase (*operator*) | Exact step split like musubi: `SplitSigmas` at `steps − polish`, two `SamplerCustomAdvanced` passes (the second with `DisableNoise`) | Comparable with musubi's own grids. ComfyUI's official Ideogram template instead switches CFG from 70% of the schedule (`CFGOverride`), which does not match musubi |
| Polish CFG | min(study CFG, template CFG of 3) via the new `polish_guider` role | CFG 1 (the conditional-only overfit check) stays 1 in both phases with no separate template |
| LoRA application (*operator*) | `LoraLoaderBypassModelOnly` on the conditional DiT only | Runs the LoRA at inference time like musubi's forward hooks; no FP8 re-quantisation of the merged weights, which would lose most of a rank-32 delta at early checkpoints and low strengths |
| Unconditional DiT | Hard-coded in the template as `DualModelGuider`'s negative model, with `ConditioningZeroOut` as the negative conditioning (as ComfyUI's own template does) | It is a fixed file; only the conditional DiT is the job's base model |
| Multiple roles per node | `cs_role` may be a list (e.g. `["sampler", "latent_image"]` on `Ideogram4Scheduler`) | A custom-sampler graph spreads the sampler values over several nodes |
| Role substitution | `sampler`, `latent_image`, `lora_loader` set only the inputs a node has (seed as `noise_seed` on `RandomNoise`); a node with none of them gets all of them, as before | Lets roles tag `RandomNoise`, the scheduler, `KSamplerSelect` and the guider, and a model-only LoRA loader, without breaking templates that leave those inputs to substitution |
| Trigger in JSON prompts (*operator*: per model family) | Set on the template: `cs_prompt_json_path` on the `positive_prompt` node (Ideogram: `high_level_description`); prefix inserted there, key order kept, minified; a JSON prompt with a prefix and no path rejects the job | The template already encodes the model family; no new config concept |
| Steps validation | A study whose steps value is ≤ a template's polish steps is rejected at job creation | Better than every item failing at run time |
| LoRA file location (*operator*) | Future runs write checkpoints to the training LoRA folder (`models-training/…/Lora/ideogram4/<run>/`), the convention the Qwen runs already use; the in-flight run is linked there once | Both ComfyUI and the sampler scan that folder; keeps text-encoder caches (`*.safetensors`) out of both |
| Commits on this branch (*operator*) | `--no-verify`, because the pre-commit audit is blocked by B-179 (Go 1.27.1 / npm advisories) | Workaround until the sandbox image is fixed |

## What was verified

- **ComfyUI 0.45 runs Ideogram 4 natively**: `CLIPLoader` type `ideogram4` (Qwen3-VL 8B), `Ideogram4Scheduler` (logit-normal mu/std, as in the presets), `DualModelGuider` (conditional + separate unconditional DiT), `EmptyFlux2LatentImage` and the Flux2 VAE.
- **The templates validate** against ComfyUI's live node schemas (every class, required input, model name and link type), and ComfyUI accepts them with no node errors.
- **The graph runs**: 18 main + 2 polish steps at 1024², about 20 s per image once loaded; ComfyUI holds about 29 GB of VRAM for one pipeline (two 8.9 GB DiTs, the 10 GB text encoder, the VAE).
- **The musubi LoRA loads** in bypass mode with no missing-key warnings, and changes the output compared with strength 0.
- Backend: model and service suites green (new specs for role lists, present-only substitution, `sigma_split`, `polish_guider`, the JSON prefix, job-creation checks, and every shipped template loading valid). Frontend: full Vitest suite and type-check green.

## Open issue: short captions render a "blocked" placeholder in ComfyUI

With the run's own evaluation captions (about 560 characters, `elements: []`), ComfyUI's Ideogram 4 renders a literal **"Image blocked by safety filter"** placeholder image, with or without the LoRA (strength 0 too), with or without the trigger or the style block, and with either key order. The same caption with a longer background (~1,000 characters, `elements` still empty) renders a normal image, as does ComfyUI's own (long) example caption. musubi-tuner renders the short captions normally. musubi-tuner draws the same card too, but rarely (1 of 56 base-grid images, for a short caption); there is no filter in either code path, so it is learned behaviour of the model that becomes likelier as captions get shorter or thinner, and ComfyUI's conditioning pushes it much further than musubi's. The evaluation captions are 167–195 Qwen tokens; the training captions 221–395 (median 325). ComfyUI's text template matches musubi's (`<|im_start|>user …<|im_end|>\n<|im_start|>assistant\n`), so the divergence is elsewhere in ComfyUI's Ideogram 4 text-conditioning path. Not root-caused in this spike; filed as a follow-up.

Working rule until then: **keep Ideogram 4 prompts at training-like length (about 300 tokens or more)** — a full background, lighting and high-level description. The training side is padding its evaluation prompts to that length from its next run (which also matches them to the training captions).

## Follow-ups filed

- **B-180**: the short-caption placeholder in ComfyUI (above): root cause, then a fix or a documented minimum.
- **B-181**: a final LoRA checkpoint with no `-step` suffix and no `steps-N` in the run name takes the highest named step instead of its real step; musubi's files carry `ss_steps` in their metadata, which discovery could read.
- **S-182**: an exclude-paths option for checkpoint/LoRA discovery (general hygiene; not needed for the chosen file layout).
