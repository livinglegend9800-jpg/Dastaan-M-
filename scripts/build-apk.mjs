#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const cwd = process.cwd();
const args = new Set(process.argv.slice(2));
const skipVite = args.has('--skip-vite');
const skipIfNoSdk = args.has('--skip-if-no-sdk');

function runCmd(cmd, cmdArgs, extraEnv = {}) {
  execFileSync(cmd, cmdArgs, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
}

function findJavaHome() {
  const candidates = [
    process.env.JAVA_HOME,
    '/usr/lib/jvm/java-21-openjdk-amd64',
    '/usr/lib/jvm/java-17-openjdk-amd64',
    '/usr/lib/jvm/default-java',
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'bin', 'java'))) {
      return dir;
    }
  }
  try {
    const resolved = execFileSync('which', ['java'], { encoding: 'utf8' }).trim();
    if (resolved) {
      return path.dirname(path.dirname(fs.realpathSync(resolved)));
    }
  } catch {
    // java not on PATH
  }
  return null;
}

function findAndroidSdk() {
  const homeDir = process.env.HOME || '';
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    '/opt/android-sdk',
    '/usr/lib/android-sdk',
    homeDir ? path.join(homeDir, 'Android', 'Sdk') : '',
  ].filter(Boolean);

  for (const dir of candidates) {
    if (fs.existsSync(dir) && fs.existsSync(path.join(dir, 'platforms'))) {
      return dir;
    }
  }
  return null;
}

function readGradleVersion() {
  const gradlePath = path.join(cwd, 'android', 'app', 'build.gradle');
  if (!fs.existsSync(gradlePath)) {
    return { versionName: '1.0.0', versionCode: 1, applicationId: 'com.dastaanmplus.app' };
  }
  const text = fs.readFileSync(gradlePath, 'utf8');
  const versionName = text.match(/versionName\s+"([^"]+)"/)?.[1] || '1.0.0';
  const versionCode = Number(text.match(/versionCode\s+(\d+)/)?.[1] || '1');
  const applicationId = text.match(/applicationId\s+"([^"]+)"/)?.[1] || 'com.dastaanmplus.app';
  return { versionName, versionCode, applicationId };
}

function verifyInstallableApkBinary(apkFilePath) {
  if (!fs.existsSync(apkFilePath)) {
    throw new Error(`APK output file missing at ${apkFilePath}`);
  }
  const stat = fs.statSync(apkFilePath);
  if (stat.size < 100 * 1024) {
    throw new Error(`APK file is suspiciously small (${stat.size} bytes) and invalid.`);
  }
  const buf = fs.readFileSync(apkFilePath);
  const hasPkHeader = buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  if (!hasPkHeader) {
    throw new Error('APK binary failed PK ZIP archive signature check.');
  }
  if (!buf.includes('AndroidManifest.xml')) {
    throw new Error('Artifact is a plain ZIP archive without AndroidManifest.xml — refusing non-APK artifact.');
  }
  return stat.size;
}

function main() {
  if (skipIfNoSdk && process.env.SKIP_POSTBUILD_APK === '1') {
    console.log('[apk-build] SKIP_POSTBUILD_APK=1 set; deferring APK build to explicit CI step.');
    process.exit(0);
  }
  const javaHome = findJavaHome();
  const androidSdk = findAndroidSdk();

  if (!javaHome || !androidSdk) {
    const missing = [!javaHome ? 'Java JDK (17+)' : null, !androidSdk ? 'Android SDK' : null]
      .filter(Boolean)
      .join(' and ');
    const msg = `[apk-build] Missing ${missing} on this host.`;
    if (skipIfNoSdk) {
      console.log(`${msg} Skipping local APK generation (CI workflow builds release APKs automatically).`);
      process.exit(0);
    }
    console.error(`${msg} Install Java JDK 17+ & Android SDK or run .github/workflows/build-android-apk.yml.`);
    process.exit(1);
  }

  if (!skipVite) {
    console.log('[apk-build] Building production web assets (vite build)...');
    runCmd('npx', ['vite', 'build']);
  }

  console.log('[apk-build] Syncing Capacitor Android project...');
  runCmd('npx', ['cap', 'sync', 'android']);

  const gradleEnv = {
    JAVA_HOME: javaHome,
    ANDROID_HOME: androidSdk,
    ANDROID_SDK_ROOT: androidSdk,
  };

  const keystoreProps = path.join(cwd, 'android', 'keystore.properties');
  const hasReleaseSigning = fs.existsSync(keystoreProps);
  const gradlew = path.join(cwd, 'android', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  if (process.platform !== 'win32') {
    fs.chmodSync(gradlew, 0o755);
  }

  const gradleTask = hasReleaseSigning ? 'assembleRelease' : 'assembleDebug';
  const signedMode = hasReleaseSigning ? 'release' : 'debug';

  console.log(`[apk-build] Compiling genuine installable Android APK (${gradleTask}, signing=${signedMode})...`);
  runCmd(gradlew, ['-p', 'android', gradleTask], gradleEnv);

  const builtApkPath = hasReleaseSigning
    ? path.join(cwd, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk')
    : path.join(cwd, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');

  const sizeBytes = verifyInstallableApkBinary(builtApkPath);
  const { versionName, versionCode, applicationId } = readGradleVersion();

  const downloadsDir = path.join(cwd, 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const targetFileName = 'dastaan-m-plus-release.apk';
  const targetApkPath = path.join(downloadsDir, targetFileName);
  fs.copyFileSync(builtApkPath, targetApkPath);

  const manifest = {
    fileName: targetFileName,
    version: versionName,
    versionCode,
    applicationId,
    signedMode,
    sizeBytes,
    builtAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(downloadsDir, 'apk-manifest.json'), JSON.stringify(manifest, null, 2));

  console.log(
    `[apk-build] Success! Verified installable APK (${(sizeBytes / (1024 * 1024)).toFixed(2)} MB, ${signedMode}) written to downloads/${targetFileName}`
  );
}

main();
