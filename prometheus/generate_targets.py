#!/usr/bin/env python3
# ==============================================================
# File: generate_targets.py
# Generates Prometheus file_sd JSON target files from a plain-text
# IP list (one IP per line).
#
# Usage:
#   python3 generate_targets.py --input ips.txt --output-dir /etc/fortress/prometheus/file_sd
#
# Input file format (ips.txt):
#   10.0.1.1
#   10.0.1.2
#   ...
#   10.0.1.100
#
# Outputs (in --output-dir):
#   node_exporter.json   — targets on port 9100
#   pm2_exporter.json    — targets on port 9209
#   promtail.json        — targets on port 9080
#
# WHY:
# file_sd_configs lets Prometheus hot-reload targets without restart.
# Grouping all 100 IPs into a single JSON array under common labels
# keeps the target file compact and the label cardinality low.
# SHA256 verification of the input file is logged so that changes
# to the IP list are auditable (required for HIPAA change management).
# ==============================================================

import argparse
import hashlib
import json
import os
import sys
from datetime import datetime, timezone


JOBS = {
    "node_exporter": {
        "port": 9100,
        "output_file": "node_exporter.json",
        "extra_labels": {
            "env": "production",
            "site": "hospital",
        },
    },
    "pm2_exporter": {
        "port": 9209,
        "output_file": "pm2_exporter.json",
        "extra_labels": {
            "env": "production",
            "site": "hospital",
        },
    },
    "promtail": {
        "port": 9080,
        "output_file": "promtail.json",
        "extra_labels": {
            "env": "production",
            "site": "hospital",
        },
    },
}


def sha256_of_file(path: str) -> str:
    """Return the hex SHA256 digest of a file."""
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def load_ips(path: str) -> list[str]:
    """Read IPs from a plain-text file, one per line. Skip blanks/comments."""
    ips: list[str] = []
    with open(path, "r", encoding="utf-8") as fh:
        for lineno, line in enumerate(fh, 1):
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            # Bug 11 Fix: reject 0 and 255 as first/last octets — they are
            # non-routable network/broadcast addresses and would pollute
            # the 'up == 0' alert with phantom hosts that can never respond.
            parts = line.split(".")
            if len(parts) != 4 or not all(p.isdigit() and 1 <= int(p) <= 254 for p in parts):
                print(
                    f"[WARN] Line {lineno}: '{line}' does not look like a valid IPv4 address — skipping",
                    file=sys.stderr,
                )
                continue
            ips.append(line)
    return ips


def build_sd_targets(ips: list[str], port: int, extra_labels: dict) -> list[dict]:
    """
    Return a list with a single file_sd target group containing all IPs.
    Grouping into one object minimises JSON size; labels apply fleet-wide.
    """
    return [
        {
            "targets": [f"{ip}:{port}" for ip in ips],
            "labels": extra_labels,
        }
    ]


def write_json(path: str, data: object) -> None:
    """Write pretty-printed JSON atomically (write to .tmp then rename)."""
    tmp_path = path + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=2)
        fh.write("\n")
    os.replace(tmp_path, path)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate Prometheus file_sd JSON target files from an IP list."
    )
    parser.add_argument(
        "--input",
        required=True,
        metavar="FILE",
        help="Path to plain-text file of server IPs (one per line).",
    )
    parser.add_argument(
        "--output-dir",
        required=True,
        metavar="DIR",
        help="Directory where .json target files will be written.",
    )
    parser.add_argument(
        "--verify-checksum",
        metavar="SHA256",
        default=None,
        help=(
            "Optional expected SHA256 of the input file. "
            "Script exits with error if it does not match."
        ),
    )
    args = parser.parse_args()

    # ── Validate input file ────────────────────────────────────
    if not os.path.isfile(args.input):
        print(f"[ERROR] Input file not found: {args.input}", file=sys.stderr)
        sys.exit(1)

    actual_sha256 = sha256_of_file(args.input)
    print(f"[INFO]  Input file : {args.input}")
    print(f"[INFO]  SHA256     : {actual_sha256}")
    print(f"[INFO]  Timestamp  : {datetime.now(timezone.utc).isoformat()}")

    if args.verify_checksum:
        expected = args.verify_checksum.strip().lower()
        if actual_sha256 != expected:
            print(
                f"[ERROR] Checksum mismatch!\n"
                f"        Expected : {expected}\n"
                f"        Actual   : {actual_sha256}",
                file=sys.stderr,
            )
            sys.exit(2)
        print("[INFO]  Checksum verified ✓")

    # ── Load IPs ───────────────────────────────────────────────
    ips = load_ips(args.input)
    if not ips:
        print("[ERROR] No valid IPs found in input file.", file=sys.stderr)
        sys.exit(3)
    print(f"[INFO]  Loaded {len(ips)} IP(s)")

    # ── Create output directory ────────────────────────────────
    os.makedirs(args.output_dir, exist_ok=True)

    # ── Generate one JSON file per job ─────────────────────────
    for job_name, cfg in JOBS.items():
        targets = build_sd_targets(ips, cfg["port"], cfg["extra_labels"])
        out_path = os.path.join(args.output_dir, cfg["output_file"])
        write_json(out_path, targets)
        print(
            f"[OK]    Wrote {len(ips)} target(s) → {out_path}  (port {cfg['port']})"
        )

    print("\n[DONE] All target files generated successfully.")
    print(
        "       Send SIGHUP or POST http://prometheus:9090/-/reload to apply changes."
    )


if __name__ == "__main__":
    main()
