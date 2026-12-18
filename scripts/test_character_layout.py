"""Compatibility tests with synthetic files, no server image required."""
import hashlib
import runpy
import tempfile
import unittest
from pathlib import Path

apply = runpy.run_path(str(Path(__file__).with_name("character-layout-2205802.py")))["apply"]
sha = lambda data: hashlib.sha256(data).hexdigest()


class TestLayout(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "test"
        self.path.write_bytes(b"012345")
        self.path.chmod(0o755)
        env = apply.__globals__
        old = {k:env[k] for k in ("CHANGES", "ORIGINAL", "FIXED")}
        self.addCleanup(env.update, old)
        env.update(CHANGES=((0, "30", "41"), (4, "34", "42")),
                   ORIGINAL=sha(b"012345"), FIXED=sha(b"A123B5"))

    def test_install_and_retry(self):
        self.assertEqual(apply(self.path), "installed")
        self.assertEqual(apply(self.path), "already active")
        self.assertEqual(self.path.read_bytes(), b"A123B5")
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o755)

    def test_unknown_build(self):
        self.path.write_bytes(b"1234")
        self.assertIn("unchanged", apply(self.path))
        self.assertEqual(self.path.read_bytes(), b"1234")

    def test_failed_second_check_is_atomic(self):
        apply.__globals__["CHANGES"] = ((0,"30","41"),(4,"99","42"))
        with self.assertRaises(RuntimeError):
            apply(self.path)
        self.assertEqual(self.path.read_bytes(), b"012345")

    def test_invalid_result_is_atomic(self):
        apply.__globals__["FIXED"] = "invalid"
        with self.assertRaises(RuntimeError):
            apply(self.path)
        self.assertEqual(self.path.read_bytes(), b"012345")


if __name__ == "__main__":
    unittest.main()
