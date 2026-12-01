#!/usr/bin/env python3
"""Verify launch prerequisites, scene lifecycle, symbols and release packaging."""
import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import re
import subprocess
import tarfile
import tempfile
import zipfile


def run(*args):
    result = subprocess.run([str(a) for a in args], capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or result.stdout.strip())
    return result.stdout + result.stderr


def uuids(path):
    result = dict((arch, uuid) for uuid, arch in re.findall(r'UUID: ([A-F0-9-]+) \(([^)]+)\)', run('dwarfdump', '--uuid', path)))
    if not result:
        raise RuntimeError(f'No Mach-O UUID: {path}')
    return result


def identity(app, version, build):
    data = plistlib.loads((app / 'Info.plist').read_bytes())
    expected = ('com.kratikdhote.lookmefy', version, build)
    actual = tuple(data.get(k) for k in ['CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleVersion'])
    if actual != expected:
        raise RuntimeError(f'iOS identity mismatch: {actual} expected {expected}')
    return {k: data.get(k) for k in ['CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleVersion', 'MinimumOSVersion', 'DTSDKName', 'DTXcode', 'NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription', 'NSMicrophoneUsageDescription']}


def scene_configuration(data):
    manifest = data.get('UIApplicationSceneManifest')
    if not isinstance(manifest, dict):
        raise RuntimeError('Missing UIApplicationSceneManifest: build 34 launch-crash regression')
    configurations = manifest.get('UISceneConfigurations', {})
    scenes = configurations.get('UIWindowSceneSessionRoleApplication', []) if isinstance(configurations, dict) else []
    if not isinstance(scenes, list) or not scenes:
        raise RuntimeError('No application window scene configuration')
    if not any(isinstance(scene, dict)
               and scene.get('UISceneConfigurationName') == 'Default Configuration'
               and scene.get('UISceneDelegateClassName') == 'EXExpoAppSceneDelegate'
               for scene in scenes):
        raise RuntimeError('The application scene must use EXExpoAppSceneDelegate')
    return manifest


def launch_prerequisites(app):
    data = plistlib.loads((app / 'Info.plist').read_bytes())
    scene = scene_configuration(data)
    bundle = app / 'main.jsbundle'
    if not bundle.is_file() or bundle.stat().st_size == 0:
        raise RuntimeError('Release app is missing its embedded JavaScript bundle')
    executable = app / data['CFBundleExecutable']
    # Archive/export strips ordinary symbols. The Objective-C class metadata is
    # retained because UIKit must resolve the delegate at runtime.
    metadata = run('otool', '-ov', executable)
    class_sections = [section for section in re.split(r'^Contents of ', metadata, flags=re.MULTILINE)
                      if section.split('\n', 1)[0].endswith(',__objc_classlist) section')]
    if not any(re.search(r'^\s+name\s+0x[0-9a-fA-F]+ EXExpoAppSceneDelegate\s*$', section, re.MULTILINE)
               for section in class_sections):
        raise RuntimeError('The configured Expo scene delegate is not linked into the app')
    missing = []
    for dependency in re.findall(r'@rpath/([^\s]+\.framework/[^\s]+)', run('otool', '-L', executable)):
        if not (app / 'Frameworks' / dependency).is_file():
            missing.append(dependency)
    if missing:
        raise RuntimeError(f'Missing launch frameworks: {missing}')
    return {'scene_manifest': scene, 'javascript_bundle_bytes': bundle.stat().st_size,
            'app_uuid': uuids(executable), 'scene_delegate_linked': True}


