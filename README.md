# dsh-go-agy-quota（反重力助手）

[English](README.en.md)

在手机 **DSH Go** 里用 Google Antigravity (`agy`) 时，查剩余额度、记斜杠命令、开关本地 Skill 都不太顺手，就做了这个挂在输入框上方的小工具条。

<p align="center">
  <img src="docs/strip.jpg" width="540" alt="输入框上方额度状态条" />
</p>
<p align="center">
  <img src="docs/quota-sheet.jpg" width="48%" alt="额度详情弹层" />
  &nbsp;
  <img src="docs/skills-sheet.jpg" width="48%" alt="指令与技能弹层" />
</p>

## 功能

- **输入框状态条**：常驻显示 5 小时与 7 天周额度迷你进度条；每轮对话结束后附带 5 分钟 Prompt Cache 余温倒计时（`热5m … ⏳1m`，满 5 分钟自动停表，空闲不轮询）。
- **周额度消耗预估**：点开面板查看重置时间，周额度条上会用斜纹标出“把当前剩余 5h 跑完预计占多少周额度（`当前% → 跑满后%`）”；若周额度不够撑完本轮 5h 则改用红斜纹提示，换算比例按实际对话余量在本地自动校准。
- **断网与节点检查**：切回前台时测一下 Google 连通性；忘开代理或误连不支持地区（如香港节点报 `location` 错误）时提前提醒，减少断网唤醒触发 `MODEL_PLACEHOLDER_M427` 会话卡死。
- **快捷指令与 Skill 开关**：
  - 点按填入 `/compact`、`/plan`、`/boost` 等 10 条常用指令（同步复制到剪贴板）；
  - 直接启停本地插件与独立 Skill（`~/.gemini/config/plugins/*`、`skills/*`、项目 `.agents/skills/*`），内置了按需触发版 [Ponytail](https://github.com/DietrichGebert/ponytail)（马尾辫 v5.4，MIT）。
- **弱网唤醒让位**：切换或唤醒会话时先渲染本地缓存，延迟 `2.8s` 再调 `agy usage --json`，避开主会话 `agy acp` 启动时的模型目录握手。
- **本地只读**：仅在本机调用 `agy usage --json` 读取额度比例与重置时间，不读写账号凭证与对话内容。

## 安装

**1. 手机端本地导入**  
到 [Releases](https://github.com/qqw410440-tech/dsh-go-agy-quota/releases) 下载最新 `.tgz` 包，在 DSH Go **设置 → 插件 → 已安装 → 从本地导入** 选择该文件即可。

**2. 命令行安装**
```bash
# 从 GitHub 仓库安装
dsh plugin --profile web add github:qqw410440-tech/dsh-go-agy-quota

# 卸载
dsh plugin --profile web remove dsh-go-agy-quota
```

*(上架 DSH Go 插件市场后，也可直接在市场内搜索 `dsh-go-agy-quota` 安装。)*

## 环境要求

- 主机已安装并登录官方 Antigravity CLI（终端可执行 `agy usage --json`）
- DSH `>=0.2.1-rc.2 <0.3.0-0 || >=0.3.0-alpha.1 <0.4.0-0`，Node.js `>=20`

---

> 说明：本项目在安卓端通过 DSH Go + Antigravity 协作完成，文档由作者梳理并经 AI 润色。开源协议：[MIT](LICENSE)。
