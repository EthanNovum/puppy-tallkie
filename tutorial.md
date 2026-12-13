# Puppy Talkie 部署教程：Netlify + Supabase

> 适用版本：`output/app_cloud`（云端版）
> 原本地演示版保留在 `output/app`，没有被修改。
>
> 目标：把 Puppy Talkie 部署成一个可公开访问的 Web 应用，前端在 Netlify，登录/数据库/聊天代理在 Supabase，不需要自己维护服务器。

---

## 0. 最终架构

```
用户浏览器
   │
   ├─ Netlify
   │    └─ React + Vite 构建出的静态站点（SPA）
   │
   ├─ Supabase Auth
   │    └─ 邮箱密码登录 / 邮件魔法链接 / 登录态刷新
   │
   ├─ Supabase Postgres + RLS
   │    ├─ characters       6 只预设角色 + 以后的自定义角色
   │    ├─ chat_sessions    每个用户的会话
   │    └─ messages         用户消息 + AI 回复
   │
   └─ Supabase Edge Function `chat`
        ├─ 校验用户 JWT
        ├─ 查会话归属 + 最近 20 条上下文
        ├─ 流式调用 DeepSeek
        └─ 完整结束后写入 assistant 消息
```

关键原则：

1. 浏览器里只有 **Supabase URL + anon/publishable key**。
2. `service_role` / secret key 和 `LLM_API_KEY` **只存在 Edge Function secrets**。
3. 所有用户数据访问都经过 Supabase RLS，不靠前端隐藏按钮。
4. 聊天回复只有收到完整结束信号才写库，断流不会保存半截内容。

预计时间：第一次部署约 **60–90 分钟**（不含等邮件/域名生效）。

### 快速路线

1. 建 Supabase 项目（第 3 节）
2. SQL Editor 执行 `supabase/migrations/20261212000000_init.sql`（第 4 节）
3. 配置 Auth 的 Site URL / Redirect URLs（第 5 节）
4. 设置 Edge Function secrets 并部署 `chat`（第 6 节）
5. 本地前端填 `.env.local`，跑通登录和聊天（第 7 节）
6. 部署到 Netlify（第 8 节）
7. 把 Netlify 域名回填到 Supabase Auth 和 `ALLOWED_ORIGINS`（第 9 节）
8. 按验收清单逐项检查（第 10 节）

---

## 1. 前置条件

| 需要 | 说明 |
|---|---|
| Node.js 20+ | `node -v` 确认；Netlify 也使用 Node 20 |
| Supabase 账号 | 免费版即可开始 |
| Netlify 账号 | 免费版即可 |
| DeepSeek API Key | 或其他 OpenAI 兼容接口的 key |
| Git / GitHub | 推荐，用于 Netlify 自动部署 |
| Supabase CLI | 用 `npx supabase` 即可，不必全局安装 |
| Docker | **不需要**；部署函数时用 `--use-api` |

检查本地环境：

```bash
node -v
npm -v
npx supabase --version
```

---

## 2. 准备代码仓库

当前 `app_cloud` 目录还不是 Git 仓库。建议把它单独初始化成一个仓库，不要把课程资料一起提交。

```bash
cd beijing_camp_1212/puppy_talkie/output/app_cloud

git init
git add .
git status --short
```

确认 `git status` 里**没有**以下内容：

- `frontend/node_modules/`
- `frontend/dist/`
- `frontend/.env.local`
- `supabase/.env.functions`

这些都已经写进 `.gitignore`。如果看到了，先检查 `.gitignore`，不要把密钥提交上去。

提交：

```bash
git commit -m "feat: Puppy Talkie cloud version (Netlify + Supabase)"
```

推送到 GitHub（任选一种）：

```bash
# 如果安装了 GitHub CLI
gh repo create puppytalkie --private --source=. --remote=origin --push
```

或者：在 GitHub 网页新建仓库，然后按页面提示：

```bash
git remote add origin git@github.com:<你的用户名>/puppytalkie.git
git branch -M main
git push -u origin main
```

> 如果仓库根目录是 `app_cloud`，Netlify 的 Base directory 要填 `frontend`。后文会再说明。

---

## 3. 创建 Supabase 项目

### 3.1 新建项目

