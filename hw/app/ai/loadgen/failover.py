#!/usr/bin/env python3
"""Run the track-B 90-second GPU-1 failover trial."""
from loadgen import main


if __name__ == "__main__":
    raise SystemExit(main(["failover", *__import__("sys").argv[1:]]))
