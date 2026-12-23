#!/usr/bin/env python3
"""InvoiceFlow track-B async serving load generator and raw-data summarizer."""
from __future__ import annotations

import argparse
import asyncio
import base64
import csv
import datetime as dt
import hashlib
import json
import math
import os
import signal
import subprocess
import sys
import time
import urllib.parse
from pathlib import Path
from typing import Any, Iterable

LEVELS = (1, 2, 4, 8, 16, 32, 64, 128, 256, 512)
DEFAULT_URL = "http://127.0.0.1:8080/v1/chat/completions"
TIMEOUT = 60.0
FAILOVER_SECONDS = 90.0
FAILOVER_STOP_AFTER = 30.0


def utc_now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def iso(value: dt.datetime) -> str:
    return value.astimezone(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_time(value: str | None) -> float | None:
    if not value:
        return None
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()


def percentile(values: Iterable[float], q: float) -> float | None:
    """Nearest rank percentile used by hw_checker (q in (0, 1])."""
    xs = sorted(values)
    if not xs:
        return None
    if not 0 < q <= 1:
        raise ValueError("q must be in (0, 1]")
    return xs[math.ceil(q * len(xs)) - 1]


def in_window(row: dict[str, Any], start: float, end: float) -> bool:
    t = parse_time(row.get("t_start"))
    return t is not None and start <= t < end


def capacity(levels: Iterable[dict[str, Any]]) -> int:
    return max((int(level["n"]) for level in levels if level.get("pass")), default=0)


def failover_counts(rows: Iterable[dict[str, Any]], t0: float,
                    stop: float | None = None) -> tuple[list[int], list[int]]:
    stop_at = stop if stop is not None else t0 + 30
    errors, broken = [], []
    for lo, hi in ((0, 30), (30, 40), (40, 90)):
        part = []
        for r in rows:
            t = parse_time(r.get("t_start"))
            end = parse_time(r.get("t_end"))
            # A request in flight when GPU 1 stops belongs to the recovery window.
            if t is None:
                continue
            effective = max(stop_at, t0 + 30) if t < stop_at and (end is None or end >= stop_at) else t
            if t0 + lo <= effective < t0 + hi:
                part.append(r)
        errors.append(sum(bool(r.get("error")) for r in part))
        broken.append(sum(bool(r.get("stream_broken")) for r in part))
    return errors, broken


def ordered_ids(manifest: Path, nonce: str) -> list[str]:
    with manifest.open(newline="", encoding="utf-8") as f:
        ids = [row["id"] for row in csv.DictReader(f)]
    return sorted(ids, key=lambda item: hashlib.sha256(f"{nonce}:{item}".encode()).hexdigest())


def read_items(manifest: Path, item_dir: Path, nonce: str) -> list[tuple[str, Path]]:
    resolved = []
    for item_id in ordered_ids(manifest, nonce):
        candidates = (item_dir / item_id, item_dir / f"{item_id}.jpg", item_dir / f"{item_id}.jpeg", item_dir / f"{item_id}.png")
        path = next((candidate for candidate in candidates if candidate.is_file()), None)
        if path is None:
            path = next(iter(sorted(item_dir.glob(f"{item_id}.*"))), None)
        if path is None:
            raise FileNotFoundError(f"no hidden-eval image found for id {item_id}")
        resolved.append((item_id, path))
    return resolved


def content_type(path: Path) -> str:
    return "image/png" if path.suffix.lower() == ".png" else "image/jpeg"


async def _read_chunked(reader: asyncio.StreamReader):
    """Yield HTTP chunked-body fragments without buffering the full SSE stream."""
    while True:
        size_line = await reader.readline()
        size = int(size_line.split(b";", 1)[0].strip(), 16)
        if not size:
            while await reader.readline() not in (b"\r\n", b"\n", b""):
                pass
            return
        yield await reader.readexactly(size)
        await reader.readexactly(2)


async def _http_stream(url: str, body: bytes, headers: dict[str, str], timeout: float,
                       progress: dict[str, Any]) -> dict[str, Any]:
    """Async HTTP/1.1 SSE client; deadline covers the whole request to final byte."""
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "http" or not parsed.hostname:
        raise ValueError("loadgen URL must be an http:// endpoint")
    port = parsed.port or 80
    reader, writer = await asyncio.open_connection(parsed.hostname, port)
    start = time.monotonic()
    try:
        path = urllib.parse.urlunsplit(("", "", parsed.path or "/", parsed.query, ""))
        host = parsed.hostname if port == 80 else f"{parsed.hostname}:{port}"
        wire_headers = {**headers, "Host": host, "Content-Length": str(len(body)), "Connection": "close"}
        writer.write((f"POST {path} HTTP/1.1\r\n" + "".join(f"{k}: {v}\r\n" for k, v in wire_headers.items()) + "\r\n").encode("ascii") + body)
        await writer.drain()
        status_line = await reader.readline()
        status = int(status_line.split()[1])
        progress["status"] = status
        response_headers: dict[str, str] = {}
        while (line := await reader.readline()) not in (b"\r\n", b"\n", b""):
            key, _, value = line.decode("latin1").partition(":")
            response_headers[key.strip().lower()] = value.strip()
        progress["headers"] = response_headers
        progress["headers_received"] = True
        if status != 200:
            return {"status": status, "headers": response_headers, "first": None,
                    "end": time.monotonic(), "tokens": None, "done": False}

        first = None
        done = False
        tokens = None
        pending = ""
        fragments = _read_chunked(reader) if "chunked" in response_headers.get("transfer-encoding", "").lower() else _read_length_or_eof(reader, response_headers)
        async for block in fragments:
            pending += block.decode("utf-8", errors="replace")
            lines = pending.split("\n")
            pending = lines.pop()
            for line in lines:
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    done = True
                    continue
                try:
                    event = json.loads(data)
                except json.JSONDecodeError:
                    continue
                usage = event.get("usage") or {}
                if usage.get("completion_tokens") is not None:
                    tokens = int(usage["completion_tokens"])
                choices = event.get("choices") or []
                if choices and (choices[0].get("delta") or {}).get("content"):
                    if first is None:
                        first = time.monotonic()
                        progress["first"] = first
        return {"status": status, "headers": response_headers, "first": first,
                "end": time.monotonic(), "tokens": tokens, "done": done}
    finally:
        writer.close()
        try:
            await writer.wait_closed()
        except OSError:
            pass


async def _read_length_or_eof(reader: asyncio.StreamReader, headers: dict[str, str]):
    length = headers.get("content-length")
    if length is not None:
        remaining = int(length)
        while remaining:
            block = await reader.read(min(4096, remaining))
            if not block:
                raise asyncio.IncompleteReadError(b"", remaining)
            remaining -= len(block)
            yield block
    else:
        while block := await reader.read(4096):
            yield block


def image_data(path: Path, size: int) -> str:
    """Resize to the evaluation long-side limit and encode as JPEG."""
    from PIL import Image
    import io
    with Image.open(path) as image:
        image = image.convert("RGB")
        image.thumbnail((size, size))
        buf = io.BytesIO()
        image.save(buf, "JPEG", quality=95)
    return base64.b64encode(buf.getvalue()).decode("ascii")


def split_prompt(text: str) -> tuple[str, str]:
    import re
    parts = re.split(r"^##\s*user\s*$", text, maxsplit=1, flags=re.M | re.I)
    system = re.sub(r"^##\s*system\s*$", "", parts[0], flags=re.M | re.I).strip()
    user = parts[1].strip() if len(parts) > 1 else "Read this invoice. Answer with the JSON object only."
    return system, user


def request_body(item_id: str, image: str, prompt: tuple[str, str], model: str,
                 max_tokens: int) -> bytes:
    payload = {"model": model, "temperature": 0, "max_tokens": max_tokens,
               "stream": True, "stream_options": {"include_usage": True},
               "messages": [{"role": "system", "content": prompt[0]},
                            {"role": "user", "content": [
                                {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{image}"}},
                                {"type": "text", "text": prompt[1]}]}]}
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()


async def request_one(url: str, item_id: str, body: bytes,
                      max_tokens: int, timeout: float) -> dict[str, Any]:
    # Image encoding and JSON serialization are done before a level starts.
    start_dt = utc_now()
    start_mono = time.monotonic()
    headers = {"Content-Type": "application/json", "Accept": "text/event-stream"}
    api_key = os.environ.get("AI_API_KEY")
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    result: dict[str, Any] = {"headers": {}, "first": None, "end": None, "tokens": None, "done": False}
    progress: dict[str, Any] = {}
    try:
        remaining = timeout - (time.monotonic() - start_mono)
        if remaining <= 0:
            raise asyncio.TimeoutError
        result = await asyncio.wait_for(_http_stream(
            url, body, headers, remaining, progress), remaining)
        status = result["status"]
        err = None
        if status != 200:
            err = f"http_{status}"
        elif not result["done"]:
            err = "stream_broken"
        elif result["tokens"] is None or result["tokens"] < 2:
            err = "completion_tokens_lt_2"
    except (asyncio.TimeoutError, TimeoutError):
        result["end"] = time.monotonic()
        result.update(progress)
        status, err = 0, "timeout"
    except Exception as exc:
        result["end"] = time.monotonic()
        result.update(progress)
        status = result.get("status") or 0
        stream_started = status == 200 and bool(progress.get("headers_received"))
        err = "stream_broken" if stream_started else f"connection_error:{type(exc).__name__}"

    headers_lower = {k.lower(): v for k, v in result.get("headers", {}).items()}
    first_mono = result.get("first")
    end_mono = result.get("end")
    first_dt = start_dt + dt.timedelta(seconds=(first_mono - start_mono)) if first_mono else None
    end_dt = start_dt + dt.timedelta(seconds=(end_mono - start_mono)) if end_mono else None
    stream_started = (status == 200 or err == "timeout" and progress.get("status") == 200) and bool(result.get("headers") or progress.get("headers_received"))
    return {"tag": os.environ.get("STUDENT_TAG", "hw-20b-xusxr9"),
            "request_id": headers_lower.get("x-request-id"), "x_upstream": headers_lower.get("x-upstream"),
            "status": status, "error": err, "config": "", "n": 0, "run": 1, "user": 0,
            "item_id": item_id, "level_start": "", "t_start": iso(start_dt),
            "t_first": iso(first_dt) if first_dt else None, "t_end": iso(end_dt) if end_dt else None,
            "completion_tokens": result.get("tokens"),
            "stream_broken": bool(stream_started and not result.get("done"))}


async def run_level(args: argparse.Namespace, level: int, run: int, seconds: float) -> list[dict[str, Any]]:
    pairs = read_items(args.manifest, args.items_dir, args.nonce)
    if not pairs:
        raise ValueError("manifest has no items")
    # Avoid synchronous image decode/resize/base64 work on the asyncio event loop.
    prepared = [(item_id, image_data(path, args.image_size)) for item_id, path in pairs]
    prepared = [(item_id, request_body(item_id, image, args.prompt, args.model, args.max_tokens))
                for item_id, image in prepared]
    start_dt = utc_now()
    start_mono = time.monotonic()
    duration = args.warmup + seconds
    rows: list[dict[str, Any]] = []

    async def user_loop(user: int) -> None:
        index = user
        while time.monotonic() - start_mono < duration:
            item_id, body = prepared[index % len(prepared)]
            row = await request_one(args.url, item_id, body, args.max_tokens, args.timeout)
            row.update(config=args.config, n=level, run=run, user=user, level_start=iso(start_dt),
                       warmup_seconds=args.warmup, measurement_seconds=seconds)
            rows.append(row)
            append_row(args.raw, row)
            index += 1

    await asyncio.gather(*(user_loop(u) for u in range(level)))
    return rows


def append_row(path: Path, row: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")


def run_load(args: argparse.Namespace) -> None:
    if (args.seconds != 60 or args.warmup != 10) and args.raw.resolve() == Path("results/serving/loadgen_raw.jsonl").resolve():
        raise SystemExit("rehearsal durations require a separate --raw path")
    failures = 0
    levels = args.levels or list(LEVELS)
    for n in levels:
        previous = load_raw(args.raw)
        run = max((int(r.get("run", 0)) for r in previous
                   if r.get("config") == args.config and int(r.get("n", -1)) == n), default=0) + 1
        rows = asyncio.run(run_level(args, n, run, args.seconds))
        measured = summarize_level(rows, args.seconds, args.warmup, args.slo_ttft, args.slo_speed)
        passed = measured["pass"]
        print(json.dumps({"config": args.config, **measured}, ensure_ascii=False))
        failures = 0 if passed else failures + 1
        if failures >= 2:
            break


def level_metrics(rows: list[dict[str, Any]], seconds: float, warmup: float,
                  slo_ttft: float, slo_speed: float) -> dict[str, Any]:
    if not rows:
        return {"requests": 0, "error_rate_pct": 100.0, "throughput_rps": 0.0, "pass": False}
    origin = parse_time(rows[0]["level_start"])
    assert origin is not None
    counted = [r for r in rows if in_window(r, origin + warmup, origin + warmup + seconds)]
    good = [r for r in counted if not r.get("error") and r.get("t_first") and r.get("t_end")]
    errs = sum(bool(r.get("error")) for r in counted)
    ttf = [(parse_time(r["t_first"]) - parse_time(r["t_start"])) * 1000 for r in good]
    speeds = [(int(r["completion_tokens"]) - 1) / max(parse_time(r["t_end"]) - parse_time(r["t_first"]), .001) for r in good]
    rate = 100 * errs / len(counted) if counted else 100.0
    p95, p5 = percentile(ttf, .95), percentile(speeds, .05)
    return {"n": rows[0]["n"], "run": rows[0]["run"], "requests": len(counted),
            "errors": errs, "error_rate_pct": rate,
            "throughput_rps": len(good) / seconds, "tokens_per_s": sum(int(r["completion_tokens"]) for r in good) / seconds,
            "ttft_p95_ms": p95, "speed_p5_tps": p5,
            "pass": bool(counted and rate < 1 and p95 is not None and p95 <= slo_ttft and p5 is not None and p5 >= slo_speed)}


def summarize_level(rows: list[dict[str, Any]], seconds: float, warmup: float,
                    slo_ttft: float, slo_speed: float) -> dict[str, Any]:
    return level_metrics(rows, seconds, warmup, slo_ttft, slo_speed)


def load_raw(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    with path.open(encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def summarize(raw: Path, output: Path, slo_ttft: float, slo_speed: float) -> dict[str, Any]:
    rows = load_raw(raw)
    summary: dict[str, Any] = {"slo": {"ttft_p95_ms": slo_ttft, "speed_p5_tps": slo_speed}}
    for config in ("c1", "c2", "c3"):
        levels = []
        for n in LEVELS:
            attempts = sorted({r.get("run", 1) for r in rows if r.get("config") == config and r.get("n") == n})
            if not attempts:
                continue
            run = attempts[0]
            group = [r for r in rows if r.get("config") == config and r.get("n") == n and r.get("run", 1) == run]
            origin = parse_time(group[0]["level_start"])
            if origin is None:
                continue
            # Official duration is 60s, and raw rows include the warm-up.
            warmup, duration = 10.0, 60.0
            metrics = level_metrics(group, duration, warmup, slo_ttft, slo_speed)
            levels.append({"n": n, "run": run, **metrics})
        summary[config] = {"capacity": capacity(levels), "levels": levels}
    frows_all = [r for r in rows if r.get("config") == "failover"]
    first_failover_run = min((r.get("run", 1) for r in frows_all), default=None)
    frows = [r for r in frows_all if r.get("run", 1) == first_failover_run]
    if frows:
        base = parse_time(frows[0].get("level_start"))
        if base is None:
            base = min(parse_time(r["t_start"]) for r in frows if parse_time(r.get("t_start")) is not None)
        timeline_path = raw.parent / "failover_timeline.json"
        stop = None
        if timeline_path.is_file():
            timeline = json.loads(timeline_path.read_text(encoding="utf-8"))
            if timeline.get("t0_utc") == frows[0].get("level_start"):
                stop = parse_time(timeline.get("stop_utc"))
        errors, broken = failover_counts(frows, base, stop)
        summary["failover"] = {"n_users": frows[0].get("n"), "errors_0_30": errors[0], "errors_30_40": errors[1], "errors_40_90": errors[2],
                               "stream_broken_0_30": broken[0], "stream_broken_30_40": broken[1], "stream_broken_40_90": broken[2], "pass": errors[2] == 0}
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return summary


def run_failover(args: argparse.Namespace) -> None:
    """Run closed-loop failover traffic and stop GPU-1 at t=30s via supplied command."""
    prior = load_raw(args.raw)
    c3_levels = []
    for level_n in LEVELS:
        runs = sorted({int(r.get("run", 1)) for r in prior
                       if r.get("config") == "c3" and int(r.get("n", -1)) == level_n})
        if not runs:
            continue
        first = runs[0]
        group = [r for r in prior if r.get("config") == "c3" and int(r.get("n", -1)) == level_n
                 and int(r.get("run", 1)) == first]
        if not group:
            continue
        origin = parse_time(group[0].get("level_start"))
        if origin is None:
            continue
        c3_levels.append({"n": level_n, **level_metrics(group, 60, 10, args.slo_ttft, args.slo_speed)})
    n = max(1, capacity(c3_levels) // 2)
    if args.n_users is not None and args.n_users != n:
        raise SystemExit(f"--n-users {args.n_users} does not match derived N_f={n}")
    run = max((int(r.get("run", 0)) for r in prior
               if r.get("config") == "failover" and int(r.get("n", -1)) == n), default=0) + 1
    pairs = read_items(args.manifest, args.items_dir, args.nonce)
    if not pairs:
        raise ValueError("manifest has no items")
    prepared = [(item_id, image_data(path, args.image_size)) for item_id, path in pairs]
    prepared = [(item_id, request_body(item_id, image, args.prompt, args.model, args.max_tokens))
                for item_id, image in prepared]
    t0 = utc_now()
    base = time.monotonic()
    rows: list[dict[str, Any]] = []
    stop_cmd = args.stop_command
    if not stop_cmd:
        raise ValueError("failover requires --stop-command for GPU-1 process group")
    proc: subprocess.Popen[Any] | None = None
    timeline: dict[str, Any] = {"tag": os.environ.get("STUDENT_TAG", "hw-20b-xusxr9"), "t0_utc": iso(t0),
                                "stop_utc": None, "restart_utc": None, "stopped_upstreams": args.stopped_upstream.split(","), "n_users": n}

    async def traffic() -> None:
        async def one_user(user: int) -> None:
            j = user
            while time.monotonic() - base < FAILOVER_SECONDS:
                item_id, body = prepared[j % len(prepared)]
                row = await request_one(args.url, item_id, body, args.max_tokens, args.timeout)
                row.update(config="failover", n=n, run=run, user=user, level_start=iso(t0))
                rows.append(row)
                append_row(args.raw, row)
                j += 1
        await asyncio.gather(*(one_user(u) for u in range(n)))

    async def stop_at_30() -> None:
        nonlocal proc
        await asyncio.sleep(max(0, FAILOVER_STOP_AFTER - (time.monotonic() - base)))
        timeline["stop_utc"] = iso(utc_now())
        args.timeline.parent.mkdir(parents=True, exist_ok=True)
        args.timeline.write_text(json.dumps(timeline, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        completed = await asyncio.create_subprocess_shell(stop_cmd)
        await completed.wait()

    async def drive() -> None:
        await asyncio.gather(traffic(), stop_at_30())

    asyncio.run(drive())
    timeline["restart_utc"] = None  # GPU-1 intentionally remains stopped through t=90.
    args.timeline.parent.mkdir(parents=True, exist_ok=True)
    args.timeline.write_text(json.dumps(timeline, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="command", required=True)
    load = sub.add_parser("load", help="run c1/c2/c3 closed-loop capacity levels")
    fail = sub.add_parser("failover", help="run 90-second failover trial")
    summ = sub.add_parser("summarize", help="derive summary.json from raw JSONL only")
    sub.add_parser("self-test", help="check percentile, window, capacity and failover rules")
    for cmd in (load, fail):
        cmd.add_argument("--url", default=DEFAULT_URL)
        cmd.add_argument("--manifest", type=Path, required=True)
        cmd.add_argument("--items-dir", type=Path, required=True)
        cmd.add_argument("--nonce", required=True)
        cmd.add_argument("--prompt-file", type=Path, required=True)
        cmd.add_argument("--model", default="invoiceflow")
        cmd.add_argument("--max-tokens", type=int, default=256)
        cmd.add_argument("--image-size", type=int)
        cmd.add_argument("--train-config", type=Path, default=Path.home() / "hw/results/train/train-config.json")
        cmd.add_argument("--timeout", type=float, default=TIMEOUT)
        cmd.add_argument("--raw", type=Path, default=Path("results/serving/loadgen_raw.jsonl"))
        cmd.set_defaults(prompt="")
    load.add_argument("--config", choices=("c1", "c2", "c3"), required=True)
    load.add_argument("--levels", type=int, nargs="*")
    load.add_argument("--seconds", type=float, default=60, help="measurement duration per level; use shorter value for rehearsal")
    load.add_argument("--warmup", type=float, default=10)
    load.add_argument("--slo-ttft", type=float, default=3000)
    load.add_argument("--slo-speed", type=float, default=15)
    fail.add_argument("--slo-ttft", type=float, default=3000)
    fail.add_argument("--slo-speed", type=float, default=15)
    fail.add_argument("--n-users", type=int, help="optional check; default is floor(c3 capacity / 2), minimum 1")
    fail.add_argument("--stop-command", required=True, help="shell command that stops every GPU-1 serving process")
    fail.add_argument("--stopped-upstream", default="127.0.0.1:8002")
    fail.add_argument("--timeline", type=Path, default=Path("results/serving/failover_timeline.json"))
    summ.add_argument("--raw", type=Path, default=Path("results/serving/loadgen_raw.jsonl"))
    summ.add_argument("--output", type=Path, default=Path("results/serving/summary.json"))
    summ.add_argument("--slo-ttft", type=float, default=3000)
    summ.add_argument("--slo-speed", type=float, default=15)
    return p


def main(argv: list[str] | None = None) -> int:
    args = parser().parse_args(argv)
    if args.command in ("load", "failover"):
        if not os.environ.get("AI_API_KEY"):
            raise SystemExit("AI_API_KEY must be provided through the environment")
        args.prompt = split_prompt(args.prompt_file.read_text(encoding="utf-8"))
        if args.image_size is None:
            if not args.train_config.is_file():
                raise SystemExit(f"train config not found: {args.train_config} (pass --image-size for rehearsal)")
            args.image_size = int(json.loads(args.train_config.read_text(encoding="utf-8"))["image_size"])
    if args.command == "load":
        run_load(args)
    elif args.command == "failover":
        run_failover(args)
    elif args.command == "summarize":
        result = summarize(args.raw, args.output, args.slo_ttft, args.slo_speed)
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        assert percentile(list(range(1, 21)), .95) == 19
        assert percentile(list(range(1, 21)), .05) == 1
        edge = {"t_start": "2026-12-23T00:00:10.000Z"}
        edge_epoch = parse_time(edge["t_start"])
        assert in_window(edge, edge_epoch, edge_epoch + 60)
        assert not in_window(edge, edge_epoch - 60, edge_epoch)
        assert capacity([{"n": 4, "pass": True}, {"n": 8, "pass": False}, {"n": 2, "pass": True}]) == 4
        assert capacity([{"n": 8, "pass": False}]) == 0
        origin = parse_time("2026-12-23T00:00:00.000Z")
        samples = [
            {"t_start": "2026-12-23T00:00:29.999Z", "t_end": "2026-12-23T00:00:30.100Z", "error": True},
            {"t_start": "2026-12-23T00:00:30.000Z", "t_end": "2026-12-23T00:00:30.500Z", "error": True, "stream_broken": True},
            {"t_start": "2026-12-23T00:00:40.000Z", "error": False},
            {"t_start": "2026-12-23T00:01:30.000Z", "error": True},
        ]
        assert failover_counts(samples, origin) == ([0, 2, 0], [0, 1, 0])
        print("percentile, counting windows, capacity, and failover checks passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