1. 打开 [supabase.com/dashboard](https://supabase.com/dashboard)。
2. 点击 **New project**。
3. 选择组织，填写：
   - **Name**：`puppy-talkie`
   - **Database Password**：生成一个强密码并保存好（后面 `supabase db push` 会用到）
   - **Region**：建议 **Southeast Asia (Singapore)** 或 **Northeast Asia (Tokyo)**，国内访问延迟相对低
   - **Plan**：Free
4. 创建后等待 1–2 分钟，直到项目状态变为可用。

### 3.2 记录项目配置

进入 **Project Settings → API**（新版界面可能叫 **API Keys**），记录：

| 配置 | 用途 | 是否可以暴露给浏览器 |
|---|---|---|
| **Project URL** | 前端和 Edge Function 访问 Supabase | ✅ 可以 |
| **anon public key** / **Publishable key** | 前端初始化 Supabase SDK | ✅ 可以 |
| **service_role key** / **Secret key** | Edge Function 服务端写入消息 | ❌ **绝对不能**放进前端 |

> 新版 Supabase 可能显示 `sb_publishable_...` 和 `sb_secret_...`。前端用 publishable key；secret key 只放服务端。本文后续统一叫 `anon key` 和 `service_role key`。

项目 Ref 在 URL 里：

```
https://supabase.com/dashboard/project/<project-ref>
```

记下 `<project-ref>`，后面 CLI 会用到。

---

## 4. 初始化数据库（表 + RLS + 预设角色）

### 4.1 用 SQL Editor 执行迁移

1. 打开 Supabase Dashboard → **SQL Editor**。
2. 新建查询。
3. 打开本地文件：

```
app_cloud/supabase/migrations/20261212000000_init.sql
```

4. 全选复制，粘贴到 SQL Editor，点击 **Run**。
5. 看到 `Success. No rows returned` 之类的成功提示即可。

这个迁移会做这些事：

- 创建 `profiles`、`characters`、`chat_sessions`、`messages` 四张表。
- 打开所有表的 Row Level Security。
- 创建“用户只能读写自己的数据”的策略。
- 创建 `auth.users → profiles` 同步触发器。
- 创建每日消息计数函数 `count_user_messages_last_24h()`。
- 写入 6 只预设角色的**真实 system prompt**（不是占位文本）。
- 角色 ID 使用可读 slug：`mijang`、`dango`、`boss`、`wangcai`、`doudou`、`general`。

### 4.2 验证数据

在 SQL Editor 执行：

```sql
select id, name, species, sort_order
from public.characters
order by sort_order;
```

应该看到 6 行：

| id | name | species |
|---|---|---|
| mijang | 咪酱 | cat |
| dango | 团子 | cat |
| boss | 老板 | cat |
| wangcai | 旺财 | dog |
| doudou | 豆豆 | dog |
| general | 将军 | dog |

再确认 RLS 已开启：

```sql
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
order by tablename;
```

`profiles`、`characters`、`chat_sessions`、`messages` 的 `rowsecurity` 都应该是 `true`。

### 4.3 可选：用 Supabase CLI 执行迁移

如果你更喜欢 CLI，并且知道数据库密码：

```bash
cd app_cloud

npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase db push
```

> 如果已经用 SQL Editor 手动执行过，就不要再 `db push` 同一份迁移，避免重复操作。两种方式选一种。

### 4.4 以后修改角色提示词

云端版的角色数据以数据库为准，不再读取 `backend/characters.json`。修改提示词有两种方式：

- 直接在 SQL Editor 执行 `update public.characters set system_prompt = ... where id = 'mijang';`
- 或者新增一个 migration 文件，用 `insert ... on conflict (id) do update ...` 更新。

不要把已经执行过的 `20261212000000_init.sql` 当成“随时可以改的 seed 文件”反复编辑；已经上线的项目建议新增 migration。

---

## 5. 配置 Supabase Auth

### 5.1 开启 Email 登录

1. Dashboard → **Authentication → Providers**。
2. 确认 **Email** 已启用。
3. 建议开启 **Confirm email**（邮箱验证）。
   - 开启后：注册会先发确认邮件，点击后才能登录。
   - 关闭后：注册立即登录，适合快速演示，但不建议正式对外。

### 5.2 配置 Site URL 和 Redirect URLs

1. Dashboard → **Authentication → URL Configuration**。
2. **Site URL** 填你的正式站点，例如：

```
https://your-site.netlify.app
```

如果还没部署 Netlify，可以先填本地开发地址，部署后再回来改：

```
http://127.0.0.1:5173
```

3. **Redirect URLs** 加入以下地址（一行一个）：

```
http://127.0.0.1:5173/**
http://localhost:5173/**
https://your-site.netlify.app/**
https://your-custom-domain.com/**
```

说明：

- 邮件确认链接和魔法链接都会跳转到这些地址。
- 如果只填了 localhost，线上点邮件链接会跳回 localhost，这是最常见的问题之一。
- 自定义域名上线后，记得把正式域名加进去。

### 5.3 邮件发送（正式上线建议）

Supabase 自带的邮件服务适合测试，但：

- 发送频率限制较严。
- 送达率不如专业邮件服务。
- 可能进垃圾箱。

正式对外时，在 **Authentication → SMTP** 配置自定义 SMTP，例如 Resend、Amazon SES、SendGrid、Postmark。配置后建议测试：

- 注册确认邮件
- 魔法链接邮件
- 密码重置邮件（如果以后加）

### 5.4 登录方式说明

云端版前端已经支持：

- 邮箱 + 密码注册/登录
- 邮件魔法链接登录
- 登录态持久化与自动刷新
- 登出

注册时如果开启了 Confirm email，页面会提示“确认邮件已发送”；点击邮件里的链接后会回到 `/login` 并自动登录。

---

## 6. 部署聊天 Edge Function

### 6.1 为什么需要它

如果前端直接调用 DeepSeek：

- `LLM_API_KEY` 会出现在浏览器里，任何人打开 DevTools 就能偷走。
- 无法可靠地校验用户身份和会话归属。
- 无法在服务端统一做限流和消息落库。

所以聊天请求走 Supabase Edge Function：

```
浏览器 → Edge Function `chat` → DeepSeek
                │
                └─ 写 messages / 更新 chat_sessions
```

### 6.2 登录并关联项目

在 `app_cloud` 目录执行：

```bash
cd app_cloud

npx supabase login
npx supabase link --project-ref <project-ref>
```

`link` 过程中如果提示输入数据库密码，输入第 3 步保存的密码。

### 6.3 设置 Edge Function secrets

复制模板：

```bash
cp supabase/.env.functions.example supabase/.env.functions
```

打开 `supabase/.env.functions`，至少填这几项：

```env
LLM_API_KEY=sk-你的-deepseek-key
LLM_BASE_URL=https://api.deepseek.com/v1
LLM_MODEL=deepseek-chat
ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173,https://your-site.netlify.app
DAILY_MESSAGE_LIMIT=100
MAX_CONTEXT_MESSAGES=20
LLM_TIMEOUT_MS=90000
```

说明：

| 变量 | 作用 |
|---|---|
| `LLM_API_KEY` | DeepSeek 或兼容服务的 key，只在服务端 |
| `LLM_BASE_URL` | OpenAI 兼容接口地址，DeepSeek 是 `https://api.deepseek.com/v1` |
| `LLM_MODEL` | 模型名，例如 `deepseek-chat`；以你的账号实际可用模型为准 |
| `ALLOWED_ORIGINS` | 允许调用函数的网页来源，逗号分隔 |
| `DAILY_MESSAGE_LIMIT` | 每个用户 24 小时最多发多少条，默认 100 |
| `MAX_CONTEXT_MESSAGES` | 每次带给模型的最近消息数，默认 20 |
| `LLM_TIMEOUT_MS` | 上游请求超时，默认 90 秒 |

**不要**在这里写 `SUPABASE_URL`、`SUPABASE_ANON_KEY`、`SUPABASE_SERVICE_ROLE_KEY`。Edge Runtime 会自动注入这些值。

写入 secrets：

```bash
npx supabase secrets set --env-file supabase/.env.functions
npx supabase secrets list
```

确认列表里有 `LLM_API_KEY`、`LLM_BASE_URL`、`LLM_MODEL`、`ALLOWED_ORIGINS` 等。

> `supabase/.env.functions` 已被 `.gitignore` 忽略，不要提交。

### 6.4 部署函数

```bash
npx supabase functions deploy chat --use-api
```

- `--use-api`：让 Supabase 在云端打包，**不需要本地 Docker**。
- 如果你的机器已经安装 Docker，也可以不加这个参数。
- **不要**加 `--no-verify-jwt`。仓库里的 `supabase/config.jsonc` 已设置 `functions.chat.verify_jwt = true`，保持 JWT 校验开启。

部署成功后，Dashboard → **Edge Functions** 里应该能看到 `chat`。

### 6.5 验证函数已部署

用未登录请求测试（预期返回 401）：

```bash
curl -i -X POST "https://<project-ref>.supabase.co/functions/v1/chat" \
  -H "apikey: <你的-anon-key>" \
  -H "Authorization: Bearer <你的-anon-key>" \
  -H "Content-Type: application/json" \
  -d '{"session_id":"test","content":"hello"}'
```

如果返回 `401` 或“登录已过期”，说明函数已经能收到请求，并且 JWT 校验生效。完整的聊天测试放在前端联调阶段。

### 6.6 查看函数日志

Dashboard → **Edge Functions → chat → Logs**。

常见日志含义：

- `load session failed`：数据库查询失败，通常是迁移没执行或 RLS 配置异常。
- `insert user message failed`：RLS/外键问题，检查 `profiles` 是否有当前用户。
- `save assistant message failed`：service role 或数据库约束问题。
- `LLM 请求失败（HTTP 4xx/5xx）`：key、模型名、余额或上游服务问题。

### 6.7 Edge Function 限制

Supabase 免费版：

- 墙钟时间 150 秒 / 次（Pro 及以上 400 秒）
- CPU 时间约 2 秒（等待 LLM 返回不计入 CPU）
- 内存 256 MB
- 每月 500,000 次调用

聊天场景通常是“等待上游流式返回”，不消耗大量 CPU，免费额度足够小规模使用。不要在函数里做图片处理、PDF 解析等 CPU 重活。

---

## 7. 前端本地联调

### 7.1 配置环境变量

```bash
cd frontend
cp .env.example .env.local
```

编辑 `frontend/.env.local`：

```env
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<你的-anon-key>
```

注意：

- 变量名必须是 `VITE_` 开头，Vite 才会注入到浏览器。
- 不要放 `service_role`、`LLM_API_KEY`。
- `.env.local` 已被 `.gitignore` 忽略。

### 7.2 启动

```bash
npm ci
npm run dev
```

打开：

```
http://127.0.0.1:5173
```

### 7.3 本地验收流程

1. 首页能加载 6 只角色。
2. 点“查看人设”，能看到完整 system prompt。
3. 注册一个账号：
   - 如果开启了 Confirm email，去邮箱点确认链接。
   - 如果没开启，应该直接登录。
4. 登录后选一只角色开始聊天。
5. 输入消息，确认回复是逐字流式出现的。
6. 刷新页面，登录态保持。
7. 打开 `/settings`，确认邮箱显示正确，退出登录正常。
8. 再用第二个浏览器/无痕窗口注册另一个账号，确认看不到第一个账号的会话。
9. 在 375px 宽度下检查移动端布局。

如果聊天失败：

- 看浏览器 Network 里 `/functions/v1/chat` 的状态码。
- 401：登录过期或 JWT 校验失败。
- 403：`ALLOWED_ORIGINS` 没包含当前地址。
- 404：函数没部署，或函数名不是 `chat`。
- 503：Edge Function 没配置 `LLM_API_KEY`。
- 429：触发每日消息上限。
- 500：看 Edge Function Logs。

---

## 8. 部署到 Netlify

有两种方式，推荐第一种。

### 8.1 方式 A：GitHub 自动部署（推荐）

1. 确认代码已推到 GitHub。
2. 打开 [app.netlify.com](https://app.netlify.com) → **Add new site → Import an existing project**。
3. 选择 GitHub，授权并选中仓库。
4. 配置构建：

| 配置项 | 值 |
|---|---|
| Base directory | `frontend` |
| Build command | `npm ci && npm run build` |
| Publish directory | `dist` |

> `frontend/netlify.toml` 已经写了 `command`、`publish`、Node 20 和 SPA 重写。Netlify 读取 Base directory 下的 `netlify.toml`，所以通常会自动带出这些值。如果页面没有自动识别，就按上表手动填。

5. 添加环境变量（Site configuration → Environment variables）：

```
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<你的-anon-key>
```

作用域选 **All deploy contexts**（或至少 Production + Deploy previews）。

6. 点击 **Deploy site**。
7. 等待构建完成，打开分配的 `https://xxx.netlify.app`。

> Vite 的环境变量在**构建时**注入。修改 `VITE_*` 后必须重新部署，不能只刷新页面。

### 8.2 方式 B：Netlify CLI

如果不想连 GitHub，也可以本地构建后上传：

```bash
cd frontend

npm ci
cp .env.example .env.local   # 填好 Supabase URL / anon key
npm run build

npx netlify-cli login
npx netlify-cli init         # 首次：关联/创建站点
npx netlify-cli deploy --prod --dir=dist
```

说明：

- 这种方式上传的是 `dist` 静态产物。
- 本地 `.env.local` 在 `npm run build` 时生效；不要把 `.env.local` 提交到仓库。
- 如果以后用 CI 自动构建，仍然要在 Netlify 后台配置 `VITE_*` 环境变量。

### 8.3 方式 C：Netlify Drop（拖拽 `dist`，不是 `frontend`）

**不要直接拖 `frontend/` 源码目录。** Netlify Drop 不会替你执行构建，它只会把拖进去的文件夹当成静态文件发布。`frontend/index.html` 里引用的是 `/src/main.tsx`，浏览器无法直接运行 TypeScript，页面会空白或报错。

正确做法是先在本地构建，再拖构建产物：

```bash
cd frontend

# 1. 准备构建时环境变量
cp .env.example .env.local
# 编辑 .env.local，填入 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY

# 2. 安装依赖并构建
npm ci
npm run build

# 3. 把 frontend/dist 拖到 Netlify Drop
```

说明：

- Netlify Drop 上传的是 `frontend/dist`，不是 `frontend`。
- `VITE_*` 环境变量在 `npm run build` 时写入产物；Netlify Drop 不会问你环境变量。
- `frontend/public/_redirects` 会被 Vite 复制到 `dist/_redirects`，用于 SPA 刷新回退到 `index.html`。
- 拖拽部署没有 Git 自动部署，后续改代码要重新构建、重新拖。
- 部署完成后，记得把新的 Netlify 域名加入 Supabase Auth 的 Redirect URLs 和 `ALLOWED_ORIGINS`。
- 长期使用仍推荐 8.1 的 GitHub 自动部署。

### 8.4 验证 SPA 路由

Netlify 需要把所有前端路由回退到 `index.html`。`frontend/netlify.toml` 已经配置：

```toml
[[redirects]]
  from = "/*"
  to = "/index.html"
  status = 200
```

部署后测试：

- 直接打开 `https://your-site.netlify.app/chat`
- 直接打开 `https://your-site.netlify.app/settings`
- 刷新页面

如果出现 404，检查：

1. Base directory 是否是 `frontend`。
2. Netlify 是否读取到了 `frontend/netlify.toml`。
3. 或者在 Netlify UI 里手动添加同样的 redirect。

### 8.5 自定义域名（可选）

1. Netlify → **Domain management → Add a domain**。
2. 按提示配置 DNS。
3. HTTPS 证书会自动签发。
4. 上线后把正式域名加到 Supabase Auth 的 **Site URL / Redirect URLs**。
5. 把正式域名加到 Edge Function 的 `ALLOWED_ORIGINS`。

---

## 9. 回填线上地址（非常重要）

Netlify 部署完成后，拿到正式地址，例如：

```
https://puppytalkie.netlify.app
```

### 9.1 Supabase Auth

Dashboard → Authentication → URL Configuration：

- **Site URL**：改为 `https://puppytalkie.netlify.app`
- **Redirect URLs**：保留本地地址，并加入：

```
https://puppytalkie.netlify.app/**
```

如果绑定自定义域名，也一起加入。

### 9.2 Edge Function CORS

更新 `supabase/.env.functions` 里的 `ALLOWED_ORIGINS`：

```env
ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173,https://puppytalkie.netlify.app,https://your-custom-domain.com
```

重新写入：

```bash
npx supabase secrets set --env-file supabase/.env.functions
```

通常 secrets 更新后下一次请求就会生效；如果浏览器仍报 CORS，重新部署一次函数：

```bash
npx supabase functions deploy chat --use-api
```

### 9.3 Netlify 环境变量

确认 Netlify 的 `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` 与 Supabase 项目一致。改完环境变量后：

```
Deploys → Trigger deploy → Clear cache and deploy site
```

---

## 10. 上线验收清单

### 10.1 构建与部署

- [ ] `cd frontend && npm run build` 本地通过（`tsc --noEmit` + `vite build`）
- [ ] Netlify 构建日志没有 TypeScript / 依赖错误
- [ ] 首页、`/chat`、`/settings`、`/characters/mijang` 刷新都不 404
- [ ] `frontend/dist` 没有提交到 Git

### 10.2 登录

- [ ] 注册新账号
- [ ] 收到确认邮件（如果开启 Confirm email）
- [ ] 点击确认链接后回到 Netlify 域名并自动登录
- [ ] 邮箱密码登录正常
- [ ] 魔法链接登录正常
- [ ] 刷新页面登录态保持
- [ ] 退出登录后受保护页面跳转 `/login`

### 10.3 角色与聊天

- [ ] 角色墙显示 6 只角色
- [ ] 角色详情能看到完整 system prompt
- [ ] 开始聊天能创建会话
- [ ] 回复逐字流式输出
- [ ] 首条消息自动成为会话标题
- [ ] 会话可重命名、删除
- [ ] 失败后点“重试”不会重复插入用户消息
- [ ] 断流/刷新后不会出现半截 assistant 消息

### 10.4 数据隔离

用两个账号（正常窗口 + 无痕窗口）验证：

- [ ] A 看不到 B 的会话列表
- [ ] A 手动改 URL 访问 B 的 `/chat/<id>`，显示“会话不存在”或空
- [ ] 两个账号的消息互不可见
- [ ] 退出登录后无法访问 `/chat`

> 注意：在 Supabase SQL Editor 里查询默认使用 postgres 角色，会绕过 RLS，不能用它来验证“用户隔离”。请用两个真实登录账号测试。

### 10.5 安全

- [ ] `service_role` / secret key 没有出现在任何 `VITE_*` 变量里
- [ ] `LLM_API_KEY` 没有出现在 `frontend/dist` 里
- [ ] `ALLOWED_ORIGINS` 不是生产环境的 `*`
- [ ] Edge Function 没有加 `--no-verify-jwt`
- [ ] Supabase 表全部开启 RLS
- [ ] `.env.local` 和 `supabase/.env.functions` 没有提交到 Git
- [ ] DeepSeek 后台设置了预算/用量告警

检查前端产物：

```bash
cd frontend
grep -R "service_role\|LLM_API_KEY\|sk-" dist || echo "clean"
```

> `grep` 可能匹配到无关字符串，重点是确认没有真实密钥。

### 10.6 移动端

- [ ] 375px 宽度下角色墙可用
- [ ] 聊天页单栏正常
- [ ] 会话抽屉能打开/关闭
- [ ] 输入框、发送按钮不被遮挡

---

## 11. 运维与安全建议

### 11.1 密钥管理

- `service_role` 只存在 Supabase Edge Function 的自动注入环境里，不要复制到 Netlify。
- `LLM_API_KEY` 只存在 Supabase secrets。
- 如果 key 曾经出现在截图、聊天记录或提交历史里，立刻在 DeepSeek 后台轮换。
- 换 key 后执行：

```bash
npx supabase secrets set LLM_API_KEY=sk-新key
```

### 11.2 Supabase 免费版注意事项

- 免费项目长时间无活动会被暂停（通常 7 天），再次访问需要恢复。
- 免费版备份能力有限；正式业务建议升级 Pro（约 $25/月起，包含备份等能力）。
- 免费版 Edge Function 有调用次数/墙钟限制，适合小规模。
- 数据库接近 500MB 时需要清理或升级。

### 11.3 LLM 成本控制

- `DAILY_MESSAGE_LIMIT` 控制单用户每日消息数。
- 在 DeepSeek 后台设置预算告警/限额。
- `MAX_CONTEXT_MESSAGES` 越大，token 成本越高；默认 20 条是折中。
- 如果公开传播，建议再加 IP/用户级别的更细限流。

### 11.4 邮件送达率

- 正式上线建议接 Resend / SES / SendGrid 等 SMTP。
- 配好 SPF、DKIM、DMARC。
- 测试 QQ 邮箱、Gmail、Outlook 的收件情况。
- 如果用户收不到确认邮件，先检查垃圾箱和 Supabase Auth Logs。

### 11.5 数据与隐私

- 聊天内容存在 Supabase Postgres，注意隐私政策与数据保留策略。
- 自定义角色（P1）未来允许用户写 system prompt 时，需要额外防 prompt injection。
- 目前预设角色的提示词已包含健康边界与危机处理指引；修改时不要删掉。

### 11.6 更新角色提示词

在 SQL Editor：

```sql
update public.characters
set system_prompt = '新的提示词……'
where id = 'mijang';
```

或者新增 migration。更新后无需重新部署前端；下一次聊天会从数据库读取新 prompt。

### 11.7 数据库结构变更

不要直接在生产库手动改表后不记录。推荐：

```bash
# 本地新增 migration 文件
# supabase/migrations/20261213000000_add_something.sql

npx supabase db push
```

或者把 SQL 放到 SQL Editor 执行，并把文件提交到仓库，保证可追溯。

---

## 12. 常见问题（Troubleshooting）

### 12.1 页面白屏，控制台提示缺少 VITE_SUPABASE_URL

原因：前端构建时没有注入环境变量。

处理：

1. 本地：确认 `frontend/.env.local` 存在且变量名是 `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`。
2. Netlify：Site configuration → Environment variables 添加后，重新部署（Clear cache and deploy）。
3. 确认没有把变量写到根目录 `.env` 而 Vite 读不到（Vite 默认读 `frontend/` 下的 `.env.local`）。

### 12.2 Netlify 构建失败

检查：

- Node 版本是否为 20（`netlify.toml` 已设置 `NODE_VERSION=20`）。
- 是否使用了 `npm ci` 且 `package-lock.json` 存在。
- Base directory 是否是 `frontend`。
- 构建日志里第一条 TypeScript 错误。

本地先跑一遍：

```bash
cd frontend
rm -rf node_modules dist
npm ci
npm run build
```

### 12.3 刷新 `/chat` 或 `/settings` 出现 404

原因：Netlify 没有把未知路径回退到 `index.html`。

处理：

- 确认 `frontend/netlify.toml` 被读取。
- 或在 Netlify UI 添加 redirect：`/*` → `/index.html`，状态 200。
- 如果 Base directory 填错，Netlify 找不到 `netlify.toml`。

### 12.4 登录报 `Invalid API key` / `Invalid login credentials`

- `Invalid API key`：`VITE_SUPABASE_URL` 或 `VITE_SUPABASE_ANON_KEY` 填错，或用了别的项目的 key。
- `Invalid login credentials`：邮箱/密码错误，或用户还没确认邮箱。
- 修改环境变量后记得重新部署。

### 12.5 聊天报 CORS 错误

浏览器控制台类似：

```
Access to fetch at 'https://xxx.supabase.co/functions/v1/chat' ...
has been blocked by CORS policy
```

处理：

1. 把当前站点地址加入 `ALLOWED_ORIGINS`。
2. 重新执行：

```bash
npx supabase secrets set --env-file supabase/.env.functions
```

3. 如仍不生效，重新部署函数。
4. 确认地址没有多余斜杠，协议是 `https`。

### 12.6 聊天返回 401 “登录已过期，请重新登录”

- 用户 session 过期或被清除，重新登录。
- 确认前端请求带了 `Authorization: Bearer <access_token>`。
- 确认没有在函数部署时加 `--no-verify-jwt` 以外的错误配置。

### 12.7 聊天返回 503 “服务端未配置 LLM_API_KEY”

```bash
npx supabase secrets list
```

确认有 `LLM_API_KEY`。如果没有：

```bash
npx supabase secrets set LLM_API_KEY=sk-...
```

### 12.8 聊天返回 429

触发 `DAILY_MESSAGE_LIMIT`。可以：

- 等 24 小时
- 调大 `DAILY_MESSAGE_LIMIT`
- 或在数据库里删除测试消息

### 12.9 回复只有半截 / 一直转圈

可能原因：

- 上游 LLM 超时或被中断。
- Edge Function 达到 150 秒墙钟限制。
- 网络断开。

处理：

- 看 Edge Function Logs。
- 调小 `MAX_CONTEXT_MESSAGES` 或换更快的模型。
- 前端点“重试”会复用同一 `request_id`，不会重复插入用户消息。

### 12.10 SQL 报 `relation "public.characters" does not exist`

迁移没有执行，或执行到了别的项目/数据库。回到 SQL Editor 重新执行 `20261212000000_init.sql`，确认项目 Ref 一致。

### 12.11 注册后聊天报 RLS / 外键错误

可能是 `profiles` 没有当前用户那一行。检查：

```sql
select id, email from public.profiles order by created_at desc limit 5;
```

如果没有，确认 `handle_new_user` 触发器和 `auth.users` 触发器存在；也可以手动补：

```sql
insert into public.profiles (id, email)
select id, email from auth.users
on conflict (id) do nothing;
```

### 12.12 魔法链接跳回 localhost

Supabase Auth 的 **Site URL** 还是本地地址。

处理：

- Site URL 改成 Netlify 正式域名。
- Redirect URLs 加上 Netlify 域名。
- 重新发送魔法链接（旧链接不会自动变）。

### 12.13 收不到确认邮件

- 先看垃圾箱。
- Supabase 免费邮件服务有频率限制，连续注册可能被限流。
- 检查 Authentication → Logs。
- 正式使用请配置自定义 SMTP。

### 12.14 `supabase functions deploy` 报 Docker 相关错误

说明 CLI 想用本地 Docker 打包。直接加：

```bash
npx supabase functions deploy chat --use-api
```

### 12.15 `supabase db push` 要求数据库密码

使用第 3 步创建项目时保存的 Database Password。忘记了可以在 Supabase Dashboard → Project Settings → Database 重置。

---

## 13. 成本估算

以下为量级参考，具体以各平台当期价格为准：

| 项目 | 免费额度/价格 | 说明 |
|---|---|---|
| Netlify Free | 免费 | 静态托管、HTTPS、自动部署；小项目足够 |
| Supabase Free | 免费 | 500MB 数据库、50,000 MAU、500,000 Edge Function 调用；项目长期不活跃会暂停 |
| Supabase Pro | 约 $25/月 | 需要稳定运行、备份、更多资源时升级 |
| DeepSeek | 按 token 计费 | 短对话成本低；务必设预算告警和每日上限 |
| 域名 | 约 ¥50–100/年 | 可选；用 `*.netlify.app` 也可以先上线 |

对于课程演示/小范围内测，Netlify + Supabase 免费版 + 少量 LLM 调用基本可以控制在很低成本。

---

## 14. 命令速查

```bash
# 前端本地开发
cd app_cloud/frontend
cp .env.example .env.local
npm ci
npm run dev

# 前端生产构建
npm run build

# Supabase 登录/关联
npx supabase login
npx supabase link --project-ref <project-ref>

# 写入函数 secrets
npx supabase secrets set --env-file supabase/.env.functions
npx supabase secrets list

# 部署聊天函数（无 Docker）
npx supabase functions deploy chat --use-api

# 如果使用 CLI 管理数据库迁移
npx supabase db push
```

---

## 15. 可选：用 curl 做一次完整函数测试

先通过 Supabase Auth 的密码登录接口拿一个用户 JWT：

```bash
PROJECT_REF="<project-ref>"
ANON_KEY="<anon-key>"
EMAIL="you@example.com"
PASSWORD="your-password"

TOKEN=$(curl -s -X POST "https://${PROJECT_REF}.supabase.co/auth/v1/token?grant_type=password" \
  -H "apikey: ${ANON_KEY}" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"${EMAIL}\",\"password\":\"${PASSWORD}\"}" \
  | python3 -c "import sys,json; print(json.load(sys.stdin)['access_token'])")

echo "${TOKEN:0:20}..."
```

再创建一个会话（需要先拿到角色 ID，例如 `mijang`）：

```bash
SESSION_ID=$(curl -s -X POST "https://${PROJECT_REF}.supabase.co/rest/v1/chat_sessions" \
  -H "apikey: ${ANON_KEY}" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -H "Prefer: return=representation" \
  -d '{"character_id":"mijang"}' \
  | python3 -c "import sys,json; print(json.load(sys.stdin)[0]['id'])")

echo "session: ${SESSION_ID}"
```

调用聊天函数：

```bash
curl -N -X POST "https://${PROJECT_REF}.supabase.co/functions/v1/chat" \
  -H "apikey: ${ANON_KEY}" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{\"session_id\":\"${SESSION_ID}\",\"content\":\"你好呀\",\"request_id\":\"manual-test-1\"}"
```

应该看到类似：

```
data: {"type":"delta","content":"喵"}
data: {"type":"delta","content":"……"}
data: {"type":"done","message_id":"...","source":"llm"}
```

如果返回 JSON 错误，直接看前面的状态码和错误信息。

---

## 16. 与原版本的关系

| 项目 | 原 `output/app` | 新 `output/app_cloud` |
|---|---|---|
| 前端 | React + Vite | 同左，改用 Supabase SDK |
| 后端 | FastAPI + SQLite | 删除，改为 Supabase Edge Function |
| 登录 | 自建 PBKDF2 + localStorage token | Supabase Auth |
| 数据库 | SQLite | Supabase Postgres + RLS |
| 聊天 | FastAPI SSE | Edge Function SSE |
| 部署 | 本地/单机 | Netlify + Supabase |
| 预设角色 | `backend/characters.json` | 数据库 `characters` 表（真实 prompt 已 seed） |

原版本仍可用于本地教学演示；新版本用于线上部署。两者互不影响。

---

## 17. 上线后的推荐操作

1. 绑定自定义域名。
2. 配置自定义 SMTP。
3. 在 DeepSeek 后台设置预算告警。
4. 每周看一眼 Supabase Edge Function Logs 和 Auth Logs。
5. 定期导出/备份数据库（Pro 版有自动备份）。
6. 给公开站点加访问量监控（Netlify Analytics 或第三方）。
7. 如果要开放自定义角色（P1），先补 prompt injection 防护和内容审核。

---

## 18. 需要人工确认的项目

部署过程中，以下信息只有你能提供，Agent 不能代填：

- Supabase 项目 URL / anon key / service_role key
- Supabase 数据库密码
- DeepSeek API Key
- Netlify 账号授权
- 自定义域名 DNS
- 邮件 SMTP 账号

不要把上述密钥发到公开聊天、GitHub issue 或截图里。需要写入时，只写进本地的 `.env.local` / `supabase/.env.functions` 或平台后台的 Environment Variables。

---

完成以上步骤后，你的 Puppy Talkie 就正式跑在 Netlify + Supabase 上了。🐾
