"""Vistiq Studio: image generation next to the upscaler.

Create   one image (render or sketch) + a prompt -> changed light, CMF, style
Reference  your design + a reference image -> its camera view, CMF or style
Juice    an optional second pass that adds atmosphere (Flux.1 + a LoRA)

It runs on a second private ComfyUI (the image engine), pinned to the build
the person's own Klein workflow runs on. The upscaler keeps its own engine and
version; only one of them holds the graphics card at a time.

Model files live in the Vistiq Studio folder (Documents\\Vistiq Studio\\Models).
Files that need a Hugging Face login (FLUX.2 Klein 9B) or come from elsewhere
(LoRAs) are taken from a ComfyUI models folder the person already has: linked,
not copied, when it is on the same drive.
"""
import json
import math
import logging
import os
import random
import re

from PIL import Image
import shutil
import struct
import subprocess
import sys
import threading
import time
import uuid

import requests

from . import engine_setup
from .engine import CREATE_NO_WINDOW, BELOW_NORMAL_PRIORITY_CLASS, _local, _kill_tree, _pid_on_port, _port_free


def _own_pid_on_port(port):
    """The process on a port, only if it is the image engine (its program
    lives in the image engine's folder). Anything else is left alone."""
    pid = _pid_on_port(port)
    if not pid:
        return None
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command",
                              "(Get-Process -Id %d).Path" % pid], capture_output=True, text=True,
                             timeout=15, creationflags=CREATE_NO_WINDOW).stdout
    except Exception:
        return None
    path = os.path.normcase(os.path.normpath(out.strip()))
    home = os.path.normcase(os.path.normpath(engine_dir()))
    return pid if path and path.startswith(home + os.sep) else None

log = logging.getLogger("vistiq")

PORTABLE_VERSION = "v0.44.0"
PORTABLE = ("https://github.com/comfyanonymous/ComfyUI/releases/download/%s/"
            "ComfyUI_windows_portable_nvidia.7z" % PORTABLE_VERSION)
PORT = 8392


# -- folders ------------------------------------------------------------

def _documents():
    docs = os.path.join(os.path.expanduser("~"), "Documents")
    return docs if os.path.isdir(docs) else os.path.expanduser("~")


def home(settings=None):
    chosen = (settings.get("studio_home") if settings else "") or ""
    return chosen or os.path.join(_documents(), "Vistiq Studio")


def imported_dir(settings=None):
    """Pictures brought in (dropped, pasted, picked): a copy is kept here, so deleting or moving the
    original never breaks the board, Focus view or the results made from it (Nov 2026)."""
    return os.path.join(home(settings), "Imported")


def keep_copy(path, settings=None):
    """The path of Studio's own copy of a picture brought in (made once), or the path itself when it is
    already one of Studio's files or can't be copied."""
    try:
        import shutil
        src = os.path.abspath(path)
        h = os.path.abspath(home(settings))
        if not os.path.isfile(src) or src.lower().startswith(h.lower() + os.sep):
            return path
        d = imported_dir(settings)
        os.makedirs(d, exist_ok=True)
        base, ext = os.path.splitext(os.path.basename(src))
        size = os.path.getsize(src)
        for i in range(200):
            dst = os.path.join(d, base + ext if i == 0 else "%s_%d%s" % (base, i, ext))
            if not os.path.exists(dst):
                shutil.copy2(src, dst)
                return dst
            if os.path.getsize(dst) == size:          # the same picture brought in again
                return dst
        return path
    except Exception:
        return path


def outputs_dir(settings=None):
    return os.path.join(home(settings), "Outputs")


def create_dir(settings=None):
    """Create, 3D views (Nov 2026: their own folder; upscales go to Outputs\\Upscale)."""
    return os.path.join(outputs_dir(settings), "Create")


def upscale_dir(settings=None):
    return os.path.join(outputs_dir(settings), "Upscale")


def newest_first(seq):
    """A run number that sorts the newest file first by name (Explorer sorts A→Z): 999999 counts down."""
    return "%06d" % max(0, 999999 - int(seq))


def models_dir(settings=None):
    return os.path.join(home(settings), "Models")


def engine_dir():
    base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    return os.path.join(base, "VistiqStudio", "engine")


def portable_dir():
    return os.path.join(engine_dir(), "ComfyUI_windows_portable")


SUBFOLDERS = ("diffusion_models", "text_encoders", "vae", "loras", "controlnet", "depthanything3", "model_patches")


# -- the model files ------------------------------------------------------

HF = "https://huggingface.co/%s/resolve/main/%s"

