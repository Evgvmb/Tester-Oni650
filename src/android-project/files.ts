import settingsGradle from '../../android-app/settings.gradle.kts?raw';
import rootBuildGradle from '../../android-app/build.gradle.kts?raw';
import gradleProperties from '../../android-app/gradle.properties?raw';
import gradleWrapperProps from '../../android-app/gradle/wrapper/gradle-wrapper.properties?raw';
import appBuildGradle from '../../android-app/app/build.gradle.kts?raw';
import proguardRules from '../../android-app/app/proguard-rules.pro?raw';
import androidManifest from '../../android-app/app/src/main/AndroidManifest.xml?raw';
import deviceFilterXml from '../../android-app/app/src/main/res/xml/device_filter.xml?raw';
import filePathsXml from '../../android-app/app/src/main/res/xml/file_paths.xml?raw';
import stringsXml from '../../android-app/app/src/main/res/values/strings.xml?raw';
import themesXml from '../../android-app/app/src/main/res/values/themes.xml?raw';
import icLauncherVector from '../../android-app/app/src/main/res/drawable/ic_launcher_vector.xml?raw';
import icLauncherV26 from '../../android-app/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml?raw';
import icLauncherLegacy from '../../android-app/app/src/main/res/mipmap-anydpi/ic_launcher.xml?raw';
import modbusEngineKt from '../../android-app/app/src/main/java/com/modbuslab/android/ModbusEngine.kt?raw';
import mainActivityKt from '../../android-app/app/src/main/java/com/modbuslab/android/MainActivity.kt?raw';
import mobileIndexHtml from '../../android-app/app/src/main/assets/index.html?raw';
import buildApkBat from '../../android-app/build_apk.bat?raw';
import githubWorkflowYml from '../../android-app/.github/workflows/build-apk.yml?raw';
import readmeAndroidMd from '../../android-app/README_ANDROID.md?raw';

export interface AndroidProjectFile {
  path: string;
  content: string;
  crlf?: boolean;
}

const normalize = (raw: string) => raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

export const ANDROID_PROJECT_FILES: AndroidProjectFile[] = [
  { path: 'settings.gradle.kts', content: normalize(settingsGradle) },
  { path: 'build.gradle.kts', content: normalize(rootBuildGradle) },
  { path: 'gradle.properties', content: normalize(gradleProperties) },
  { path: 'gradle/wrapper/gradle-wrapper.properties', content: normalize(gradleWrapperProps) },
  { path: 'app/build.gradle.kts', content: normalize(appBuildGradle) },
  { path: 'app/proguard-rules.pro', content: normalize(proguardRules) },
  { path: 'app/src/main/AndroidManifest.xml', content: normalize(androidManifest) },
  { path: 'app/src/main/res/xml/device_filter.xml', content: normalize(deviceFilterXml) },
  { path: 'app/src/main/res/xml/file_paths.xml', content: normalize(filePathsXml) },
  { path: 'app/src/main/res/values/strings.xml', content: normalize(stringsXml) },
  { path: 'app/src/main/res/values/themes.xml', content: normalize(themesXml) },
  { path: 'app/src/main/res/drawable/ic_launcher_vector.xml', content: normalize(icLauncherVector) },
  { path: 'app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml', content: normalize(icLauncherV26) },
  { path: 'app/src/main/res/mipmap-anydpi/ic_launcher.xml', content: normalize(icLauncherLegacy) },
  { path: 'app/src/main/java/com/modbuslab/android/ModbusEngine.kt', content: normalize(modbusEngineKt) },
  { path: 'app/src/main/java/com/modbuslab/android/MainActivity.kt', content: normalize(mainActivityKt) },
  { path: 'app/src/main/assets/index.html', content: normalize(mobileIndexHtml) },
  { path: 'build_apk.bat', content: normalize(buildApkBat), crlf: true },
  { path: '.github/workflows/build-apk.yml', content: normalize(githubWorkflowYml) },
  { path: 'README_ANDROID.md', content: normalize(readmeAndroidMd) },
];
