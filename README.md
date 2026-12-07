# 《浮山 · Solitary Mountain》Vercel 全栈部署版

本仓库为《浮山 · Solitary Mountain》的 **Vercel Serverless Functions + Upstash Redis** 一体化全栈部署包，零构建即刻上线。

## 快速部署步骤

1. **推送至 GitHub**：将本目录全部文件推送至你的 GitHub 仓库。
2. **导入 Vercel**：在 Vercel Dashboard 点击 **Add New → Project**，导入该仓库（Root Directory 保持根目录，Framework Preset 选 `Other`）。
3. **关联 Upstash Redis**：在 Vercel 项目面板进入 **Storage → Create Database → Upstash Redis**，关联到当前项目（自动注入 `UPSTASH_REDIS_REST_URL` 与 `UPSTASH_REDIS_REST_TOKEN`）。
4. **配置环境变量**：在 **Settings → Environment Variables** 填入：
   - `FUSHAN_MASTER_KEY`（用 `openssl rand -hex 32` 生成）
   - `FUSHAN_SESSION_SECRET`（用 `openssl rand -hex 32` 生成）
   - `FUSHAN_AI_PROVIDER=auto`
   - `GEMINI_API_KEY`（你的 Gemini API Key）
   - `GEMINI_MODEL=gemini-flash-latest`
5. **Redeploy 并验收**：
   ```bash
   curl https://你的项目.vercel.app/api/health
   curl https://你的项目.vercel.app/api/wilderness/scan
   ```
