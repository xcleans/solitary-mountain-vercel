# 《浮山 · Solitary Mountain》完整视觉版（Three.js 3D + Vercel 全栈）

本版本采用 **Vite 本地打包 Three.js WebGL 3D 主引擎 + Canvas 2D 软件 3D 自动降级兜底**，并集成 **Vercel Serverless Functions + Upstash Redis** 全量后端接口。

## 核心视觉与交互特性
- **Three.js 3D 主引擎默认开启**：本地分包 `vendor-three`，不依赖外部 CDN；包含 `ACESFilmicToneMapping`、自定义 GLSL 双季折叠光缝着色器、4 块伴生悬空副岩、底部引力地脉光丝、反重力碎石尾迹、云海虚空投影、四季天气粒子（春樱/夏萤/秋叶/冬雪）、3D 虫洞跃迁隧道与可点击拾取的发光遗珍信标。
- **双引擎实时切换**：左上角徽章显示 `⚡ THREE.JS 3D` 或 `🧩 CANVAS 2D`，点击可在两套引擎间无缝切换对比。
- **全平台手势缩放**：支持鼠标滚轮、触控板捏合、移动端双指捏合缩放、右下角缩放胶囊与 `+ / - / 0` 快捷键。
- **750×1334 标本档案卡**：一键导出当前浮山的高清竖版收藏卡。

## Vercel 一键部署步骤
1. 将本目录推送至 GitHub（或直接执行 `npx vercel --prod`）。
2. 在 Vercel 导入仓库（Framework Preset 选 `Vite` 或保持默认，Vercel 会自动读取 `vercel.json` 执行 `npm run build` 输出至 `dist/`）。
3. 在 **Storage** 关联 **Upstash Redis**。
4. 在 **Settings → Environment Variables** 填入 `FUSHAN_MASTER_KEY`、`FUSHAN_SESSION_SECRET`、`GEMINI_API_KEY`、`GEMINI_MODEL=gemini-flash-latest`、`FUSHAN_AI_PROVIDER=auto`，点击 **Redeploy** 即可上线。
