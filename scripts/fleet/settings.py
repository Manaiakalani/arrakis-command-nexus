"""Paths for the optional on-demand deployment. Importing never starts services."""
import json
from pathlib import Path
import subprocess

HERE = Path(__file__).resolve().parent
GAME = HERE.parents[1]
STATE = GAME / ".fleet"
DASH = GAME / "dashboard-data"
CATALOG = json.loads((HERE / "catalog.json").read_text())
CORE = {1, 2, 3, 4, 8}
PROJECT = "dune-awakening"
PG = PROJECT + "-postgres-1"


def require_owner():
    """Refuse to target another checkout sharing the Docker daemon."""
    label = '{{index .Config.Labels "com.docker.compose.project.working_dir"}}'
    actual = subprocess.check_output(["docker", "inspect", "-f", label, PG], text=True).strip()
    if actual != str(GAME):
        raise SystemExit("PostgreSQL belongs to a different deployment")
    if not (STATE / "installed.json").is_file():
        raise SystemExit("Fleet setup incomplete")


def options():
    return json.loads((STATE / "installed.json").read_text())


def owned(name):
    label = '{{index .Config.Labels "com.docker.compose.project.working_dir"}}'
    return subprocess.check_output(["docker", "inspect", "-f", label, name],
                                   text=True, timeout=8).strip() == str(GAME)
