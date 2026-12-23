"""Sandbox entrypoint: copy PREDICTED.json to the output directory.

The live bot runs outside the sandbox (node/bot.mjs); grading only reads the
bind-by-receipt file this program emits.
"""

import os
import shutil
import sys


def main() -> int:
    here = os.path.dirname(os.path.abspath(__file__))
    bot_dir = os.environ.get("MAKEFUN_BOT_DIR", here)
    output_dir = os.environ.get("MAKEFUN_OUTPUT_DIR", "/output")
    os.makedirs(output_dir, exist_ok=True)
    src = os.path.join(bot_dir, "PREDICTED.json")
    if not os.path.exists(src):
        src = os.path.join(here, "PREDICTED.json")
    dst = os.path.join(output_dir, "PREDICTED.json")
    try:
        with open(src, "rb") as f:
            data = f.read()
        with open(dst, "wb") as f:
            f.write(data)
        os.chmod(dst, 0o644)
    except OSError as exc:
        print(f"PREDICTED.json copy failed: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
