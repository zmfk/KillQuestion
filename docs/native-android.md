# Android App（Capacitor）

现有 React/PWA 代码用 Capacitor 包成原生 Android 壳，不重写业务逻辑。

- App 名称：`KillQuestion`
- 包名：`com.zmfk.killquestion`
- Web 目录：`dist`
- 最低 Android：8.0（API 26）

## 本地构建（调试）

调试包只在本机开发时用，不要发给别人：签名用的是本机 debug keystore，Android 每次换签名都装不上旧版。

环境：

- Node.js 24+（`@capacitor/cli` 的 engines 就是 `>=24`；它直接加载 `capacitor.config.ts`，靠 Node 自带的类型剥离，Node 20 会在 `cap sync` 那一步直接报错退出）
- Android Studio（含 JDK 21）
- Android SDK Platform 37 / Build Tools 36+
- 项目路径尽量不要有中文；当前 Windows 中文路径通过 `android.overridePathCheck=true` 兼容

命令：

```bash
npm install
npm run native:sync
```

然后：

```bash
cd android
.\gradlew.bat assembleDebug
```

APK：

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

当前仓库里有一份可直接安装的调试包：

```text
android/releases/KillQuestion-debug.apk
```

安装：

```bash
adb install -r android/releases/KillQuestion-debug.apk
```

或在手机上打开 APK（需要允许“安装未知来源应用”）。

## 发布签名（固定密钥）

分发给别人的 APK 必须是**固定发布密钥签名的 release 包**：

- 密钥文件：`android/releases/keystore/killquestion-release.jks`（整个目录 git 忽略，**不能进仓库**）
- alias：`killquestion`，store/key 口令同一份（PKCS12）
- 口令与本机备份：`android/releases/keystore/password.txt`、`ANDROID_KEYSTORE_BASE64.txt`
- 一定要把 `.jks` 和口令另存一份到安全的地方；丢失后新包无法覆盖安装旧包，只能卸载重装。

CI 从仓库 Secrets 取签名材料（Settings → Secrets and variables → Actions）：

| Secret | 值 |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | `.jks` 的 base64（单行，存在 `ANDROID_KEYSTORE_BASE64.txt`） |
| `ANDROID_KEYSTORE_PASSWORD` | keystore 口令 |
| `ANDROID_KEY_ALIAS` | `killquestion` |
| `ANDROID_KEY_PASSWORD` | key 口令 |

缺任意一个，`.github/workflows/android.yml` 的「检查签名密钥」一步直接失败，不会退回随机 debug 签名。tag 构建会出 `KillQuestion-<版本>.apk`、用 `apksigner verify` 校验签名后再挂到 Release。

本地要出同签名的 release 包，先把环境变量设上再构建（PowerShell）：

```powershell
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = 'C:\Users\A\AppData\Local\Android\Sdk'
$env:ANDROID_KEYSTORE_PATH = (Resolve-Path 'android/releases/keystore/killquestion-release.jks').Path
$env:ANDROID_KEYSTORE_PASSWORD = (Get-Content 'android/releases/keystore/password.txt' -Raw).Trim()
$env:ANDROID_KEY_ALIAS = 'killquestion'
$env:ANDROID_KEY_PASSWORD = $env:ANDROID_KEYSTORE_PASSWORD

npm run native:sync
cd android
.\gradlew.bat assembleRelease
```

产物在 `android/app/build/outputs/apk/release/app-release.apk`。四个环境变量缺一个就是 unsigned 包（装不上），这是故意的。

## 更新检查

页脚显示当前版本号（构建时从 `package.json` 注入），旁边有「检查更新」：

- 读 GitHub 最新 Release 的 tag（`https://api.github.com/repos/zmfk/KillQuestion/releases/latest`），与当前版本按 semver 比较；
- 安卓端启动时每天自动查一次，有新版时底部提示，点「下载 APK」交给系统浏览器下载，下载完覆盖安装即可，数据会保留（签名固定）；
- 网页版点按钮才查，有新版提示刷新页面；PWA 的 service worker 本来就会自动更新；
- 不自动下载、不应用内安装；没有更新或查询失败时静默，手动点才显示原因。

## 国内构建加速

`android/init.gradle` 给所有工程和 buildscript 加了阿里云镜像：

```bash
cd android
gradle -I init.gradle assembleDebug
```

Gradle 9.8.2 / AGP 9.4.1 是 Capacitor 9 模板的默认组合；国内下载 Gradle 可以用腾讯镜像：

```bash
https://mirrors.cloud.tencent.com/gradle/gradle-9.8.2-all.zip
```

## 和 PWA 的关系

- **PWA**：浏览器“添加到主屏幕”，自动更新，不用安装包；
- **Android APK**：真正安装到系统，能上架/分发，但每次改 Web 代码都要重新 `native:sync` + 打包；应用内「检查更新」只提示并给出新版 APK 下载链接；
- 两者共用同一个 Supabase 后端和账号。

## iOS

iOS 需要 macOS + Xcode 才能构建。Windows 上可以先保留 PWA；有 Mac 后再：

```bash
npm install @capacitor/ios
npx cap add ios
npx cap sync ios
npx cap open ios
```

App Store 需要 Apple Developer 账号（$99/年），且纯 WebView 壳可能被 4.2 条款拒；建议后续补原生能力（离线题库、分享、推送、生物识别锁）。

## 上架前

- 发布 keystore 已经固定（见上），继续保管好，不要提交到 Git；上架也用同一把；
- 用 `bundleRelease` 出 AAB；
- 配置应用图标/启动图（本仓库已从 `public/icon-512.png` 生成 KQ 图标和品牌绿启动图）；
- 配置隐私政策、账号删除入口；
- 国内应用商店通常需要软著/备案，按商店要求准备。
