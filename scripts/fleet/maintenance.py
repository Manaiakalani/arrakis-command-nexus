"""Run a reviewed foreground command under the same lock as both recovery jobs."""
import argparse
import fcntl
import subprocess
from pathlib import Path


def run(state, command):
    if not command:
        raise SystemExit("Specify the reviewed foreground command after --")
    if not (state / 'recovery').is_dir():
        raise SystemExit("Recovery directory unavailable")
    with (state / 'recovery/lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Recovery or another maintenance job is running") from None
        return subprocess.run(command, pass_fds=(lock.fileno(),)).returncode


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state', type=Path, required=True)
    parser.add_argument('command', nargs=argparse.REMAINDER)
    args = parser.parse_args()
    raise SystemExit(run(args.state, args.command[1:] if args.command[:1] == ['--'] else args.command))
