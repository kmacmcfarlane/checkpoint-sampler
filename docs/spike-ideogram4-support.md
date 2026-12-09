# Spike: Ideogram 4 LoRA Sampling Support (S-181)

Sampling Ideogram 4 LoRA checkpoints (trained with musubi-tuner) through ComfyUI, so a study can
sweep them like any other LoRA run.

## Decision Summary

Decisions marked *operator* were made by the operator during the spike; the rest are
implementation choices made under them and are up for review.

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Preset representation (*operator*) | One workflow template per Ideogram preset: `ideogram4-lora-default-20`, `-quality-48`, `-turbo-12` | No new study axis, DB column or filename dimension; the study's steps and CFG axes keep their meaning |
| Polish phase (*operator*) | Exact step split like musubi: `SplitSigmas` at `steps − polish`, two `SamplerCustomAdvanced` passes (the second with `DisableNoise`) | Comparable with musubi's own grids. The operator's own Ideogram workflows (ComfyUI's official template) instead switch CFG to 3 from 70% of the schedule (`CFGOverride`). Review 2026-12-08: ComfyUI is the review reference, so templates matching the operator's workflow become the default and these split templates stay for musubi comparisons (S-186) |
| Polish CFG | min(study CFG, template CFG of 3) via the new `polish_guider` role | CFG 1 (the conditional-only overfit check) stays 1 in both phases with no separate template. Review: the cap exists because the study has one CFG axis while sampling uses two; per-phase settings are the S-183 spike's question |
| LoRA application (*operator*) | `LoraLoaderBypassModelOnly` on the conditional DiT only | Runs the LoRA at inference time like musubi's forward hooks; no FP8 re-quantisation of the merged weights, which would lose most of a rank-32 delta at early checkpoints and low strengths |
| Unconditional DiT | Hard-coded in the template as `DualModelGuider`'s negative model, with `ConditioningZeroOut` as the negative conditioning (as ComfyUI's own template does) | It is a fixed file; only the conditional DiT is the job's base model |
| Multiple roles per node | `cs_role` may be a list (e.g. `["sampler", "latent_image"]` on `Ideogram4Scheduler`) | A custom-sampler graph spreads the sampler values over several nodes |
| Role substitution | `sampler`, `latent_image`, `lora_loader` set only the inputs a node has (seed as `noise_seed` on `RandomNoise`); a node with none of them gets all of them, as before | Lets roles tag `RandomNoise`, the scheduler, `KSamplerSelect` and the guider, and a model-only LoRA loader, without breaking templates that leave those inputs to substitution. Side effect: the study's scheduler and LoRA clip strength have no node to land on in these templates, so they do nothing (follow-up S-187) |
| Trigger in JSON prompts (*operator*: per model family) | Set on the template: `cs_prompt_json_path` on the `positive_prompt` node (Ideogram: `high_level_description`); prefix inserted there, key order kept, minified; a JSON prompt with a prefix and no path rejects the job | The template already encodes the model family; no new config concept |
| Steps validation | A study whose steps value is ≤ a template's polish steps is rejected at job creation | Better than every item failing at run time |
| LoRA file location (*operator*) | Where the training runs on lucy write their files: the training LoRA folder (`models-training/…/Lora/ideogram4/<run>/`), the convention the Qwen runs already use; the in-flight run is linked there once. The sampler still finds LoRAs through its config (`lora_dirs`, mounted from `LORA_DIR`); nothing is hard-coded | Both ComfyUI and the sampler scan that folder; keeps text-encoder caches (`*.safetensors`) out of both |

## What was verified

- **ComfyUI 0.45 runs Ideogram 4 natively**: `CLIPLoader` type `ideogram4` (Qwen3-VL 8B), `Ideogram4Scheduler` (logit-normal mu/std, as in the presets), `DualModelGuider` (conditional + separate unconditional DiT), `EmptyFlux2LatentImage` and the Flux2 VAE.
- **The templates validate** against ComfyUI's live node schemas (every class, required input, model name and link type), and ComfyUI accepts them with no node errors.
- **The graph runs**: 18 main + 2 polish steps at 1024², about 20 s per image once loaded; ComfyUI holds about 29 GB of VRAM for one pipeline (two 8.9 GB DiTs, the 10 GB text encoder, the VAE).
- **The musubi LoRA loads** in bypass mode with no missing-key warnings, and changes the output compared with strength 0.
- Backend: model and service suites green (new specs for role lists, present-only substitution, `sigma_split`, `polish_guider`, the JSON prefix, job-creation checks, and every shipped template loading valid). Frontend: full Vitest suite and type-check green.

## Cross-check through the app (2026-12-08)

With the training session, portrait-phrase (1,033 characters), seeds 1–3, default-20 template, LoRA strength 1.0, base = strength 0:

