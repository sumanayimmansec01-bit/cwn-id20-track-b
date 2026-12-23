"""InvoiceFlow · B08 · download the train (425) and validation (50) splits, write split.json + DATA-CARD.md.

Only the train and validation parquet files of katanaml-org/invoices-donut-data-v1 are downloaded;
the test split is never downloaded or read.

    python prepare.py                       # -> ~/hw/data/{train,validation}/<id>.jpg + <split>.jsonl
                                            #    ~/hw/results/train/{split.json,DATA-CARD.md,prompt.md}
Images are written byte-for-byte as in the dataset, so split.json sha256 = sha256 of the image file.
HF_TOKEN (optional) is read from the environment only.
"""
import argparse
import hashlib
import json
import os
import re
import shutil
from collections import Counter
from decimal import Decimal, InvalidOperation

REPO = "katanaml-org/invoices-donut-data-v1"
SPLITS = {"train": 425, "validation": 50}           # split name -> required count (PROBLEM.md section 2)
TEXT_FIELDS = ("invoice_no", "invoice_date", "seller", "client")
HERE = os.path.dirname(os.path.abspath(__file__))


def text_field(v):
    return None if v is None else (str(v).strip() or None)


def cents(v):
    """'$ 8 825,67' -> 882567 · drop $ and spaces, ',' -> '.', x100, round half-up · bad -> None."""
    if v is None:
        return None
    s = re.sub(r"[\s$]", "", str(v)).replace(",", ".")
    try:
        d = Decimal(s)
    except InvalidOperation:
        return None
    if not d.is_finite():
        return None
    return int((d * 100).quantize(Decimal(1), rounding="ROUND_HALF_UP"))


def gt_parts(gt_text):
    """ground_truth -> (header, summary). Three shapes exist in the data: {header, summary, items},
    a flat dict with every key at the top, and a flat dict wrapped in {"None": {...}}."""
    g = json.loads(gt_text)["gt_parse"]
    if set(g) == {"None"}:
        g = g["None"]
    return g.get("header", g), g.get("summary", g)


def target(gt_text):
    """The JSON the model must answer (PROBLEM.md section 4): text as printed, null when missing."""
    h, s = gt_parts(gt_text)
    d = {k: text_field(h.get(k)) for k in TEXT_FIELDS}
    d.update(net=text_field(s.get("total_net_worth")), vat=text_field(s.get("total_vat")),
             gross=text_field(s.get("total_gross_worth")))
    return d


def truth(t):
    """target -> answer format (no conf_pct) used by acc_* in train.py and ai/eval."""
    a = {k: t[k] for k in TEXT_FIELDS}
    a.update(net_c=cents(t["net"]), vat_c=cents(t["vat"]), gross_c=cents(t["gross"]))
    return a


def parquet_files():
    from huggingface_hub import list_repo_files
    files = list_repo_files(REPO, repo_type="dataset")
    out = {}
    for split in SPLITS:
        hit = [f for f in files if f.endswith(".parquet") and os.path.basename(f).startswith(split + "-")]
        assert len(hit) == 1, f"expected 1 parquet for {split}, got {hit}"
        out[split] = hit[0]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=os.path.expanduser("~/hw/data"))
    ap.add_argument("--out", default=os.path.expanduser("~/hw/results/train"))
    a = ap.parse_args()

    import pyarrow.parquet as pq
    from huggingface_hub import hf_hub_download

    os.makedirs(a.out, exist_ok=True)
    split_json, rows_by_split = {}, {}
    for split, path in parquet_files().items():
        local = hf_hub_download(REPO, path, repo_type="dataset")
        rows = pq.read_table(local).to_pylist()
        assert len(rows) == SPLITS[split], f"{split}: {len(rows)} rows, expected {SPLITS[split]}"
        folder = os.path.join(a.data, split)
        os.makedirs(folder, exist_ok=True)
        entries, seen = [], set()
        with open(os.path.join(a.data, f"{split}.jsonl"), "w", encoding="utf-8") as f:
            for i, r in enumerate(rows):
                stem = os.path.splitext(os.path.basename(r["image"]["path"] or ""))[0]
                rid = stem if stem and stem not in seen else f"{split}_{i:03d}"
                seen.add(rid)
                data = r["image"]["bytes"]
                with open(os.path.join(folder, rid + ".jpg"), "wb") as img:
                    img.write(data)
                t = target(r["ground_truth"])
                f.write(json.dumps({"id": rid, "image": f"{split}/{rid}.jpg", "target": t}, ensure_ascii=False) + "\n")
                entries.append({"id": rid, "sha256": hashlib.sha256(data).hexdigest(),
                                "image": rid + ".jpg", "truth": truth(t)})
        split_json["val" if split == "validation" else split] = entries
        rows_by_split[split] = entries
        print(f"{split}: {len(entries)} images -> {folder}")

    with open(os.path.join(a.out, "split.json"), "w") as f:
        json.dump(split_json, f, indent=1)
    shutil.copyfile(os.path.join(HERE, "prompt.md"), os.path.join(a.out, "prompt.md"))
    with open(os.path.join(a.out, "DATA-CARD.md"), "w", encoding="utf-8") as f:
        f.write(data_card(rows_by_split))
    print(f"wrote {a.out}/split.json · DATA-CARD.md · prompt.md")


