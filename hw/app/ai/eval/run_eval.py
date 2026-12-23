"""InvoiceFlow · quality evaluation (track B, block B10).

Sends every item ONCE through NGINX (http://127.0.0.1:8080) in ORDER, 4 requests in flight,
and appends one JSON line per item as soon as its answer arrives.

  python run_eval.py --set hidden --model baseline   # -> results/quality/baseline_predictions.jsonl
  python run_eval.py --set hidden --model trained    # -> results/quality/predictions.jsonl
  python run_eval.py --set val    --model baseline   # -> results/train/val_predictions.jsonl
  python run_eval.py --set val    --model trained    #    (same file, both models)
  python run_eval.py --score results/train/val_predictions.jsonl   # acc_* per model
  python run_eval.py --check                         # K2 K6 K7 K8 K9 from result files
  python run_eval.py --selftest                      # formula tests incl. hand example

Re-running skips (id, model) pairs already in the output file: an item is never sent twice.
Env: NONCE (required for runs), AI_API_KEY (never printed), STUDENT_TAG (default hw-20b-xusxr9).
"""
import argparse
import base64
import csv
import hashlib
import io
import json
import math
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

TAG = os.environ.get("STUDENT_TAG", "hw-20b-xusxr9")
HOME = os.path.expanduser("~/hw")
TEXT_FIELDS = ("invoice_no", "invoice_date", "seller", "client")
GROUP_PORTS = {"8001": 0, "8002": 1}  # track B upstreams: GPU 0 / GPU 1


# ------------------------------------------------------------------ answer from raw
def text_field(v):
    return None if v is None else (str(v).strip() or None)