- **CFG 1 breaks faces in ComfyUI too**: r03 step 500, r05 step 250 and r06 step 600 dissolve the face on seeds 1 and 3 while seed 2 holds; musubi's CFG-1 grids look the same. The CFG-1 failure is the model's behaviour at conditional-only guidance, strongly seed-dependent, not a musubi sampling bug.
- **CFG 7 holds the face on every seed and run**; musubi's CFG-7 style is noticeably stronger than ComfyUI's at the same strength. Ruled out: the LoRA reaching the unconditional DiT (it does not: separate loader, bypass injections live on the conditional model only) and the LoRA scale (alpha 32 = dim 32). Open lead: the text-conditioning path (B-180).
- **The "blocked" card** came out only on the base model, seed 3, at both CFGs; no LoRA image drew it.

## Matching the reference sampler (2026-12-08, overnight)

A layer-by-layer comparison with musubi-tuner and the official ideogram-oss code found three places where ComfyUI 0.45 (c844cb672) does not sample Ideogram 4 the way the reference does. Together they explain the "blocked" cards and the weaker, darker look:

1. **Text encoder** (ComfyUI code): with the full Qwen3-VL-8B file, the 13th of the 13 stacked layers is taken after the final norm (cos 0.735 vs the reference); the reference takes it raw.
2. **Unconditional pass** (template): the reference runs the unconditional DiT image-only, ComfyUI's template on zeroed text tokens. Fixed in the templates. *Correction (2026-12-08, morning):* the templates also start at sigma 1.004, which I first took for the reference; it is musubi-tuner's own `--initial_sigma` default. The reference starts at ~0.99988, as stock ComfyUI does. Cards on 9/12 test images at 0.99988, 1/12 at 1.004; keeping 1.004 is an open decision.
3. **VAE decode** (ComfyUI code): ComfyUI de-normalises with the Flux2 VAE's batch-norm statistics instead of Ideogram's fixed latent constants, giving images about 14 levels darker per channel.

1 and 3 are fixed by a local patch to ComfyUI on lucy (`~/ai/models-training/stable-diffusion/ideogram4/xcheck/comfyui-ideogram4-reference-fixes.patch`); 2 by the templates. Full evidence and the decisions made: `.claude-sandbox/investigations/s-181-ideogram4/overnight-2026-12-08.md` (main checkout). An upstream report is drafted, not posted.

## Open issue: short captions render a "blocked" placeholder in ComfyUI

With the run's own evaluation captions (about 560 characters, `elements: []`), ComfyUI's Ideogram 4 renders a literal **"Image blocked by safety filter"** placeholder image, with or without the LoRA (strength 0 too), with or without the trigger or the style block, and with either key order. The same caption with a longer background (~1,000 characters, `elements` still empty) renders a normal image, as does ComfyUI's own (long) example caption. musubi-tuner renders the short captions normally. musubi-tuner draws the same card too, but rarely (1 of 56 base-grid images, for a short caption); there is no filter in either code path, so it is learned behaviour of the model (the operator's workflow notes say the same) that becomes likelier as captions get shorter or thinner, and ComfyUI draws it far more often than musubi for the same caption. The evaluation captions are 167–195 Qwen tokens; the training captions 221–395 (median 325). ComfyUI's text template matches musubi's (`<|im_start|>user …<|im_end|>\n<|im_start|>assistant\n`), so the divergence is elsewhere in ComfyUI's Ideogram 4 text-conditioning path. Not root-caused in this spike; filed as a follow-up.

Working rule until then: **keep Ideogram 4 prompts at training-like length (about 300 tokens or more)** — a full background, lighting and high-level description. The training side is padding its evaluation prompts to that length from its next run (which also matches them to the training captions).

## Follow-ups filed

Operator review answers (2026-12-08): CFGOverride templates as the default (S-186); merge after the cross-check; bypass vs merged loader A/B; step from file metadata (B-181); S-182 dropped. Recorded in `.claude-sandbox/investigations/s-181-ideogram4/decisions.md`.

- **B-180**: the short-caption placeholder in ComfyUI (above): root cause, then a fix or a documented minimum.
- **B-181**: a final LoRA checkpoint with no `-step` suffix and no `steps-N` in the run name takes the highest named step instead of its real step; musubi's files carry `ss_steps` in their metadata, which discovery could read.
- **S-182**: an exclude-paths option for checkpoint/LoRA discovery: dropped by the operator (the Ideogram LoRA folder holds only checkpoints).
- **S-183**: spike, multi-phase sampling in the sampler vs in ComfyUI workflows.
- **S-184**: render a chosen decision slice of a study before the rest.
- **S-186**: templates matching the operator's ComfyUI workflow (`CFGOverride`) as the default.
- **S-187**: check the scheduler mapping for custom-sampler templates and disable study settings a template ignores.
