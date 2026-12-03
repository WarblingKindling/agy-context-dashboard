"""Linux kernel-level check of which synthetic runtime files the exporter opens."""
import ctypes
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'scripts/export-cachyos-diag.mjs'


@unittest.skipUnless(sys.platform.startswith('linux'), 'Linux inotify')
class DiagnosticReadBoundaryTests(unittest.TestCase):
    def test_local_and_fixture_never_open_marker_bodies_settings_or_history(self):
        libc = ctypes.CDLL(None, use_errno=True)
        fd = libc.inotify_init1(os.O_NONBLOCK | os.O_CLOEXEC)
        self.assertGreaterEqual(fd, 0)
        self.addCleanup(os.close, fd)
        with tempfile.TemporaryDirectory(dir=ROOT) as temp:
            home = Path(temp)
            panel = home / '.gemini/config/plugins/antigravity-pulse/sidecars/panel'
            profile = home / '.config/Antigravity'
            data = home / '.gemini/antigravity/sidecar_data/antigravity-pulse/panel/data'
            watched = [
                panel / 'sidecar.json', profile / 'DevToolsActivePort',
                profile / 'logs/language_server.log', data / 'integration-state.json',
                data / 'active-sidecar.json', home / '.local/share/AntigravityPulse/settings.json',
                home / '.gemini/config/config.json', home / '.gemini/antigravity/daemon/fixture.json',
                data / 'history-v1/fixture.json',
            ]
            # IN_OPEN includes empty files. IN_ACCESS and IN_MODIFY catch body I/O.
            mask = 0x20 | 0x01 | 0x02
            for path in watched:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('DIAG_SENTINEL', encoding='utf-8')
                self.assertGreaterEqual(libc.inotify_add_watch(fd, os.fsencode(path), mask), 0)
            for directory in (profile / 'logs', data / 'history-v1', home / '.gemini/antigravity/daemon'):
                self.assertGreaterEqual(libc.inotify_add_watch(fd, os.fsencode(directory), mask), 0)
            node = shutil.which('node')
            self.assertIsNotNone(node)
            for mode in (['--local'], ['--fixture', str(ROOT / 'scripts/fixtures/cachyos-diag.json')]):
                with self.subTest(mode=mode[0]):
                    result = subprocess.run(
                        [node, str(CLI), *mode], env={'HOME': temp, 'PATH': os.defpath},
                        capture_output=True, timeout=5, check=False,
                    )
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertNotIn(b'DIAG_SENTINEL', result.stdout + result.stderr)
                    with self.assertRaises(BlockingIOError):
                        os.read(fd, 4096)
            # Positive control on this filesystem, after both CLI processes exited.
            watched[0].read_bytes()
            self.assertTrue(os.read(fd, 4096))