#: What each part needs. `names` are accepted file names, best first; `url` a
#: download that needs no login (None: take it from a ComfyUI folder, or the
#: page says how to get it).
FILES = [
    {"key": "klein", "part": "create", "tier": "best", "folder": "diffusion_models", "label": "Image model",
     "names": ["flux-2-klein-9b-fp8mixed.safetensors", "flux-2-klein-9b-fp8.safetensors",
               "flux-2-klein-9b.safetensors", "flux-2-klein-9b-kv-fp8.safetensors"],
     "gb": 9.4, "url": None, "page": "https://huggingface.co/black-forest-labs/FLUX.2-klein-9b-fp8",
     "about": "Makes the images. Its maker asks for a free sign-in to download it."},
    {"key": "qwen", "part": "create", "tier": "best", "folder": "text_encoders", "label": "Prompt reader",
     "names": ["qwen_3_8b_fp8mixed.safetensors", "qwen_3_8b.safetensors"], "gb": 8.7,
     "url": HF % ("Comfy-Org/flux2-klein-9B", "split_files/text_encoders/qwen_3_8b_fp8mixed.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/flux2-klein-9B", "about": "Understands what you type."},
    {"key": "vae2", "part": "create", "folder": "vae", "label": "Image decoder",
     "names": ["flux2-vae.safetensors"], "gb": 0.34,
     "url": HF % ("Comfy-Org/flux2-dev", "split_files/vae/flux2-vae.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/flux2-dev", "about": "Turns the model's work into a picture."},
    {"key": "consistency", "part": "create", "tier": "best", "folder": "loras", "label": "Design lock",
     "names": ["Klein-consistency.safetensors"], "gb": 0.33,
     "url": HF % ("dx8152/Flux2-Klein-9B-Consistency", "Klein-consistency.safetensors"),
     "page": "https://huggingface.co/dx8152/Flux2-Klein-9B-Consistency",
     "optional": True, "about": "Holds your design in place (Keep my design)."},
    {"key": "klein4b", "part": "create", "tier": "good", "folder": "diffusion_models", "label": "Image model",
     "names": ["flux-2-klein-4b-fp8.safetensors", "flux-2-klein-4b.safetensors"], "gb": 4.0,
     "url": HF % ("black-forest-labs/FLUX.2-klein-4b-fp8", "flux-2-klein-4b-fp8.safetensors"),
     "page": "https://huggingface.co/black-forest-labs/FLUX.2-klein-4b-fp8", "about": "Makes the images."},
    {"key": "qwen4b", "part": "create", "tier": "good", "folder": "text_encoders", "label": "Prompt reader",
     "names": ["qwen_3_4b.safetensors", "qwen_3_4b_fp8_mixed.safetensors"], "gb": 8.0,
     "url": HF % ("Comfy-Org/flux2-klein-4B", "split_files/text_encoders/qwen_3_4b.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/flux2-klein-4B", "about": "Understands what you type."},
    # FLUX 3 Image Klein (Oct 2026): used instead of Klein 9B whenever both
    # files are here. Gated on Hugging Face: a free sign-in and "agree" first.
    {"key": "flux3", "part": "flux3", "folder": "diffusion_models", "label": "FLUX 3 image model",
     "names": ["flux3-image-klein-int8-convrot.safetensors", "flux3-image-klein-nvfp4.safetensors",
               "flux3-image-klein-bf16.safetensors"], "gb": 5.8, "url": None, "optional": True,
     "page": "https://huggingface.co/black-forest-labs/flux-3-image-klein-comfy",
     "about": "The newest image model: more real light, materials and detail."},
    {"key": "qwen3vl", "part": "flux3", "folder": "text_encoders", "label": "FLUX 3 prompt reader",
     "names": ["qwen3vl_4b_int8_convrot.safetensors", "qwen3vl_4b_bf16.safetensors"], "gb": 4.9, "url": None,
     "optional": True, "page": "https://huggingface.co/black-forest-labs/flux-3-image-klein-comfy",
     "about": "Understands what you type and sees your reference pictures."},
    # Qwen Image Edit 2511 (Nov 2026, experimental): reads the picture natively, so
    # it understands context (what a sketch shows, what a change implies, new views).
    {"key": "qie", "part": "qwenedit", "folder": "diffusion_models", "label": "Qwen Image Edit model",
     "names": ["qwen_image_edit_2511_int8_convrot.safetensors", "qwen_image_edit_2511_fp8mixed.safetensors",
               "qwen_image_edit_2511_bf16.safetensors"], "gb": 20.5, "optional": True,
     "url": HF % ("Comfy-Org/Qwen-Image-Edit_ComfyUI", "split_files/diffusion_models/qwen_image_edit_2511_int8_convrot.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/Qwen-Image-Edit_ComfyUI", "about": "Understands pictures and changes in context."},
    {"key": "qie_te", "part": "qwenedit", "folder": "text_encoders", "label": "Qwen Image Edit reader",
     "names": ["qwen_2.5_vl_7b_fp8_scaled.safetensors"], "gb": 9.4, "optional": True,
     "url": HF % ("Comfy-Org/HunyuanVideo_1.5_repackaged", "split_files/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/HunyuanVideo_1.5_repackaged", "about": "Sees your picture and reads your words."},
    {"key": "qie_vae", "part": "qwenedit", "folder": "vae", "label": "Qwen Image Edit decoder",
     "names": ["qwen_image_vae.safetensors"], "gb": 0.25, "optional": True,
     "url": HF % ("Comfy-Org/Qwen-Image_ComfyUI", "split_files/vae/qwen_image_vae.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/Qwen-Image_ComfyUI", "about": "Turns its work into a picture."},
    {"key": "qie_fast", "part": "qwenedit", "folder": "loras", "label": "Qwen Image Edit speed-up",
     "names": ["Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors"], "gb": 0.85, "optional": True,
     "url": HF % ("lightx2v/Qwen-Image-Edit-2511-Lightning", "Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors"),
     "page": "https://huggingface.co/lightx2v/Qwen-Image-Edit-2511-Lightning", "about": "4 steps instead of 40."},
    # Bria Fibo 2.0 Edit Turbo (Nov 2026, testing): 8B, reads the picture with Qwen3-VL and imagines new
    # designs better than Qwen Image Edit; used for design requests ("imagine", "inspired by", "redesign").
    # CC BY-NC 4.0 (non-commercial) weights.
    {"key": "fibo", "part": "fibo", "folder": "diffusion_models", "label": "Fibo 2.0 Edit Turbo",
     "names": ["fibo2_edit_turbo_int8_convrot.safetensors", "fibo2_edit_turbo_bf16.safetensors"], "gb": 8.2, "optional": True,
     "url": HF % ("Comfy-Org/Fibo-2.0", "diffusion_models/fibo2_edit_turbo_int8_convrot.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/Fibo-2.0", "about": "Imagines new designs (testing, non-commercial)."},
    {"key": "fibo_te", "part": "fibo", "folder": "text_encoders", "label": "Fibo 2.0 reader",
     "names": ["qwen3vl_4b_int8_convrot.safetensors", "qwen3vl_4b_bf16.safetensors"], "gb": 4.8, "optional": True,
     "url": HF % ("Comfy-Org/Fibo-2.0", "text_encoders/qwen3vl_4b_int8_convrot.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/Fibo-2.0", "about": "Reads the picture and the words for Fibo."},
    # Camera angles (Nov 2026): a LoRA trained only on camera moves for this model; 3D views
    # follow the chosen view far more often with it ("<sks> back-left quarter view ...").
    {"key": "qie_angles", "part": "qwenedit", "folder": "loras", "label": "Camera angles",
     "names": ["qwen-image-edit-2511-multiple-angles-lora.safetensors"], "gb": 0.3, "optional": True,
     "url": HF % ("fal/Qwen-Image-Edit-2511-Multiple-Angles-LoRA", "qwen-image-edit-2511-multiple-angles-lora.safetensors"),
     "page": "https://huggingface.co/fal/Qwen-Image-Edit-2511-Multiple-Angles-LoRA", "about": "Apache-2.0. Better 3D views."},
    # Anything2Real (Nov 2026, testing): sketches and illustrations to photographs, keeps the composition.
    {"key": "qie_real", "part": "qwenedit", "folder": "loras", "label": "Photo realism",
     "names": ["anything2real_2601.safetensors"], "gb": 0.6, "optional": True,
     "url": HF % ("jdmontegue/Anything2RealLCL", "anything2real_2601.safetensors"),
     "page": "https://huggingface.co/jdmontegue/Anything2RealLCL", "about": "Apache-2.0. Sketch to photograph."},
    # Qwen-Image 2.1 (Sep 2026) for Create and Instant render (Nov 2026): a newer Qwen that edits and
    # draws natively at up to 2K; with the Consistency LoRA an edit stays on the original frame, and its
    # ControlNet holds the lines of a sketch. 3D views keep Qwen Image Edit 2511 (its camera LoRA).
    {"key": "q21", "part": "qwen21", "folder": "diffusion_models", "label": "Qwen-Image 2.1 model",
     "names": ["qwen_image_2.1_int8_convrot.safetensors", "qwen_image_2.1_bf16.safetensors"], "gb": 7.3, "optional": True,
     "url": HF % ("Comfy-Org/Qwen-Image-2.1", "diffusion_models/qwen_image_2.1_int8_convrot.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/Qwen-Image-2.1", "about": "Draws the render, follows the sketch."},
    {"key": "q21_te", "part": "qwen21", "folder": "text_encoders", "label": "Qwen-Image 2.1 reader",
     "names": ["qwen3vl_8b_int8_convrot.safetensors", "qwen3vl_8b_bf16.safetensors"], "gb": 9.4, "optional": True,
     "url": HF % ("Comfy-Org/Qwen-Image-2.1", "text_encoders/qwen3vl_8b_int8_convrot.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/Qwen-Image-2.1", "about": "Sees your picture and reads your words."},
    {"key": "q21_vae", "part": "qwen21", "folder": "vae", "label": "Qwen-Image 2.1 decoder",
     "names": ["qwen_image_2.1_vae_bf16.safetensors"], "gb": 0.68, "optional": True,
     "url": HF % ("Comfy-Org/Qwen-Image-2.1", "vae/qwen_image_2.1_vae_bf16.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/Qwen-Image-2.1", "about": "Turns its work into a picture."},
    {"key": "q21_fast", "part": "qwen21", "folder": "loras", "label": "Qwen-Image 2.1 speed-up",
     "names": ["p_q_image_2.1_8_steps_v0.1_comfyui_bf16.safetensors"], "gb": 0.34, "optional": True,
     "url": HF % ("Comfy-Org/Qwen-Image-2.1", "loras/p_q_image_2.1_8_steps_v0.1_comfyui_bf16.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/Qwen-Image-2.1", "about": "8 steps instead of 25."},
    {"key": "q21_cons", "part": "qwen21", "folder": "loras", "label": "Consistency",
     "names": ["qwen-image-2.1-consistency.safetensors"], "gb": 0.16, "optional": True,
     "url": HF % ("ausboss/Qwen-Image-2.1-Consistency-LoRA", "qwen-image-2.1-consistency.safetensors"),
     "page": "https://huggingface.co/ausboss/Qwen-Image-2.1-Consistency-LoRA", "about": "Keeps the render on your sketch's frame."},
    {"key": "q21_ctrl", "part": "qwen21", "folder": "model_patches", "label": "Sketch lines (ControlNet)",
     "names": ["qwen_image_2.1_fun_controlnet_union_int8_convrot.safetensors",
               "qwen_image_2.1_fun_controlnet_union_bf16.safetensors"], "gb": 3.8, "optional": True,
     "url": HF % ("Comfy-Org/Qwen-Image-2.1", "model_patches/qwen_image_2.1_fun_controlnet_union_int8_convrot.safetensors"),
     "page": "https://huggingface.co/Comfy-Org/Qwen-Image-2.1", "about": "Holds the lines and proportions of your sketch."},
    # MetaView (experimental, Nov 2026): one picture + a camera move (yaw, pitch) renders the
    # scene from the new viewpoint. Built on Qwen Image Edit (shares its reader and decoder).
    # Its depth models (Depth-Anything-3) are non-commercial (CC BY-NC 4.0).
    {"key": "mv", "part": "metaview", "folder": "diffusion_models", "label": "MetaView model",
     "names": ["metaview_dit_fp8scaled.safetensors"], "gb": 28.4, "optional": True,
     "url": HF % ("Wherebot101/MetaView-ComfyUI", "metaview_dit_fp8scaled.safetensors"),
     "page": "https://huggingface.co/Wherebot101/MetaView-ComfyUI", "about": "Moves the camera in your picture."},
    {"key": "mv_giant_cfg", "part": "metaview", "folder": "depthanything3/DA3-GIANT-1.1", "label": "MetaView depth (3D)",
     "names": ["config.json"], "gb": 0.0, "optional": True, "url": HF % ("depth-anything/DA3-GIANT-1.1", "config.json"),
     "page": "https://huggingface.co/depth-anything/DA3-GIANT-1.1", "about": ""},
    {"key": "mv_giant", "part": "metaview", "folder": "depthanything3/DA3-GIANT-1.1", "label": "MetaView depth (3D)",
     "names": ["model.safetensors"], "gb": 4.5, "optional": True, "url": HF % ("depth-anything/DA3-GIANT-1.1", "model.safetensors"),
     "page": "https://huggingface.co/depth-anything/DA3-GIANT-1.1", "about": "Reads the 3D shape of your picture."},
    {"key": "mv_depth_cfg", "part": "metaview", "folder": "depthanything3/DA3NESTED-GIANT-LARGE-1.1", "label": "MetaView depth",
     "names": ["config.json"], "gb": 0.0, "optional": True, "url": HF % ("depth-anything/DA3NESTED-GIANT-LARGE-1.1", "config.json"),
     "page": "https://huggingface.co/depth-anything/DA3NESTED-GIANT-LARGE-1.1", "about": ""},
    {"key": "mv_depth", "part": "metaview", "folder": "depthanything3/DA3NESTED-GIANT-LARGE-1.1", "label": "MetaView depth",
     "names": ["model.safetensors"], "gb": 6.0, "optional": True, "url": HF % ("depth-anything/DA3NESTED-GIANT-LARGE-1.1", "model.safetensors"),
     "page": "https://huggingface.co/depth-anything/DA3NESTED-GIANT-LARGE-1.1", "about": "Reads how far each part is."},
    {"key": "flux1", "part": "juice", "folder": "diffusion_models", "label": "Finishing model",
     "names": ["flux1-dev-fp8.safetensors", "flux1-dev.safetensors"], "gb": 23.8, "url": None,
     "page": "https://huggingface.co/black-forest-labs/FLUX.1-dev",
     "about": "Adds atmosphere in the finishing pass."},
    {"key": "t5", "part": "juice", "folder": "text_encoders", "label": "Finishing prompt reader",
     "names": ["t5xxl_fp8_e4m3fn.safetensors", "t5xxl_fp8_e4m3fn_scaled.safetensors", "t5xxl_fp16.safetensors"],
     "gb": 4.9, "url": HF % ("comfyanonymous/flux_text_encoders", "t5xxl_fp8_e4m3fn.safetensors"),
     "page": "https://huggingface.co/comfyanonymous/flux_text_encoders", "about": "Understands what you type, for the finishing pass."},
    {"key": "clipl", "part": "juice", "folder": "text_encoders", "label": "Finishing prompt reader 2",
     "names": ["clip_l.safetensors"], "gb": 0.25,
     "url": HF % ("comfyanonymous/flux_text_encoders", "clip_l.safetensors"),
     "page": "https://huggingface.co/comfyanonymous/flux_text_encoders", "about": "Understands what you type, for the finishing pass."},
    {"key": "vae1", "part": "juice", "folder": "vae", "label": "Finishing decoder",
     "names": ["ae.safetensors", "flux1-vae.safetensors"], "gb": 0.34,
     "url": HF % ("Comfy-Org/Lumina_Image_2.0_Repackaged", "split_files/vae/ae.safetensors"),
     "page": "https://huggingface.co/black-forest-labs/FLUX.1-dev", "about": "Turns the finishing pass's work into a picture."},
]


def find(key, settings=None):
    """Path of a model file in the Studio folder, or None."""
    spec = next(f for f in FILES if f["key"] == key)
    folder = os.path.join(models_dir(settings), spec["folder"])
    for n in spec["names"]:
        p = os.path.join(folder, n)
        if os.path.isfile(p):
            return p
    return None


def loras(settings=None):
    """LoRA files in the Studio folder, with the model family each was made
    for (read from the file itself)."""
    folder = os.path.join(models_dir(settings), "loras")
    out = []
    if os.path.isdir(folder):
        for n in sorted(os.listdir(folder)):
            if n.endswith(".safetensors"):
                p = os.path.join(folder, n)
                # Studio's own helpers (design lock, speed-up) aren't styles to pick.
                builtin = any(n in f["names"] for f in FILES if f["folder"] == "loras") or n in RETIRED
                out.append({"name": n, "label": friendly_name(n), "family": lora_family(p),
                            "gb": round(os.path.getsize(p) / 1e9, 2), "builtin": builtin})
    return out


def friendly_name(file_name):
    """A LoRA's name for people: no extension, no version tags, no hashes."""
    stem = os.path.splitext(file_name)[0]
    if re.fullmatch(r"(?i)klein[-_ ]?consistency", stem):
        return "Design lock"
    if re.match(r"(?i)^(libenc|liblib)[-_]?[0-9a-f]{16,}$", stem) or re.fullmatch(r"[0-9a-f]{20,}", stem):
        return "Liblib style " + stem[-4:].upper()
    stem = re.sub(r"[_-]+", " ", stem)
    stem = re.sub(r"(?i)\b(v\d+(\.\d+)*|fp8|fp16|bf16|lora|safetensors|enhanced edition)\b", "", stem)
    stem = re.sub(r"\s+", " ", stem).strip(" .")
    return (stem[:1].upper() + stem[1:]) if stem else file_name


def lora_family(path):
    """'klein9b', 'klein4b', 'flux1', 'sdxl', 'sd15' or 'unknown', from the
    LoRA's own layout: names and sizes of the layers it changes."""
    try:
        with open(path, "rb") as fh:
            n = struct.unpack("<Q", fh.read(8))[0]
            if n > 50_000_000:
                return "unknown"
            head = json.loads(fh.read(n))
    except Exception:
        return "unknown"
    meta = head.pop("__metadata__", None) or {}
    if meta.get("provider") == "liblib" or "liblibai_model_version_id" in meta:
        # Downloaded from Liblib in its locked form: the weights are scrambled and
        # only Liblib's own app can use them (anywhere else they give black pictures).
        return "locked"
    keys = list(head)
    joined = " ".join(keys[:4000])
    flux_like = any(t in joined for t in ("double_blocks", "single_blocks", "single_transformer_blocks",
                                              "transformer.transformer_blocks"))
    if not flux_like and ("input_blocks" in joined or "down_blocks" in joined or "lora_te" in joined):
        dims = {v["shape"][-1] for k, v in head.items() if "attn2" in k and ("down" in k or "lora_A" in k)}
        return "sdxl" if 2048 in dims else "sd15"
    hidden = 0
    for k in keys:
        if ("lora_down" in k or "lora_A" in k) and ("attn" in k or "qkv" in k) and "lora_te" not in k:
            hidden = head[k]["shape"][-1]
            break
    if not hidden and flux_like:
        for k in keys:
            if ("lora_down" in k or "lora_A" in k) and "lora_te" not in k and re.search(r"(single|double)_", k):
                hidden = head[k]["shape"][-1]
                break
    double = {int(m.group(1)) for k in keys for m in [re.search(r"(?:double_blocks|transformer\.transformer_blocks)[._](\d+)[._]", k)] if m}
    if hidden == 4096:
        return "klein9b"
    if hidden == 3072 and len(double) >= 15:
        return "flux1"
    if hidden == 3072 and 0 < len(double) <= 8:
        return "klein4b"
    if hidden == 3072:
        return "flux1"
    return "unknown"


FAMILY_LABEL = {"klein9b": "FLUX.2 Klein 9B", "klein4b": "FLUX.2 Klein 4B", "flux1": "Flux.1",
                "sdxl": "SDXL", "sd15": "SD 1.5", "unknown": "unknown model"}


TIERS = {"best": "Best quality", "good": "Good quality"}
# Tested on real sketches on the user's PC (Nov 2026): without this wording the
# model tends to a flat, hazy look, and 6 steps are clearly crisper than 4.
CRISP = ("A professional photograph: crisp sharp focus, rich contrast, true-to-life colours, "
         "detailed real materials and textures, no haze.")
STEPS = 6
# Files from options that were tried and removed: never offered as styles.
RETIRED = ("Klein-9B-distill-speedup.safetensors",)


def in_tier(f, t):
    """Is file spec (or status row) `f` part of quality tier `t`? Shared files have no tier."""
    ft = f.get("tier")
    return ft is None or ft == t or (isinstance(ft, (tuple, list)) and t in ft)


def flux3_ready(settings=None):
    """FLUX 3 Image Klein is used when its two files and the shared decoder are here."""
    return sys.platform != "darwin" and all(_have(k, settings) for k in ("flux3", "qwen3vl", "vae2"))


def qwenedit_ready(settings=None):
    return sys.platform != "darwin" and all(_have(k, settings) for k in ("qie", "qie_te", "qie_vae", "qie_fast"))


MV_NODES = ("https://github.com/EnviralDesign/comfyUI-enviral-design-node-pack/archive/"
            "3a95f3bc3314976abdb74f9c54a186a1bb0ab988.zip")
MV_NODES_DIR = "comfyUI-enviral-design-node-pack"
MV_PACKAGES = ["addict", "omegaconf", "einops", "opencv-python-headless", "scipy", "color-matcher"]
MV_TRIGGER = "\u955c\u5934\u89c6\u89d2\u8f6c\u5230\u6307\u5b9a\u4f4d\u7f6e"   # its fixed trigger: "move the camera to the set viewpoint"


def metaview_nodes_dir():
    return os.path.join(portable_dir(), "ComfyUI", "custom_nodes", MV_NODES_DIR)


def angles_ready(settings=None):
    return qwenedit_ready(settings) and _have("qie_angles", settings)


# The car's own left and right (tested Nov 2026 on a Kia: "front-right" and "back-right" showed those corners).
ANGLE_AZ = {"front": "front view", "front-right": "front-right quarter view", "right": "right side view",
            "rear-right": "back-right quarter view", "rear": "back view", "rear-left": "back-left quarter view",
            "left": "left side view", "front-left": "front-left quarter view"}


def angles_text(target, pitch=0.0, dist=0.0):
    """The Camera angles LoRA's own wording: <sks> azimuth elevation distance."""
    p = float(pitch)
    elev = ("high-angle shot" if p >= 55 else "elevated shot" if p >= 15 else "low-angle shot" if p <= -12 else "eye-level shot")
    d = float(dist)
    far = "close-up" if d <= -0.25 else "wide shot" if d >= 0.25 else "medium shot"
    return "<sks> %s %s %s" % (ANGLE_AZ.get(target, "front view"), elev, far)


def metaview_ready(settings=None):
    return (sys.platform != "darwin" and os.path.isdir(metaview_nodes_dir())
            and all(_have(k, settings) for k in ("mv", "mv_giant", "mv_giant_cfg", "mv_depth", "mv_depth_cfg", "qie_te", "qie_vae")))


def metaview_prompt(settings, image, yaw, pitch, seed=None, width=0, height=0, steps=8):
    """MetaView: the picture seen from a camera turned by yaw / pitch degrees
    (the node pack's own example graph)."""
    s = settings
    return {
        "1": {"class_type": "LoadImage", "inputs": {"image": image}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": os.path.basename(find("qie_te", s)), "type": "qwen_image", "device": "default"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": os.path.basename(find("qie_vae", s))}},
        "4": {"class_type": "TextEncodeQwenImageEdit", "inputs": {"clip": ["2", 0], "prompt": MV_TRIGGER, "image": ["1", 0]}},
        "5": {"class_type": "MetaViewDA3Loader", "inputs": {"giant_model": "DA3-GIANT-1.1", "depth_model": "DA3NESTED-GIANT-LARGE-1.1"}},
        "6": {"class_type": "MetaView3DConditioning", "inputs": {"conditioning": ["4", 0], "da3_model": ["5", 0], "image": ["1", 0],
                                                                 "yaw": float(yaw), "pitch": float(pitch), "radius": 0.0,
                                                                 "auto_radius": True, "vae": ["3", 0],
                                                                 "width": int(width), "height": int(height)}},
        "7": {"class_type": "MetaViewModelLoader", "inputs": {"model_name": os.path.basename(find("mv", s))}},
        "8": {"class_type": "TextEncodeQwenImageEdit", "inputs": {"clip": ["2", 0], "prompt": ""}},
        "12": {"class_type": "MetaViewSigmas", "inputs": {"steps": int(steps), "latent": ["6", 1]}},
        "13": {"class_type": "KSamplerSelect", "inputs": {"sampler_name": "euler"}},
        "9": {"class_type": "SamplerCustom", "inputs": {"model": ["7", 0], "add_noise": True,
                                                        "noise_seed": int(seed if seed is not None else random.randint(1, 2**48)),
                                                        "cfg": 1.0, "positive": ["6", 0], "negative": ["8", 0], "sampler": ["13", 0],
                                                        "sigmas": ["12", 0], "latent_image": ["6", 1]}},
        "10": {"class_type": "VAEDecode", "inputs": {"samples": ["9", 0], "vae": ["3", 0]}},
        "11": {"class_type": "SaveImage", "inputs": {"images": ["10", 0], "filename_prefix": "VistiqStudio"}},
    }


def use_qwenedit(settings=None):
    """Qwen makes the pictures when it is here and chosen in Settings (Qwen Image Edit 2511, or
    Qwen-Image 2.1, which uses the same wording; 3D views always use 2511)."""
    e = settings.get("studio_engine") if settings else ""
    return (e == "qwenedit" and qwenedit_ready(settings)) or (e == "qwen21" and q21_ready(settings))


def workflow_ready(settings=None):
    """Pranay's own ComfyUI workflow (Nov 2026): FLUX.2 Klein 9B + Klein-consistency 0.8, 2 MP, 4 steps."""
    return sys.platform != "darwin" and all(_have(k, settings) for k in ("klein", "qwen", "vae2", "consistency"))


def workflow_prompt(settings, image, text, seed, megapixels=2.0, guidance=4.0, keep=0.8, steps=4):
    """Exactly the user's ComfyUI graph (Akos sketch_to_photo_render Flux2): the picture scaled to 2 MP,
    encoded, decoded and measured; the original scaled to that size as the reference latent; Klein 9B
    with Klein-consistency 0.8; FluxGuidance 4; empty negative; euler/simple, 4 steps, cfg 1."""
    s = settings
    return {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": os.path.basename(find("klein", s)), "weight_dtype": "default"}},
        "4": {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["1", 0], "lora_name": os.path.basename(find("consistency", s)),
                                                                "strength_model": float(keep)}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": os.path.basename(find("qwen", s)), "type": "flux2", "device": "default"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": os.path.basename(find("vae2", s))}},
        "10": {"class_type": "LoadImage", "inputs": {"image": image}},
        "11": {"class_type": "ImageScaleToTotalPixels", "inputs": {"image": ["10", 0], "upscale_method": "lanczos",
                                                                    "megapixels": float(megapixels), "resolution_steps": 1}},
        "12": {"class_type": "VAEEncode", "inputs": {"pixels": ["11", 0], "vae": ["3", 0]}},
        "13": {"class_type": "VAEDecode", "inputs": {"samples": ["12", 0], "vae": ["3", 0]}},
        "14": {"class_type": "GetImageSize", "inputs": {"image": ["13", 0]}},
        "15": {"class_type": "ImageScale", "inputs": {"image": ["10", 0], "upscale_method": "lanczos", "width": ["14", 0],
                                                       "height": ["14", 1], "crop": "center"}},
        "16": {"class_type": "VAEEncode", "inputs": {"pixels": ["15", 0], "vae": ["3", 0]}},
        "20": {"class_type": "CLIPTextEncode", "inputs": {"text": text, "clip": ["2", 0]}},
        "21": {"class_type": "ReferenceLatent", "inputs": {"conditioning": ["20", 0], "latent": ["16", 0]}},
        "22": {"class_type": "FluxGuidance", "inputs": {"conditioning": ["21", 0], "guidance": float(guidance)}},
        "23": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["20", 0]}},
        "31": {"class_type": "EmptyFlux2LatentImage", "inputs": {"width": ["14", 0], "height": ["14", 1], "batch_size": 1}},
        "40": {"class_type": "KSampler", "inputs": {"model": ["4", 0], "positive": ["22", 0], "negative": ["23", 0],
                                                    "latent_image": ["31", 0], "seed": int(seed), "steps": int(steps),
                                                    "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "denoise": 1.0}},
        "41": {"class_type": "VAEDecode", "inputs": {"samples": ["40", 0], "vae": ["3", 0]}},
        "42": {"class_type": "SaveImage", "inputs": {"images": ["41", 0], "filename_prefix": "VistiqStudio"}},
    }


def fibo_ready(settings=None):
    return sys.platform != "darwin" and all(_have(k, settings) for k in ("fibo", "fibo_te", "vae2"))


def fibo_prompt(settings, image, text, seed, megapixels=1.0, steps=4):
    """Bria Fibo 2.0 Edit Turbo: the picture and the instruction, 4 steps (ComfyUI's own node)."""
    s = settings
    import math as _m
    return {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": os.path.basename(find("fibo", s)), "weight_dtype": "default"}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": os.path.basename(find("fibo_te", s)), "type": "fibo2", "device": "default"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": os.path.basename(find("vae2", s))}},
        "10": {"class_type": "LoadImage", "inputs": {"image": image}},
        "11": {"class_type": "ImageScaleToTotalPixels", "inputs": {"image": ["10", 0], "upscale_method": "lanczos",
                                                                    "megapixels": float(megapixels), "resolution_steps": 16}},
        "12": {"class_type": "GetImageSize", "inputs": {"image": ["11", 0]}},
        "20": {"class_type": "TextEncodeFibo2", "inputs": {"clip": ["2", 0], "prompt": text, "negative_prompt": "",
                                                           "vae": ["3", 0], "images.image_1": ["11", 0],
                                                           "width": ["12", 0], "height": ["12", 1], "batch_size": 1}},
        "40": {"class_type": "KSampler", "inputs": {"model": ["1", 0], "positive": ["20", 0], "negative": ["20", 1],
                                                    "latent_image": ["20", 2], "seed": int(seed), "steps": int(steps),
                                                    "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "denoise": 1.0}},
        "41": {"class_type": "VAEDecode", "inputs": {"samples": ["40", 0], "vae": ["3", 0]}},
        "42": {"class_type": "SaveImage", "inputs": {"images": ["41", 0], "filename_prefix": "VistiqStudio"}},
    }


def q21_ready(settings=None):
    return sys.platform != "darwin" and all(_have(k, settings) for k in ("q21", "q21_te", "q21_vae"))


def use_q21(settings=None):
    """Qwen-Image 2.1 draws Create and Instant render (chosen in Settings)."""
    return bool(settings and settings.get("studio_engine") == "qwen21") and q21_ready(settings)


# Output size (Create's Size button): the most megapixels any pass draws. 2K and 4K keep the full passes
# (4K then goes to Upscale ×2); 512 and 1K draw smaller, for fast tries.
RES_CAP = {"512": 0.27, "1k": 1.05}


def cap_megapixels(prompt, res):
    """Holds every picture a graph draws to the chosen output size (ImageScaleToTotalPixels nodes)."""
    cap = RES_CAP.get(res or "")
    if not cap or not isinstance(prompt, dict):
        return prompt
    for node in prompt.values():
        if isinstance(node, dict) and node.get("class_type") == "ImageScaleToTotalPixels":
            node["inputs"]["megapixels"] = min(float(node["inputs"].get("megapixels") or cap), cap)
    return prompt


Q21_MP = 2.0          # native up to 2K; the picture is drawn at its own shape
Q21_MP_SHAPE = 1.4    # with the CGI finish after it (which draws at 3.2 MP), the shape needs less: faster
Q21_CTRL = 0.0        # ControlNet on the sketch's lines: off (Consistency + wording already hold the shape, tested Nov 2026)
Q21_CONS = 0.6        # Consistency LoRA: 1.0 kept the pencil hatching, 0.75 sometimes returned the sketch; 0.6 exact and clean
# Qwen-Image 2.1 keeps a sketch a sketch unless told plainly (tested Nov 2026: with this, exact shape and photographic)
Q21_PHOTO = ("Turn this picture (a sketch or a rough render) into a photorealistic photograph of the real, finished "
             "{what}: {surf}, real glass and real lamps. Remove every pencil line, hatching stroke, signature, "
             "watermark, interface overlay and paper texture. ")
QE_FINISH = ("Picture 1 already has the exact design: keep its shape, proportions, framing, every line, opening "
             "and part exactly. Make it a crisp, realistic CGI press photograph: real materials with crisp "
             "reflections (deep clear-coat paint, leather, glass, metal, rubber), sharp highlights along every edge and "
             "line, rich contrast.")
QE_FINISH_KEEP = ("Keep the setting, background, light direction and camera of picture 1 exactly; do not turn, move "
                  "or mirror the car. Add no logos or text that are not in picture 1.")
Q21_CTRL_END = 0.7    # the lines lead the first 70 % of the steps; the finish stays free


def q21_prompt(settings, images, text, seed=None, megapixels=Q21_MP, steps=None, consistency=1.0, fast=True,
               control=0.0, control_end=Q21_CTRL_END, control_mode="canny"):
    """Qwen-Image 2.1 edit (ComfyUI's template, without the prompt enhancer). images[0] is the picture
    worked on (the result takes its exact size); up to two more are references.
    consistency: the Consistency LoRA (keeps the edit on the original frame).
    control: the Fun ControlNet on the picture's lines (canny edges, or the sketch inverted)."""
    s = settings
    fast = fast and bool(find("q21_fast", s))
    p = {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": os.path.basename(find("q21", s)), "weight_dtype": "default"}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": os.path.basename(find("q21_te", s)), "type": "qwen_image",
                                                       "device": "default"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": os.path.basename(find("q21_vae", s))}},
    }
    model = ["1", 0]
    if fast:
        p["4"] = {"class_type": "LoraLoaderModelOnly", "inputs": {"model": model, "lora_name": os.path.basename(find("q21_fast", s)),
                                                                    "strength_model": 1.0}}
        model = ["4", 0]
    if consistency and find("q21_cons", s):
        p["6"] = {"class_type": "LoraLoaderModelOnly", "inputs": {"model": model, "lora_name": os.path.basename(find("q21_cons", s)),
                                                                    "strength_model": float(consistency)}}
        model = ["6", 0]
    enc = {"clip": ["2", 0], "prompt": text, "negative_prompt": "", "vae": ["3", 0], "resolution": 0}
    imgs = images[:3]
    for i, im in enumerate(imgs):
        load, scale = str(10 + 2 * i), str(11 + 2 * i)
        p[load] = {"class_type": "LoadImage", "inputs": {"image": im}}
        p[scale] = {"class_type": "ImageScaleToTotalPixels",
                    "inputs": {"image": [load, 0], "upscale_method": "lanczos",
                               "megapixels": float(megapixels if i == 0 else min(megapixels, 1.0)), "resolution_steps": 32}}
        enc["images.image_%d" % (i + 1)] = [scale, 0]
    if control and find("q21_ctrl", s):
        if control_mode == "invert":
            p["31"] = {"class_type": "ImageInvert", "inputs": {"image": ["11", 0]}}
        else:
            p["31"] = {"class_type": "Canny", "inputs": {"image": ["11", 0], "low_threshold": 0.2, "high_threshold": 0.5}}
        p["32"] = {"class_type": "ModelPatchLoader", "inputs": {"name": os.path.basename(find("q21_ctrl", s))}}
        p["33"] = {"class_type": "QwenImageDiffsynthControlnet",
                   "inputs": {"model": model, "model_patch": ["32", 0], "vae": ["3", 0], "image": ["31", 0],
                              "strength": float(control), "start_percent": 0.0, "end_percent": float(control_end)}}
        model = ["33", 0]
    p["20"] = {"class_type": "TextEncodeQwenImage21", "inputs": enc}
    p.update({
        "40": {"class_type": "KSampler",
               "inputs": {"model": model, "positive": ["20", 0], "negative": ["20", 1], "latent_image": ["20", 2],
                          "seed": int(seed if seed is not None else random.randint(1, 2**48)),
                          "steps": int(steps or (8 if fast else 25)), "cfg": 1.0, "sampler_name": "euler",
                          "scheduler": "simple", "denoise": 1.0}},
        "41": {"class_type": "VAEDecode", "inputs": {"samples": ["40", 0], "vae": ["3", 0]}},
        "42": {"class_type": "SaveImage", "inputs": {"images": ["41", 0], "filename_prefix": "VistiqStudio"}},
    })
    return p


QE_MP = 3.2          # tested Nov 2026: 3.2 MP is crisp (logos, edges, textures) and still whole; 1.4 was soft
QE_MP_MIN = 1.0
QE_STEPS = 4


def qwenedit_prompt(settings, images, text, seed=None, frame=0, megapixels=QE_MP, steps=QE_STEPS, ref_latent=True,
                    ref_mp=1.0, angles=0.0, realism=0.0):
    """Qwen Image Edit 2511 with its 4-step speed-up (ComfyUI's own template,
    minus the extras). images[0] is the picture worked on; up to two more are
    references. `frame`: the image whose size the result takes.
    ref_latent: the model gets the pictures at the size it draws (ReferenceLatent). The
    stock encode node shrinks them to about 1 MP while we draw at ~3 MP; the mismatch made
    results zoom out (a wider, more distant view than the sketch, Nov 2026)."""
    s = settings
    p = {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": os.path.basename(find("qie", s)), "weight_dtype": "default"}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": os.path.basename(find("qie_te", s)), "type": "qwen_image",
                                                       "device": "default"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": os.path.basename(find("qie_vae", s))}},
        "4": {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["1", 0], "lora_name": os.path.basename(find("qie_fast", s)),
                                                                "strength_model": 1.0}},
        "5": {"class_type": "ModelSamplingAuraFlow", "inputs": {"model": ["4", 0], "shift": 3.1}},
    }
    if angles:
        p["6"] = {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["4", 0], "lora_name": os.path.basename(find("qie_angles", s)),
                                                                    "strength_model": float(angles)}}
        p["5"]["inputs"]["model"] = ["6", 0]
    if realism:      # Anything2Real: sketches and illustrations to photographs, composition kept
        prev = p["5"]["inputs"]["model"]
        p["7"] = {"class_type": "LoraLoaderModelOnly", "inputs": {"model": prev, "lora_name": os.path.basename(find("qie_real", s)),
                                                                    "strength_model": float(realism)}}
        p["5"]["inputs"]["model"] = ["7", 0]
    enc = {"clip": ["2", 0], "prompt": text}
    if not ref_latent:
        enc["vae"] = ["3", 0]
    imgs = images[:3]
    fi = frame if frame < len(imgs) else 0
    for i, im in enumerate(imgs):
        load, scale = str(10 + 2 * i), str(11 + 2 * i)
        p[load] = {"class_type": "LoadImage", "inputs": {"image": im}}
        # The picture worked on (and the one whose size the result takes) at the drawing size;
        # other references smaller (they only lend a look).
        mp = megapixels if (i == 0 or i == fi or not ref_latent) else min(megapixels, ref_mp)
        p[scale] = {"class_type": "ImageScaleToTotalPixels",
                    "inputs": {"image": [load, 0], "upscale_method": "lanczos", "megapixels": float(mp),
                               "resolution_steps": 16}}
        enc["image%d" % (i + 1)] = [scale, 0]
    p["20"] = {"class_type": "TextEncodeQwenImageEditPlus", "inputs": enc}
    pos = ["20", 0]
    if ref_latent:
        for i in range(len(imgs)):
            e, r = str(50 + 2 * i), str(51 + 2 * i)
            p[e] = {"class_type": "VAEEncode", "inputs": {"pixels": [str(11 + 2 * i), 0], "vae": ["3", 0]}}
            p[r] = {"class_type": "ReferenceLatent", "inputs": {"conditioning": pos, "latent": [e, 0]}}
            pos = [r, 0]
        latent = [str(50 + 2 * fi), 0]
    else:
        p["30"] = {"class_type": "VAEEncode", "inputs": {"pixels": [str(11 + 2 * fi), 0], "vae": ["3", 0]}}
        latent = ["30", 0]
    p.update({
        "21": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": pos}},
        "40": {"class_type": "KSampler",
               "inputs": {"model": ["5", 0], "positive": pos, "negative": ["21", 0], "latent_image": latent,
                          "seed": int(seed if seed is not None else random.randint(1, 2**48)), "steps": int(steps),
                          "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "denoise": 1.0}},
        "41": {"class_type": "VAEDecode", "inputs": {"samples": ["40", 0], "vae": ["3", 0]}},
        "42": {"class_type": "SaveImage", "inputs": {"images": ["41", 0], "filename_prefix": "VistiqStudio"}},
    })
    return p


# The detail pass (on by default): Qwen draws at about 1.4 MP, so small parts (logos,
# text, stitching) come out soft. The result is redrawn at twice the size in
# overlapping parts, each with the same spot of the original when the view is kept.
QE_DETAIL = ("This is one part of a larger photograph. Redraw Picture 1 as a sharp, high-resolution photo: "
             "crisp edges and panel gaps, clean legible logos, text, icons and screen graphics, fine stitching, "
             "perforation and material texture. Change nothing else: exactly the same colours, materials, "
             "lighting, shapes, positions and framing.")
QE_DETAIL_SRC = (" Picture 2 is the same spot of the original design at high resolution: take its logos, text, "
                 "screen graphics, edges and small parts from it, but keep the colours and materials of Picture 1.")
DETAIL_TILE_MP = 1.2
DETAIL_SCALE = 2.0


def detail_boxes(w, h, tile_mp=DETAIL_TILE_MP, overlap=0.18):
    """Overlapping parts covering a w x h picture, each about tile_mp megapixels."""
    import math
    best = None
    for cols in range(1, 9):
        for rows in range(1, 9):
            tw, th = w / cols * (1 + overlap), h / rows * (1 + overlap)
            if tw * th > tile_mp * 1e6 or not (0.45 <= tw / th <= 2.2):
                continue
            if best is None or cols * rows < best[0] * best[1]:
                best = (cols, rows)
    cols, rows = best or (max(1, math.ceil(w / 1100)), max(1, math.ceil(h / 1100)))
    tw = min(w, int(math.ceil(w / cols * (1 + overlap) / 16) * 16))
    th = min(h, int(math.ceil(h / rows * (1 + overlap) / 16) * 16))
    boxes = []
    for r in range(rows):
        for c in range(cols):
            x = 0 if cols == 1 else round(c * (w - tw) / (cols - 1))
            y = 0 if rows == 1 else round(r * (h - th) / (rows - 1))
            boxes.append((x, y, x + tw, y + th))
    return boxes


# 3D: a camera move put into words. The picture reader says which side we see; the
# move then names the view to show ("rear-left three-quarter, from low"), which the
# model follows far better than "orbit 97 degrees". Azimuth: the camera's place around
# the car, clockwise seen from above, 0 = in front.
SIDES = ["front", "front-right", "right", "rear-right", "rear", "rear-left", "left", "front-left"]
SIDE_WORDS = {"front": "straight from the front", "front-right": "front-right three-quarter view",
              "right": "right side view", "rear-right": "rear-right three-quarter view", "rear": "straight from behind",
              "rear-left": "rear-left three-quarter view", "left": "left side view", "front-left": "front-left three-quarter view"}
CABIN_WORDS = {"front": "from the windscreen, looking back into the cabin over the dashboard",
               "front-right": "from the front passenger corner, looking across the cabin",
               "right": "from the open passenger door, looking across the cabin",
               "rear-right": "from behind the passenger seat, looking forward across the cabin",
               "rear": "from the middle of the rear seat, looking forward between the front seats",
               "rear-left": "from behind the driver's seat, looking forward across the cabin",
               "left": "from the open driver's door, looking across the cabin",
               "front-left": "from the driver's front corner, looking across the cabin"}


def parse_medium(answer):
    """sketch or render, from the picture reader's view answer ("" when it didn't say)."""
    m = re.search(r"medium\s*=\s*([a-z]+)", (answer or "").lower())
    return m.group(1) if m and m.group(1) in ("sketch", "render") else ""


def parse_intent(answer):
    """(medium, task) from the reader's intent answer, "" for what it didn't say."""
    a = (answer or "").lower()
    m = re.search(r"medium\s*=\s*([a-z]+)", a)
    t = re.search(r"task\s*=\s*([a-z]+)", a)
    medium = m.group(1) if m and m.group(1) in ("sketch", "render", "photo") else ""
    task = t.group(1) if t and t.group(1) in ("render", "relight", "edit", "scene", "view", "style") else ""
    return medium, task


def model_tag(settings, job=None):
    """Short name of the model that makes this picture, for the file name (Nov 2026)."""
    job = job or {}
    if sys.platform == "darwin":
        from . import macos
        return macos.engine_tag(macos.engine_of(settings, models_dir(settings)))
    if use_qwenedit(settings):
        return "Qwen21" if use_q21(settings) and (job.get("preset") or "") == "sketch" and not job.get("view") else "QwenEdit"
    if flux3_ready(settings):
        return "Flux3"
    return "Klein9B" if tier(settings) == "best" else "Klein4B"


def guess_medium(path):
    """sketch or render from the pixels alone, for when no picture reader runs (a Mac): a drawing is
    mostly white paper with little colour; a photo or CGI is neither (Nov 2026: a wedding photo was
    taken for a sketch on a Mac and re-drawn as an illustration)."""
    try:
        import numpy as np
        im = Image.open(path)
        im.draft("RGB", (256, 256))
        im = im.convert("RGB")
        im.thumbnail((256, 256))
        hsv = np.asarray(im.convert("HSV"), dtype=np.float32) / 255.0
        lum = np.asarray(im.convert("L"), dtype=np.float32)
        paper = float((lum > 225).mean())
        sat = float(hsv[..., 1].mean())
        mid = float(((lum > 60) & (lum < 200)).mean())
        if paper > 0.55 and sat < 0.18:
            return "sketch"
        if paper > 0.35 and sat < 0.10 and mid < 0.45:
            return "sketch"
        return "render"
    except Exception:
        return ""


def parse_view(answer):
    """The picture reader's answer: (kind, side, height), with safe defaults.
    Outside a cabin the side comes from where the nose points in the picture: a car whose
    nose points to the picture's left shows its own left side (and the reverse)."""
    a = (answer or "").lower()
    kind = next((k for k in ("interior", "exterior", "product") if k in a), "exterior")
    m = re.search(r"side\s*=\s*([a-z-]+)", a)
    side = m.group(1) if m and m.group(1) in SIDES else "front-left"
    nose = re.search(r"nose\s*=\s*([a-z]+)", a)
    end = re.search(r"end\s*=\s*([a-z]+)", a)
    nose, end = nose and nose.group(1), end and end.group(1)
    if kind != "interior" and nose:
        if nose == "toward":
            side = "front"
        elif nose == "away":
            side = "rear"
        elif nose in ("left", "right"):
            side = nose if end not in ("front", "rear") else end + "-" + nose
    if kind == "interior" and side == "front":
        # the reader says "front" for almost every cabin picture; looking back from the
        # windscreen is rare, looking forward from the rear seats is the usual view
        side = "rear"
    m = re.search(r"height\s*=\s*([a-z]+)", a)
    height = m.group(1) if m and m.group(1) in ("low", "eye", "high", "top") else "eye"
    return kind, side, height


CABIN_LOOKS = ["toward the windscreen and dashboard", "toward the front passenger corner", "toward the passenger door",
               "toward the rear passenger-side corner", "toward the rear of the cabin", "toward the rear driver-side corner",
               "toward the driver's door", "toward the driver's front corner"]


CABIN_SEES = ["the dashboard, the steering wheel and the windscreen ahead",
              "the passenger side of the dashboard and the passenger door, at an angle",
              "the passenger side: the passenger seat, its door and window",
              "the rear passenger door and the right rear seat",
              "the rear seats and the back window",
              "the rear driver-side door and the left rear seat",
              "the driver's side: the driver's seat, its door and window",
              "the steering wheel, the driver's seat and the driver's door, seen at an angle across the cabin"]


def cabin_words(u, v, look):
    """Inside the cabin: where the camera stands (u: driver side -1 .. passenger side 1,
    v: dashboard -1 .. rear seats 1) and where it looks (degrees, 0 = forward, clockwise)."""
    u, v = float(u), float(v)
    row = ("at the dashboard" if v < -0.5 else "in the front row, between the front seats" if v < 0.1 and abs(u) <= 0.35
           else "in the front row" if v < 0.1 else "just behind the front seats" if v < 0.5 else "in the rear seats")
    side = "" if "between" in row else (" on the driver's side" if u < -0.35 else " on the passenger side" if u > 0.35 else " in the middle")
    k = int(round(float(look) / 45.0)) % 8
    return ("from inside the cabin: the camera stands " + row + side + ", looking " + CABIN_LOOKS[k] +
            "; the new picture shows " + CABIN_SEES[k] + ". The camera has clearly moved: the view is different "
            "from the picture")


def cabin_place(u, v):
    u, v = float(u), float(v)
    side = "driver's side" if u < -0.35 else "passenger side" if u > 0.35 else ""
    if v < -0.5:
        return "the dashboard" + (" on the " + side if side else "")
    if v < 0.1:   # the camera is where a person's eyes are, not looking at the seat from behind
        return ("the driver's head position, as if sitting in the driver's seat" if u < -0.35 else
                "the front passenger's head position, as if sitting in the passenger seat" if u > 0.35 else
                "between the front seats, at head height")
    if v < 0.5:
        return "just behind the front seats" + (" on the " + side if side else ", in the middle")
    return "the rear seats" + (" on the " + side if side else ", in the middle")


def cabin_move(base_side, u, v, look, height):
    """Inside a cabin the model follows a relative move from the picture's camera ("turn the
    camera 45 degrees to the left and move it to the front passenger seat"), not a place
    named on its own (tested Nov 2026: named places left the view unchanged)."""
    import math
    az = math.radians(SIDES.index(base_side if base_side in SIDES else "rear") * 45)
    bu, bv, blook = math.sin(az) * 30 / 38.0, -math.cos(az) * 62 / 82.0, (math.degrees(az) + 180) % 360
    turn = int(round(((float(look) - blook + 540) % 360 - 180) / 15.0)) * 15
    k = int(round(float(look) / 45.0)) % 8
    parts = []
    if abs(turn) >= 15:
        parts.append("Turn the camera %d degrees to the %s" % (abs(turn), "right" if turn > 0 else "left"))
    here, there = cabin_place(bu, bv), cabin_place(u, v)
    if there != here or math.hypot(float(u) - bu, float(v) - bv) > 0.3:
        parts.append(("and move it to " if parts else "Move the camera to ") + there)
    if not parts:
        parts.append("Keep the camera where it is")
    hs = ("" if height == "from eye level" else ", raise it and look down" if "above" in height or "raised" in height
          else ", lower it and look up")
    return (" ".join(parts) + hs + ", so it looks " + CABIN_LOOKS[k] + ": the new picture shows " + CABIN_SEES[k] +
            ". Same car interior, same design, materials and colours.")


def view_words(kind, side, yaw, pitch, dist=0.0, lens="normal", target=None, design="", cabin=None):
    """Words for the view after turning the camera by yaw (dragging right brings the
    picture's left side forward) and pitch degrees, or straight to `target` (a side).
    `design`: the picture reader's description of the design, so the new view keeps it."""
    if target not in SIDES:
        az = (SIDES.index(side) * 45 - float(yaw)) % 360
        target = SIDES[int(round(az / 45.0)) % 8]
    p = float(pitch)
    # 50 degrees made an almost top view (tested Nov 2026): "from above" is a raised camera
    # that still shows the side; only a very high setting looks steeply down.
    height = ("from high above, looking down at it" if p >= 55 else
              "from a slightly raised camera, a little above it, looking down a little, the side still fully visible" if p >= 15
              else "from a low camera close to the ground, looking up at it" if p <= -12 else "from eye level")
    if kind == "interior":
        # where to go: the plan's free camera, or a named spot on the ring round the cabin looking across it
        import math
        if cabin:
            u, v, lk = cabin.get("u", 0), cabin.get("v", 0), cabin.get("look", 0)
        else:
            az = math.radians(SIDES.index(target) * 45)
            u, v, lk = math.sin(az) * 30 / 38.0, -math.cos(az) * 62 / 82.0, (SIDES.index(target) * 45 + 180) % 360
        move = cabin_move(side, u, v, lk, height)
        extra = []
        if lens == "wide":
            extra.append("Use a wide-angle lens.")
        elif lens == "tele":
            extra.append("Use a long lens.")
        design = " ".join((design or "").split()).strip()
        return (move + (" The interior: " + design if design else "") + (" " + " ".join(extra) if extra else "") +
                " Add no logos, badges or text that are not in the picture."), target
    else:
        where = "the " + SIDE_WORDS[target] + ", " + height
    extra = []
    if dist <= -0.25:
        extra.append("closer in")
    elif dist >= 0.25:
        extra.append("from further back, showing more around it")
    if lens == "wide":
        extra.append("wide-angle lens")
    elif lens == "tele":
        extra.append("long lens, flat perspective")
    design = " ".join((design or "").split()).strip()
    if design and design[-1] not in ".!?":
        design += "."
    # The whole subject in the frame (Nov 2026: a seat's front view showed only its headrest).
    frame = "" if dist <= -0.25 else " The whole subject is in the picture, complete and centred, with some space around it."
    return ("Show this exact same design from a new camera: " + where + (", " + ", ".join(extra) if extra else "") + "." + frame + " " +
            ("The design: " + design + " " if design else "") +
            # Generic on purpose (Nov 2026): naming a grille and wheels drew a car's face onto a seat.
            "It is the same subject as in the picture, whatever it is (a seat, a cabin, a car, a building, a product, "
            "a person); it does not turn into anything else. Keep every part exactly as designed: the same "
            "proportions, silhouette, shapes, details, surfaces and colours; only the camera moves. Keep the "
            "picture's look exactly: the same kind of image, materials, colours and light. Parts that were hidden "
            "are completed to match the design. Add no new objects, logos, badges or text that are not in the "
            "picture."), target


QE_INSTANT = ("Turn this design sketch into a finished, photorealistic CGI render, like a car maker's studio "
              "visualization: every drawn shape becomes the real part it stands for, built with real materials, glass, "
              "panel gaps and stitching; parts the sketch only hints at are completed. Keep the design, proportions, "
              "colour scheme and camera view. No sketch lines remain. Keep the exact framing, lens and perspective "
              "of the picture: every part stays the same size and in the same place, nothing new appears at the "
              "edges. Each part keeps exactly the colour it is painted (dark blue stays dark blue, tan stays tan); "
              "add no wood, chrome or colours that are not in the picture. Where the picture is only lines, use a "
              "calm, premium two-tone scheme. Add no logos, badges, brand marks or text that are not drawn; the "
              "steering wheel hub stays plain.")
# The renders came out clean but flat and static (Nov 2026, next to Vizcom). Juicy press-photo looks,
# after the person's own references; each render takes one (variations differ). The design stays.
QE_KEEP_DRAWN = ("The design is exactly the picture's: same proportions, silhouette, lamp graphics, grille, wheels, "
                 "surfaces and every line; only light, materials and setting are added.")
# Nov 2026: interiors bright and readable (the person: "avoid dark CGI, the whole design visible with soft bounce
# light"). The night look only comes when asked for (QE_NIGHT).
QE_INT_BRIGHT = ("Bright, airy exposure: soft bounce light from the windows and pale surfaces fills every corner of the "
                 "cabin, open shadows, the whole design and every material clearly visible; never dark, moody or murky.")
QE_JUICE_INT = [
    ("Premium car-maker interior photograph at golden hour: warm low sunlight streams in and glows on leather and "
     "brushed metal, soft warm bounce light fills the cabin; perforated, stitched leather with visible grain, knurled "
     "and brushed aluminium, glossy glass screens with reflections; through the windows a softly blurred warm landscape."),
    ("Premium car-maker interior photograph in bright natural daylight: sun streams through the windows and glass roof, "
     "soft sun patches and light bouncing off the seats and dashboard, clean airy contrast, fine leather grain and "
     "stitching, satin metal, glossy trims; outside, a bright, softly blurred mountain and desert landscape."),
    # after the person's Unreal/press CGI references (Lincoln, Rivian, Hummer, concept cabin)
    ("Premium car-maker interior photograph in soft overcast daylight, like an Unreal Engine press render: bright, even "
     "light floods in through the windscreen and side glass, gentle shadows, clean high-key contrast; quilted and "
     "perforated leather with fine stitching, soft-touch dashboard skins, satin and brushed metal accents with crisp edge "
     "highlights, glossy black screens; outside, a bright, softly blurred green landscape."),
    ("Car-maker interior film frame, like a real-time CGI concept film: soft sunlight from one side catches the steering "
     "wheel, console and dashboard edges while gentle bounce light keeps the rest of the cabin bright and readable; fine "
     "grain on leather and fabric, satin metal with long soft reflections; outside, a softly blurred city street with "
     "stone buildings; shallow depth of field."),
]
QE_JUICE_EXT = [
    ("Cinematic premium car-maker launch photograph: the car stands on a polished, slightly wet stone floor that mirrors it, "
     "in front of a modern architectural wall of tall panels glowing with warm golden light; crisp, long reflections flow "
     "along the body, glowing lamp graphics, a deep soft contact shadow, rich contrast and depth."),
    ("Premium car-maker press photograph in clear daylight by a calm mountain lake: snow-capped peaks reflected in still "
     "water behind, the car on a pale concrete apron with a crisp sun shadow, clean bright reflections on the paint and "
     "glass, rich detail in wheels and lamps."),
    ("Premium car-maker studio photograph at dusk: the car on a vast glossy floor that reflects it, under a soft gradient "
     "sky from warm horizon to blue, gentle rim light tracing the body lines, glowing lamps, deep contact shadow."),
    # Nov 2026: after the person's Unreal/press CGI references (salt flat, parking deck, golden haze, warehouse).
    ("Premium car-maker press photograph on a vast white salt flat under hard midday sun and a deep blue sky with thin "
     "clouds, low mountains on the horizon: crisp dark shadow under the car, sharp sky reflections on the paint and "
     "glass, deep metallic flake in the paint, bright lamp graphics, rich detail in wheels and tyres."),
    ("Moody car-maker campaign photograph in a concrete parking deck: low-key light, one hard shaft of daylight falls "
     "across the floor and catches the front of the car, the rest in deep shade, glowing lamp graphics, crisp highlights "
     "along the body lines, glossy paint, dark concrete pillars and ceiling."),
    ("Car-maker launch film frame in warm, hazy golden backlight: low sun behind the car blooms over the roofline, soft "
     "golden haze, a long soft shadow toward the camera, satin paint with smooth warm gradients, a wall of tall "
     "vertical metal fins and distant hills fading into the haze behind."),
    ("Dramatic car-maker CGI render in a dark industrial hall: a large softly lit wall panel behind the car and a few "
     "overhead spotlights, a warm glow on the floor under the car, crisp silver-blue reflections running along the "
     "body, polished dark concrete floor with soft reflections, deep contrast."),
]
QE_CLEAN = ("Clean, brand-new surfaces: leather and fabric smooth and evenly coloured, no stains, smudges, "
            "fingerprints, blotches or mottled texture; crisp, sharp detail.")
# Plain "night" made a starry, blue-washed, neon look (tested Nov 2026). This reads like a real press photo.
# Ambient light is never direct (the person, Nov 2026): a soft, indirect wash from hidden sources, never a lit line.
QE_NIGHT = ("Make it a night photo like a premium car maker's launch image: subtle, indirect ambient light, soft warm "
            "light washing gently onto the door panels, dashboard and footwells from sources hidden behind the trims; the "
            "light sources themselves are never visible, no glowing strips, lines or tubes. Soft roof downlights and the "
            "screens' glow add gentle bounce light so every material and colour stays clearly visible; outside the "
            "windows a calm landscape under a deep blue night sky; balanced exposure, rich detail, clean reflections, "
            "not dark or murky.")
NIGHT_WORDS = re.compile(r"\b(night|nighttime|night-time|evening|dusk|after dark|midnight)\b", re.I)
NIGHT_OWN = re.compile(r"\b(neon|stars?|starry|starlight|cyberpunk)\b", re.I)


QE_NIGHT_EXT = ("Make it a night photo like a premium car maker's launch image: the same car and setting at night, "
                "lit by soft studio and street lights, headlamps and tail lamps glowing with crisp graphics, long clean "
                "reflections along the body and on the smooth ground, a deep blue night sky; balanced exposure, "
                "the whole design and its colour clearly visible, not dark or murky.")


# Golden-hour sun for a CGI (Nov 2026), after the person's Nano Banana references: sun in frame with bloom
# and haze, warm soft-edged patches, cool sky fill in the shadows, bright exposure, crisp material detail.
QE_SUN_INT = ("Light it like a premium car maker's launch photo at golden hour: the low sun sits just outside the "
              "window near the edge of the frame with a soft glow around it; the view through the windows stays clear "
              "and sharp, no haze or fog over the glass; warm sunlight falls through the glass in soft-edged patches "
              "across the seats, console and door panels, and the window frames and pillars cast soft shadows; soft, "
              "neutral daylight from the sky fills the shadows and footwells so every surface stays visible, without a "
              "blue cast; bright, balanced exposure; crisp material detail, the perforation and stitching sharp; the "
              "glow stays at the sun only: no lens flare rings, ghost orbs or hazy circles over the dashboard or trim.")
QE_SUN_EXT = ("Light it like a premium car maker's launch photo at golden hour: the low sun near the edge of the frame "
              "with a soft glow around it, the air clear; warm light rakes along the body and glows on its edges, "
              "long soft shadows on the ground, soft sky light in the shadows; bright, balanced exposure; crisp "
              "detail in lamps, wheels and panel lines; the glow stays at the sun only: no lens flare rings or ghost "
              "orbs over the car.")
SUN_WORDS = re.compile(r"\b(sun|sunny|sunlight|sunlit|golden hour|sunset|sunrise|cinematic|outdoor light)\b", re.I)
# Soft, even light: not the golden-hour sun look.
SOFT_WORDS = re.compile(r"\b(overcast|cloudy|diffuse\w*|even light|soft light|no hard shadows|studio light\w*|softbox)\b", re.I)
# Words that set the scene (a place, weather): the person describes the world outside, so Studio adds no
# light look of its own (the golden-hour look said "no haze or fog" under "foggy weather", Nov 2026).
PLACE_WORDS = re.compile(r"\b(road|street|city|town|village|downtown|skyline|highway|motorway|avenue|traffic|forest|woods|"
                         r"jungle|beach|coast|sea|ocean|lake|river|mountains?|alps|alpine|desert|canyon|field|countryside|"
                         r"snow\w*|rain\w*|fog\w*|mist\w*|storm\w*|parking|garage|tunnel|bridge|showroom|harbou?r|port|"
                         r"airport|race ?track|track|neon|background|outside|scenery|landscape)\b", re.I)
SCENE_HOLD = ("The scene outside changes as described. Inside the car, do not add, remove or reshape any part - no new "
              "handles, buttons, vents, seams, panel lines, stitching or logos; every panel keeps its exact shape and detail.")
# Weather and time a fuller rewrite must not add on its own.
SCENE_WORDS = re.compile(r"\b(snow\w*|winter|frost\w*|ice|icy|rain\w*|wet|puddles?|fog\w*|mist\w*|storm\w*|night\w*|sunset|sunrise|dusk|dawn|autumn|leaves|sand|dust\w*|neon)\b", re.I)


def adds_scene(words, rewrite):
    """True when the rewrite brings weather or time the person never asked for."""
    said = {m.lower()[:4] for m in SCENE_WORDS.findall(words or "")}
    return any(m.lower()[:4] not in said for m in SCENE_WORDS.findall(rewrite or ""))


def sun_clause(words, kind=""):
    """The cinematic golden-hour light, when the words ask for sun (and not for night)."""
    w = words or ""
    if not SUN_WORDS.search(w) or NIGHT_WORDS.search(w) or SOFT_WORDS.search(w) or PLACE_WORDS.search(w):
        return ""
    return QE_SUN_EXT if kind and kind != "interior" else QE_SUN_INT


def night_clause(words, kind=""):
    """The calm press-photo night, when the words ask for night and don't describe their own look
    (outside views get their own: the cabin's ambient lines don't belong on a car body)."""
    w = words or ""
    if not (NIGHT_WORDS.search(w) and not NIGHT_OWN.search(w)):
        return ""
    return QE_NIGHT_EXT if kind and kind != "interior" else QE_NIGHT


def juice_pick(text, k):
    """Fill the juicy look for render k (variations get different ones)."""
    return (text.replace("{JUICE_EXT}", QE_JUICE_EXT[k % len(QE_JUICE_EXT)] + " Light, not colour: every part keeps its colour. Same camera, framing and crop as the picture.")
                .replace("{JUICE_INT}", QE_JUICE_INT[k % len(QE_JUICE_INT)] + " " + QE_INT_BRIGHT + " Light, not colour: every part keeps its colour. Same camera, framing and crop as the picture."))


def instant_camera(side, height):
    """Instant render: keep the drawn view. It used to name the view the picture reader saw, but a misread
    (a side view read as a rear three-quarter, Nov 2026) then turned the car; the picture itself is the camera."""
    return ("Camera exactly as drawn: the very same viewpoint, angle, height and framing as picture 1. "
            "Do not turn, rotate or mirror the car.")


def qwen_text(words, instant=False, scene="", locks=None, ref_head="", sketch=False, said=None, kind="", camera="", task=""):
    """Short, direct instructions for Qwen Image Edit."""
    words = " ".join(clean_prompt(words).split())
    if words and words[-1] not in ".!?":
        words += "."
    locks = dict(locks or {})
    parts = []
    if instant:
        parts.append(QE_INSTANT)
        if camera:
            parts.append(camera)
        if scene:
            parts.append("In the picture: " + scene)
        if words:
            parts.append("The scene: " + words + " Change only what these words name; everything else follows the "
                         "picture exactly.")
        if not night_clause(words):
            if kind:
                ext = kind != "interior"
            else:
                ext = bool(re.search(r"\b(exterior|outside of|body|bodywork|wheels? arches?|bonnet|hood|seen from (the )?(front|side|rear))\b",
                                     scene or "", re.I)) and not re.search(r"\b(interior|cabin|dashboard|seats?)\b", scene or "", re.I)
            parts.append("{JUICE_EXT}" if ext else "{JUICE_INT}")      # one look per render (see juice_pick)
        parts.append(QE_KEEP_DRAWN)
    else:
        # Your words, as you wrote them (Nov 2026). Studio used to wrap them in rules (follow-first,
        # clean-up, relight, scene holds) and let the picture reader rewrite them; the rules fought each
        # other and the model did random things. Qwen follows plain words very well (as in ComfyUI), so
        # only a short line per Keep lock goes with them.
        if said:
            words = " ".join(clean_prompt(said).split())
            if words[-1:] not in ".!?":
                words += "."
        if ref_head:
            parts.append(ref_head)
        if sketch and not ref_head:
            parts.append("Turn this sketch into a photorealistic render." if words else
                         "Turn this sketch into a photorealistic render of exactly the design drawn.")
        if words:
            parts.append(words)
        parts += keep_lines(locks, sketch, said if said is not None else words, bool(ref_head))
        return " ".join(parts)
    parts.append(QE_CLEAN)
    return " ".join(parts)


def keep_lines(locks, sketch, words, has_ref=False):
    """One short line for each Keep lock that is on (and that the words don't ask to change)."""
    locks = locks or {}
    out = []
    if not has_ref:
        part = PART_ACTION.search(_asked(words or ""))
        out.append(("Keep everything else as drawn." if part else "Keep the design as drawn.") if sketch
                   else "Keep everything else exactly as it is.")
    if material_edit(words) and not PART_ACTION.search(_asked(words or "")):
        out.append("Only the surface changes, not the shapes.")
    if locks.get("materials") and not sketch and not material_edit(words):
        out.append("Keep the materials and colours.")
    if locks.get("light") and not (night_clause(words) or sun_clause(words)):
        out.append("Keep the lighting.")
    if locks.get("camera", True) and not has_ref:
        out.append("Keep the camera view.")
    return out


def _have(key, settings):
    return bool(find(key, settings))


def tier(settings=None):
    """Which image model is used: 'best' (Klein 9B, needs a sign-in to get),
    'good' (Klein 4B, free download), or '' (not chosen yet). A choice whose
    files aren't all here falls back to the other one when that is."""
    def ready(t):
        return all(_have(f["key"], settings) for f in FILES
                   if f["part"] == "create" and in_tier(f, t) and not f.get("optional"))
    chosen = (settings.get("studio_tier") if settings else "") or ""
    if chosen in TIERS and ready(chosen):
        return chosen
    for t in ("best", "good"):
        if ready(t):
            return t
    return chosen if chosen in TIERS else ""


def _mac_status(settings):
    from . import macos
    md = models_dir(settings)
    t = macos.tier(settings)
    parts = macos.parts(md, t)
    rows = [{"key": p["key"], "part": "create", "tier": "good", "label": p["label"], "about": p["about"],
             "gb": p["gb"], "ready": p["ready"], "file": "", "can_download": True, "page": "",
             "optional": False} for p in parts]
    ram = macos.ram_gb()
    gen = macos.can_generate(ram)
    ready = (all(r["ready"] for r in rows) or macos.engine_ready(macos.engine_of(settings, md), md)) and gen
    rec = macos.recommended_tier(ram)
    tiers = [dict(x, allowed=macos.tier_allowed(x["key"], ram) and (x["engine"] != "mage" or macos.mage_supported()),
                  recommended=x["key"] == rec, ready=all(p["ready"] for p in macos.parts(md, x["key"])))
             for x in macos.TIERS]
    up_ok = all(r["ready"] for r in rows if r["key"] == "upscaler")
    return {"files": rows, "create_ready": ready, "juice_ready": False, "tier": "good", "chosen": "good",
            # The setup page is the whole app until this is False (a Mac that can't make pictures
            # only needs the upscaler).
            # (Only the first setup locks the app; switching to another one later doesn't.)
            "needs_setup": not up_ok or (gen and not any(x["ready"] for x in tiers)),
            "smart_read": bool(settings.get("smart_read", True)) if settings else True,
            "tiers": {"best": {"label": "Best quality", "ready": False}, "good": {"label": "Good quality", "ready": ready}},
            "engine_installed": rows[0]["ready"], "loras": [], "select_ready": select_installed(settings),
            "helper_ready": helper_installed(settings), "reader_ready": reader_installed(settings),
            "home": home(settings), "comfy_models": "",
            "mac": {"engines": [{"key": k, "label": l, "ready": macos.engine_ready(k, md)} for k, l, _ in macos.ENGINES
                                if k != "mage" or macos.mage_supported()],
                    "engine": macos.engine_of(settings, md),
                    "chip": macos.chip(), "ram": ram, "can_generate": gen, "max_side": macos.max_side(ram),
                    "work_side": macos.work_side(ram), "tier": t, "tiers": tiers, "chosen": bool(settings and settings.get("mac_tier")),
                    "mage_supported": macos.mage_supported()}}


def status(settings=None):
    if sys.platform == "darwin":
        return _mac_status(settings)
    t = tier(settings)
    chosen = (settings.get("studio_tier") if settings else "") or ""
    chosen = chosen if chosen in TIERS else ""
    rows = []
    for f in FILES:
        p = find(f["key"], settings)
        rows.append({"key": f["key"], "part": f["part"], "tier": f.get("tier"), "label": f["label"],
                     "about": f["about"], "gb": round(os.path.getsize(p) / 1e9, 1) if p else f["gb"],
                     "ready": bool(p), "file": os.path.basename(p) if p else f["names"][0],
                     "can_download": bool(f["url"]), "page": f["page"], "optional": f.get("optional", False)})

    def ready(tt):
        return bool(tt) and all(r["ready"] for r in rows if r["part"] == "create" and in_tier(r, tt)
                                and not r["optional"])
    juice_ok = all(r["ready"] for r in rows if r["part"] == "juice")
    # A PC can run on Qwen Image Edit alone (no FLUX files): Create is ready then too.
    create_ok = ready(t) or use_qwenedit(settings)
    return {"files": rows, "create_ready": create_ok, "juice_ready": juice_ok, "tier": t, "chosen": chosen,
            "needs_setup": not (create_ok and engine_installed()),
            "smart_read": bool(settings.get("smart_read", True)) if settings else True,
            "tiers": {k: {"label": v, "ready": ready(k)} for k, v in TIERS.items()},
            "engine_installed": engine_installed(), "loras": loras(settings),
            "select_ready": select_installed(settings), "helper_ready": helper_installed(settings),
            "reader_ready": reader_installed(settings), "reader_xl_ready": reader_xl_installed(settings),
            "home": home(settings), "comfy_models": guess_comfy_models(settings),
            "flux3": flux3_ready(settings), "qwenedit": qwenedit_ready(settings), "qwen21": q21_ready(settings), "fibo": fibo_ready(settings),
            "workflow": workflow_ready(settings), "klein9": bool(find("klein", settings)),
            "consist": bool(find("consistency", settings)), "metaview": metaview_ready(settings),
            "angles": angles_ready(settings), "realism": qwenedit_ready(settings) and _have("qie_real", settings),
            "engine_choice": (settings.get("studio_engine") if settings else "") or "flux3"}


def reader_xl_installed(settings=None):
    from . import reader
    return reader.xl_installed(models_dir(settings))


def reader_installed(settings=None):
    from . import reader
    return reader.installed(models_dir(settings))


def helper_installed(settings=None):
    from . import helper
    return helper.installed(models_dir(settings))


def select_installed(settings=None):
    from . import picker
    return picker.installed(models_dir(settings))


def install_select(settings, on_progress, cancelled=lambda: False):
    from . import picker
    picker.install(models_dir(settings), download, on_progress, cancelled)


def needed(settings, t):
    """The files a tier needs that can be downloaded and aren't here."""
    return [f for f in FILES if f["part"] == "create" and in_tier(f, t)
            and f["url"] and not _have(f["key"], settings)]


# -- taking files from an existing ComfyUI ------------------------------------

def guess_comfy_models(settings=None):
    """A ComfyUI models folder on this PC, if one is easy to find."""
    chosen = (settings.get("comfy_models") if settings else "") or ""
    if chosen and os.path.isdir(chosen):
        return chosen
    user = os.path.expanduser("~")
    cands = [os.path.join(user, "Downloads", "ComfyUI-Easy-Install", "ComfyUI-Easy-Install", "ComfyUI", "models"),
             os.path.join(user, "Documents", "ComfyUI", "models"),
             os.path.join(user, "ComfyUI", "models")]
    for drive in ("C:\\", "D:\\", "E:\\"):
        cands += [os.path.join(drive, "ComfyUI_windows_portable", "ComfyUI", "models"),
                  os.path.join(drive, "ComfyUI", "models")]
    for c in cands:
        if os.path.isdir(os.path.join(c, "diffusion_models")) or os.path.isdir(os.path.join(c, "loras")):
            return c
    return ""


def import_from(folder, settings=None, on_progress=None):
    """Bring every known model file, and every LoRA, from a ComfyUI models
    folder (or any folder) into the Studio folder. Hard links where possible
    (instant, no extra space), copies otherwise. Returns the names taken."""
    if os.path.basename(folder.rstrip("\\/")).lower() != "models" and os.path.isdir(os.path.join(folder, "models")):
        folder = os.path.join(folder, "models")
    wanted = {}
    for f in FILES:
        for n in f["names"]:
            wanted[n.lower()] = f["folder"]
    found = []
    for root, dirs, files in os.walk(folder):
        if root[len(folder):].count(os.sep) >= 3:
            dirs[:] = []
        for n in files:
            low = n.lower()
            sub = wanted.get(low)
            if not sub and low.endswith(".safetensors") and os.path.basename(root).lower() == "loras":
                sub = "loras"
            if sub:
                found.append((os.path.join(root, n), sub, n))
    taken = []
    for i, (src, sub, n) in enumerate(found):
        dst_dir = os.path.join(models_dir(settings), sub)
        os.makedirs(dst_dir, exist_ok=True)
        dst = os.path.join(dst_dir, n)
        if os.path.isfile(dst) and os.path.getsize(dst) == os.path.getsize(src):
            continue
        if on_progress:
            on_progress("Taking %s" % n, i / max(1, len(found)))
        try:
            os.link(src, dst)
        except OSError:
            shutil.copy2(src, dst)
        taken.append(n)
    if settings is not None and found and os.path.basename(folder.rstrip("\\/")).lower() == "models":
        settings.set("comfy_models", folder)
    return taken


# -- the image engine ---------------------------------------------------------

def _marker():
    return os.path.join(engine_dir(), "installed.txt")


def engine_installed():
    if sys.platform == "darwin":
        from . import macos
        return os.path.isfile(os.path.join(macos.env_dir(), "ready.txt"))
    return _comfy_installed()


def _comfy_installed():
    try:
        with open(_marker(), encoding="utf-8") as fh:
            return fh.read().strip() == PORTABLE_VERSION and os.path.isdir(portable_dir())
    except OSError:
        return False


def write_model_paths(settings=None):
    comfy = os.path.join(portable_dir(), "ComfyUI")
    if not os.path.isdir(comfy):
        return
    base = models_dir(settings).replace("\\", "/")
    lines = ["vistiq_studio:", "    base_path: %s" % json.dumps(base)]
    lines += ["    %s: %s" % (s, s) for s in SUBFOLDERS]
    with open(os.path.join(comfy, "extra_model_paths.yaml"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")


def _hf_pick(repo):
    """The LoRA file of a Hugging Face repo whose file name isn't fixed: the
    rank-128 one if there are several, else the only .safetensors."""
    r = requests.get("https://huggingface.co/api/models/" + repo, timeout=30, headers={"User-Agent": "VistiqStudio"})
    r.raise_for_status()
    names = [x["rfilename"] for x in r.json().get("siblings", []) if x["rfilename"].endswith(".safetensors")]
    if not names:
        raise RuntimeError("no model file found in " + repo)
    pick = next((n for n in names if "128" in n), None) or sorted(names, key=len)[0]
    return HF % (repo, pick)


def download(url, path, on_progress=None, label="", cancelled=lambda: False):
    """Resumable download to `path`."""
    if url.startswith("hf:"):
        url = _hf_pick(url[3:])
    os.makedirs(os.path.dirname(path), exist_ok=True)
    part = path + ".part"
    have = os.path.getsize(part) if os.path.isfile(part) else 0
    headers = {"User-Agent": "VistiqStudio"}
    if have:
        headers["Range"] = "bytes=%d-" % have
    with requests.get(url, headers=headers, stream=True, timeout=60, allow_redirects=True) as r:
        if r.status_code in (401, 403):
            raise RuntimeError("this file needs a Hugging Face login; download it from its page and "
                               "use “Take files from a folder”")
        if r.status_code == 416:
            have = 0
        r.raise_for_status()
        total = int(r.headers.get("content-length") or 0) + (have if r.status_code == 206 else 0)
        mode = "ab" if r.status_code == 206 else "wb"
        done = have if r.status_code == 206 else 0
        last = 0
        with open(part, mode) as fh:
            for chunk in r.iter_content(4 << 20):
                if cancelled():
                    raise RuntimeError("cancelled")
                fh.write(chunk)
                done += len(chunk)
                if on_progress and time.time() - last > 0.4:
                    last = time.time()
                    on_progress("%s: %.1f of %.1f GB" % (label, done / 1e9, total / 1e9) if total else label,
                                done / total if total else None)
    os.replace(part, path)


def install_engine(settings, on_progress, cancelled=lambda: False):
    """Download and unpack the image engine (about 2 GB, once)."""
    os.makedirs(engine_dir(), exist_ok=True)
    seven = os.path.join(engine_setup.home(), "7zr.exe")
    if not os.path.isfile(seven):
        seven = os.path.join(engine_dir(), "7zr.exe")
        if not os.path.isfile(seven):
            download(engine_setup.SEVEN_ZIP, seven, on_progress, "Unpacker", cancelled)
    archive = os.path.join(engine_dir(), "comfyui_%s.7z" % PORTABLE_VERSION)
    if not os.path.isfile(archive):
        download(PORTABLE, archive, on_progress, "Image engine", cancelled)
    on_progress("Unpacking the image engine", None)
    shutil.rmtree(portable_dir(), ignore_errors=True)
    subprocess.run([seven, "x", archive, "-o" + engine_dir(), "-y", "-bso0", "-bsp0"], check=True,
                   creationflags=CREATE_NO_WINDOW if sys.platform == "win32" else 0)
    try:
        os.remove(archive)
    except OSError:
        pass
    write_model_paths(settings)
    with open(_marker(), "w", encoding="utf-8") as fh:
        fh.write(PORTABLE_VERSION)


def _preview_bytes(raw):
    """The picture in one of the engine's binary preview messages, or None.
    Type 1: 4 bytes type, 4 bytes format, then the image. Type 4 adds metadata."""
    if len(raw) < 12:
        return None
    kind = int.from_bytes(raw[:4], "big")
    if kind == 1:
        return bytes(raw[8:])
    if kind == 4:
        n = int.from_bytes(raw[4:8], "big")
        return bytes(raw[8 + n:]) if 8 + n < len(raw) else None
    return None


def _sees_folders(url, settings=None):
    """A running engine reads the model folders when it starts: one started before a new folder
    (model_patches, Nov 2026) can't see its files. False when it misses files that are here
    (the engine is then started again)."""
    for sub in ("model_patches",):
        folder = os.path.join(models_dir(settings), sub)
        here = [n for n in (os.listdir(folder) if os.path.isdir(folder) else []) if n.endswith(".safetensors")]
        if not here:
            continue
        try:
            r = _local.get(url + "/models/" + sub, timeout=3)
            seen = r.json() if r.ok else []
        except Exception:
            return True
        if not any(n in seen for n in here):
            pid = _own_pid_on_port(int(url.rsplit(":", 1)[1])) if sys.platform == "win32" else None
            if pid:
                _kill_tree(pid)
            return False
    return True


class ImageEngine:
    """Vistiq Studio's second, private ComfyUI."""

    def __init__(self, settings, log_dir):
        self.settings = settings
        self.log_dir = log_dir
        self.url = None
        self.process = None
        self.state = "idle"
        self.message = ""
        self.client_id = uuid.uuid4().hex
        self._lock = threading.Lock()

    def alive(self):
        if not self.url:
            return False
        try:
            return _local.get(self.url + "/system_stats", timeout=2).ok
        except Exception:
            return False

    def start(self, say=lambda s, m="": None):
        with self._lock:
            if self.alive():
                return True
            if not engine_installed():
                self.state, self.message = "setup", "The image engine isn't set up yet."
                say(self.state, self.message)
                return False
            write_model_paths(self.settings)
            port = int(self.settings.get("studio_port") or 0)
            if port and (sys.platform != "win32" or _own_pid_on_port(port)):
                url = "http://127.0.0.1:%d" % port
                try:
                    if _local.get(url + "/system_stats", timeout=2).ok and _sees_folders(url, self.settings):
                        self.url = url
                        self.state, self.message = "ready", "Image engine ready"
                        say(self.state, self.message)
                        return True
                except Exception:
                    pass
            port = PORT
            while not _port_free(port) and port < PORT + 20:
                port += 1
            py = os.path.join(portable_dir(), "python_embeded", "python.exe")
            main = os.path.join(portable_dir(), "ComfyUI", "main.py")
            cmd = [py, "-s", main, "--windows-standalone-build", "--port", str(port),
                   "--disable-auto-launch"]
            os.makedirs(self.log_dir, exist_ok=True)
            logf = open(os.path.join(self.log_dir, "image-engine.log"), "ab")
            env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONUTF8="1", PYTHONUNBUFFERED="1")
            self.state, self.message = "starting", "Starting the image engine"
            say(self.state, self.message)
            flags = (CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS) if sys.platform == "win32" else 0
            self.process = subprocess.Popen(cmd, cwd=portable_dir(), env=env, stdout=logf,
                                            stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                            creationflags=flags)
            url = "http://127.0.0.1:%d" % port
            deadline = time.time() + 300
            while time.time() < deadline:
                if self.process.poll() is not None:
                    self.state, self.message = "error", "The image engine stopped while starting (image-engine.log)."
                    say(self.state, self.message)
                    return False
                try:
                    if _local.get(url + "/system_stats", timeout=1).ok:
                        self.url = url
                        self.settings.set("studio_port", port)
                        self.state, self.message = "ready", "Image engine ready"
                        say(self.state, self.message)
                        return True
                except Exception:
                    pass
                time.sleep(0.7)
            self.state, self.message = "error", "The image engine took too long to start."
            say(self.state, self.message)
            return False

    def stop(self):
        port = int(self.settings.get("studio_port") or 0)
        if self.process and self.process.poll() is None:
            _kill_tree(self.process.pid)
        elif port:
            pid = _own_pid_on_port(port)
            if pid:
                _kill_tree(pid)
        self.process, self.url = None, None
        self.settings.set("studio_port", 0)
        self.state, self.message = "idle", "Image engine stopped"

    def free(self, keep_ram=False):
        """Let go of the graphics card, so the upscaler can have it. keep_ram: models leave the graphics card
        but stay loaded (switching between two image models in one run)."""
        if self.url:
            try:
                _local.post(self.url + "/free", json={"unload_models": True, "free_memory": not keep_ram}, timeout=10)
            except Exception:
                pass

    def interrupt(self):
        if self.url:
            try:
                _local.post(self.url + "/queue", json={"clear": True}, timeout=5)
                _local.post(self.url + "/interrupt", timeout=5)
            except Exception:
                pass

    def upload(self, path):
        with open(path, "rb") as fh:
            r = _local.post(self.url + "/upload/image",
                            files={"image": ("vs_%s_%s" % (uuid.uuid4().hex[:6], os.path.basename(path)[-60:]), fh,
                                             "application/octet-stream")},
                            data={"overwrite": "true", "type": "input"}, timeout=120)
        r.raise_for_status()
        d = r.json()
        return (d["subfolder"] + "/" if d.get("subfolder") else "") + d["name"]

    def run(self, prompt, on_progress=None, cancelled=lambda: False, on_preview=None):
        """Queue a prompt, wait for it, return the bytes of its saved image.
        on_preview(jpeg_bytes) gets a small picture after each step ("watch it develop")."""
        import websocket
        ws = None
        try:
            ws = websocket.create_connection(self.url.replace("http", "ws", 1) + "/ws?clientId=" + self.client_id,
                                             timeout=2)
            ws.settimeout(0.5)
        except Exception:
            ws = None
        # latent2rgb: a quick colour preview after each step, no extra download (tested on ComfyUI 0.44).
        r = _local.post(self.url + "/prompt", json={"prompt": prompt, "client_id": self.client_id,
                                                    "extra_data": {"preview_method": "latent2rgb"}}, timeout=30)
        if not r.ok:
            raise RuntimeError(_error_text(r))
        pid = r.json()["prompt_id"]
        try:
            while True:
                if cancelled():
                    self.interrupt()
                    raise RuntimeError("Cancelled")
                msg = None
                if ws:
                    try:
                        raw = ws.recv()
                        msg = json.loads(raw) if isinstance(raw, str) else None
                        if on_preview and isinstance(raw, (bytes, bytearray)):
                            pic = _preview_bytes(raw)
                            if pic:
                                on_preview(pic)
                    except Exception:
                        msg = None
                else:
                    time.sleep(0.5)
                if msg:
                    t, d = msg.get("type"), msg.get("data") or {}
                    if t == "progress" and d.get("prompt_id") in (None, pid) and on_progress:
                        on_progress(d.get("value", 0) / max(1, d.get("max", 1)))
                    elif t == "execution_error" and d.get("prompt_id") == pid:
                        raise RuntimeError(_short(d.get("exception_message") or "The image engine failed."))
                    elif t == "executing" and d.get("prompt_id") == pid and d.get("node") is None:
                        break
                h = _local.get(self.url + "/history/" + pid, timeout=5).json().get(pid)
                if h and (h.get("status") or {}).get("completed"):
                    break
                if h and (h.get("status") or {}).get("status_str") == "error":
                    msgs = (h.get("status") or {}).get("messages") or []
                    err = next((m[1].get("exception_message") for m in msgs if m[0] == "execution_error"), None)
                    raise RuntimeError(_short(err or "The image engine failed."))
        finally:
            if ws:
                try:
                    ws.close()
                except Exception:
                    pass
        for _ in range(20):
            h = _local.get(self.url + "/history/" + pid, timeout=5).json().get(pid) or {}
            for out in (h.get("outputs") or {}).values():
                for im in out.get("images") or []:
                    if im.get("type") == "output":
                        v = _local.get(self.url + "/view", params={"filename": im["filename"],
                                                                     "subfolder": im.get("subfolder", ""),
                                                                     "type": "output"}, timeout=120)
                        v.raise_for_status()
                        return v.content
            time.sleep(0.5)
        raise RuntimeError("The image engine finished but no image came back.")


def _short(text):
    text = (text or "").strip().splitlines()[0] if text else ""
    if "out of memory" in text.lower() or "allocation on device" in text.lower():
        return "The graphics card ran out of memory. Try a smaller working size."
    return text[:300]


def _error_text(r):
    try:
        d = r.json()
        e = d.get("error") or {}
        details = []
        for nid, ne in (d.get("node_errors") or {}).items():
            for x in ne.get("errors", []):
                details.append("%s: %s" % (x.get("message"), x.get("details")))
        return "The image engine refused the job: %s %s" % (e.get("message", ""), "; ".join(details)[:400])
    except Exception:
        return "The image engine refused the job (%s)." % r.status_code


# -- the workflows -----------------------------------------------------------------

#: The text behind each preset button. The person's own prompt is added after.
PRESETS = {
    "sketch": ("Turn this sketch into a photorealistic automotive interior photograph. Keep every line, "
               "proportion, part and the camera view exactly as drawn. Realistic materials, natural daylight."),
    "lighting": ("Refine only the lighting of this automotive interior render: soft natural daylight through the "
                 "windows, balanced exposure, gentle fill in dark areas, soft realistic shadows, controlled "
                 "highlights. Do not change any design, geometry, material or colour."),
    "cmf": ("Change only the colours, materials and finishes of this automotive interior as described. Keep the "
            "design, geometry, proportions, parts, lighting and camera view exactly the same."),
    "style": ("Restyle this automotive interior image as described, keeping the design, geometry and camera "
              "view exactly the same."),
    "design": ("Change the design of this automotive interior as described, keeping the camera view, lighting "
               "and everything not mentioned the same."),
    "photo": ("Make this automotive interior render look like a real professional automotive photograph: "
              "realistic leather grain, stitching, perforation, satin metal, soft-touch plastics, accurate "
              "reflections and natural light. Do not change the design."),
}

REF_PRESETS = {
    "camera": ("Show the automotive interior from image 1 from exactly the same camera position, angle and "
               "field of view as image 2. The steering wheel, seats and console must line up with image 2. "
               "Keep the design, materials and colours of image 1."),
    "cmf": ("Image 1 is a line drawing of an automotive interior. Render it as a photorealistic photograph that "
            "follows every line of image 1 exactly: same parts, shapes, proportions and camera view. Dress every "
            "part in the colours, materials and finishes of the matching part in image 2: the seats like the "
            "seats of image 2, the dashboard like its dashboard, the door panels, console, trim and stitching "
            "the same. Natural daylight, realistic leather grain and reflections.\n"),
    "style": ("Image 1 is a line drawing of an automotive interior. Render it as a photorealistic photograph that "
              "follows every line of image 1 exactly: same parts, shapes, proportions and camera view. Give it "
              "the look of image 2: its colour palette, materials, lighting, mood and atmosphere.\n"),
}

# The wording used (any subject, not only car interiors).
GENERIC_PRESETS = {
    "sketch": ("Turn this sketch into a photorealistic photograph of the same subject. Keep every line, "
               "proportion, part and the camera view exactly as drawn. Realistic materials and natural light."),
    "lighting": ("Change only the lighting of this image. Keep every shape, material, colour and the camera "
                 "view exactly the same."),
    "cmf": ("Change only the colours, materials and finishes as described. Keep the design, shapes, "
            "proportions, lighting and camera view exactly the same."),
    "style": "Restyle this image as described, keeping the design and camera view exactly the same.",
    "design": "Change the design as described, keeping the camera view, lighting and everything else the same.",
    "photo": ("Make this image look like a real professional photograph: realistic materials, accurate "
              "reflections and natural light. Do not change the design."),
}

GENERIC_REF_PRESETS = {
    "camera": ("Show the subject of image 1 from exactly the same camera position, angle and "
               "field of view as image 2. Everything must line up with image 2. "
               "Keep the design, materials and colours of image 1."),
    # Short on purpose: the longer "dress every part…" wording copied the
    # wrong colours (brown seats from a white-seat reference) in engine tests.
    "cmf": ("Image 1 is a line drawing. Render it as a photorealistic photograph that "
            "follows every line of image 1 exactly: same parts, shapes, proportions and camera view. Give it "
            "the colours, materials and finishes of image 2: the same colour on the same kind of part.\n"),
    "style": ("Image 1 is a line drawing. Render it as a photorealistic photograph that "
              "follows every line of image 1 exactly: same parts, shapes, proportions and camera view. Give it "
              "the look of image 2: its colour palette, materials, lighting, mood and atmosphere.\n"),
}


def _klein_base(settings, keep):
    s = settings
    t = tier(s)
    best = t != "good"
    p = {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": os.path.basename(find("klein" if best else "klein4b", s)),
                                                       "weight_dtype": "default"}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": os.path.basename(find("qwen" if best else "qwen4b", s)),
                                                       "type": "flux2"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": os.path.basename(find("vae2", s))}},
    }
    model = ["1", 0]
    lora = find("consistency", s) if best else None      # the design lock is made for 9B only
    if lora and keep > 0:
        p["4"] = {"class_type": "LoraLoaderModelOnly",
                  "inputs": {"model": model, "lora_name": os.path.basename(lora),
                             "strength_model": round(float(keep), 2)}}
        model = ["4", 0]
    return p, model


F3_STEPS = 16          # the distilled FLUX 3 Klein's own setting (BFL's templates)
# Results at 4 megapixels (about 2736x1536), references read at 2: cleaner
# lines and textures for about a minute a picture (tested on the user's PC).
F3_MP = 3.0      # 4 MP mottled leather and alcantara (Nov 2026 test); 3 MP renders clean nappa
F3_REF_MP = 2.0


def flux3_prompt(settings, images, text, megapixels=F3_MP, seed=None, steps=F3_STEPS, frame=0, ref_mp=F3_REF_MP):
    """FLUX 3 Image Klein: an edit of image 1, with any further images as
    references (colours, materials, style). Built like BFL's own template,
    minus the prompt upsampler. `frame` is the image whose size the result takes."""
    s = settings
    mp = float(megapixels)
    p = {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": os.path.basename(find("flux3", s)),
                                                       "weight_dtype": "default"}},
        "2": {"class_type": "CLIPLoader", "inputs": {"clip_name": os.path.basename(find("qwen3vl", s)),
                                                       "type": "flux3", "device": "default"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": os.path.basename(find("vae2", s))}},
        "20": {"class_type": "CLIPTextEncode", "inputs": {"text": text, "clip": ["2", 0]}},
        "21": {"class_type": "CLIPTextEncode", "inputs": {"text": "", "clip": ["2", 0]}},
        "24": {"class_type": "ReferenceMultiLatent",
               "inputs": {"positive": ["20", 0], "negative": ["21", 0], "vae": ["3", 0],
                          "resolution": "resize", "resolution.megapixels": float(ref_mp)}},
    }
    for i, im in enumerate(images):
        load, scale = str(10 + 2 * i), str(11 + 2 * i)
        p[load] = {"class_type": "LoadImage", "inputs": {"image": im}}
        p[scale] = {"class_type": "ImageScaleToTotalPixels",
                    "inputs": {"image": [load, 0], "upscale_method": "lanczos",
                               "megapixels": mp if i == frame else float(ref_mp), "resolution_steps": 16}}
        p["24"]["inputs"]["images.image%d" % i] = [scale, 0]
    p.update({
        "30": {"class_type": "GetImageSize", "inputs": {"image": [str(11 + 2 * frame), 0]}},
        "5": {"class_type": "ModelSamplingFlux",
              "inputs": {"model": ["1", 0], "max_shift": round(math.log(steps), 5), "base_shift": round(math.log(steps), 5),
                         "width": ["30", 0], "height": ["30", 1]}},
        "31": {"class_type": "EmptyFlux2LatentImage", "inputs": {"width": ["30", 0], "height": ["30", 1],
                                                                  "batch_size": 1}},
        "40": {"class_type": "KSampler",
               "inputs": {"model": ["5", 0], "positive": ["24", 0], "negative": ["24", 1], "latent_image": ["31", 0],
                          "seed": int(seed if seed is not None else random.randint(1, 2**48)),
                          "steps": int(steps), "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple",
                          "denoise": 1.0}},
        "41": {"class_type": "VAEDecode", "inputs": {"samples": ["40", 0], "vae": ["3", 0]}},
        "42": {"class_type": "SaveImage", "inputs": {"images": ["41", 0], "filename_prefix": "VistiqStudio"}},
    })
    return p


def create_prompt(settings, image, text, keep=0.8, megapixels=2.0, seed=None, steps=STEPS, refs=None, frame=0):
    """Klein edit of one image (render or sketch). `refs`: reference images
    (image 2, 3…), `frame`: the image whose size and framing the result takes."""
    refs = list(refs or [])
    if flux3_ready(settings):
        if refs:
            return flux3_prompt(settings, [image] + refs, text, seed=seed, frame=frame)
        # "Follow my sketch" at the top: the sketch goes in twice, which holds
        # the design tighter (tested: the rear and front stayed as drawn).
        return flux3_prompt(settings, [image, image] if keep >= 0.95 else [image], text, seed=seed)
    p, model = _create_klein(settings, image, text, keep, megapixels, seed, steps)
    cond = ["21", 0]
    for i, ref in enumerate(refs):
        load, scale, enc, node = str(60 + 4 * i), str(61 + 4 * i), str(62 + 4 * i), str(63 + 4 * i)
        p[load] = {"class_type": "LoadImage", "inputs": {"image": ref}}
        p[scale] = {"class_type": "ImageScaleToTotalPixels",
                    "inputs": {"image": [load, 0], "upscale_method": "lanczos", "megapixels": float(megapixels),
                               "resolution_steps": 16}}
        p[enc] = {"class_type": "VAEEncode", "inputs": {"pixels": [scale, 0], "vae": ["3", 0]}}
        p[node] = {"class_type": "ReferenceLatent", "inputs": {"conditioning": cond, "latent": [enc, 0]}}
        cond = [node, 0]
        if frame == i + 1:
            p["30"]["inputs"]["image"] = [scale, 0]       # the result takes this reference's framing
    if refs:
        p["22"]["inputs"]["conditioning"] = cond
    return p


def _create_klein(settings, image, text, keep, megapixels, seed, steps):
    p, model = _klein_base(settings, keep)
    p.update({
        "10": {"class_type": "LoadImage", "inputs": {"image": image}},
        "11": {"class_type": "ImageScaleToTotalPixels",
               "inputs": {"image": ["10", 0], "upscale_method": "lanczos", "megapixels": float(megapixels),
                          "resolution_steps": 16}},
        "12": {"class_type": "VAEEncode", "inputs": {"pixels": ["11", 0], "vae": ["3", 0]}},
        "20": {"class_type": "CLIPTextEncode", "inputs": {"text": text, "clip": ["2", 0]}},
        "21": {"class_type": "ReferenceLatent", "inputs": {"conditioning": ["20", 0], "latent": ["12", 0]}},
        "22": {"class_type": "FluxGuidance", "inputs": {"conditioning": ["21", 0], "guidance": 3.5}},
        "23": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["20", 0]}},
        "30": {"class_type": "GetImageSize", "inputs": {"image": ["11", 0]}},
        "31": {"class_type": "EmptyFlux2LatentImage", "inputs": {"width": ["30", 0], "height": ["30", 1],
                                                                  "batch_size": 1}},
        "40": {"class_type": "KSampler",
               "inputs": {"model": model, "positive": ["22", 0], "negative": ["23", 0], "latent_image": ["31", 0],
                          "seed": int(seed if seed is not None else random.randint(1, 2**48)),
                          "steps": int(steps),
                          "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "denoise": 1.0}},
        "41": {"class_type": "VAEDecode", "inputs": {"samples": ["40", 0], "vae": ["3", 0]}},
        "42": {"class_type": "SaveImage", "inputs": {"images": ["41", 0], "filename_prefix": "VistiqStudio"}},
    })
    return p, model


def reference_prompt(settings, design, reference, text, mode="camera", keep=0.8, megapixels=2.0,
                     seed=None, steps=STEPS):
    """Klein with two reference images: image 1 your design, image 2 the reference."""
    if flux3_ready(settings):
        # FLUX 3 reads both pictures as they are (no line extraction needed).
        return flux3_prompt(settings, [design, reference], text, seed=seed,
                            frame=1 if mode == "camera" else 0)
    # For CMF and style the design goes in as its lines only (edges of the
    # picture): the model then has to colour the lines from the reference,
    # instead of copying the design's own colours back, which the design
    # lock (trained to keep image 1) would otherwise do. The lock is off.
    lines = mode in ("cmf", "style")
    # The design lock is trained to keep image 1 as it is, its view too: off for a camera change.
    p = create_prompt(settings, design, text, 0 if lines or mode == "camera" else keep, megapixels, seed, steps)
    if lines:
        p["16"] = {"class_type": "Canny", "inputs": {"image": ["11", 0], "low_threshold": 0.15,
                                                       "high_threshold": 0.35}}
        p["17"] = {"class_type": "ImageInvert", "inputs": {"image": ["16", 0]}}
        p["12"]["inputs"]["pixels"] = ["17", 0]
    p.update({
        "13": {"class_type": "LoadImage", "inputs": {"image": reference}},
        "14": {"class_type": "ImageScaleToTotalPixels",
               "inputs": {"image": ["13", 0], "upscale_method": "lanczos", "megapixels": float(megapixels),
                          "resolution_steps": 16}},
        "15": {"class_type": "VAEEncode", "inputs": {"pixels": ["14", 0], "vae": ["3", 0]}},
        "24": {"class_type": "ReferenceLatent", "inputs": {"conditioning": ["21", 0], "latent": ["15", 0]}},
    })
    p["22"]["inputs"]["conditioning"] = ["24", 0]
    if mode == "camera":
        # The result takes the reference's frame.
        p["30"]["inputs"]["image"] = ["14", 0]
    return p


def juice_prompt(settings, image, text, lora, strength=0.8, denoise=0.35, megapixels=2.0, seed=None, steps=20):
    """A light Flux.1 pass with a style LoRA: adds atmosphere and material
    richness. `denoise` is how much it may repaint; kept low so the design
    stays."""
    s = settings
    p = {
        "1": {"class_type": "UNETLoader", "inputs": {"unet_name": os.path.basename(find("flux1", s)),
                                                       "weight_dtype": "fp8_e4m3fn"}},
        "2": {"class_type": "DualCLIPLoader", "inputs": {"clip_name1": os.path.basename(find("t5", s)),
                                                           "clip_name2": os.path.basename(find("clipl", s)),
                                                           "type": "flux"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": os.path.basename(find("vae1", s))}},
        "4": {"class_type": "LoraLoaderModelOnly", "inputs": {"model": ["1", 0], "lora_name": lora,
                                                                "strength_model": round(float(strength), 2)}},
        "10": {"class_type": "LoadImage", "inputs": {"image": image}},
        "11": {"class_type": "ImageScaleToTotalPixels",
               "inputs": {"image": ["10", 0], "upscale_method": "lanczos", "megapixels": float(megapixels),
                          "resolution_steps": 16}},
        "12": {"class_type": "VAEEncode", "inputs": {"pixels": ["11", 0], "vae": ["3", 0]}},
        "20": {"class_type": "CLIPTextEncode", "inputs": {"text": text, "clip": ["2", 0]}},
        "21": {"class_type": "FluxGuidance", "inputs": {"conditioning": ["20", 0], "guidance": 3.5}},
        "22": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["20", 0]}},
        "40": {"class_type": "KSampler",
               "inputs": {"model": ["4", 0], "positive": ["21", 0], "negative": ["22", 0], "latent_image": ["12", 0],
                          "seed": int(seed if seed is not None else random.randint(1, 2**48)),
                          "steps": int(steps),
                          "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple", "denoise": float(denoise)}},
        "41": {"class_type": "VAEDecode", "inputs": {"samples": ["40", 0], "vae": ["3", 0]}},
        "42": {"class_type": "SaveImage", "inputs": {"images": ["41", 0], "filename_prefix": "VistiqStudioJuice"}},
    }
    return p


# Default light, so nobody has to describe it every time. The prompt decides
# which: an interior word gets the on-location interior press look, an
# exterior word the studio press look, anything else a neutral press look.
# Tuned on the engine against Pranay's benchmark pictures. Left out when the
# prompt sets its own time of day or mood ("ambient lighting" alone doesn't
# count: that's the LED strips).
# Day and night interiors, modelled on Pranay's theme renders (same cabin by
# day and by night): soft skylight that shapes every volume by day; by night
# the car's own lights lead and the rest falls into soft shadow.
LIGHT_INT = ("Photographed like a car maker's interior press photo on a bright overcast day: soft, even skylight "
             "floods in through the windows and glass roof from above and in front; the windows glow bright and "
             "softly white; every volume is modelled by smooth, gradual gradients, tops of surfaces lighter, "
             "undersides and recesses gently darker, with soft contact shadows where parts meet and no hard "
             "shadows; leather and satin surfaces show broad, soft highlights along their curves; ambient "
             "lighting strips are visible but subtle in daylight; colours clean and true to the materials. "
             "Airy, calm, high-key, ultra-clean.")
NIGHT_GLOW = ("Night mode: the scene is dark, and a soft ambient glow gently lights the design out of the darkness, like a premium launch photo at night: broad, diffuse, indirect light from no visible source wraps softly over the surfaces, picking out the main shapes, curves, colour and panel lines with smooth gradients and gentle highlights, while everything else falls off into deep, soft shadow. Never draw glowing LED lines, neon strips, light lines, outlines, light trails or tubes on or around the design, and add no lamps or light fixtures; only lights the design already has (headlights, screens) may glow, softly. The design stays clearly readable, true colours, not murky.")
LIGHT_NIGHT = NIGHT_GLOW + " The windows are dark."   # Dec 2026 (11th): no light strips at night, anywhere
# Interiors burnt with "rich contrast" in the closing line; they get a cleaner one.
CLEAN = "A professional photograph: crisp sharp focus, true-to-life colours, detailed real materials and textures."
LIGHT_EXT = ("Photographed like a car maker's press photo in a large minimalist photo studio: smooth light-grey "
             "back wall, dark grey concrete floor with a faint soft reflection under the car, one huge soft "
             "overhead light drawing a long smooth highlight along the roof and shoulder, the lower body "
             "falling gently into shadow, soft contact shadows under the tyres. Satin true-to-life paint, "
             "crisp panel gaps, real tyres; wheels exactly as drawn. Calm, clean, premium.")
LIGHT = ("Lit like a premium brand press photo: soft, wrapping daylight; exposure balanced so windows "
         "and bright areas keep their detail; glossy highlights rolling along chrome, glass and lacquered "
         "surfaces; soft sheen on leather and fabric; deeper shadows and a gentle vignette toward the edges "
         "that draw the eye to the centre. Calm, luxurious mood.")
OWN_LIGHT = ("night", "dusk", "dawn", "sunset", "sunrise", "evening", "golden hour", "blue hour",
             "neon", "moody", "overcast", "sunny", "studio light", "spotlight", "candle")
INTERIOR = ("interior", "cabin", "cockpit", "dashboard", "dash ", "seat", "steering", "console",
            "door panel", "headliner", "instrument panel")
EXTERIOR = ("exterior", "side view", "front view", "rear view", "3/4", "three-quarter", "bodywork",
            "body side", "wheels", "rims", "bumper", "headlight", "taillight", "supercar", "sports car",
            "coupe", "sedan", "suv", "hatchback", "roadster")


NIGHT = ("night", "evening", "after dark", "dark mode", "night mode")


# Words that mean the prompt already says how the light should be.
_OWN_LIGHT_RE = re.compile(r"\b(sun ?light|sunlit|afternoon|morning|daylight|lighting:|directional light|"
                           r"cinematic light|rim light|shadows?)\b", re.I)


def clean_prompt(text):
    """Prompts pasted from chat tools come with **bold**, # headings and bullets;
    the image model reads those as noise. Plain sentences only."""
    t = re.sub(r"\*\*|__|`", "", text or "")
    t = re.sub(r"(?m)^\s{0,3}(#{1,6}\s*|[-*•]\s+|\d+[.)]\s+)", "", t)
    t = re.sub(r"\n{3,}", "\n\n", t)
    return t.strip()


def light_for(text):
    low = " " + (text or "").lower() + " "
    if _OWN_LIGHT_RE.search(low) and not any(w in low for w in NIGHT):
        return ""                          # the prompt sets its own light: ours would fight it
    if any(w in low for w in NIGHT) and any(w in low for w in INTERIOR):
        return LIGHT_NIGHT                 # an interior at night: the car's own lights lead
    if any(w in low for w in OWN_LIGHT):
        return ""
    if any(w in low for w in INTERIOR):
        return LIGHT_INT
    if any(w in low for w in EXTERIOR):
        return LIGHT_EXT
    return LIGHT


F3_KEEP = ("Keep every line, part, opening, proportion and the camera view exactly as in the first image; "
           "change nothing in the design, only make it real.")
# Long prompts made FLUX 3 invent trims and light strips the sketch doesn't have
# (Nov 2026): the design comes first, and nothing gets added.
F3_HOLD = (F3_KEEP + " Do not add any parts, trims, light strips, panels or details that are not drawn "
           "in the first image.")
# Worded for FLUX 3, which reads "the first image", "the second image". Tested
# on the user's PC (Nov 2026): colours and materials, or the whole look, come
# over from the reference while the design stays.
F3_REF_PRESETS = {
    "camera": ("Change the camera. Show the design of the first image as seen from the camera of the second "
               "image: the same camera position, height, tilt, angle, lens and framing as the second image. If the "
               "second image looks down from above, look down from above; if it is closer or wider, be closer or "
               "wider. The composition must match the second image, not the first. Keep the design, materials and "
               "colours of the first image; take nothing but the viewpoint from the second image."),
    "cmf": ("Render the design in the first image as a photorealistic photograph. " + F3_KEEP + " Apply the "
            "colours, materials and finishes of the second image: the same colours and materials on the same "
            "kinds of parts, the same trim materials and the same ambient light colour. Do not copy the shapes "
            "or the camera view of the second image."),
    "style": ("Render the design in the first image as a photorealistic photograph. " + F3_KEEP + " Give it "
              "the lighting, colours, materials, mood and photographic look of the second image. Do not copy "
              "the shapes or the camera view of the second image."),
}


F3_FREE_CAM = ("Keep every part, shape, line, proportion, material and colour of the design in the first image; "
               "change nothing in the design. The camera is free: show it from the view the instructions ask for.")
# For a camera change: hold the design, but never the first image's viewpoint
# (the usual "keep the camera view" wording made the result copy image 1's view).
F3_CAMERA_KEEP = ("Keep every part, shape, proportion, material and colour of the first image's design. "
                  "Only the viewpoint changes, to the second image's camera.")


# Create with reference images (Nov 2026): image 1 is the design, each
# reference gives exactly one thing. Everything else stays the design's own.
REF_USES = ("camera", "materials", "style", "light", "design", "describe")
REF_LOOSE_DESIGN = "Use image 1 as the design to start from; its shapes may be refined."
# Worded as tested on the user's PC (Nov 2026): FLUX 3 copies colours and
# materials from a reference picture, but only follows a camera, a light or a
# style when it is put into words ({desc}, read by the picture reader or typed).
REF_CLAUSE = {
    "camera": ("Show this exact design from a completely different camera: {desc} Only the camera moves."),
    "camera_nodesc": ("Show the design from exactly the camera position, height, tilt, angle, lens and framing of "
                      "{n}; the composition must match {n}, not image 1."),
    "materials": ("Recolour image 1 with the colours and materials of {n}. Every surface takes the colour and "
                  "material of the matching surface in {n} (seats, dashboard, door panels, console and trims "
                  "alike): the same leather or fabric, colour, finish and stitching. The colour change must be "
                  "clearly visible.{desc}{sk}"),
    "style": "Redraw image 1 in this rendering style: {desc}",
    "style_nodesc": ("Redraw image 1 in exactly the rendering style of {n}: the same medium, line work, shading "
                     "technique, colour palette and finish."),
    "light": "Change the lighting of image 1: {desc}",
    "light_nodesc": ("Light image 1 exactly like {n}: the same time of day, sky, light direction, colour "
                     "temperature, brightness, contrast, ambient light strips and mood. The view through the "
                     "windows changes to match."),
    "design": ("Mix the design of {n} into image 1: take its shapes, forms, proportions and design details and blend "
               "them with image 1's design, keeping image 1's camera and layout."),
    "describe": "{n} is a reference: use it only as the instructions below say.",
}
# Qwen Image Edit with references (tested Nov 2026): a reference sent as a picture pulls its
# whole design in (dashboard, console), so what the reader put into words goes in as words.
QE_REF = {
    "camera": "Show this same design from a different camera: {desc}",
    "materials": "Change the colours and materials, keeping every shape and part: {desc}",
    "light": "Change the lighting: {desc}",
    "style": "Render it in this style: {desc}",
}
QE_REF_PIC = {
    "camera": "Show the design of Picture 1 from the camera position, angle and framing of {n}.",
    "materials": "Apply the colours and materials of {n} to the matching parts of Picture 1.",
    "light": "Light Picture 1 exactly like {n}.",
    "style": "Render Picture 1 in the rendering style of {n}.",
    "design": "Mix the design of {n} into Picture 1: its shapes, forms and design details, blended with Picture 1's design.",
    "describe": "{n} is a reference: use it only as the words below say.",
}


# A style reference goes in as the picture (tested Nov 2026: put into words, "a stylized
# render" came back photoreal); the sketch's own lines stay crisp under the new look.
QE_STYLE_PIC = ("Paint over Picture 1 the way a car designer renders a sketch: keep every line and its exact "
                "position, the same crisp, sharp edges, corners, creases and proportions; do not round, soften "
                "or reshape any form. Give it the look and feel of {n}, as close to it as possible: its rendering "
                "technique, colour palette, gradients, light, mood and flow. Take none of {n}'s shapes or parts.")
QE_NOT_PHOTO = "Not photorealistic, not a 3D render; a plain background with no text or patterns."
PHOTO_LOOK = re.compile(r"\b(photo|photograph|photographic|photoreal\w*|realistic render|cgi)\b", re.I)


def qwen_refs(text, refs, locks=None, sketch=False):
    """Qwen's words for Create with references. Returns (text, sent)."""
    locks = dict(locks or {})
    refs = [dict(r, use=r.get("use") if r.get("use") in REF_USES else "describe",
                 desc=" ".join((r.get("desc") or "").split())) for r in refs]
    uses = [r["use"] for r in refs]
    parts, sent, numbers = [], [], {}
    styled = "style" in uses
    if sketch and not styled:
        parts.append("Turn this sketch into a photorealistic render." +
                     (" The colours in the sketch are only placeholders." if "materials" in uses else ""))
    illustrated = False
    for i, r in enumerate(refs):
        u, d = r["use"], r["desc"]
        if u == "style":
            sent.append(i)
            numbers[i + 1] = len(sent) + 1
            parts.append(QE_STYLE_PIC.format(n="Picture %d" % (len(sent) + 1)))
            illustrated = illustrated or not PHOTO_LOOK.search(d or "")
        elif d and u in QE_REF:
            parts.append(QE_REF[u].format(desc=d.rstrip(".") + "."))
        else:
            sent.append(i)
            numbers[i + 1] = len(sent) + 1
            parts.append(QE_REF_PIC[u].format(n="Picture %d" % (len(sent) + 1)))
    words = map_refs(clean_prompt(text), numbers)
    words = re.sub(r"\bimage (\d)\b", r"Picture \1", words)
    if words:
        parts.append(words if words[-1] in ".!?" else words + ".")
    keep = ["the design, every shape and part"]
    if not sketch and "materials" not in uses and locks.get("materials"):
        keep.append("the materials and colours")
    if "light" not in uses and "style" not in uses and locks.get("light"):
        keep.append("the lighting")
    if "camera" not in uses and locks.get("camera", True):
        keep.append("the camera view")
    parts.append("Keep " + ", ".join(keep[:-1]) + (" and " if len(keep) > 1 else "") + keep[-1] +
                 (" of Picture 1" if sent else "") + " exactly as they are." +
                 (" Take no shapes or parts from the other pictures." if sent else ""))
    if illustrated:
        parts.append(QE_NOT_PHOTO)          # a drawn style stays drawn: no "clean leather" realism
    else:
        parts.append(QE_CLEAN)
    return " ".join(parts), sent


_REF_RE = re.compile(r"\b(?:ref(?:erence)?)\s*#?\s*([1-3])\b", re.I)


def map_refs(text, numbers=None):
    """"ref 1" in the prompt becomes the picture's number for the model
    (image 1 is the design; a camera reference read into words is no picture)."""
    numbers = numbers or {1: 2, 2: 3, 3: 4}
    def sub(m):
        k = int(m.group(1))
        return ("image %d" % numbers[k]) if numbers.get(k) else "the reference described above"
    return _REF_RE.sub(sub, text or "")


def ref_plan(text, refs, locks=None, sketch=False, keep=0.8):
    """The prompt for Create with reference images, and which references go
    in as pictures. `refs`: [{"use": …, "desc": …}]. Returns (text, sent),
    `sent` the indices of the references sent as pictures 2, 3…"""
    locks = dict(locks or {})
    refs = [dict(r, use=r.get("use") if r.get("use") in REF_USES else "describe",
                 desc=" ".join((r.get("desc") or "").split())) for r in refs]
    sent, numbers = [], {}
    for i, r in enumerate(refs):
        if r["use"] in ("camera", "light", "style") and r["desc"]:
            continue                      # in words only (tested: the picture pulls its design in too)
        sent.append(i)
        numbers[i + 1] = len(sent) + 1
    uses = [r["use"] for r in refs]
    has = lambda u: u in uses
    out = []
    if sketch and not has("style"):
        out.append("Render the sketch in image 1 as a photorealistic photograph.")
    for i, r in enumerate(refs):
        u, d, n = r["use"], r["desc"], "image %d" % numbers.get(i + 1, 0)
        if u == "materials":
            out.append(REF_CLAUSE["materials"].format(n=n, desc=(" In %s: %s" % (n, d)) if d else "",
                                                      sk=" The colours in the sketch are only placeholders." if sketch else ""))
        elif u in ("camera", "style", "light"):
            out.append(REF_CLAUSE[u if d else u + "_nodesc"].format(n=n, desc=d))
        elif u == "design":
            out.append(REF_CLAUSE["design"].format(n=n))
        else:
            out.append(REF_CLAUSE["describe"].format(n=n))
    # One rule for what stays: everything a reference doesn't change.
    keep_parts = ["every shape, part, line and proportion"] if keep >= 0.3 else []
    if not sketch and not has("materials") and locks.get("materials"):
        keep_parts.append("every material and colour")
    if not has("light") and not has("style") and locks.get("light"):
        keep_parts.append("the lighting")
    if not has("camera") and locks.get("camera", True):
        keep_parts.append("the camera")
    if keep_parts:
        out.append("Keep " + ", ".join(keep_parts[:-1]) + (" and " if len(keep_parts) > 1 else "") + keep_parts[-1] +
                   " of image 1 exactly; take no shapes or parts from the reference images.")
    else:
        out.append(REF_LOOSE_DESIGN + " Take no shapes or parts from the reference images.")
    if sketch and not has("materials") and COLOUR_WORDS.search(text or ""):
        out.append(SKETCH_RECOLOUR)
    body = [" ".join(out)]
    text = map_refs(clean_prompt(text), numbers)
    if text:
        body.append(text)
    light = ""
    if not has("light") and not has("style") and not locks.get("light"):
        light = light_for(text)
        if light:
            body.append(light)
    inside = _interior(text)
    if inside and not has("materials") and not has("style"):
        body.append(FINISH_MAT)
    if not has("style"):
        body.append(CLEAN if inside or light in (LIGHT_INT, LIGHT_NIGHT) else CRISP)
    return "\n\n".join(body), sent


def ref_text(text, uses, locks=None, sketch=False, keep=0.8):
    return ref_plan(text, [{"use": u} for u in uses], locks, sketch, keep)[0]


# Sketch renders came out with stained, mottled leather and crushed-velvet
# alcantara (Nov 2026, Pranay's yellow/burgundy cabin): the model reads "nappa"
# and "alcantara" as worn, patterned materials unless told they are new.
FINISH_MAT = ("All materials are brand new and showroom-perfect, like a car maker's press photo: leather is "
              "smooth, fine-grain nappa (not suede or nubuck), evenly coloured, with a soft satin sheen and fine, "
              "even stitching; alcantara has a fine, short, uniform matte nap, like microsuede, never shiny or "
              "crushed velvet; no stains, "
              "blotches, mottling, patches, creases, wear or dust anywhere.")
# When the prompt names its own time of day, the light still has to look
# like a press photo, not a flat, hazy snapshot.
SOFT_LIGHT = ("Soft, diffused light with smooth, gradual gradients on every volume and gentle contact "
              "shadows; windows bright but not blown out; balanced, natural exposure.")


LOCK_TEXT = {
    "design": "Keep the design exactly: every shape, part, line and proportion stays as it is.",
    "materials": "Keep every material, colour and finish exactly as it is.",
    "light": "Keep the lighting exactly as it is: the same direction, softness, brightness and time of day.",
    "camera": "Keep the camera exactly: the same viewpoint, angle, lens and framing.",
}
# A relight (materials and camera kept, words about light): the model likes to invent handles and seams.
# The user asks to take something away (sketch lines, labels, text): the hold must not forbid it (Nov 2026:
# "soft overcast ... remove all sketch lines and texts" kept every line, because the hold came first).
CLEAN_WORDS = re.compile(r"\b(remove\w*|eras\w*|clean\w*|delete\w*|get rid|without|no (sketch|pencil|lines?|texts?|labels?|"
                         r"annotations?|writing|words|notes?|arrows?|callouts?))\b", re.I)
CLEAN_HOLD = ("Do what the instructions say, including adding, removing or changing what they name (e.g. sketch "
              "lines, pencil strokes, labels, handwritten text, arrows, a part, a colour): removed things leave the "
              "surfaces underneath completed cleanly. Apart from that, do not add or reshape any part; every panel and "
              "surface keeps its shape.")
# Words that ask for a change of their own (Nov 2026): whatever the picture is (sketch or CGI) and whatever is
# locked, the instruction is done; the Keep locks only hold what it doesn't mention.
ACTION_WORDS = re.compile(r"\b(remove\w*|eras\w*|clean\w*|delete\w*|get rid|without|add(?!\s+no\b)|adding|insert\w*|put|place|"
                          r"replace\w*|swap\w*|change\w*|recolou?r\w*|paint\w*|turn \w+ into|convert\w*)\b|"
                          r"\bno (sketch|pencil|lines?|texts?|labels?|annotations?|writing|words|notes?|arrows?|callouts?)\b",
                          re.I)
FOLLOW_FIRST = ("Above all, do exactly what the instructions say, fully, even where that changes something the rules "
                "below would keep. The rules below hold everything the instructions don't name.")


def PRESET_LINES():
    """Every fixed line Studio puts round the person's words (presets, light, finish)."""
    out = set()
    g = globals()
    for name, v in g.items():
        if name.endswith("PRESETS") and isinstance(v, dict):
            for part in v.values():
                if isinstance(part, str):
                    out.update(x for x in part.split("\n\n") if x)
    for name in ("LIGHT_INT", "LIGHT_NIGHT", "LIGHT_EXT", "LIGHT", "SOFT_LIGHT", "CLEAN", "CRISP"):
        if isinstance(g.get(name), str):
            out.add(g[name])
    return out


# "do not change the design", "without altering the shape", "keep the design": a request NOT to change
# something. Counted as an instruction, it let the model redesign a steering wheel (Nov 2026).
KEEP_DESIGN = re.compile(r"\b(?:(?:do\s*n[o']?t|don'?t|never|without|no|not)\s+(?:\w+\s+){0,2}?"
                         r"(?:chang\w*|alter\w*|modif\w*|touch\w*|redesign\w*|reshap\w*|mov\w*|edit\w*)"
                         r"|(?:keep|maintain|preserve|retain)\s+(?:\w+\s+){0,2}?(?:design|shapes?|forms?|geometry|"
                         r"proportions?|lines|silhouette|everything))\b[^.,;:!?]*", re.I)
# Words about surfaces only: materials, colours, finishes.
MAT_WORDS = re.compile(r"\b(materials?|cmf|leather|nappa|alcantara|suede|fabric|textile|wool|felt|wood\w*|veneer|"
                       r"walnut|oak|chrome|alumin\w*|brushed|metal\w*|steel|titanium|piano black|gloss\w*|matte?|"
                       r"satin|carbon|stitch\w*|seams?|perforat\w*|knurl\w*|textures?|finish\w*|colou?r\w*|"
                       r"trim|reflections?|paint\w*)\b", re.I)
# Changes to parts (not surfaces): these still win over every keep rule.
PART_ACTION = re.compile(r"\b(remove\w*|eras\w*|clean\w*|delete\w*|get rid|add(?!\s+no\b)|adding|insert\w*|"
                         r"turn \w+ into|convert\w*|reshap\w*|redesign\w*|make (it|them|the \w+) (wider|narrower|"
                         r"thinner|thicker|bigger|smaller|longer|shorter|round\w*|square\w*))\b|"
                         r"\bno (sketch|pencil|lines?|texts?|labels?|annotations?|writing|words|notes?|arrows?|callouts?)\b",
                         re.I)
MATERIAL_HOLD = ("Only the surfaces change: put the described materials, colours and finishes on the parts that are "
                 "already there. Do not add, remove or reshape any part - no new hub, airbag, spokes, buttons, logos, "
                 "vents or trim pieces; where the words name a part the picture doesn't show, leave it out rather than "
                 "invent it. Every outline, opening and proportion stays exactly as it is.")


def _asked(words):
    """The words with every 'don't change / keep ...' clause taken out."""
    return KEEP_DESIGN.sub(" ", words or "")


def keeps_design(words):
    """Do the words say the design must not change?"""
    return bool(KEEP_DESIGN.search(words or ""))


def material_edit(words):
    """Only materials, colours or finishes asked for (no part added, removed or reshaped)?"""
    w = _asked(words)
    return bool(MAT_WORDS.search(w)) and not PART_ACTION.search(w)


def follows(words, task=""):
    """Does the person's instruction come before every keep rule? Not for 'keep the design' or a change
    of materials only, even when the reader called it an edit: the keep rules are what they want."""
    if task == "view" or PART_ACTION.search(_asked(words)):
        return True
    if keeps_design(words) or material_edit(words):
        return False
    return task in ("edit", "style") or (not task and instructs(words))


def instructs(words):
    """Do these words ask for a change of their own (add, remove, replace, clean up...)?
    'Do not change the design' is not one, and nor is a change of materials only."""
    w = _asked(words)
    return bool(ACTION_WORDS.search(w)) and not material_edit(words)
RELIGHT_HOLD = ("Only the light changes: do not add, remove or reshape any part - no new handles, buttons, vents, "
                "seams, panel lines, stitching or logos; every panel and surface keeps its exact shape and detail.")
SKETCH_LOCK_TEXT = {
    "materials": "Use the colours and materials exactly as drawn in the sketch.",
    "light": "Keep the light and shading as drawn in the sketch.",
}


COLOUR_WORDS = re.compile(r"\b(white|black|grey|gray|beige|cream|ivory|tan|brown|red|burgund\w*|blue|green|yellow|orange|purple|pink|silver|chrome|leather|nappa|alcantara|suede|fabric|wood|cmf|colou?rs?|materials?)\b", re.I)
# A coloured sketch: the model copies its colours unless told they are only placeholders.
SKETCH_RECOLOUR = ("The colours and fills in the sketch are only placeholders, not the design: ignore them and use "
                   "only the colours and materials described here, on every part. Where a colour is described for "
                   "everything (e.g. all white), every trim, panel and seat takes it, apart from glass, screens, "
                   "rubber and metal details.")


def with_locks(text, locks, sketch, words=None, task=""):
    """Rules for what must not change (the Keep toggles), put first: the model
    weighs the start of the prompt most. Light locked also drops our own light."""
    locks = locks or {}
    # the person's own words (not a preset's lines around them)
    said = words if words is not None else next((p for p in text.split("\n\n") if p.strip() and p not in PRESET_LINES()), "")
    if locks.get("light"):
        for part in (LIGHT_INT, LIGHT_NIGHT, LIGHT_EXT, LIGHT, SOFT_LIGHT):
            text = text.replace("\n\n" + part, "")
    if sketch:
        rules = [SKETCH_LOCK_TEXT[k] for k in ("materials", "light") if locks.get(k)]
        if not locks.get("materials") and COLOUR_WORDS.search(text.split("\n\n", 1)[-1] or ""):
            rules.append(SKETCH_RECOLOUR)
    else:
        # Only the Keep locks, short (Nov 2026): the words themselves carry the change.
        if material_edit(said):
            locks = dict(locks, materials=False)    # the words ask for new materials: they win over the lock
        if night_clause(said) or sun_clause(said):
            locks = dict(locks, light=False)
        if PART_ACTION.search(_asked(said)):
            locks = dict(locks, design=False)       # adding or removing a part changes the design, as asked
        rules = [LOCK_TEXT[k] for k in ("design", "materials", "light", "camera") if locks.get(k)]
    return ("\n".join(rules) + "\n\n" + text) if rules else text


def _interior(text):
    low = " " + (text or "").lower() + " "
    return any(w in low for w in INTERIOR)


# Instant render (Nov 2026): Create with no words and no references makes a
# studio-quality CGI picture that follows the sketch or render as it is.
INSTANT = ("Turn this design sketch into a finished, photorealistic CGI render, like a car maker's "
           "design-studio visualization. Keep the design, its proportions and the camera view, but read the "
           "sketch as a designer would: every drawn shape becomes the real part it stands for, built to production "
           "quality with real materials, clean surfaces, panel gaps, stitching and glass, and parts the sketch only "
           "hints at are completed as they would be in the finished car. Keep the drawn colour scheme. No sketch "
           "lines, pencil marks or paper texture remain. Light colours stay light and clean; surfaces are brand "
           "new, never worn, dusty or blotchy. Clean studio lighting with soft reflections and gentle shadows.")


# Relight presets (Nov 2026): worded for an interior (the cabin, its ambient light) or an exterior (the
# body, its lamps and reflections); each variation gets its own light direction and strength, so a few
# runs show different shadow play, not the same light again.
LIGHT_PRESETS = {
    "studio": {"interior": "clean studio lighting inside the cabin, soft even key light, crisp highlights on every surface, neutral white balance",
               "exterior": "studio car photography, a large softbox overhead, clean long reflections along the body, seamless grey backdrop, soft floor shadow",
               "any": "clean studio lighting, soft even key light, crisp highlights, neutral white balance, seamless backdrop"},
    "airy": {"interior": "bright and airy: the windows full of soft daylight, the whole cabin filled with soft even light, "
                         "delicate soft shadows, high-key clean airy look, a bright open view outside the windows",
             "exterior": "bright and airy daylight, soft high sun, a pale bright open landscape around, light soft shadows, high-key clean airy look",
             "any": "bright and airy daylight, soft even light, delicate soft shadows, high-key clean airy look"},
    "golden": {"interior": "golden hour: a low sun, warm golden sunbeams stream into the cabin and cast long "
                           "warm patches of light and long shadows across the seats and panels, glowing golden sky and landscape outside, "
                           "a soft lens flare",
               "exterior": "golden hour, the low sun near the horizon, long soft shadows on the ground, warm golden highlights running along the body, "
                           "glowing warm sky, a soft lens flare",
               "any": "golden hour, a low warm sun, warm golden sunbeams, long shadows, glowing warm sky, a soft lens flare"},
    "overcast": {"interior": "soft overcast daylight through the windows, even diffuse light, gentle soft shadows in the cabin, a calm grey sky outside",
                 "exterior": "overcast sky, soft even diffuse light, gentle sky reflections in the paint, muted soft shadows",
                 "any": "soft overcast daylight, even diffuse light, gentle soft shadows"},
    "sunset": {"interior": "sunset: the sun is low, an orange, pink and purple sky through the windows, "
                           "warm orange light washing across the cabin, ambient light strips glowing softly in warm orange along the doors and dashboard",
               "exterior": "sunset, an orange and pink sky, warm rim light along the silhouette, the sky reflected in the paint and glass",
               "any": "sunset, an orange and pink sky, warm orange light, warm rim light along the edges"},
    "city": {"interior": "dusk in the city, city lights outside the windows, colourful reflections on glossy surfaces, ambient light strips glowing in the cabin",
             "exterior": "cityscape at dusk, city lights and neon reflected in the paint and glass, glowing wet street",
             "any": "city lights at dusk, colourful reflections on glossy surfaces, soft ambient glow"},
    "night": {"interior": NIGHT_GLOW + " The windows are dark, a deep night sky outside.",
              "exterior": NIGHT_GLOW + " Dark surroundings.",
              "any": NIGHT_GLOW + " Dark surroundings."},
}
# "Make it juicy" (Dec 2026): a car designer's presentation render (BMW / VW design-studio boards), not a photo.
# Dec 2026: the first version put too much weight on light and the design got lost; now the design
# is the hero and the light only shapes it (studied from BMW / VW design-studio presentation renders).
JUICY = ("Turn this into a juicy car-designer presentation render, the kind a design studio shows on its boards. "
         "The design is the hero: every shape, surface, panel line, screen and detail stays crisp, clearly readable and "
         "fully modelled, with real mid-tones and soft shading that show the form; nothing is washed out or lost in glow. "
         "Light: one warm key light %s that rakes across the surfaces and shows their curvature, cool soft shadows for "
         "contrast, bright clean highlights only along edges and creases, a gentle bloom only where the light enters. "
         "Background: a soft painterly gradient in %s, kept quiet behind the design and fading softly at the far edges. "
         "Materials: smooth satin surfaces with soft tonal gradients; screens and light lines glow softly. Mood: fresh, "
         "airy, optimistic, never dark and never overexposed. %s Keep the design exactly as drawn: every shape, line, "
         "part, proportion and the camera stay the same; only light, colour mood and atmosphere change.")
JUICY_LIGHT = ["from the upper left", "from the upper right", "from high above", "from behind, a bright rim of light along "
               "the outline", "from the left, low and glowing", "from the right, low and glowing"]
JUICY_KIND = {"interior": "It is the same interior as in the picture.",
              "exterior": "It is the same exterior as in the picture: the whole object seen from outside, never an interior.",
              "any": "It shows exactly what the picture shows (an exterior stays an exterior, an interior stays an interior)."}
JUICY_COLOURS = ["warm sunlight gold fading to soft lilac and violet", "cool sky blue fading to clean white",
                 "peach and apricot fading to soft violet", "pale pink and lavender fading to deep blue",
                 "warm white fading to soft periwinkle blue", "amber orange fading to cool steel blue"]

LIGHT_DIRS = ["the main light comes from the left", "the main light comes from the right",
              "back-lit, the main light comes from behind", "the main light comes from the front at a low angle",
              "the main light comes from high above", "low raking light from the side"]
LIGHT_MOODS = ["soft", "strong, high contrast", "gentle", "dramatic"]
# What changes from one variation to the next, per preset (Nov 2026, from the person's reference pictures):
# the sun's place for golden hour and sunset, the view outside for bright and airy, the ambient colour at night.
LIGHT_VARY = {
    # Dec 2026 (11th): night varies only the glow's colour and direction, never lines or lamps
    ("night", "interior"): ["a cool blue-grey glow from the left", "a warm amber glow from the right", "a neutral soft glow from above", "a cool glow from behind, a soft rim along the silhouette", "a warm low glow from the front"],
    ("night", "exterior"): ["a cool blue-grey glow from the left", "a warm amber glow from the right", "a neutral soft glow from above", "a cool glow from behind, a soft rim along the silhouette", "a warm low glow from the front"],
    ("night", "any"): ["a cool blue-grey glow from the left", "a warm amber glow from the right", "a neutral soft glow from above", "a cool glow from behind, a soft rim along the silhouette", "a warm low glow from the front"],
    ("golden", "interior"): ["the sun ahead through the windscreen", "the sun low on the left", "the sun low on the right",
                             "the sun behind, back-lighting the seats", "the sun high and to the side, beams falling across the seats"],
    ("sunset", "interior"): ["the sun ahead on the horizon", "the sun to the left", "the sun to the right", "the sun just set, a glowing horizon"],
    ("airy", "interior"): ["a sunny beach with palm trees and calm sea outside", "a pale desert with red rocks outside",
                           "soft misty mountains outside", "a calm sea and open sky at dawn outside", "a soft pale blue sky and coast outside"],
}
# Dec 2026: interiors came back too dark. Like car makers' interior press photos, the cabin gets soft fill light so the
# design stays clearly visible, however dramatic the light and the view outside are.
INTERIOR_FILL = ("If this is an interior (a car cabin or any room): expose it like a car maker's interior press photo. Soft, even "
                 "fill light inside the cabin, as if bounced from the windows and a large soft light behind the camera, so every "
                 "surface, material and design detail stays clearly visible and true to its colour; open, gentle shadows, never "
                 "murky or underexposed. The light and view outside set the mood; the interior stays bright enough to read.")
INTERIOR_FILL_NIGHT = ("If this is an interior: a dim, moody cabin, but like a car maker's night press photo, soft low fill light "
                       "keeps the seats, panels and design clearly readable; not black.")
KEEP_FINISH = ("Every material keeps its own colour and finish: fabric stays matte fabric, leather stays leather, matte stays matte; "
               "no added gloss, shine or wet look.")


SUN_SIDES = ["the sun to the left, its light falling across the scene from the side", "the sun to the right, its light falling across the scene from the side",
             "the sun behind the camera, lighting the scene from the front", "the sun ahead, back-lighting the scene",
             "the sun high and to one side, crisp patterned light and shadows", "the sun low and partly hidden by clouds, soft broken light"]
SCENES = ["a coastal road above the sea", "rolling green hills", "snowy mountains", "a pine forest", "a red-rock desert",
          "a calm lake with distant mountains", "open golden fields", "a modern city skyline in the distance", "a quiet seaside promenade",
          "a winding alpine pass", "a misty valley", "dunes and open sky", "a vineyard countryside", "a rocky shoreline"]
# Dec 2026: each run picks its light direction and surroundings at random (from these lists), never two alike in one run,
# so presets don't come back with the same sun and the same view every time.
_SUN_KEYS = ("golden", "sunset", "airy")
_SCENE_KEYS = ("golden", "sunset", "airy", "overcast")


# Dec 2026 (18th): every relight keeps a clean white background unless the person's own words ask for one;
# the preset's mood shows in the light on the design, not as a sky or landscape behind it.
WHITE_PRESET = {
    "studio": "studio lighting, a soft even key light, crisp highlights, neutral white balance",
    "airy": "bright and airy light, soft even daylight feel, delicate soft shadows, a high-key clean airy look",
    "golden": "golden-hour light: a low warm key light, warm golden highlights running along the surfaces, long soft shadows on the floor",
    "overcast": "soft overcast light, even diffuse light, gentle soft shadows",
    "sunset": "sunset light: a warm orange and pink key light, a warm rim light along the edges",
    "city": "city-dusk light: colourful reflections and a cool and warm rim light on the glossy surfaces",
    "night": "night mood: a soft ambient glow gently lights the design out of deep soft shadow, a cool rim light; only lights the "
             "design already has (lamps, screens) glow, softly; add no glowing strips, tubes or outlines; the design stays readable",
}
WHITE_BG = ("Background: a plain, seamless white studio background with a soft natural floor shadow; no sky, landscape, room, "
            "city, coloured glow or light effect behind the design. If it is an interior seen from inside, the view through the "
            "windows is soft bright white.")
# Dec 2026 (18th): with a white background the models lit only the backdrop and left the design as it was; the light
# now has to visibly fall on the design itself.
ON_OBJECT = ("The new light must clearly fall on the design itself: the side facing the light is brighter with new highlights "
             "along its edges and curves, the far side falls into a gentle, soft shade, it casts a new shadow on the floor, and its surfaces "
             "take on the light's colour and warmth. The change in light is obvious on the design, not only around it."
          " Keep it balanced: gentle, natural contrast, never blown-out highlights or crushed dark areas; every surface, colour and detail of the design stays clearly readable.")
_BG_WORDS = re.compile(r"\b(background|backdrop|scene|scenery|setting|environment|surroundings?|outside|outdoors?|landscape|sky|city|"
                       r"street|road|beach|sea|ocean|lake|mountains?|forest|desert|field|garden|park|room|garage|showroom|studio wall|"
                       r"in front of|behind it|on a|in a)\b", re.I)


# Dec 2026 (18th): with a new environment, the design must show it too (colour cast, reflections, shadows)
ON_ENV = ("The new light and surroundings must clearly show on the design itself: it is lit from the same direction as the "
          "scene, its surfaces pick up the colours of the sky and surroundings, glossy and metal parts reflect the new "
          "environment, and its shadows match the scene. The design looks truly placed in this light, not pasted in front of it."
          " Keep it balanced: gentle, natural contrast, never blown-out highlights or crushed dark areas; every surface, colour and detail of the design stays clearly readable.")


def wants_background(more):
    return bool(_BG_WORDS.search(more or ""))


def light_texts(key, kind, n, start=0, more="", fill=False):
    """One relight instruction per variation: the preset, plus a different light direction and surroundings each time."""
    import random
    rnd = random.Random()
    p = LIGHT_PRESETS.get(key) or LIGHT_PRESETS["golden"]
    k = kind if kind in ("interior", "exterior") else ("exterior" if kind == "product" else "any")
    base = p.get(k)
    # Dec 2026 (11th): was always the interior list, so a bike at night got "blue light lines" drawn on it
    vary = LIGHT_VARY.get((key, k)) or LIGHT_VARY.get((key, "interior"))
    more = " ".join((more or "").split()).rstrip(".")
    n = max(1, n)
    suns, scenes = rnd.sample(SUN_SIDES, min(n, len(SUN_SIDES))), rnd.sample(SCENES, min(n, len(SCENES)))
    vs = rnd.sample(vary, min(n, len(vary))) if vary else []
    if key == "juicy":
        ls, cs = rnd.sample(JUICY_LIGHT, min(n, len(JUICY_LIGHT))), rnd.sample(JUICY_COLOURS, min(n, len(JUICY_COLOURS)))
        jz = JUICY if wants_background(more) else JUICY.replace("Background: a soft painterly gradient in %s, kept quiet behind the design and fading softly at the far edges.",
                                                                 "Background: clean white, with only a faint soft glow of %s right behind the design, fading to white.")
        return [jz % (ls[i % len(ls)], cs[i % len(cs)], JUICY_KIND[k]) + " " + (ON_ENV if wants_background(more) else ON_OBJECT) + ((" Most important, also follow these words: " + more + ".") if more else "")
                for i in range(n)]
    fill = (INTERIOR_FILL_NIGHT if key in ("night", "city") else INTERIOR_FILL) if fill else ""
    white = not wants_background(more)
    if white:
        base = WHITE_PRESET.get(key, base)
    out = []
    for i in range(n):
        bits = []
        if key in _SUN_KEYS:
            bits.append(suns[i % len(suns)])
        elif key == "night" and vs:
            bits.append(vs[i % len(vs)])
        else:
            bits.append("%s, %s light and shadows" % (rnd.choice(LIGHT_DIRS), rnd.choice(LIGHT_MOODS)))
        if key in _SCENE_KEYS and not more and not white:
            bits.append("the surroundings: " + scenes[i % len(scenes)])
        if more:
            # Dec 2026: the person's own words lead; the preset only gives the mood, and loses wherever they disagree
            out.append("Relight the picture. Most important, follow these words exactly: %s. Lighting mood: %s. Where the words and "
                       "the mood disagree (where the sun or light is, what is outside), the words win. Change only the lighting and "
                       "the view outside; keep the shapes, materials and camera exactly the same. %s%s%s" % (more, base, fill + " " if fill else "", KEEP_FINISH, (" " + ON_OBJECT + " " + WHITE_BG) if white else (" " + ON_ENV)))
            continue
        out.append("Relight the design in the picture: %s; %s. %sKeep the shapes, materials and camera exactly the same; only the "
                   "light on them changes%s. %s%s%s" % (base, "; ".join(bits), (ON_OBJECT if white else ON_ENV) + " ", "" if white else " and the view outside",
                                                       fill + " " if fill else "", KEEP_FINISH, (" " + WHITE_BG) if white else ""))
    return out


def instant_text(text="", scene=""):
    text = clean_prompt(text)
    out = [INSTANT]
    if scene:
        out.append("In the picture: " + scene)
    if text:
        out.append("The scene: " + text)
    light = light_for(text + " " + scene)
    out.append(light or SOFT_LIGHT)
    out.append(FINISH_MAT)
    out.append(CRISP)
    return "\n\n".join(out)


def build_text(preset, text, presets=PRESETS, f3=False):
    # Any subject: interiors, exteriors, boats, furniture, lamps… The button
    # only says what kind of change; the prompt says what it is.
    text = clean_prompt(text)
    if f3 and presets is REF_PRESETS:
        out = F3_REF_PRESETS.get(preset, F3_REF_PRESETS["camera"])
        if text:
            out += "\n\n" + text
        light = light_for(text) if preset == "camera" else ""   # a reference brings its own light
        if light:
            out += "\n\n" + light
        return out + "\n\n" + (CLEAN if light in (LIGHT_INT, LIGHT_NIGHT, "") else CRISP)
    presets = GENERIC_REF_PRESETS if presets is REF_PRESETS else GENERIC_PRESETS
    base = presets.get(preset, "")
    text = (text or "").strip()
    out = (base + "\n\n" + text) if base and text else (base or text or "Photorealistic photograph.")
    # A style reference brings its own light; ours would fight it.
    light = "" if (presets is GENERIC_REF_PRESETS and preset == "style") else light_for(text)
    inside = _interior(text) or preset in ("sketch", "cmf", "photo") and _interior(base)
    if light:
        out += "\n\n" + light
    elif inside and not (presets is GENERIC_REF_PRESETS and preset == "style"):
        out += "\n\n" + SOFT_LIGHT          # the prompt's own time of day, press-photo quality
    if inside and preset != "lighting":
        out += "\n\n" + FINISH_MAT
    return out + "\n\n" + (CLEAN if inside or light in (LIGHT_INT, LIGHT_NIGHT) else CRISP)

