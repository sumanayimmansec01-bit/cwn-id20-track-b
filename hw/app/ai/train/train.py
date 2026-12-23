"""InvoiceFlow · B08 · LoRA fine-tune Qwen3-VL-2B-Instruct to read invoices into JSON (track B).

Values from decision.md (B07): image_size 1280 · LoRA r16/alpha32 (language-model Linear layers only)
· lr 2e-4 cosine, 10 warmup steps · batch 4 = 1 x grad-accum 4 · 3 epochs · 1 GPU.

- Input = exactly what serving sends: system prompt + user [image, instruction] from prompt.md,
  image shrunk to long side image_size and re-encoded JPEG q95 (same as ai/eval/run_eval.py).
- Loss only on the answer JSON tokens (+ <|im_end|>); the prompt and image tokens are -100.
- train-log.csv: 1 row per optimizer step · val-log.csv: 1 row per epoch with val_loss and acc_all
  (greedy generation on the 50 validation invoices, acc_* computed like ai/eval).
- The adapter of every epoch is kept; the selected one = highest acc_all on validation, ties -> lower
  val_loss. The test split is never read.
- Stops by itself when --max-minutes (default 50) have passed since the first start (a resumed run
  keeps the first start time). An unfinished epoch at the deadline is not validated and not selected.
- Resume: rerun the same command; training continues after the last finished epoch.
- Seeds random / numpy / torch / cuda with SEED = int(sha256(NONCE)[:8], 16) (or --seed).

    python prepare.py && python train.py            # real run, results -> ~/hw/results/train/
    python train.py --smoke                          # 1 epoch on 8 train / 4 val -> ~/hw/smoke/train/
Outputs: train-config.json · train-log.csv · val-log.csv · curves.png · model-card.json
         · weights/adapter.tar.gz · prompt.md (copy) · and the selected adapter unpacked at --adapter-out.
"""
import argparse
import csv
import hashlib
import io
import json
import math
import os
import random
import shutil
import sys
import tarfile
import time
from datetime import datetime, timezone

import torch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "eval"))
from run_eval import load_prompt, metrics, parse_json, text_field, cents, TEXT_FIELDS  # noqa: E402

MODEL = "Qwen/Qwen3-VL-2B-Instruct"
LORA_TARGET = r"model\.language_model\.layers\.\d+\.(self_attn\.(q|k|v|o)_proj|mlp\.(gate|up|down)_proj)"
DEFAULT_SEED = 1762587277      # = int(sha256(NONCE)[:8], 16) of this problem's nonce
TRAIN_COLS = ["tag", "ts_utc", "step", "epoch", "train_loss", "lr", "gpu_mem_mb"]
VAL_COLS = ["tag", "ts_utc", "epoch", "step", "val_loss", "val_metric",   # val_metric = acc_all
            "acc_all", "acc_invoice_no", "acc_invoice_date", "acc_gross"]


def utc():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def log(msg):
    print(f"[{utc()}] {msg}", flush=True)


def append_csv(path, cols, row):
    """Append one row and flush at once, so the dashboard and recorder see it while training runs."""
    new = not os.path.exists(path)
    with open(path, "a", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols)
        if new:
            w.writeheader()
        w.writerow(row)


def seed_everything(seed):
    import numpy as np
    random.seed(seed)
    np.random.seed(seed % 2**32)
    torch.manual_seed(seed)
    torch.cuda.manual_seed_all(seed)


def resolve_seed(arg):
    nonce = os.environ.get("NONCE")
    s = int(hashlib.sha256(nonce.encode()).hexdigest()[:8], 16) if nonce else None
    if arg is not None and s is not None and arg != s:
        sys.exit(f"--seed {arg} differs from SEED of NONCE ({s})")
    return arg if arg is not None else (s if s is not None else DEFAULT_SEED)