def cents(v):
    """'$ 8 825,67' -> 882567 · drop $ and all spaces, ',' -> '.', x100, round · bad -> None."""
    if v is None:
        return None
    s = re.sub(r"[\s$]", "", str(v)).replace(",", ".")
    try:
        d = Decimal(s)
    except InvalidOperation:
        return None
    if not d.is_finite():
        return None
    return int((d * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def parse_json(text):
    """Model text -> dict or None (a ```json fence around the object is allowed)."""
    s = (text or "").strip()
    m = re.match(r"^```(?:json)?\s*(.*?)\s*```$", s, re.S)
    if m:
        s = m.group(1)
    try:
        d = json.loads(s)
    except ValueError:
        return None
    return d if isinstance(d, dict) else None


GROSS_RE = re.compile(r'"gross"\s*:\s*')


def gross_span(text):
    """(start, end) of the value of the last "gross" key in text (inside the quotes), or None."""
    m = None
    for m in GROSS_RE.finditer(text):
        pass
    if m is None:
        return None
    i = m.end()
    if text[i:i + 1] == '"':
        j = i + 1
        while j < len(text) and text[j] != '"':
            j += 2 if text[j] == "\\" else 1
        return (i + 1, min(j, len(text)))
    v = re.match(r"[^,}\s]+", text[i:])
    return (i, i + len(v.group(0))) if v else None


def gross_logprobs(content):
    """vLLM logprobs.content[] -> only the tokens that make up the gross value (top-1)."""
    text, pos = "", []
    for t in content or []:
        pos.append((len(text), len(text) + len(t["token"])))
        text += t["token"]
    span = gross_span(text)
    if span is None:
        return []
    s, e = span
    if s == e:  # empty string value: take the token holding the quotes
        s, e = s - 1, s + 1
    return [{"token": t["token"], "logprob": t["logprob"]}
            for t, (a, b) in zip(content, pos) if a < e and b > s]


def conf_pct(logprobs):
    """floor(exp(sum logprob) x 100), 0-100 · no gross tokens -> 0."""
    if not logprobs:
        return 0
    p = math.exp(sum(t["logprob"] for t in logprobs))
    return max(0, min(100, math.floor(p * 100 + 1e-9)))


def to_answer(text, logprobs):
    """raw.text + raw.logprobs -> answer (schema of PROBLEM.md section 4) or None."""
    d = parse_json(text)
    if d is None:
        return None
    a = {k: text_field(d.get(k)) for k in TEXT_FIELDS}
    a.update(net_c=cents(d.get("net")), vat_c=cents(d.get("vat")), gross_c=cents(d.get("gross")))
    a["conf_pct"] = conf_pct(logprobs)
    return a


def truth_from_gt(gt):
    """Dataset ground_truth (str or dict) -> truth in the answer format (no conf_pct)."""
    g = json.loads(gt) if isinstance(gt, str) else gt
    g = g.get("gt_parse", g)
    h, s = g.get("header", {}), g.get("summary", {})
    t = {k: text_field(h.get(k)) for k in TEXT_FIELDS}
    t.update(net_c=cents(s.get("total_net_worth")), vat_c=cents(s.get("total_vat")),
             gross_c=cents(s.get("total_gross_worth")))
    return t


# ------------------------------------------------------------------ metrics (PROBLEM.md section 6)
def pct1(n, m):
    """n / m x 100 rounded half-up to 1 decimal (exact, no float error)."""
    if not m:
        return 0.0
    return float((Decimal(n * 100) / Decimal(m)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def metrics(pairs):
    """pairs = [(answer or None, truth)] -> acc_invoice_no, acc_invoice_date, acc_gross, acc_all."""
    keys = ("invoice_no", "invoice_date", "gross_c")
    hit = {k: 0 for k in keys}
    all_ok = 0
    for a, t in pairs:
        ok = {k: a is not None and a.get(k) == t.get(k) for k in keys}
        for k in keys:
            hit[k] += ok[k]
        all_ok += all(ok.values())
    m = len(pairs)
    return {"n": m, "acc_invoice_no": pct1(hit["invoice_no"], m),
            "acc_invoice_date": pct1(hit["invoice_date"], m),
            "acc_gross": pct1(hit["gross_c"], m), "acc_all": pct1(all_ok, m)}


def score_file(path):
    rows = read_jsonl(path)
    out = {}
    for model in sorted({r["model"] for r in rows}):
        out[model] = metrics([(r["answer"], r["truth"]) for r in rows if r["model"] == model])
    return out


# ------------------------------------------------------------------ items and ORDER
def order(ids, nonce):
    return sorted(ids, key=lambda i: hashlib.sha256(f"{nonce}:{i}".encode()).hexdigest())


def find_image(folder, i):
    for ext in ("", ".jpg", ".jpeg", ".png", ".JPG", ".JPEG", ".PNG"):
        p = os.path.join(folder, i + ext)
        if os.path.isfile(p):
            return p
    raise FileNotFoundError(f"no image for id {i} in {folder}")


def hidden_items(folder):
    with open(os.path.join(folder, "manifest.csv"), newline="") as f:
        ids = [r["id"] for r in csv.DictReader(f)]
    return {i: {"image": find_image(folder, i)} for i in ids}


def val_items(split_path, image_dir):
    """split.json 'validation' (or 'val') list: entries are ids or dicts with id + image + truth/ground_truth."""
    with open(split_path) as f:
        sp = json.load(f)
    items = {}
    for e in sp.get("validation", sp.get("val", [])):
        e = {"id": e} if isinstance(e, str) else e
        i = str(e["id"])
        truth = e.get("truth") or truth_from_gt(e["ground_truth"])
        image = e.get("image") or find_image(image_dir, i)
        if not os.path.isabs(image):
            image = os.path.join(image_dir, image) if os.path.isfile(os.path.join(image_dir, image)) \
                else os.path.join(os.path.dirname(split_path), image)
        items[i] = {"image": image, "truth": truth}
    return items


# ------------------------------------------------------------------ request
def load_prompt(path):
    """prompt.md: text under '## user' is the user instruction, the rest is the system prompt."""
    with open(path, encoding="utf-8") as f:
        txt = f.read()
    parts = re.split(r"^##\s*user\s*$", txt, maxsplit=1, flags=re.M | re.I)
    system = re.sub(r"^##\s*system\s*$", "", parts[0], flags=re.M | re.I).strip()
    user = parts[1].strip() if len(parts) > 1 else "Read this invoice. Answer with the JSON object only."
    return system, user


def image_b64(path, size):
    from PIL import Image
    im = Image.open(path).convert("RGB")
    im.thumbnail((size, size))  # long side = size (never upscales)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=95)
    return base64.b64encode(buf.getvalue()).decode()


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def call(args, prompt, item_id, image):
    body = {"model": args.served_model, "temperature": 0, "max_tokens": 256,
            "logprobs": True, "top_logprobs": 1,
            "messages": [{"role": "system", "content": prompt[0]},
                         {"role": "user", "content": [
                             {"type": "image_url", "image_url": {
                                 "url": "data:image/jpeg;base64," + image_b64(image, args.image_size)}},
                             {"type": "text", "text": prompt[1]}]}]}
    req = urllib.request.Request(args.url.rstrip("/") + "/v1/chat/completions",
                                 data=json.dumps(body).encode(), headers={
                                     "Content-Type": "application/json",
                                     "Authorization": "Bearer " + args.api_key,
                                     "X-Item-Name": urllib.parse.quote(os.path.basename(image)),
                                     "X-Attempt": "1"})
    row = {"tag": TAG, "id": item_id, "model": args.model, "request_id": None, "x_upstream": None,
           "t_send": now_iso(), "t_recv": None, "status": 0,
           "raw": {"text": None, "logprobs": [], "completion_tokens": None}, "answer": None, "error": None}
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            status, headers, data = r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        status, headers, data = e.code, e.headers, e.read()
    except Exception as e:  # connection refused / timeout
        row.update(t_recv=now_iso(), error=f"{type(e).__name__}: {e}")
        return row
    row.update(t_recv=now_iso(), status=status, request_id=headers.get("X-Request-Id"),
               x_upstream=headers.get("X-Upstream"))
    if status != 200:
        row["error"] = f"HTTP {status}"
        return row
    try:
        out = json.loads(data)
        ch = out["choices"][0]
        text = ch["message"]["content"]
        lp = gross_logprobs((ch.get("logprobs") or {}).get("content"))
        row["raw"] = {"text": text, "logprobs": lp,
                      "completion_tokens": (out.get("usage") or {}).get("completion_tokens")}
    except (ValueError, KeyError, IndexError, TypeError) as e:
        row["error"] = f"bad response: {type(e).__name__}"
        return row
    row["answer"] = to_answer(text, lp)
    if row["answer"] is None:
        row["error"] = "model text is not a JSON object"
    return row


def out_path(args):
    if args.set == "val":
        return os.path.join(args.results, "train", "val_predictions.jsonl")
    name = "baseline_predictions.jsonl" if args.model == "baseline" else "predictions.jsonl"
    return os.path.join(args.results, "quality", name)


def read_jsonl(path):
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def run(args):
    if not args.nonce or not args.api_key:
        sys.exit("set NONCE and AI_API_KEY (or --nonce / --key-file)")
    items = (hidden_items(args.hidden_dir) if args.set == "hidden"
             else val_items(args.split, args.val_images))
    path = out_path(args)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    done = {r["id"] for r in read_jsonl(path) if r["model"] == args.model}
    todo = [i for i in order(items, args.nonce) if i not in done]
    print(f"[{args.set}/{args.model}] {len(items)} items · {len(done)} already in {path} · "
          f"sending {len(todo)}", file=sys.stderr, flush=True)
    prompt = load_prompt(args.prompt)
    lock, n, n_err = threading.Lock(), [0], [0]

    def work(i):
        row = call(args, prompt, i, items[i]["image"])
        if args.set == "val":
            row["truth"] = items[i]["truth"]
        with lock, open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
            f.flush()
            n[0] += 1
            n_err[0] += row["error"] is not None
            print(f"[{args.set}/{args.model}] {len(done) + n[0]}/{len(items)} errors={n_err[0]} "
                  f"id={i} status={row['status']} upstream={row['x_upstream']}",
                  file=sys.stderr, flush=True)

    with ThreadPoolExecutor(max_workers=4) as ex:  # FIFO queue: sent in ORDER, 4 in flight
        list(ex.map(work, todo))
    if args.set == "val":
        print(json.dumps(score_file(path).get(args.model), ensure_ascii=False))


# ------------------------------------------------------------------ checks K2 K6 K7 K8 K9
def iso_epoch(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def check(args):
    """Prints PASS/FAIL lines; returns number of FAIL."""
    fails = []

    def res(k, ok, msg):
        print(f"{k} {'PASS' if ok else 'FAIL'} {msg}")
        if not ok:
            fails.append(k)

    q = os.path.join(args.results, "quality")
    files = {"baseline": os.path.join(q, "baseline_predictions.jsonl"),
             "trained": os.path.join(q, "predictions.jsonl")}
    val = os.path.join(args.results, "train", "val_predictions.jsonl")
    rows = {m: read_jsonl(p) for m, p in files.items()}
    vrows = read_jsonl(val)
    every = rows["baseline"] + rows["trained"] + vrows

    # K2: tag on every line
    bad = [r.get("id") for r in every if r.get("tag") != TAG]
    res("K2", every and not bad, f"tag={TAG} lines={len(every)} wrong={bad[:5]}")

    # K6: no hidden sha256 inside split.json, no 'test' split used
    man_path = os.path.join(args.hidden_dir, "manifest.csv")
    if os.path.exists(man_path) and os.path.exists(args.split):
        with open(man_path, newline="") as f:
            man = list(csv.DictReader(f))
        sp = json.load(open(args.split))
        shas = set(re.findall(r"[0-9a-f]{64}", json.dumps(sp).lower()))
        leak = [r["id"] for r in man if r["sha256"].lower() in shas]
        res("K6", not leak and not sp.get("test"),
            f"split sha256 found={len(shas)} leaked={leak} test_split={bool(sp.get('test'))}")
    else:
        man = []
        res("K6", False, f"missing {man_path} or {args.split}")

    # K7 / K8: every request_id 1:1 in nginx log, same upstream, |t_recv - msec| <= 2 s
    log = {}
    if os.path.exists(args.nginx_log):
        for line in open(args.nginx_log, encoding="utf-8", errors="replace"):
            p = line.rstrip("\n").split("|")
            if len(p) >= 9:
                log.setdefault(p[0], []).append(p)
    eval_rows = [r for r in every if r.get("request_id")]
    k7 = []
    groups = [0, 0]
    for r in eval_rows:
        hits = log.get(r["request_id"], [])
        if len(hits) != 1:
            k7.append(f"{r['request_id']}:seen{len(hits)}")
            continue
        p = hits[0]
        if p[2] != r["x_upstream"] or abs(iso_epoch(r["t_recv"]) - float(p[1])) > 2.0:
            k7.append(f"{r['request_id']}:upstream/time")
        last = p[2].split(",")[-1].strip().split(":")[-1]
        if last in GROUP_PORTS:
            groups[GROUP_PORTS[last]] += 1
    no_id = sum(1 for r in every if not r.get("request_id"))
    res("K7", eval_rows and not k7, f"requests={len(eval_rows)} problems={k7[:5]} rows_without_request_id={no_id}")
    addrs = {a.strip() for r in eval_rows for p in log.get(r["request_id"], []) for a in p[2].split(",")}
    bad_addr = [a for a in addrs if not re.fullmatch(r"127\.0\.0\.1:800[12]", a)]
    tot = sum(groups) or 1
    res("K8", not bad_addr and min(groups) * 100 >= 20 * tot,
        f"bad_upstreams={bad_addr} gpu0={groups[0]} gpu1={groups[1]}")

    # K9: complete vs manifest, schema, answer == recomputed from raw, logprobs present and varying
    ids = {r["id"] for r in man}
    probs = []
    for m, rs in list(rows.items()) + [("val", vrows)]:
        got = [r["id"] for r in rs if m == "val" or r["model"] == m]
        if m != "val" and (sorted(got) != sorted(ids) or len(set(got)) != len(got)):
            probs.append(f"{m}: ids {len(set(got))}/{len(ids)} dup={len(got) - len(set(got))}")
        for r in rs:
            miss = [k for k in ("tag", "id", "model", "request_id", "x_upstream", "t_send", "t_recv",
                                "status", "raw", "answer", "error") if k not in r]
            if m == "val" and "truth" not in r:
                miss.append("truth")
            if miss:
                probs.append(f"{m}/{r.get('id')}: missing {miss}")
                continue
            if r["error"] is None:
                if to_answer(r["raw"]["text"], r["raw"]["logprobs"]) != r["answer"]:
                    probs.append(f"{m}/{r['id']}: answer != raw")
                if not r["raw"]["logprobs"]:
                    probs.append(f"{m}/{r['id']}: no logprobs")
            elif r["answer"] is not None:
                probs.append(f"{m}/{r['id']}: error row with answer")
        confs = {r["answer"]["conf_pct"] for r in rs if r.get("answer")}
        if len(rs) > 1 and len(confs) <= 1:
            probs.append(f"{m}: conf_pct constant {confs}")
    res("K9", not probs, f"problems={len(probs)} {probs[:8]}")
    if vrows:
        print("val metrics", json.dumps(score_file(val)))
    return len(fails)


# ------------------------------------------------------------------ self test
def selftest():
    # hand example (PROBLEM.md section 6): 5 invoices, row = (invoice_no ok, date ok, gross ok)
    marks = [(1, 1, 1), (1, 1, 1), (0, 1, 1), (1, 0, 1), (1, 1, 0)]
    truth = {"invoice_no": "1", "invoice_date": "d", "gross_c": 100}
    pairs = [({"invoice_no": "1" if a else "x", "invoice_date": "d" if b else "x",
               "gross_c": 100 if c else 1}, truth) for a, b, c in marks]
    got = metrics(pairs)
    assert got == {"n": 5, "acc_invoice_no": 80.0, "acc_invoice_date": 80.0,
                   "acc_gross": 80.0, "acc_all": 40.0}, got
    assert metrics([(None, truth)])["acc_all"] == 0.0
    assert pct1(2, 3) == 66.7 and pct1(1, 8) == 12.5 and pct1(1, 3) == 33.3
    # amounts (PROBLEM.md section 2)
    assert cents("$ 192,81") == 19281 and cents("$ 8 825,67") == 882567
    assert cents("abc") is None and cents(None) is None and cents("$ 10,005") == 1001
    # gross tokens and conf_pct
    toks = ['{"invoice_no": "4', '0378170", ', '"invoice_date": null, "seller": " P ", "client": "", ',
            '"net": "$ 8 250,00", "vat": "$ 575,67", "gross": "', "$ 8", " 825", ",67", '"}']
    lps = [-0.5, -0.5, -0.5, -0.5, -0.01, -0.01, -0.01, -0.5]
    content = [{"token": t, "logprob": p, "top_logprobs": []} for t, p in zip(toks, lps)]
    g = gross_logprobs(content)
    assert [t["token"] for t in g] == ["$ 8", " 825", ",67"], g
    assert conf_pct(g) == 97  # floor(exp(-0.03) * 100) = floor(97.04)
    a = to_answer("".join(toks), g)
    assert a == {"invoice_no": "40378170", "invoice_date": None, "seller": "P", "client": None,
                 "net_c": 825000, "vat_c": 57567, "gross_c": 882567, "conf_pct": 97}, a
    assert conf_pct([]) == 0 and conf_pct([{"token": "x", "logprob": 0.0}]) == 100
    assert conf_pct([{"token": "x", "logprob": math.log(0.9)}]) == 90
    nul = [{"token": t, "logprob": -0.2} for t in ['{"gross": ', "null", "}"]]
    assert [t["token"] for t in gross_logprobs(nul)] == ["null"]
    assert to_answer("not json", []) is None
    assert to_answer('```json\n{"gross": "$ 1,00"}\n```', [])["gross_c"] == 100
    assert truth_from_gt('{"gt_parse": {"header": {"invoice_no": "40378170", "invoice_date": '
                         '"10/15/2012", "seller": "S", "client": "C"}, "summary": {"total_net_worth":'
                         ' "$ 8 250,00", "total_vat": "$ 575,67", "total_gross_worth": "$ 8 825,67"}}}') \
        == {"invoice_no": "40378170", "invoice_date": "10/15/2012", "seller": "S", "client": "C",
            "net_c": 825000, "vat_c": 57567, "gross_c": 882567}
    assert order(["b", "a", "c"], "n") == sorted(["b", "a", "c"],
                                                 key=lambda i: hashlib.sha256(f"n:{i}".encode()).hexdigest())
    print("selftest OK")


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--set", choices=["val", "hidden"])
    ap.add_argument("--model", choices=["baseline", "trained"])
    ap.add_argument("--url", default="http://127.0.0.1:8080")
    ap.add_argument("--served-model", default="invoiceflow")
    ap.add_argument("--nonce", default=os.environ.get("NONCE"))
    ap.add_argument("--key-file", help="file holding the API key (else env AI_API_KEY)")
    ap.add_argument("--results", default=os.path.join(HOME, "results"))
    ap.add_argument("--hidden-dir", default=os.path.join(HOME, "hidden_eval"))
    ap.add_argument("--split", default=os.path.join(HOME, "results", "train", "split.json"))
    ap.add_argument("--val-images", default=os.path.join(HOME, "data", "validation"))
    ap.add_argument("--prompt", default=os.path.join(HOME, "results", "train", "prompt.md"))
    ap.add_argument("--image-size", type=int, help="long side; default from train-config.json")
    ap.add_argument("--nginx-log", default=os.path.join(HOME, "results", "serving", "nginx_access.log"))
    ap.add_argument("--score", metavar="JSONL", help="print acc_* per model of a predictions file")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args()
    if args.selftest:
        return selftest()
    if args.score:
        return print(json.dumps(score_file(args.score), indent=1))
    if args.check:
        sys.exit(1 if check(args) else 0)
    if not (args.set and args.model):
        ap.error("--set and --model are required")
    args.api_key = (open(args.key_file).read().strip() if args.key_file
                    else os.environ.get("AI_API_KEY", ""))
    if args.image_size is None:
        with open(os.path.join(args.results, "train", "train-config.json")) as f:
            args.image_size = int(json.load(f)["image_size"])
    run(args)


if __name__ == "__main__":
    main()
