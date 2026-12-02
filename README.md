# Cloud4Mac

网易云音乐的 macOS 桌面客户端，带**双人 / 多人一起听**、个人主页和歌曲评论。

基于 [Music Party](https://github.com/tabidachinokaze/music-party)（AGPL-3.0）改名并扩展。
双人房间协议部分翻译自 [Enji](https://github.com/MCDFsteve/Enji)（MIT）。

> 非官方客户端。与网易、Music Party 作者、Enji 作者均无隶属关系。

---

## 下载

见 [Releases](https://github.com/Ky1e1337/cloud4mac/releases)。

| 文件 | 芯片 |
|---|---|
| `cloud4mac-<版本>-mac-arm64.dmg` | Apple 芯片（M1 / M2 / M3 / M4） |
| `cloud4mac-<版本>-mac-x64.dmg` | Intel 芯片 |
| `cloud4mac-<版本>-mac-{arch}.zip` | 免安装，解压即用 |
| `SHA256SUMS.txt` | 四个文件的校验值，下载后请核对 |

不确定芯片：左上角  →「关于本机」。显示 Apple M 系列选 arm64，显示 Intel Core 选 x64。

**系统要求**：macOS 12 或更高。

**关于 Intel 版**：x64 构建在 Apple 芯片机器上通过 Rosetta 2 验证过（能启动、
界面完整、播放与房间同步正常），但没有在真实 Intel Mac 上运行过。

---

## ⚠️ 关于代码签名

**这个应用没有签名，也没有经过 Apple 公证。**

没有 Apple Developer 账号（$99/年），所以无法做 Developer ID 签名。这意味着
macOS 的 Gatekeeper 会拦截首次打开 —— 这是系统的正常行为，不是文件损坏。

**首次打开的方法（任选其一）**

方法一，右键打开：

1. 把 `Cloud4Mac.app` 拖进「应用程序」
2. 在 Finder 里**右键**点它（或按住 Control 点），选「打开」
3. 弹窗里再点一次「打开」

只需做一次，之后双击即可。

方法二，命令行去掉隔离标记：

```bash
xattr -dr com.apple.quarantine /Applications/Cloud4Mac.app
```

方法三，系统设置里放行：

「系统设置 → 隐私与安全性」拉到底，点「仍要打开」。

**如何自行验证文件没被改过**（比信任任何人都可靠）：

```bash
shasum -a 256 cloud4mac-<版本>-mac-arm64.dmg
```

把输出和 Release 页里的 `SHA256SUMS.txt` 对照。不一致就不要装。

**如何自行编译**（如果你不想用别人的二进制）：

```bash
git clone https://github.com/Ky1e1337/cloud4mac.git
cd cloud4mac
pnpm install
pnpm build
pnpm exec electron-builder --mac dir
```

产物在 `dist/mac-arm64/Cloud4Mac.app`。自编译的版本没有 quarantine 标记，
不需要上面的放行步骤。

---

## 功能

**播放**

- 网易云音乐播放：搜索、歌单、专辑、歌手、每日推荐、私人漫游
- 歌词（含翻译）、播放队列、音量、播放模式
- 本地文件播放、音频试听

**一起听**

- 双人房间：加入、共享列表、成员、聊天、切歌、暂停、拖动进度
- 多人匹配房间
- 房间内实时同步（走网易云信聊天室推送，2 秒轮询兜底）
- 播放页的共听舞台（参与者头像浮在封面上）

**其他**

- 个人主页：听歌统计、听歌排行（最近一周 / 所有时间）
- 歌曲评论：热门评论、最新评论、发表、删除自己的评论
- 私信、云盘、桌面歌词、菜单栏控制

---

## 已知限制

- **没有 Apple 签名和公证**，首次打开需按上面的步骤放行。
- **Intel 版未在真实 Intel 机器上验证**，仅在 Rosetta 2 下测试。
- **双人房间没有心跳**。长时间挂在房间里可能被服务端踢出，重新加入即可。
- **多人房间未完整测试**。双人房间是主要目标，多人匹配的路径来自上游，未逐一验证。
- **评论只能发文字**，暂不支持表情和图片。
- 网易云的私有接口随时可能变，失效时需要跟进。

---

## 技术说明

Electron + React + TypeScript。

双人房间的播放状态由一个纯状态机管理（`src/renderer/src/duo-room.ts`），
不直接操作播放器、不发网络请求，因此可以脱离界面单独测试：

```bash
pnpm vitest run tests/duo-room.test.ts
```

15 个用例，其中 10 个直接来自参考实现 Enji 的测试，另外 5 个覆盖本项目
遇到过的真实问题（自己的命令回显、历史重放、切歌请求、进度跳变）。

---

## 许可证

**AGPL-3.0-only**。这不是可选条款，是本项目继承自上游的许可证。

你必须遵守的部分：

- 分发二进制时，同时提供完整对应源码，包括你自己的修改
- 保留所有版权声明
- 不能附加额外限制（比如要求付费才能运行）

详细的上游来源与修改记录见 [NOTICE.md](NOTICE.md)，
第三方组件见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## 致谢

- [tabidachinokaze/music-party](https://github.com/tabidachinokaze/music-party) —
  本项目的上游，AGPL-3.0
- [tabidachinokaze/folium-mod-music-party](https://github.com/tabidachinokaze/folium-mod-music-party) —
  聊天输入框、私信通知、成员推荐的来源
- [MCDFsteve/Enji](https://github.com/MCDFsteve/Enji) — 双人房间状态机的参考实现
- [neteasecloudmusicapienhanced](https://github.com/neteasecloudmusicapienhanced/api) —
  网易云 API

## 免责

仅供学习和个人使用。请使用自己的账号，不要用本工具做违反网易云服务条款的事。