# ------------------------------------------------------------------ data
def load_rows(data, split, limit):
    with open(os.path.join(data, f"{split}.jsonl"), encoding="utf-8") as f:
        rows = [json.loads(line) for line in f]
    for r in rows:
        r["image"] = os.path.join(data, r["image"])
        r["answer"] = json.dumps(r["target"], ensure_ascii=False)
        t = r["target"]
        r["truth"] = {**{k: t[k] for k in TEXT_FIELDS},
                      "net_c": cents(t["net"]), "vat_c": cents(t["vat"]), "gross_c": cents(t["gross"])}
    return rows[:limit] if limit else rows


class Encoder:
    """Row -> model inputs. Images are shrunk once and kept as JPEG bytes in memory."""

    def __init__(self, processor, system, user, size):
        self.p, self.system, self.user, self.size, self.cache = processor, system, user, size, {}
        self.end_ids = processor.tokenizer("<|im_end|>", add_special_tokens=False)["input_ids"]

    def image(self, path):
        from PIL import Image
        if path not in self.cache:
            im = Image.open(path).convert("RGB")
            im.thumbnail((self.size, self.size))        # long side = size, never upscales (= run_eval.py)
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=95)
            self.cache[path] = buf.getvalue()
        return Image.open(io.BytesIO(self.cache[path])).convert("RGB")

    def prompt_text(self):
        msgs = [{"role": "system", "content": [{"type": "text", "text": self.system}]},
                {"role": "user", "content": [{"type": "image"}, {"type": "text", "text": self.user}]}]
        return self.p.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)

    def prompts(self, rows):
        """Batch of generation inputs (left padded)."""
        return self.p(text=[self.prompt_text()] * len(rows), images=[self.image(r["image"]) for r in rows],
                      padding=True, return_tensors="pt")

    def train_item(self, row):
        """Prompt is tokenized alone (exactly as at inference) and the answer ids are appended."""
        b = dict(self.p(text=[self.prompt_text()], images=[self.image(row["image"])], return_tensors="pt"))
        ans = self.p.tokenizer(row["answer"], add_special_tokens=False)["input_ids"] + self.end_ids
        ans = torch.tensor([ans], dtype=b["input_ids"].dtype)
        n_prompt = b["input_ids"].shape[1]
        for k, v in list(b.items()):                    # extend every per-token tensor
            if torch.is_tensor(v) and v.dim() == 2 and v.shape[1] == n_prompt and k != "image_grid_thw":
                pad = ans if k == "input_ids" else torch.full_like(ans, 1 if k == "attention_mask" else 0)
                b[k] = torch.cat([v, pad.to(v.dtype)], dim=1)
        b["labels"] = torch.cat([torch.full((1, n_prompt), -100, dtype=ans.dtype), ans], dim=1)
        return b


def to_dev(b, dev):
    return {k: (v.to(dev) if torch.is_tensor(v) else v) for k, v in b.items()}


# ------------------------------------------------------------------ validation
def answer_of(text):
    d = parse_json(text)
    if d is None:
        return None
    a = {k: text_field(d.get(k)) for k in TEXT_FIELDS}
    a.update(net_c=cents(d.get("net")), vat_c=cents(d.get("vat")), gross_c=cents(d.get("gross")))
    return a


class Deadline(Exception):
    pass


@torch.no_grad()
def fast_patch_embed(model):
    """Conv3d bf16 on torch 2.9 CUDA takes ~45 s per page (fp32: 0.2 s). kernel == stride and each
    input is exactly one patch, so the convolution equals a matrix product with the same weights."""
    from torch.nn import functional as F
    for m in model.modules():
        if isinstance(m, torch.nn.Conv3d) and m.kernel_size == m.stride:
            def forward(x, m=m):
                assert tuple(x.shape[2:]) == tuple(m.kernel_size)
                return F.linear(x.flatten(1), m.weight.flatten(1), m.bias)[:, :, None, None, None]
            m.forward = forward


