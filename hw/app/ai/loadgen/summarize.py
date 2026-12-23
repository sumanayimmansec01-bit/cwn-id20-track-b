#!/usr/bin/env python3
"""Recompute serving summary.json from loadgen_raw.jsonl."""
from loadgen import main


if __name__ == "__main__":
    raise SystemExit(main(["summarize", *__import__("sys").argv[1:]]))