def release_engine(pods):
    # Hermes is versioned independently from React Native in current Expo SDKs.
    podspec = json.loads((pods / 'Local Podspecs/hermes-engine.podspec.json').read_text())
    version = podspec['version']
    if not re.fullmatch(r'[A-Za-z0-9_.-]+', version):
        raise RuntimeError('Invalid installed Hermes version')
    archive = pods / f'hermes-engine-artifacts/hermes-ios-{version}-release.tar.gz'
    with tarfile.open(archive) as tar:
        members = [member for member in tar.getmembers() if member.isfile() and re.search(
            r'/ios-arm64/(hermes(?:vm)?)\.framework/\1$', member.name)]
        if len(members) != 1:
            raise RuntimeError('Expected exactly one arm64 Hermes binary in the Release artifact')
        member = members[0]
        binary_name = member.name.rsplit('/', 1)[1]
        return version, binary_name, tar.extractfile(member).read()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--archive', type=Path, required=True)
    parser.add_argument('--ipa', type=Path)
    parser.add_argument('--version', required=True)
    parser.add_argument('--build', required=True)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    mobile = Path(__file__).resolve().parent.parent
    rn = json.loads((mobile / 'node_modules/react-native/package.json').read_text())['version']
    engine_version, engine_name, engine_bytes = release_engine(mobile / 'ios/Pods')
    app = args.archive / 'Products/Applications/Lookmefy.app'
    facts = {'react_native': rn, 'hermes': engine_version, 'metadata': identity(app, args.version, args.build),
             'archive_launch': launch_prerequisites(app)}
    dsym = args.archive / 'dSYMs/Lookmefy.app.dSYM/Contents/Resources/DWARF/Lookmefy'
    if not dsym.is_file() or uuids(dsym) != facts['archive_launch']['app_uuid']:
        raise RuntimeError('Archive must retain matching app dSYM symbols for crash diagnosis')
    facts['app_dsym_matches'] = True
    with tempfile.TemporaryDirectory(prefix='lookmefy-ios-verify-') as folder:
        temporary = Path(folder)
        expected_binary = temporary / 'expected-hermes'
        expected_binary.write_bytes(engine_bytes)
        expected = uuids(expected_binary)
        facts['expected_release_hermes_uuid'] = expected
        actual = uuids(app / f'Frameworks/{engine_name}.framework/{engine_name}')
        if actual != expected:
            raise RuntimeError(f'Archive contains wrong Hermes engine: {actual}; expected Release {expected}')
        facts['archive_hermes_uuid'] = actual
        facts['archive_signature'] = run('codesign', '--verify', '--deep', '--strict', '--verbose=2', app)
        facts['archive_signing'] = run('codesign', '-dvv', app)
        if args.ipa:
            with zipfile.ZipFile(args.ipa) as z:
                if z.testzip() is not None:
                    raise RuntimeError('IPA ZIP CRC failure')
                z.extractall(temporary / 'ipa')
            exported = temporary / 'ipa/Payload/Lookmefy.app'
            facts['ipa_metadata'] = identity(exported, args.version, args.build)
            facts['ipa_launch'] = launch_prerequisites(exported)
            if facts['ipa_launch']['app_uuid'] != facts['archive_launch']['app_uuid']:
                raise RuntimeError('IPA app binary does not match its archive and dSYM')
            actual = uuids(exported / f'Frameworks/{engine_name}.framework/{engine_name}')
            if actual != expected:
                raise RuntimeError(f'IPA contains wrong Hermes engine: {actual}; expected Release {expected}')
            facts['ipa_hermes_uuid'] = actual
            facts['ipa_signature'] = run('codesign', '--verify', '--deep', '--strict', '--verbose=2', exported)
            facts['ipa_signing'] = run('codesign', '-dvv', exported)
            with args.ipa.open('rb') as stream:
                digest = hashlib.file_digest(stream, 'sha256').hexdigest()
            facts['artifacts'] = {args.ipa.name: {'bytes': args.ipa.stat().st_size, 'sha256': digest, 'zip_verified': True}}
    if args.output:
        args.output.write_text(json.dumps(facts, indent=2) + '\n')
    print(f'PASS iOS {args.version} ({args.build}): scene lifecycle, embedded JS/frameworks, matching dSYM, signature and Release Hermes UUID {expected["arm64"]}')
    if args.ipa:
        print(f'PASS IPA ZIP integrity, identity, signing, Hermes configuration; SHA-256 {digest}')


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, OSError, zipfile.BadZipFile) as error:
        raise SystemExit(f'FAIL: {error}')