def validate(model, enc, rows, dev, a, deadline, save_jsonl):
    """val_loss (token-weighted over answer tokens) + acc_* from greedy generation."""
    model.eval()
    tot, n = 0.0, 0
    for r in rows:
        if time.time() > deadline:
            raise Deadline()
        b = to_dev(enc.train_item(r), dev)
        k = int((b["labels"][:, 1:] != -100).sum())
        tot += model(**b).loss.item() * k
        n += k
    pairs = []
    with open(save_jsonl, "w", encoding="utf-8") as f:
        for i in range(0, len(rows), a.gen_batch):
            if time.time() > deadline:
                raise Deadline()
            chunk = rows[i:i + a.gen_batch]
            b = to_dev(enc.prompts(chunk), dev)
            out = model.generate(**b, max_new_tokens=a.max_new_tokens, do_sample=False, use_cache=True)
            texts = enc.p.batch_decode(out[:, b["input_ids"].shape[1]:], skip_special_tokens=True)
            for r, t in zip(chunk, texts):
                ans = answer_of(t)
                pairs.append((ans, r["truth"]))
                f.write(json.dumps({"id": r["id"], "text": t, "answer": ans, "truth": r["truth"]},
                                   ensure_ascii=False) + "\n")
    model.train()
    return tot / max(n, 1), metrics(pairs)


# ------------------------------------------------------------------ outputs
def plot(train_csv, val_csv, save):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    tr = list(csv.DictReader(open(train_csv))) if os.path.exists(train_csv) else []
    va = list(csv.DictReader(open(val_csv))) if os.path.exists(val_csv) else []
    fig, ax = plt.subplots(figsize=(9, 5))
    ax.plot([int(r["step"]) for r in tr], [float(r["train_loss"]) for r in tr], color="#1f5fbf", lw=1,
            label="train loss (per optimizer step)")
    ax.plot([int(r["step"]) for r in va], [float(r["val_loss"]) for r in va], "o-", color="#d9480f", lw=2,
            label="val loss (per epoch)")
    ax.set_xlabel("optimizer step")
    ax.set_ylabel("cross-entropy on answer tokens")
    ax.set_ylim(bottom=0)
    ax.grid(alpha=0.3)
    ax2 = ax.twinx()
    ax2.plot([int(r["step"]) for r in va], [float(r["acc_all"]) for r in va], "s--", color="#2b8a3e",
             label="val acc_all (%)")
    ax2.set_ylim(0, 100)
    ax2.set_ylabel("acc_all on validation (%)")
    h1, l1 = ax.get_legend_handles_labels()
    h2, l2 = ax2.get_legend_handles_labels()
    ax.legend(h1 + h2, l1 + l2, loc="center right")
    ax.set_title("Qwen3-VL-2B-Instruct + LoRA · InvoiceFlow")
    fig.tight_layout()
    fig.savefig(save, dpi=120)
    plt.close(fig)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for blk in iter(lambda: f.read(1 << 20), b""):
            h.update(blk)
    return h.hexdigest()


