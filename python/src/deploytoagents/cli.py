"""Run the bundled CLI without shell interpolation or a network bootstrap."""

import shutil
import subprocess
import sys
from pathlib import Path


def main() -> int:
    node = shutil.which("node")
    if node is None:
        print("The Deploy to Agents CLI requires Node.js 20+ on PATH.", file=sys.stderr)
        return 1
    entry = Path(__file__).resolve().parent / "_cli" / "cli.js"
    try:
        return subprocess.call([node, str(entry), *sys.argv[1:]])
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    sys.exit(main())
