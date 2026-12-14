import subprocess
import sys
from pathlib import Path

import deploytoagents


def test_bundled_cli():
    result = subprocess.run(
        [sys.executable, "-m", "deploytoagents.cli", "--version"],
        capture_output=True, text=True, check=True,
    )
    assert result.stdout.strip() == deploytoagents.__version__


def test_cli_sources_in_sync():
    source = Path(__file__).resolve().parents[2] / "src"
    bundle = Path(deploytoagents.__file__).parent / "_cli"
    assert (bundle / "package.json").is_file()
    for path in source.glob("*.js"):
        assert path.read_text(encoding="utf-8") == (bundle / path.name).read_text(encoding="utf-8")
