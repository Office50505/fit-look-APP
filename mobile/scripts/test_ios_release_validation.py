#!/usr/bin/env python3
"""Regression checks for the build 34 scene-lifecycle launch crash."""
import copy
import json
from pathlib import Path
import plistlib
import tempfile
import unittest
from unittest.mock import patch

import verify_ios_release as verifier

MOBILE = Path(__file__).resolve().parent.parent


class LaunchValidationTests(unittest.TestCase):
    def setUp(self):
        self.metadata = plistlib.loads((MOBILE / 'ios/FitLook/Info.plist').read_bytes())

    def test_source_and_expo_prebuild_keep_the_same_scene_manifest(self):
        expo = json.loads((MOBILE / 'app.json').read_text())['expo']
        self.assertEqual(verifier.scene_configuration(self.metadata),
                         verifier.scene_configuration(expo['ios']['infoPlist']))
        properties = next(plugin[1] for plugin in expo['plugins']
                          if isinstance(plugin, list) and plugin[0] == 'expo-build-properties')
        self.assertTrue(properties['ios']['enableSceneSupport'])

    def test_missing_manifest_reproduces_rejected_build(self):
        self.metadata.pop('UIApplicationSceneManifest')
        with self.assertRaisesRegex(RuntimeError, 'build 34 launch-crash regression'):
            verifier.scene_configuration(self.metadata)

    def test_missing_empty_and_wrong_role_scenes_fail(self):
        for configurations in [{}, {'UIWindowSceneSessionRoleApplication': []},
                               {'UIWindowSceneSessionRoleExternalDisplay': [{}]}]:
            with self.subTest(configurations=configurations):
                self.metadata['UIApplicationSceneManifest']['UISceneConfigurations'] = configurations
                with self.assertRaisesRegex(RuntimeError, 'No application window scene'):
                    verifier.scene_configuration(self.metadata)

    def test_unavailable_scene_delegate_fails(self):
        manifest = self.metadata['UIApplicationSceneManifest']
        manifest['UISceneConfigurations']['UIWindowSceneSessionRoleApplication'][0]['UISceneDelegateClassName'] = 'SceneDelegate'
        with self.assertRaisesRegex(RuntimeError, 'EXExpoAppSceneDelegate'):
            verifier.scene_configuration(self.metadata)

    def test_packaged_app_requires_bundle_delegate_and_framework(self):
        with tempfile.TemporaryDirectory(prefix='lookmefy-launch-test-') as folder:
            app = Path(folder) / 'Lookmefy.app'
            app.mkdir()
            metadata = copy.deepcopy(self.metadata)
            metadata['CFBundleExecutable'] = 'Lookmefy'
            (app / 'Info.plist').write_bytes(plistlib.dumps(metadata))
            with self.assertRaisesRegex(RuntimeError, 'embedded JavaScript bundle'):
                verifier.launch_prerequisites(app)
            (app / 'main.jsbundle').write_bytes(b'')
            with self.assertRaisesRegex(RuntimeError, 'embedded JavaScript bundle'):
                verifier.launch_prerequisites(app)
            (app / 'main.jsbundle').write_bytes(b'embedded release bundle')
            with patch.object(verifier, 'run', return_value=''):
                with self.assertRaisesRegex(RuntimeError, 'delegate is not linked'):
                    verifier.launch_prerequisites(app)
            def run(command, *args):
                if command == 'otool' and args[0] == '-ov':
                    return ('Contents of (__DATA_CONST,__objc_classlist) section\n'
                            '        name           0x10035f6a0 EXExpoAppSceneDelegate\n')
                if command == 'otool' and args[0] == '-L':
                    return '\t@rpath/hermesvm.framework/hermesvm (compatibility version 0.0.0)\n'
                raise AssertionError(command)
            with patch.object(verifier, 'run', side_effect=run), patch.object(verifier, 'uuids', return_value={'arm64': 'test-uuid'}):
                with self.assertRaisesRegex(RuntimeError, 'Missing launch frameworks'):
                    verifier.launch_prerequisites(app)
                framework = app / 'Frameworks/hermesvm.framework/hermesvm'
                framework.parent.mkdir(parents=True)
                framework.write_bytes(b'framework')
                self.assertTrue(verifier.launch_prerequisites(app)['scene_delegate_linked'])


if __name__ == '__main__':
    unittest.main()
