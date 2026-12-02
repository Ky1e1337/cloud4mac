# 更新日志

## 1.0.0 — 首次发布

Cloud4Mac 基于 [Music Party](https://github.com/tabidachinokaze/music-party) `v0.13.1`
（commit `fcab14d`）改名并扩展。以下是相对上游的改动。

### 新增：双人一起听

上游只实现了多人匹配房间。本版补上双人房间（`/api/listen/together/*`）：

- 房间识别、共享列表、成员、聊天
- 播放状态机 `src/renderer/src/duo-room.ts`，翻译自
  [Enji](https://github.com/MCDFsteve/Enji)（MIT）
- 播放命令经网易云信聊天室实时推送，2 秒轮询作为兜底
- 房间内切歌、暂停 / 继续、拖动进度

### 新增：其他功能

- **个人主页**：听歌统计、听歌排行（最近一周 / 所有时间），数据取
  `user_detail` 与 `play_record`
- **歌曲评论**：热门 + 最新、分页加载、发表评论、删除自己的评论
- **共听舞台**：正在播放页显示房间参与者头像

### 改名

- 应用名、bundle id（`io.github.ky1e1337.cloud4mac`）、DMG 布局、托盘与系统菜单
- 四种界面语言（en / zh-CN / zh-TW / ja）的文案
- 自动更新源指向本仓库，不再提供上游的 Music Party 构建
- 首次启动迁移旧的 `Music Party` 数据目录，登录状态不丢

### 修复的问题

这些是在双人房间的实测中逐个定位的，均带回归测试：

| 现象 | 根因 |
|---|---|
| 每隔十几秒进度回跳 | 服务端 `progress` 是命令发出时的快照，被当成实时值；改用 `serverSeq`（毫秒时间戳）推算 |
| 暂停后自己又播放 | 轮询每轮无条件 `setListening(true)`，触发强制对齐 |
| 轮询异常时突然暂停 | catch 分支里直接 `audio.pause()`；读取失败不等于房间停止 |
| 切歌后本地不跟随 | 发 `GOTO` 时把目标歌当已知状态，导致自己的回显被当作旧消息丢弃 |
| 切歌报「参数不合法」 | 命令白名单缺 `PROGRESS` / `NEXT` / `PREVIOUS` |
| 进度条卡在 `duration-100` | 显示用的是房间推算值并被截断；改为以本地音频为准 |
| 拖动时频闪 | 先发命令后更新本地；改为先本地生效并加 2.5 秒保护窗 |
| 命令归属误判 | IM 推送的 `user` 字段为空，自己的命令被当成别人的 |
| 连接时重放历史命令 | 聊天室会重放近期消息；过滤 30 秒以上的旧命令 |

### 测试

`tests/duo-room.test.ts` 共 15 个用例：

- 10 个直接来自参考实现 Enji 的测试
- 5 个覆盖上述真实问题

```bash
pnpm vitest run tests/duo-room.test.ts
```

### 构建产物

- `mac-arm64`：Apple 芯片，本机原生测试
- `mac-x64`：Intel 芯片，在 Apple 芯片机器上通过 Rosetta 2 验证
  （能启动、界面完整、播放与房间同步正常），未在真实 Intel Mac 上运行

### 已知限制

- 没有 Apple 代码签名与公证，首次打开需右键 → 打开
- 双人房间未接入心跳，长时间挂机可能被踢
- 多人房间未完整验证
- 评论只支持纯文字

### 许可

AGPL-3.0-only，继承自上游。上游来源与修改记录见 [NOTICE.md](NOTICE.md)。