def data_card(by_split):
    """Counts per split and per answer field, plus the amount and rule distributions."""
    lines = ["# DATA-CARD · InvoiceFlow (katanaml-org/invoices-donut-data-v1, MIT)", "",
             "split `test` ไม่ถูกดาวน์โหลดหรือใช้ · ภาพ JPG 2481×3508 · id = ชื่อไฟล์ภาพในชุดข้อมูล", "",
             "## จำนวนรายการ", "", "| split | จำนวน |", "|---|---|"]
    lines += [f"| {s} | {len(e)} |" for s, e in by_split.items()]
    lines += [f"| รวม | {sum(len(e) for e in by_split.values())} |", "",
              "## จำนวนใบที่แต่ละช่องมีค่า (ไม่เป็น null)", "",
              "| ช่อง | " + " | ".join(by_split) + " |", "|---|" + "---|" * len(by_split)]
    fields = TEXT_FIELDS + ("net_c", "vat_c", "gross_c")
    for k in fields:
        lines.append(f"| `{k}` | " + " | ".join(str(sum(e["truth"][k] is not None for e in es))
                                              for es in by_split.values()) + " |")
    buckets = [(0, 10000, "< $100"), (10000, 100000, "$100 – < $1,000"),
               (100000, 1000000, "$1,000 – < $10,000"), (1000000, None, "≥ $10,000 (R2 WARN)")]
    lines += ["", "## การกระจายของ `gross_c` (ยอดรวม)", "",
              "| ช่วง | " + " | ".join(by_split) + " |", "|---|" + "---|" * len(by_split)]
    for lo, hi, name in buckets:
        cnt = [sum(1 for e in es if e["truth"]["gross_c"] is not None and e["truth"]["gross_c"] >= lo
                   and (hi is None or e["truth"]["gross_c"] < hi)) for es in by_split.values()]
        lines.append(f"| {name} | " + " | ".join(map(str, cnt)) + " |")
    lines.append("| null (R4 INVALID) | " + " | ".join(
        str(sum(e["truth"]["gross_c"] is None for e in es)) for es in by_split.values()) + " |")

    def d_bad(t):
        v = (t["net_c"], t["vat_c"], t["gross_c"])
        return None not in v and abs(v[0] + v[1] - v[2]) > 1
    lines += ["", "## กติกา R1 และ R3 บนเฉลย", "",
              "| เรื่อง | " + " | ".join(by_split) + " |", "|---|" + "---|" * len(by_split),
              "| R1 net + vat − gross เกิน 1 เซนต์ | " + " | ".join(
                  str(sum(d_bad(e["truth"]) for e in es)) for es in by_split.values()) + " |"]
    for m in (1, 2, 3, 4):
        lines.append(f"| R3 ช่องหัวใบเป็น null {m} ช่อง | " + " | ".join(
            str(sum(sum(e["truth"][k] is None for k in TEXT_FIELDS) == m for e in es))
            for es in by_split.values()) + " |")
    years = {s: Counter((e["truth"]["invoice_date"] or "null")[-4:] for e in es) for s, es in by_split.items()}
    lines += ["", "## ปีใน `invoice_date`", "", "| ปี | " + " | ".join(by_split) + " |",
              "|---|" + "---|" * len(by_split)]
    for y in sorted(set().union(*years.values())):
        lines.append(f"| {y} | " + " | ".join(str(years[s][y]) for s in by_split) + " |")
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    main()
