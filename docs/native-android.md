# Android App（Capacitor）

现有 React/PWA 代码用 Capacitor 包成原生 Android 壳，不重写业务逻辑。

- App 名称：`KillQuestion`
- 包名：`com.zmfk.killquestion`
- Web 目录：`dist`
- 最低 Android：8.0（API 26）

## 构建 Debug APK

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
- **Android APK**：真正安装到系统，能上架/分发，但每次改 Web 代码都要重新 `native:sync` + 打包；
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

- 生成自己的 keystore，不要提交到 Git；
- 用 `bundleRelease` 出 AAB；
- 配置应用图标/启动图（本仓库已从 `public/icon-512.png` 生成 KQ 图标和品牌绿启动图）；
- 配置隐私政策、账号删除入口；
- 国内应用商店通常需要软著/备案，按商店要求准备。
