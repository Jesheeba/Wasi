// Play Console recommendations on release 2 (1.0.1), 2026-12-07:
// (1) @capacitor/status-bar called Window.setStatusBarColor/getStatusBarColor,
//     deprecated in Android 15; (2) the app was not optimized with R8.
// Fixed in 3 (1.0.2). Static checks only - no DB, no device.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const mobile = path.join(__dirname, '..', '..', 'mobile');
const read = (f) => fs.readFileSync(path.join(mobile, f), 'utf8');

test('deprecated status-bar plugin is gone', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.ok(!pkg.dependencies['@capacitor/status-bar'], 'package.json still has @capacitor/status-bar');
  const cfg = JSON.parse(read('capacitor.config.json'));
  assert.ok(!cfg.plugins.StatusBar, 'capacitor.config.json still configures StatusBar');
  assert.equal(cfg.plugins.SystemBars.style, 'DARK');
  for (const f of ['android/app/capacitor.build.gradle', 'android/capacitor.settings.gradle']) {
    assert.ok(!read(f).includes('status-bar'), `${f} still includes the status-bar plugin`);
  }
});

test('MainActivity enables edge-to-edge before the bridge starts', () => {
  const src = read('android/app/src/main/java/in/sirahdigital/wasi/MainActivity.java');
  const enable = src.indexOf('EdgeToEdge.enable(');
  const sup = src.indexOf('super.onCreate(');
  assert.ok(enable > -1 && sup > enable, 'EdgeToEdge.enable must run before super.onCreate');
  assert.ok(!/\.(setStatusBarColor|setNavigationBarColor)\(/.test(src), 'MainActivity calls a deprecated bar-colour API');
});

test('dark window background shows behind the transparent bars', () => {
  assert.match(read('android/app/src/main/res/values/styles.xml'), /android:windowBackground">@color\/wasiBars</);
  assert.match(read('android/app/src/main/res/values/colors.xml'), /name="wasiBars">#0B1C17</);
});

test('release build uses R8 with line numbers kept', () => {
  const gradle = read('android/app/build.gradle');
  const release = gradle.slice(gradle.indexOf('release {', gradle.indexOf('buildTypes')));
  assert.match(release, /minifyEnabled true/);
  assert.match(release, /shrinkResources true/);
  assert.match(release, /proguard-android-optimize\.txt/);
  assert.match(read('android/app/proguard-rules.pro'), /^-keepattributes SourceFile,LineNumberTable/m);
});

test('version bumped for the new Play release', () => {
  const gradle = read('android/app/build.gradle');
  assert.match(gradle, /versionCode 3\b/);
  assert.match(gradle, /versionName "1\.0\.2"/);
});
