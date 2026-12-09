#!/usr/bin/env python3
"""Generate the Ideogram 4 LoRA workflow templates (S-181, S-186).

Two API-format templates per Ideogram 4 sampling preset. Both run the
conditional DiT with a bypass-mode LoRA against the separate unconditional DiT
(DualModelGuider), on the Ideogram4Scheduler's logit-normal schedule.

- ideogram4-lora-<preset>.json (the default, S-186): ComfyUI's own Ideogram 4
  template, as the operator's workflows use it: one sampling pass, with
  CFGOverride dropping the CFG to 3 from 70% of the schedule (in sigma space).
- ideogram4-lora-<preset>-musubi.json (S-181): musubi-tuner's presets, split at
  an exact step into a main and a polish phase (e.g. V4_DEFAULT_20: 18 steps at
  the main CFG, then 2 at CFG 3), for comparisons with musubi's own grids.

Run from the repository root:  python3 scripts/workflows/gen_ideogram4_templates.py
"""

import json
import pathlib

# The unconditional DiT runs image-only (DualModelGuider with no negative
# conditioning), as the reference does; ConditioningZeroOut would feed it zeroed
# text tokens, which measurably changes its output (B-180).

# preset name -> (total steps, polish steps, mu, std); from ComfyUI's
# Ideogram 4 template and musubi-tuner's V4_* presets.
PRESETS = {
    "default-20": (20, 2, 0.0, 1.75),
    "quality-48": (48, 3, 0.0, 1.5),
    "turbo-12": (12, 1, 0.5, 1.75),
}
POLISH_CFG = 3.0  # polish-phase CFG cap (min(main cfg, 3))
MAIN_CFG = 7.0
# CFGOverride's window, as in ComfyUI's Ideogram 4 template: cfg 3 from 70%
# of the schedule (sigma-space percent) to the end.
OVERRIDE_START = 0.7
OVERRIDE_END = 1.0
# musubi-tuner samples from --initial_sigma 1.004 (its own default, NOT the
# ideogram-oss reference, whose schedule starts at ~0.99988 like ComfyUI's
# Ideogram4Scheduler). In the 2026-12-08 test the model drew its "Image blocked by
# safety filter" card on 9 of 12 images at ~0.99988 and 1 of 12 at 1.004 (B-180).
# SetFirstSigma also scales the starting noise by 1.004, so this matches neither
# exactly. Whether the default templates should keep it is an open decision.
FIRST_SIGMA = 1.004

COND_DIT = "checkpoints/ideogram-4/ideogram4_fp8_scaled.safetensors"
UNCOND_DIT = "checkpoints/ideogram-4/ideogram4_unconditional_fp8_scaled.safetensors"
TEXT_ENCODER = "qwen/qwen3vl_8b_fp8_scaled.safetensors"
VAE = "flux/flux2-vae.safetensors"

# A placeholder caption; checkpoint-sampler substitutes the study's prompt.
PROMPT = json.dumps(
    {
        "high_level_description": "A placeholder image.",
        "style_description": {"aesthetics": "neutral"},
        "compositional_deconstruction": {"background": "plain grey backdrop", "elements": []},
    },
    separators=(",", ":"),
    ensure_ascii=False,
)


def node(class_type, inputs, title, roles=None, **meta):
    m = {"title": title}
    if roles is not None:
        m["cs_role"] = roles
    m.update(meta)
    return {"inputs": inputs, "class_type": class_type, "_meta": m}


