#!/usr/bin/env python3
"""
Fast Robust Video Matting (RVM MobileNetV3 ONNX) worker for MemesStudio.
Removes arbitrary backgrounds from meme video clips without requiring green screen.
Uses FFmpeg raw RGB24 decoding so timestamps match renderer.mjs `-ss/-t` 100% frame-accurately,
and encodes a grayscale H.264 alpha matte video + tight foreground crop JSON metadata.
"""
import argparse
import json
import os
import subprocess

import numpy as np
import onnxruntime as ort


def ensure_even(n, minimum=2):
    return max(minimum, (int(n) // 2) * 2)


def probe_dims(input_path):
    out = subprocess.check_output(
        [
            "ffprobe", "-v", "error", "-select_streams", "v:0",
            "-show_entries", "stream=width,height,r_frame_rate",
            "-of", "json", input_path,
        ],
        text=True,
    )
    streams = json.loads(out).get("streams", [])
    s0 = streams[0] if streams else {}
    w = int(s0.get("width") or 640)
    h = int(s0.get("height") or 480)
    fps = 30.0
    rate = str(s0.get("r_frame_rate") or "30/1")
    if "/" in rate:
        num, den = rate.split("/", 1)
        if float(den or 1) > 0:
            fps = float(num) / float(den)
    else:
        fps = float(rate or 30.0)
    if fps <= 1.0 or fps > 120.0:
        fps = 30.0
    return w, h, fps


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--alpha-out", required=True)
    parser.add_argument("--meta-out", required=True)
    parser.add_argument("--start", type=float, default=0.0)
    parser.add_argument("--duration", type=float, default=4.0)
    parser.add_argument("--target-width", type=int, default=384)
    parser.add_argument("--target-fps", type=float, default=24.0)
    parser.add_argument("--downsample-ratio", type=float, default=0.75)
    parser.add_argument("--threads", type=int, default=6)
    parser.add_argument("--crop-x", type=int, default=0)
    parser.add_argument("--crop-y", type=int, default=0)
    parser.add_argument("--crop-w", type=int, default=0)
    parser.add_argument("--crop-h", type=int, default=0)
    args = parser.parse_args()

    orig_w, orig_h, src_fps = probe_dims(args.input)
    cx = max(0, min(orig_w - 16, args.crop_x))
    cy = max(0, min(orig_h - 16, args.crop_y))
    cw = args.crop_w if args.crop_w >= 64 and cx + args.crop_w <= orig_w else (orig_w - cx)
    ch = args.crop_h if args.crop_h >= 64 and cy + args.crop_h <= orig_h else (orig_h - cy)
    cw = ensure_even(cw, 16)
    ch = ensure_even(ch, 16)

    out_fps = min(src_fps, max(12.0, float(args.target_fps)))
    tw = ensure_even(min(args.target_width, cw), 64)
    th = ensure_even(round(ch * (tw / float(cw))), 64)

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = max(1, args.threads)
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    sess = ort.InferenceSession(args.model, sess_options=opts, providers=["CPUExecutionProvider"])

    rec = [np.zeros([1, 1, 1, 1], dtype=np.float32)] * 4
    ds_ratio = np.array([max(0.25, min(1.0, float(args.downsample_ratio)))], dtype=np.float32)

    pre_crop = f"crop={cw}:{ch}:{cx}:{cy}," if (cx != 0 or cy != 0 or cw != orig_w or ch != orig_h) else ""
    vf = f"{pre_crop}fps={out_fps:.3f},scale={tw}:{th}:flags=area"

    dec_cmd = ["ffmpeg", "-v", "error"]
    if args.start > 0:
        dec_cmd += ["-ss", f"{args.start:.3f}"]
    dec_cmd += [
        "-t", f"{max(0.5, args.duration):.3f}",
        "-i", args.input,
        "-vf", vf,
        "-f", "rawvideo",
        "-pix_fmt", "rgb24",
        "pipe:1",
    ]

    os.makedirs(os.path.dirname(os.path.abspath(args.alpha_out)), exist_ok=True)
    enc_cmd = [
        "ffmpeg", "-y",
        "-f", "rawvideo",
        "-pix_fmt", "gray",
        "-s", f"{tw}x{th}",
        "-r", f"{out_fps:.3f}",
        "-i", "pipe:0",
        "-c:v", "libx264",
        "-preset", "ultrafast",
        "-crf", "16",
        "-pix_fmt", "yuv420p",
        args.alpha_out,
    ]

    dec = subprocess.Popen(dec_cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    enc = subprocess.Popen(enc_cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    frame_bytes = tw * th * 3
    union_x0, union_y0 = tw, th
    union_x1, union_y1 = -1, -1
    kept = 0
    fg_areas = []
    mid_ratios = []
    fg_confs = []
    clean_frames = 0
    last_crop_bottom_cov = []

    try:
        while True:
            buf = dec.stdout.read(frame_bytes)
            if not buf or len(buf) < frame_bytes:
                break
            rgb = np.frombuffer(buf, dtype=np.uint8).reshape((th, tw, 3))
            src_tensor = np.transpose(rgb, (2, 0, 1))[None].astype(np.float32) / 255.0
            _, pha, *rec = sess.run(
                [],
                {
                    "src": src_tensor,
                    "r1i": rec[0],
                    "r2i": rec[1],
                    "r3i": rec[2],
                    "r4i": rec[3],
                    "downsample_ratio": ds_ratio,
                },
            )

            pha_f = np.clip(pha[0, 0], 0.0, 1.0)
            fg_mask = pha_f >= 0.70
            mid_mask = (pha_f >= 0.12) & (pha_f < 0.70)
            nz_mask = pha_f >= 0.12

            fg_area = float(fg_mask.mean())
            mid_ratio = float(mid_mask.sum()) / max(1, int(nz_mask.sum()))
            fg_conf = float(pha_f[fg_mask].mean()) if fg_mask.any() else 0.0
            fg_areas.append(fg_area)
            mid_ratios.append(mid_ratio)
            if fg_mask.any():
                fg_confs.append(fg_conf)
            if mid_ratio <= 0.10 and fg_conf >= 0.980 and 0.14 <= fg_area <= 0.86:
                clean_frames += 1

            alpha = np.clip(pha_f * 255.0, 0.0, 255.0).astype(np.uint8)
            alpha[alpha < 14] = 0
            enc.stdin.write(alpha.tobytes())

            ys, xs = np.where(alpha >= 48)
            if xs.size > 24 and ys.size > 24:
                union_x0 = min(union_x0, int(xs.min()))
                union_y0 = min(union_y0, int(ys.min()))
                union_x1 = max(union_x1, int(xs.max()))
                union_y1 = max(union_y1, int(ys.max()))
                row_y0 = max(0, int(ys.max()) - 3)
                last_crop_bottom_cov.append(float((alpha[row_y0:int(ys.max()) + 1, int(xs.min()):int(xs.max()) + 1] >= 160).mean()))
            kept += 1
    finally:
        if dec.stdout:
            dec.stdout.close()
        dec.wait()
        if enc.stdin:
            enc.stdin.close()
        rc = enc.wait()
        if rc != 0:
            raise RuntimeError(f"FFmpeg matte encoder exited with code {rc}")

    if union_x1 > union_x0 + 8 and union_y1 > union_y0 + 8:
        pad_x = max(2, int(round((union_x1 - union_x0) * 0.04)))
        pad_y = max(2, int(round((union_y1 - union_y0) * 0.04)))
        fx0 = ensure_even(max(0, union_x0 - pad_x), 0)
        fy0 = ensure_even(max(0, union_y0 - pad_y), 0)
        fx1 = min(tw, union_x1 + pad_x)
        fy1 = min(th, union_y1 + pad_y)
        fw = ensure_even(min(tw - fx0, max(32, fx1 - fx0)), 32)
        fh = ensure_even(min(th - fy0, max(32, fy1 - fy0)), 32)
    else:
        fx0, fy0, fw, fh = 0, 0, tw, th

    mean_fg_area = float(np.mean(fg_areas)) if fg_areas else 0.0
    mean_mid_ratio = float(np.mean(mid_ratios)) if mid_ratios else 1.0
    mean_fg_conf = float(np.mean(fg_confs)) if fg_confs else 0.0
    clean_share = float(clean_frames) / max(1, kept)
    bot_cov = float(np.mean(last_crop_bottom_cov)) if last_crop_bottom_cov else 0.0

    # Strict visual suitability gate: only keep ai_cutout when matte edges are sharp, well-grounded & uncluttered
    reasons = []
    if mean_mid_ratio > 0.088:
        reasons.append(f"hazy_edges({mean_mid_ratio:.3f})")
    if mean_fg_conf < 0.985:
        reasons.append(f"low_fg_conf({mean_fg_conf:.3f})")
    if mean_fg_area < 0.16 or mean_fg_area > 0.84:
        reasons.append(f"fg_area_out_of_range({mean_fg_area:.3f})")
    if clean_share < 0.72:
        reasons.append(f"unstable_frames({clean_share:.2f})")
    if bot_cov < 0.25:
        reasons.append(f"weak_bottom_base({bot_cov:.2f})")
    is_clean = len(reasons) == 0

    scale_x = cw / float(tw)
    scale_y = ch / float(th)
    src_fg_x = ensure_even(max(0, cx + int(round(fx0 * scale_x))), 0)
    src_fg_y = ensure_even(max(0, cy + int(round(fy0 * scale_y))), 0)
    src_fg_w = ensure_even(min(orig_w - src_fg_x, max(32, int(round(fw * scale_x)))), 32)
    src_fg_h = ensure_even(min(orig_h - src_fg_y, max(32, int(round(fh * scale_y)))), 32)

    meta = {
        "alphaPath": args.alpha_out,
        "frames": kept,
        "fps": round(out_fps, 3),
        "durationSec": round(kept / out_fps, 3),
        "origW": orig_w,
        "origH": orig_h,
        "matteW": tw,
        "matteH": th,
        "matteCrop": {"x": int(fx0), "y": int(fy0), "w": int(fw), "h": int(fh)},
        "srcCrop": {"x": int(src_fg_x), "y": int(src_fg_y), "w": int(src_fg_w), "h": int(src_fg_h)},
        "cutoutQuality": {
            "isClean": bool(is_clean),
            "fgAreaRatio": round(mean_fg_area, 3),
            "midAlphaRatio": round(mean_mid_ratio, 3),
            "fgConfidence": round(mean_fg_conf, 3),
            "cleanFrameShare": round(clean_share, 3),
            "bottomBaseCoverage": round(bot_cov, 3),
            "rejectReasons": reasons,
        },
    }
    with open(args.meta_out, "w", encoding="utf-8") as f:
        json.dump(meta, f)
    print(json.dumps(meta))


if __name__ == "__main__":
    main()
