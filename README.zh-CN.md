# Study OS

Study OS 把每日新词考核、四档掌握程度、记忆诊断、旧词间隔复习、错题照片、AI 分析回填、MathJax 公式与变式训练放进同一个学习工作台。首页提供学习计时、统计、每日打卡和学校课程表。界面沿用 v3 Alpha 1.9.1 的中文布局。

## 从空项目安装

1. 新建独立的 Supabase 项目（PostgreSQL 15 或以上），开启邮箱密码登录。把 Auth 的站点地址和允许的重定向地址设为本次部署的地址。
2. 在该项目 SQL Editor 中依次执行完整文件。顺序为 `supabase_setup.sql` → `supabase_migration_v1.7.sql` → `supabase_migration_v1.9.sql` → `supabase_migration_v1.9.1.sql` → `supabase_migration_release.sql` → `supabase_migration_table_privileges.sql`。已完成前五步的独立安装可单独执行第六步，清理基础表上过宽的默认权限。某步报错时先处理错误，再继续下一步。
3. 在项目根目录运行 `sh build.sh`。本机预览运行 `python3 -m http.server 8000 --bind 127.0.0.1 --directory dist`，在浏览器打开 http://127.0.0.1:8000。
4. 首次打开时填写自己的 HTTPS 项目地址和 sb_publishable_ 开头的公开密钥。注册账号，若开启邮箱验证，先确认邮件再登录。第二台设备使用相同项目和账号即可同步。设备配置可在退出登录后更换。
5. 若需全站统一配置，复制 config.example.js 为 config.local.js，填入自己的公开配置，再执行 `STUDY_OS_CONFIG_FILE=config.local.js sh build.sh`。该文件已被 Git 忽略。管理员密钥、数据库密码和传统 JWT 均不适用于这个输入框。

## 独立部署与测试

在 Netlify 新建站点，手动部署刚构建的 dist 目录；也可连接独立仓库，构建命令填 sh build.sh，发布目录填 dist。复制新站 HTTPS 地址，更新上述 Auth 地址。首次在线访问后按浏览器提示安装 PWA。离线缓存覆盖应用外壳，登录、图片和云端读写需要网络。找不到客户端时检查 CDN 连接，登录后提示迁移缺失时核对 SQL 执行顺序。

前端使用原生 HTML、CSS、JavaScript，后端使用 Supabase Auth、PostgreSQL 与私有 Storage。运行 `node --test tests/*.test.cjs` 可执行自动化测试。原生数据库测试、浏览器环境参数见英文 README，验收结果见 TEST-RESULTS.md。

浏览器保存会话与可选公开配置。照片和学习记录写入所选项目。用户主动将照片交给外部 AI 服务时，该服务会收到所选材料。公共 CDN 提供运行库。发布前请查看 AUDIT.md 和 RELEASE.md。

## 项目历程

项目源于个人背单词、整理错题和记录学习进度的实际需求。最早可查的提交于 2026 年 10 月 11 日导入已有的 v3 Alpha 1.8。此后 4 个已合并的私人 PR 记录了功能迭代、错误修复与回归测试，直至 Alpha 1.9.1。首次公开发布日期要等维护者批准并实际发布后记录。[完整开发时间线](docs/DEVELOPMENT_HISTORY.md) · [维护计划](ROADMAP.md)

## 许可证

Study OS 的第一方代码、SQL、测试和文档采用 [MIT 许可证](LICENSE)。版权声明为 Copyright (c) 2026 Aquarius。第三方组件保留各自的许可证和版权声明，详见[第三方声明](THIRD_PARTY_NOTICES.md)。
