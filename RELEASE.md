# 独立版本差异与发布确认

| 项目 | 私人版本 | 独立候选版 |
|---|---|---|
| 云端连接 | 内置项目 | 空配置启动，设备引导或部署时配置 |
| 名称与界面 | 私人品牌 | Study OS，保留原中文布局与业务模块 |
| 数据库 | 既有初始化与迁移 | 保留原四个文件，追加关联记录同属一个账号的约束及业务表授权 |
| 发布内容 | 仓库根目录可用 | 独立构建静态文件到 dist，测试与审计文件在站点外 |
| Git | 原有历史 | 源码包无 .git，从新根提交开始 |
| 依赖 | CDN 主版本 | 固定 Supabase JS 与 MathJax 版本 |

## 建立独立私有仓库

用空目录解压源码包，进入 study-os。确认当前目录不是任何其他 Git 工作树。执行以下命令前先在 GitHub CLI 登录自己的账号。首次提交的作者显示名和邮箱由维护者确认，可使用 GitHub noreply 邮箱。

```sh
git init -b main
git add .
git diff --cached --stat
git commit -m "Prepare Study OS independent release candidate"
gh repo create sp258/study-os --private --source=. --remote=origin --push
```

## 公开前清单

- [x] 核对提交署名，替换原两枚图标，保存 SVG 源及第三方声明。
- [x] 维护者已确认第一方授权权利，根目录 LICENSE 使用标准 MIT 正文，署名 Copyright (c) 2026 Aquarius。第三方声明和两份上游许可证随包保留。
- [ ] 核验独立测试部署已应用第六个最小权限迁移。
- [ ] 经维护者确认后重建历史，复核作者及提交者邮箱、旧引用与新提交 CI。
- [ ] 检查首个提交、公开文档、配置、Git 作者信息和压缩包文件清单。
- [ ] 在新测试项目验收邮件注册、跨账号访问、真实 Storage 签名、两设备同步及部署更新。
- [ ] 在手机系统安装、平板及桌面浏览器验收，并复核 TEST-RESULTS.md 中待验项。
- [ ] 确认独立仓库为 Private，配置私下报告安全问题的渠道。
- [ ] 维护者明示批准后再公开及使用申请材料。

## English project description

Study OS is a self-hostable study workspace with a Chinese interface. It combines daily vocabulary assessments, spaced review, a photo-based mistake notebook, mathematical typesetting, related exercises, study timers, check-ins and a weekly timetable. Each deployment can connect to its own Supabase project. The project includes database migrations and automated tests for learning workflows and account isolation. This independent release is being prepared for maintainer review.
