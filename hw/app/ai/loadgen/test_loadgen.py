import json
import tempfile
import threading
import argparse
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import loadgen
from loadgen import capacity, failover_counts, in_window, parse_time, percentile, parser


class MockSSEHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    request_count = 0
    broken = False

    def do_POST(self):
        type(self).request_count += 1
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("X-Request-Id", f"{type(self).request_count:032x}")
        self.send_header("X-Upstream", "127.0.0.1:8001")
        if type(self).broken:
            self.send_header("Content-Length", "100")
            self.end_headers()
            self.wfile.flush()
            self.close_connection = True
            return
        data = (
            'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'
            'data: {"choices":[],"usage":{"completion_tokens":2}}\n\n'
            'data: [DONE]\n\n'
        ).encode()
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        self.wfile.flush()

    def log_message(self, *_args):
        pass


class MockServer:
    def __enter__(self):
        MockSSEHandler.request_count = 0
        MockSSEHandler.broken = False
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), MockSSEHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_port}/v1/chat/completions"
        return self

    def __exit__(self, *_args):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()


class LoadgenRulesTest(unittest.TestCase):
    def test_nearest_rank_percentiles(self):
        values = list(range(1, 21))
        self.assertEqual(percentile(values, 0.95), 19)
        self.assertEqual(percentile(values, 0.05), 1)
        self.assertIsNone(percentile([], 0.95))

    def test_measurement_window_is_start_inclusive_end_exclusive(self):
        start = parse_time("2026-12-23T00:00:10.000Z")
        self.assertTrue(in_window({"t_start": "2026-12-23T00:00:10.000Z"}, start, start + 60))
        self.assertFalse(in_window({"t_start": "2026-12-23T00:01:10.000Z"}, start, start + 60))
        self.assertFalse(in_window({"t_start": None}, start, start + 60))

    def test_capacity_is_highest_passing_level_or_zero(self):
        self.assertEqual(capacity([{"n": 4, "pass": True}, {"n": 8, "pass": False}, {"n": 2, "pass": True}]), 4)
        self.assertEqual(capacity([{"n": 8, "pass": False}]), 0)

    def test_failover_windows_assign_inflight_request_to_recovery(self):
        origin = parse_time("2026-12-23T00:00:00.000Z")
        rows = [
            {"t_start": "2026-12-23T00:00:29.999Z", "t_end": "2026-12-23T00:00:30.100Z", "error": True},
            {"t_start": "2026-12-23T00:00:30.000Z", "t_end": "2026-12-23T00:00:30.500Z", "error": True, "stream_broken": True},
            {"t_start": "2026-12-23T00:00:40.000Z", "error": False},
            {"t_start": "2026-12-23T00:01:30.000Z", "error": True},
        ]
        self.assertEqual(failover_counts(rows, origin), ([0, 2, 0], [0, 1, 0]))

    def test_failover_uses_actual_stop_time_when_available(self):
        origin = parse_time("2026-12-23T00:00:00.000Z")
        stop = parse_time("2026-12-23T00:00:31.000Z")
        rows = [
            {"t_start": "2026-12-23T00:00:29.500Z", "t_end": "2026-12-23T00:00:30.500Z", "error": True},
            {"t_start": "2026-12-23T00:00:30.500Z", "t_end": "2026-12-23T00:00:31.100Z", "error": True},
        ]
        self.assertEqual(failover_counts(rows, origin, stop), ([1, 1, 0], [0, 0, 0]))

    def test_early_stop_does_not_put_inflight_request_before_second_30(self):
        origin = parse_time("2026-12-23T00:00:00.000Z")
        stop = parse_time("2026-12-23T00:00:28.500Z")
        rows = [{"t_start": "2026-12-23T00:00:28.000Z",
                 "t_end": "2026-12-23T00:00:29.000Z", "error": True}]
        self.assertEqual(failover_counts(rows, origin, stop), ([0, 1, 0], [0, 0, 0]))

    def test_failover_parser_defines_slo_defaults(self):
        args = parser().parse_args(["failover", "--manifest", "m.csv", "--items-dir", "items",
                                    "--nonce", "n", "--prompt-file", "prompt.md",
                                    "--stop-command", "true"])
        self.assertEqual((args.slo_ttft, args.slo_speed), (3000, 15))

    def test_load_appends_each_finished_request_once(self):
        with tempfile.TemporaryDirectory() as temp, MockServer() as mock:
            root = Path(temp)
            args = parser().parse_args(["load", "--config", "c1", "--levels", "1",
                                        "--manifest", str(root / "m.csv"), "--items-dir", str(root),
                                        "--nonce", "n", "--prompt-file", str(root / "prompt.md"),
                                        "--raw", str(root / "raw.jsonl"), "--url", mock.url,
                                        "--seconds", "0.05", "--warmup", "0"])
            args.prompt = ("system", "user")
            args.image_size = 1
            with patch.object(loadgen, "read_items", return_value=[("item", root / "item.jpg")]), \
                    patch.object(loadgen, "image_data", return_value="encoded"):
                loadgen.run_load(args)
            rows = loadgen.load_raw(args.raw)
            self.assertEqual(len(rows), MockSSEHandler.request_count)
            self.assertEqual(len({row["request_id"] for row in rows}), len(rows))
            self.assertGreater(len(rows), 0)

    def test_failover_runs_against_mock_sse_server(self):
        with tempfile.TemporaryDirectory() as temp, MockServer() as mock:
            root = Path(temp)
            args = parser().parse_args(["failover", "--manifest", str(root / "m.csv"),
                                        "--items-dir", str(root), "--nonce", "n",
                                        "--prompt-file", str(root / "prompt.md"), "--raw", str(root / "raw.jsonl"),
                                        "--url", mock.url, "--stop-command", "true",
                                        "--timeline", str(root / "timeline.json")])
            args.prompt = ("system", "user")
            args.image_size = 1
            with patch.object(loadgen, "FAILOVER_SECONDS", 0.2), \
                    patch.object(loadgen, "FAILOVER_STOP_AFTER", 0.05), \
                    patch.object(loadgen, "read_items", return_value=[("item", root / "item.jpg")]), \
                    patch.object(loadgen, "image_data", return_value="encoded"):
                loadgen.run_failover(args)
            rows = loadgen.load_raw(args.raw)
            timeline = json.loads(args.timeline.read_text(encoding="utf-8"))
            self.assertEqual(len(rows), MockSSEHandler.request_count)
            self.assertGreater(len(rows), 0)
            self.assertIsNotNone(timeline["stop_utc"])
            self.assertIsNone(timeline["restart_utc"])

    def test_broken_stream_after_headers_has_consistent_error_fields(self):
        with MockServer() as mock:
            MockSSEHandler.broken = True
            body = loadgen.request_body("item", "encoded", ("system", "user"), "invoiceflow", 2)
            import asyncio
            row = asyncio.run(loadgen.request_one(mock.url, "item", body, 2, 1))
            self.assertEqual(row["error"], "stream_broken")
            self.assertTrue(row["stream_broken"])

    def test_load_stops_only_after_two_consecutive_failures(self):
        from unittest import mock
        outcomes = [True, False, True, True, False, False, True]
        seen = []

        async def fake_level(args, n, run, seconds):
            seen.append(n)
            return []
        with tempfile.TemporaryDirectory() as d, mock.patch.object(loadgen, "run_level", fake_level), \
                mock.patch.object(loadgen, "summarize_level", side_effect=[{"pass": o} for o in outcomes]):
            loadgen.run_load(argparse.Namespace(levels=None, raw=Path(d) / "raw.jsonl", config="c3", seconds=1,
                                                warmup=0, slo_ttft=3000, slo_speed=15))
        self.assertEqual(seen, [1, 2, 4, 8, 16, 32])


if __name__ == "__main__":
    unittest.main()
