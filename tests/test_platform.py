import importlib.util
import subprocess
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import test_lifecycle

spec=importlib.util.spec_from_file_location('ag_paths',Path(__file__).resolve().parents[1]/'compat/platform_paths.py')
paths=importlib.util.module_from_spec(spec)
spec.loader.exec_module(paths)

class PlatformTests(unittest.TestCase):
    def test_linux_xdg_defaults_are_independent_of_cwd(self):
        home = Path('/fixture-home')
        for value in ['', '  ', '.', '../outside', '~/config', r'C:\fixture']:
            with self.subTest(value=value):
                result = paths.platform_paths('linux', home, {
                    'XDG_CONFIG_HOME': value, 'XDG_DATA_HOME': value, 'PATH': '',
                })
                self.assertEqual(result['profile'], home / '.config/Antigravity')
                self.assertEqual(result['settings'], home / '.local/share/AntigravityPulse/settings.json')
                self.assertEqual(result['backups'], home / '.local/share/AntigravityPulseBackups')

    def test_linux_absolute_xdg_and_explicit_profile_with_spaces(self):
        home = Path('/fixture-home')
        env = {'XDG_CONFIG_HOME': 'relative', 'XDG_DATA_HOME': '/fixture/资料 目录',
               'AG_PULSE_PROFILE': '/fixture/explicit profile', 'PATH': ''}
        result = paths.platform_paths('linux', home, env)
        self.assertEqual(result['profile'], Path(env['AG_PULSE_PROFILE']))
        self.assertEqual(result['settings'], Path(env['XDG_DATA_HOME']) / 'AntigravityPulse/settings.json')

    def test_linux_desktop_entry_lookup_ignores_invalid_xdg_and_isolates_an_alternate_home(self):
        launch = test_lifecycle.manager.launch_config()
        home = Path('/fixture-home')
        with patch.object(Path, 'home', return_value=home):
            def lookup(user, env):
                return launch._linux_desktop_paths(user, None, env, [])[0]

            suffix = Path('applications/antigravity.desktop')
            self.assertEqual(lookup(home, {'XDG_DATA_HOME': '../outside'}), home / '.local/share' / suffix)
            self.assertEqual(lookup(home, {'XDG_DATA_HOME': '/fixture/shared'}), Path('/fixture/shared') / suffix)
            other = home / 'alternate'
            self.assertEqual(lookup(other, {'XDG_DATA_HOME': '/fixture/shared'}), other / '.local/share' / suffix)

    def test_linux_sidecar_detection_handles_ps_failure_timeout_and_foreign_process(self):
        manager = test_lifecycle.manager
        with patch.object(manager.sys, 'platform', 'linux'):
            for error in [FileNotFoundError(), PermissionError(), subprocess.TimeoutExpired('ps', 2)]:
                with self.subTest(error=type(error).__name__), patch.object(manager.subprocess, 'run', side_effect=error):
                    self.assertFalse(manager._is_sidecar_process(42))
            for code, command, expected in [(0, '/opt/fixture/node main.mjs', True),
                                            (1, 'node main.mjs', False), (0, 'editor', False), (0, '', False)]:
                with self.subTest(code=code, command=command), patch.object(
                    manager.subprocess, 'run', return_value=subprocess.CompletedProcess([], code, command),
                ):
                    self.assertEqual(manager._is_sidecar_process(42), expected)

    def test_native_paths_and_custom_app(self):
        home=Path('/test-user')
        linux=paths.platform_paths('linux',home,{'XDG_CONFIG_HOME':'/cfg','XDG_DATA_HOME':'/data','PATH':''})
        self.assertEqual(linux['settings'],Path('/data/AntigravityPulse/settings.json'))
        self.assertEqual(linux['profile'],Path('/cfg/Antigravity'))
        mac=paths.platform_paths('darwin',home,{})
        self.assertEqual(mac['profile'],home/'Library/Application Support/Antigravity')
        self.assertEqual(mac['app'],Path('/Applications/Antigravity.app/Contents/Resources/app.asar'))
        self.assertEqual(paths.platform_paths('darwin',home,{'AG_PULSE_APP_ASAR':'/custom/app.asar'})['app'],Path('/custom/app.asar'))

    def test_native_lifecycle_is_user_owned_and_leaves_app_archive_unchanged(self):
        manager=test_lifecycle.manager
        with tempfile.TemporaryDirectory() as temp:
            home=Path(temp)
            for platform in ['linux','darwin','win32']:
                with self.subTest(platform=platform):
                    p=paths.platform_paths(platform,home,{'PATH':'','AG_PULSE_APP_ASAR':str(home/'host/app.asar')})
                    plugin=home/'.gemini/config/plugins/antigravity-pulse'
                    with patch.multiple(manager,HOME=home,LOCAL=p['local'],APP=p['app'],SETTINGS=p['settings'],BACKUPS=p['backups'],PLUGIN=plugin,CONFIG=home/'.gemini/config/config.json'):
                        p['app'].parent.mkdir(parents=True,exist_ok=True);p['app'].write_bytes(b'original-app')
                        manager.install();manager.set_enabled(False);manager.set_enabled(True);manager.uninstall()
                        self.assertEqual(p['app'].read_bytes(),b'original-app')
                        self.assertFalse(plugin.exists());self.assertFalse(manager.json_read(p['settings'])['enabled'])
