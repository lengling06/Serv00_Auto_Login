# Serv00 - SSH 自动登录保活脚本

通过 SSH 定期连接 Serv00 服务器完成登录保活，不依赖 DevilWEB 网页前端结构，也不需要下载 Puppeteer / Chromium，更快更稳定，并支持通过 **Server酱** 推送每次运行的汇总结果。

## 使用方法

### 1. 配置账号（必填）
在 GitHub 仓库中，进入右上角 `Settings` → 侧边栏 `Secrets and variables` → `Actions` → `New repository secret`，创建一个名为 `ACCOUNTS_JSON` 的 `Secret`（与原网页版格式完全兼容，无需修改已有配置）：

```json
[
  { "username": "qinshihuang", "password": "linux.do", "panelnum": "0" },
  { "username": "zhaogao", "password": "daqinzhonggong", "panelnum": "2" },
  { "username": "heiheihei", "password": "shaibopengke", "panelnum": "3" }
]
```

> - `panelnum` 为面板编号（即注册邮件中 `panel*.serv00.com` / `s*.serv00.com` 中的 `*` 数值），脚本会自动拼接为 `s{panelnum}.serv00.com:22`。
> - 也支持可选字段 `host`（自定义服务器地址）、`port`（默认 `22`）、`privateKey` 与 `passphrase`（若账号开启了 2FA，请改用 SSH 私钥）。
> - 默认每月的 1 号和 15 号自动运行一次，也可以在 Actions 页面手动触发。若有任意账号登录失败，工作流会自动标红以提醒排查。

### 2. 配置 Server酱 通知（可选）
在同一个 `Secrets and variables` → `Actions` 页面添加以下 Secret，即可在每次运行结束后收到成功/失败汇总通知（未配置时自动跳过）：

- `SERVERCHAN_SENDKEY`：填入你的 Server酱 SendKey（自动兼容 Server酱 Turbo 的 `SCT...`、Server酱³ 的 `sctp...`、Server酱 Max 的 `scx-...`，也支持直接填完整推送 URL）

## 本地测试

```bash
npm install
# 创建本地 accounts.json（已在 .gitignore 中忽略，不会提交）或通过环境变量 ACCOUNTS_JSON 传入
node login.js
```

## 贡献
|姓名|主页|内容|
| :------------: | :------------: | :------------: |
|linzjian666|https://github.com/linzjian666|增加多面板支持|

## 参考信息
|  名称 |来源|地址|
| :------------: | :------------: | :------------: |
|Limkon|Github|https://github.com/Limkon|