def write_json(path, obj):
    with open(path, "w") as f:
        json.dump(obj, f, indent=2, ensure_ascii=False)


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=MODEL, help="hub id or local path of the base model")
    ap.add_argument("--data", default=os.path.expanduser("~/hw/data"))
    ap.add_argument("--out", default=None, help="default ~/hw/results/train (smoke: ~/hw/smoke/train)")
    ap.add_argument("--ckpt", default=None, help="per-epoch adapters + resume state (default ~/hw/ckpt)")
    ap.add_argument("--adapter-out", default=None, help="selected adapter unpacked here (default ~/hw/adapter)")
    ap.add_argument("--prompt", default=None, help="default <out>/prompt.md, else ai/train/prompt.md")
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--lr", type=float, default=2e-4)
    ap.add_argument("--rank", type=int, default=16)
    ap.add_argument("--alpha", type=int, default=32)
    ap.add_argument("--grad-accum", type=int, default=4)
    ap.add_argument("--warmup", type=int, default=10)
    ap.add_argument("--image-size", type=int, default=1280)
    ap.add_argument("--max-new-tokens", type=int, default=256)
    ap.add_argument("--gen-batch", type=int, default=8)
    ap.add_argument("--max-minutes", type=float, default=50.0)
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--tag", default=os.environ.get("STUDENT_TAG", "hw-20b-xusxr9"))
    ap.add_argument("--smoke", action="store_true", help="1 epoch, 8 train / 4 val, separate output dirs")
    ap.add_argument("--limit-train", type=int, default=0)
    ap.add_argument("--limit-val", type=int, default=0)
    a = ap.parse_args()

    root = os.path.expanduser("~/hw/smoke" if a.smoke else "~/hw")
    out = a.out or os.path.join(root, "results/train" if not a.smoke else "train")
    ckpt = a.ckpt or os.path.join(root, "ckpt")
    adapter_out = a.adapter_out or os.path.join(root, "adapter")
    if a.smoke:
        a.epochs, a.grad_accum = 1, 2
        a.limit_train, a.limit_val = a.limit_train or 8, a.limit_val or 4
    seed = resolve_seed(a.seed)
    if a.smoke:                                         # a smoke run always starts from scratch
        for d in (out, ckpt, adapter_out):
            shutil.rmtree(d, ignore_errors=True)
    os.makedirs(out, exist_ok=True)
    os.makedirs(ckpt, exist_ok=True)
    train_csv, val_csv = f"{out}/train-log.csv", f"{out}/val-log.csv"

    # ---- resume state (wall-clock start is kept so the 50-minute limit counts from the first start)
    state_path = f"{ckpt}/state.json"
    state = json.load(open(state_path)) if os.path.exists(state_path) else \
        {"t_start": time.time(), "ts_start": utc(), "epochs_done": 0, "step": 0, "val": []}
    deadline = state["t_start"] + a.max_minutes * 60
    seed_everything(seed + state["epochs_done"])

    prompt_path = a.prompt or next(p for p in (f"{out}/prompt.md", f"{HERE}/prompt.md") if os.path.exists(p))
    if not os.path.exists(f"{out}/prompt.md"):
        shutil.copyfile(prompt_path, f"{out}/prompt.md")
    system, user = load_prompt(prompt_path)
    all_train = load_rows(a.data, "train", 0)
    # label noise in the dataset (e.g. gross = "Total", missing summary keys): every invoice prints all
    # 7 values, so a row with a null / unparseable value would teach wrong answers -> not trained on.
    skipped = [r["id"] for r in all_train if None in r["truth"].values()]
    train_rows = [r for r in all_train if r["id"] not in skipped][:a.limit_train or None]
    val_rows = load_rows(a.data, "validation", a.limit_val)
    steps_per_epoch = math.ceil(len(train_rows) / a.grad_accum)
    total_steps = steps_per_epoch * a.epochs

    from peft import LoraConfig, PeftModel, get_peft_model
    from transformers import AutoProcessor, Qwen3VLForConditionalGeneration, get_cosine_schedule_with_warmup

    dev = "cuda" if torch.cuda.is_available() else "cpu"
    processor = AutoProcessor.from_pretrained(a.model)
    processor.tokenizer.padding_side = "left"           # batched generation; training uses batch 1
    enc = Encoder(processor, system, user, a.image_size)
    model = Qwen3VLForConditionalGeneration.from_pretrained(
        a.model, dtype=torch.bfloat16 if dev == "cuda" else torch.float32, attn_implementation="sdpa").to(dev)
    model.config.use_cache = False
    fast_patch_embed(model)
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    model.enable_input_require_grads()
    n_total = sum(p.numel() for p in model.parameters())
    last = f"{ckpt}/epoch-{state['epochs_done']}/adapter"
    if state["epochs_done"]:
        model = PeftModel.from_pretrained(model, last, is_trainable=True)
        log(f"RESUME after epoch {state['epochs_done']} (step {state['step']}) from {last}")
    else:
        model = get_peft_model(model, LoraConfig(r=a.rank, lora_alpha=a.alpha, lora_dropout=0.05,
                                                 target_modules=LORA_TARGET, task_type="CAUSAL_LM"))
    trainable = [p for p in model.parameters() if p.requires_grad]
    n_train = sum(p.numel() for p in trainable)
    assert n_train > 0 and not any("visual" in n for n, p in model.named_parameters() if p.requires_grad)
    opt = torch.optim.AdamW(trainable, lr=a.lr, weight_decay=0.0)
    sched = get_cosine_schedule_with_warmup(opt, a.warmup, total_steps)
    if state["epochs_done"]:
        st = torch.load(f"{ckpt}/resume.pt", weights_only=False)
        opt.load_state_dict(st["opt"])
        sched.load_state_dict(st["sched"])

    config = {"tag": a.tag, "base_model": MODEL if a.model == MODEL else f"{MODEL} (loaded from {a.model})",
              "method": "lora", "seed": seed, "epochs": a.epochs, "batch_size": a.grad_accum,
              "micro_batch_size": 1, "grad_accum": a.grad_accum, "learning_rate": a.lr,
              "lr_schedule": f"cosine, warmup {a.warmup} steps", "image_size": a.image_size,
              "lora_rank": a.rank, "lora_alpha": a.alpha, "lora_dropout": 0.05,
              "lora_target": "language model q/k/v/o_proj + gate/up/down_proj; vision frozen",
              "gpus": 1, "max_new_tokens": a.max_new_tokens, "train_items_in_split": len(all_train),
              "train_items": len(train_rows), "train_skipped_label_noise": skipped,
              "val_items": len(val_rows), "optimizer_steps": total_steps, "max_minutes": a.max_minutes,
              "selection_rule": "highest acc_all on validation, ties -> lower val_loss (test split never used)",
              "selected_checkpoint": None, "smoke": a.smoke}
    write_json(f"{out}/train-config.json", config)
    log(f"{dev} · params {n_total:,} · trainable {n_train:,} ({100 * n_train / n_total:.3f}%) · "
        f"train {len(train_rows)} · val {len(val_rows)} · {steps_per_epoch} steps/epoch · seed {seed} · "
        f"deadline {datetime.fromtimestamp(deadline, timezone.utc):%H:%M:%S} UTC")

    # ---- train
    stopped = None
    model.train()
    try:
        for epoch in range(state["epochs_done"] + 1, a.epochs + 1):
            order = list(range(len(train_rows)))
            random.Random(seed + epoch).shuffle(order)
            for s in range(0, len(order), a.grad_accum):
                if time.time() > deadline:
                    raise Deadline()
                if dev == "cuda":
                    torch.cuda.reset_peak_memory_stats()
                batches = [enc.train_item(train_rows[i]) for i in order[s:s + a.grad_accum]]
                ntok = [int((b["labels"][:, 1:] != -100).sum()) for b in batches]
                loss_sum = 0.0
                for b, k in zip(batches, ntok):          # token-weighted mean over the micro-batches
                    out_ = model(**to_dev(b, dev))
                    (out_.loss * k / sum(ntok)).backward()
                    loss_sum += out_.loss.item() * k
                torch.nn.utils.clip_grad_norm_(trainable, 1.0)
                lr = sched.get_last_lr()[0]
                opt.step()
                sched.step()
                opt.zero_grad(set_to_none=True)
                state["step"] += 1
                mem = torch.cuda.max_memory_allocated() / 2**20 if dev == "cuda" else 0.0
                append_csv(train_csv, TRAIN_COLS, {
                    "tag": a.tag, "ts_utc": utc(), "step": state["step"], "epoch": epoch,
                    "train_loss": f"{loss_sum / sum(ntok):.6f}", "lr": f"{lr:.6e}", "gpu_mem_mb": f"{mem:.0f}"})
                if state["step"] % 10 == 0 or a.smoke:
                    left = (time.time() - state["t_start"]) / 60
                    log(f"epoch {epoch} step {state['step']}/{total_steps} loss {loss_sum / sum(ntok):.4f} "
                        f"lr {lr:.2e} mem {mem:.0f} MB · {left:.1f} min since start")

            d = f"{ckpt}/epoch-{epoch}"
            vloss, m = validate(model, enc, val_rows, dev, a, deadline, f"{ckpt}/val-epoch-{epoch}.jsonl")
            append_csv(val_csv, VAL_COLS, {
                "tag": a.tag, "ts_utc": utc(), "epoch": epoch, "step": state["step"],
                "val_loss": f"{vloss:.6f}", "val_metric": m["acc_all"], "acc_all": m["acc_all"],
                "acc_invoice_no": m["acc_invoice_no"], "acc_invoice_date": m["acc_invoice_date"],
                "acc_gross": m["acc_gross"]})
            log(f"VAL epoch {epoch}: val_loss {vloss:.4f} · {m}")
            shutil.rmtree(d, ignore_errors=True)
            model.save_pretrained(f"{d}/adapter")
            torch.save({"opt": opt.state_dict(), "sched": sched.state_dict()}, f"{ckpt}/resume.pt")
            state["val"].append({"epoch": epoch, "step": state["step"], "val_loss": vloss, **m})
            state["epochs_done"] = epoch
            write_json(state_path + ".tmp", state)
            os.replace(state_path + ".tmp", state_path)
    except Deadline:
        stopped = f"stopped at the {a.max_minutes:g}-minute limit after optimizer step {state['step']}"
        log(stopped.upper() + " · the unfinished epoch is not validated and not selected")
    train_seconds = round(time.time() - state["t_start"], 1)

    # ---- select from validation only, then package
    if not state["val"]:
        config.update(selected_checkpoint=None, stopped=stopped)
        write_json(f"{out}/train-config.json", config)
        plot(train_csv, val_csv, f"{out}/curves.png")
        sys.exit("no epoch finished validation before the deadline: no adapter selected")
    best = sorted(state["val"], key=lambda v: (-v["acc_all"], v["val_loss"]))[0]
    sel = f"epoch-{best['epoch']}"
    shutil.rmtree(adapter_out, ignore_errors=True)
    shutil.copytree(f"{ckpt}/{sel}/adapter", adapter_out)
    os.makedirs(f"{out}/weights", exist_ok=True)
    tar_path = f"{out}/weights/adapter.tar.gz"
    with tarfile.open(tar_path + ".tmp", "w:gz") as t:
        t.add(f"{ckpt}/{sel}/adapter", arcname="adapter")
    os.replace(tar_path + ".tmp", tar_path)
    config.update(selected_checkpoint=sel, stopped=stopped)
    write_json(f"{out}/train-config.json", config)
    plot(train_csv, val_csv, f"{out}/curves.png")
    write_json(f"{out}/model-card.json", {
        "tag": a.tag, "base_model": MODEL, "method": "lora", "train_seconds": train_seconds,
        "train_start_utc": state["ts_start"], "train_end_utc": utc(), "best_epoch": best["epoch"],
        "selected_checkpoint": sel, "selected_by": config["selection_rule"],
        "val": {k: best[k] for k in ("val_loss", "acc_all", "acc_invoice_no", "acc_invoice_date", "acc_gross")},
        "image_size": a.image_size, "seed": seed, "stopped": stopped,
        "files": [{"name": "adapter.tar.gz", "sha256": sha256_file(tar_path), "bytes": os.path.getsize(tar_path)}]})
    log(f"DONE · selected {sel} (acc_all {best['acc_all']}, val_loss {best['val_loss']:.4f}) · "
        f"{train_seconds / 60:.1f} min · {tar_path} · adapter -> {adapter_out}")


if __name__ == "__main__":
    main()