def template(steps, polish, mu, std):
    return {
        "1": node("UNETLoader", {"unet_name": COND_DIT, "weight_dtype": "default"},
                  "Load Ideogram 4 (conditional DiT)", "unet_loader"),
        "2": node("UNETLoader", {"unet_name": UNCOND_DIT, "weight_dtype": "default"},
                  "Load Ideogram 4 (unconditional DiT)"),
        "3": node("LoraLoaderBypassModelOnly",
                  {"lora_name": "ideogram4/my-lora.safetensors", "strength_model": 1.0, "model": ["1", 0]},
                  "Load LoRA (bypass, conditional DiT only)", "lora_loader"),
        "4": node("CLIPLoader", {"clip_name": TEXT_ENCODER, "type": "ideogram4", "device": "default"},
                  "Load Qwen3-VL text encoder", "clip_loader"),
        "5": node("VAELoader", {"vae_name": VAE}, "Load Flux2 VAE", "vae_loader"),
        "6": node("CLIPTextEncode", {"text": PROMPT, "clip": ["4", 0]},
                  "Positive prompt (JSON caption)", "positive_prompt",
                  cs_prompt_json_path="high_level_description"),
        "8": node("EmptyFlux2LatentImage", {"width": 1024, "height": 1024, "batch_size": 1},
                  "Empty latent", "latent_image"),
        "9": node("Ideogram4Scheduler",
                  {"steps": steps, "width": 1024, "height": 1024, "mu": mu, "std": std},
                  "Ideogram 4 scheduler", ["sampler", "latent_image"]),
        "7": node("SetFirstSigma", {"sigmas": ["9", 0], "sigma": FIRST_SIGMA},
                  "First sigma (reference initial_sigma)"),
        "10": node("SplitSigmas", {"sigmas": ["7", 0], "step": steps - polish},
                   "Split main / polish", "sigma_split", cs_polish_steps=polish),
        "11": node("RandomNoise", {"noise_seed": 0}, "Noise", "sampler"),
        "12": node("KSamplerSelect", {"sampler_name": "euler"}, "Sampler", "sampler"),
        "13": node("DualModelGuider",
                   {"cfg": MAIN_CFG, "model": ["3", 0], "positive": ["6", 0],
                    "model_negative": ["2", 0]},
                   "Guider (main phase)", "sampler"),
        "14": node("DualModelGuider",
                   {"cfg": POLISH_CFG, "model": ["3", 0], "positive": ["6", 0],
                    "model_negative": ["2", 0]},
                   "Guider (polish phase; cfg = min(main cfg, this value))", "polish_guider"),
        "15": node("SamplerCustomAdvanced",
                   {"noise": ["11", 0], "guider": ["13", 0], "sampler": ["12", 0],
                    "sigmas": ["10", 0], "latent_image": ["8", 0]},
                   "Sample (main phase)"),
        "16": node("DisableNoise", {}, "No added noise (polish continues the main phase)"),
        "17": node("SamplerCustomAdvanced",
                   {"noise": ["16", 0], "guider": ["14", 0], "sampler": ["12", 0],
                    "sigmas": ["10", 1], "latent_image": ["15", 0]},
                   "Sample (polish phase)"),
        "18": node("VAEDecode", {"samples": ["17", 0], "vae": ["5", 0]}, "VAE Decode"),
        "19": node("SaveImage", {"filename_prefix": "ComfyUI", "images": ["18", 0]},
                   "Save Image", "save_image"),
    }


def comfy_template(steps, mu, std):
    """The default: ComfyUI's Ideogram 4 graph (one pass, CFGOverride)."""
    t = template(steps, 1, mu, std)
    for nid in ("10", "14", "16", "17"):  # no step split, no second pass
        del t[nid]
    t["13"] = node("CFGOverride",
                   {"model": ["3", 0], "cfg": POLISH_CFG,
                    "start_percent": OVERRIDE_START, "end_percent": OVERRIDE_END},
                   "CFG override (late steps; cfg = min(main cfg, this value))", "polish_guider")
    t["14"] = node("DualModelGuider",
                   {"cfg": MAIN_CFG, "model": ["13", 0], "positive": ["6", 0],
                    "model_negative": ["2", 0]},
                   "Guider", "sampler")
    t["15"] = node("SamplerCustomAdvanced",
                   {"noise": ["11", 0], "guider": ["14", 0], "sampler": ["12", 0],
                    "sigmas": ["7", 0], "latent_image": ["8", 0]},
                   "Sample")
    t["18"]["inputs"]["samples"] = ["15", 0]
    return dict(sorted(t.items(), key=lambda kv: int(kv[0])))


def main():
    out = pathlib.Path(__file__).resolve().parents[2] / "workflows"
    for name, (steps, polish, mu, std) in PRESETS.items():
        for path, tpl in (
            (out / f"ideogram4-lora-{name}.json", comfy_template(steps, mu, std)),
            (out / f"ideogram4-lora-{name}-musubi.json", template(steps, polish, mu, std)),
        ):
            path.write_text(json.dumps(tpl, indent=2, ensure_ascii=False) + "\n")
            print(f"wrote {path}")


if __name__ == "__main__":
    main()
