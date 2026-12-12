# Puppy Talkie — Netlify + Supabase 云端版

这是 Puppy Talkie 的云端部署版本。原来的本地演示版保留在 `../app`，本目录不再依赖 FastAPI 和 SQLite。

## 架构

```
React SPA (Netlify)
  ├─ Supabase Auth            邮箱密码 / 魔法链接
  ├─ Supabase Postgres + RLS  角色、会话、消息
  └─ Supabase Edge Function   `chat`：校验 JWT、流式转发 LLM、落库回复
```

- 浏览器只持有 `anon key` 和用户 JWT。
- `service_role key`、`LLM_API_KEY` 只存在 Supabase Edge Function secrets。
- 预设角色的真实 system prompt 已写入 `supabase/migrations/20261212000000_init.sql`。

## 目录

```
app_cloud/
├── frontend/                         React + Vite + Tailwind
│   ├── netlify.toml                  Netlify 构建 / SPA 重写
│   ├── .env.example                  前端环境变量模板
│   └── src/
│       ├── lib/supabase.ts           Supabase 浏览器客户端
│       ├── lib/api.ts                Auth / CRUD / SSE 封装
│       └── context/AuthContext.tsx   Supabase Auth 登录态
├── supabase/
│   ├── config.jsonc                          CLI 配置（chat 保持 JWT 校验）
│   ├── migrations/20261212000000_init.sql   表结构 + RLS + 预设角色 seed
│   ├── functions/chat/index.ts              流式聊天 Edge Function
│   └── .env.functions.example               Edge Function secrets 模板
└── tutorial.md                       详细部署教程
```

## 本地运行

```bash
cd frontend
cp .env.example .env.local   # 填入 Supabase URL 和 anon key
npm ci
npm run dev
```

Edge Function 部署到 Supabase 云端，本地前端直接用云端函数，不需要本地 FastAPI。

## 部署

完整步骤见 [tutorial.md](./tutorial.md)。

## 常用命令

```bash
# 前端构建（tsc 类型检查 + vite build）
cd frontend && npm run build

# 部署 Edge Function（没有 Docker 时加 --use-api）
npx supabase functions deploy chat --use-api

# 写入 Edge Function secrets
npx supabase secrets set --env-file supabase/.env.functions
```
