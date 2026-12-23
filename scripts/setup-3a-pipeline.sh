#!/usr/bin/env bash
# ==============================================================================
# Flowupx《浮山 · Solitary Mountain》开源 3A 建模烘焙 & KTX2/GLB 资产管线一键安装脚本
# 适配 macOS (Intel x86_64 & Apple Silicon arm64 自动识别)
#
# 包含组件：
#   1. Blender CLI 软链（自动复用本机已装的 Blender 4.5 LTS，未装则 brew 安装）
#   2. Khronos 官方 KTX-Software（toktx / ktx —— 官方仅通过 GitHub Releases .pkg 分发，不在 Homebrew 中）
#   3. Web 3A 资产压缩工具链：@gltf-transform/cli + gltfpack (Draco / Meshopt / KTX2 UASTC+ETC1S)
#   4. 开源 Blender MCP 双引擎：mcp-for-blender + blenderwright（通过 uv 安装并拉取 Blender 插件）
#   5. 自动以懒加载模式登记至 ~/.agents/meta-mcp-gateway/servers.json（0 常驻上下文膨胀）
# ==============================================================================

set -euo pipefail

GREEN='\033[0;32m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

log()  { echo -e "${CYAN}[3A-Setup]${NC} $*"; }
ok()   { echo -e "${GREEN}[  OK  ]${NC} $*"; }
warn() { echo -e "${YELLOW}[ WARN ]${NC} $*"; }
err()  { echo -e "${RED}[ERROR ]${NC} $*"; }

ARCH="$(uname -m)"
LOCAL_BIN="${HOME}/.local/bin"
TMP_DIR="/tmp/fushan-3a-setup"
mkdir -p "${LOCAL_BIN}" "${TMP_DIR}"

export PATH="${LOCAL_BIN}:/usr/local/bin:/opt/homebrew/bin:${PATH}"

echo "======================================================================"
echo "  Flowupx《浮山》3A 建模与资产压缩管线安装程序 (macOS ${ARCH})"
echo "======================================================================"

# ------------------------------------------------------------------------------
# 1. Blender CLI 检测与软链（本机已检测到 Blender 4.5.18 LTS）
# ------------------------------------------------------------------------------
log "1/5 检查 Blender..."
BLENDER_APP_BIN="/Applications/Blender.app/Contents/MacOS/Blender"

if [[ ! -x "${BLENDER_APP_BIN}" ]]; then
  log "未检测到 /Applications/Blender.app，正在通过 Homebrew Cask 安装 Blender..."
  brew install --cask blender
fi

if [[ -x "${BLENDER_APP_BIN}" ]]; then
  ln -sf "${BLENDER_APP_BIN}" "${LOCAL_BIN}/blender"
  BLENDER_VER="$("${LOCAL_BIN}/blender" --version | head -n 1)"
  ok "Blender 已就绪并软链至 ${LOCAL_BIN}/blender (${BLENDER_VER})"
else
  err "未能找到 Blender 可执行文件，请检查 /Applications/Blender.app"
  exit 1
fi

# 提取主次版本号（如 4.5）用于插件目录定位
BLENDER_MAJOR_MINOR="$("${LOCAL_BIN}/blender" --version | head -n 1 | awk '{print $2}' | cut -d. -f1,2)"
BLENDER_ADDONS_DIR="${HOME}/Library/Application Support/Blender/${BLENDER_MAJOR_MINOR}/scripts/addons"
mkdir -p "${BLENDER_ADDONS_DIR}"

# ------------------------------------------------------------------------------
# 2. Khronos KTX-Software (toktx / ktx) 官方 macOS .pkg 安装
#    注：Homebrew 中没有 ktx / ktx-software 公式，官方通过 GitHub Releases 发布 .pkg
# ------------------------------------------------------------------------------
log "2/5 检查 Khronos KTX-Software (ktx / toktx)..."
if command -v toktx >/dev/null 2>&1 || command -v ktx >/dev/null 2>&1; then
  ok "KTX-Software 已安装: $(command -v ktx || command -v toktx)"
else
  KTX_ARCH="x86_64"
  if [[ "${ARCH}" == "arm64" ]]; then
    KTX_ARCH="arm64"
  fi

  log "正在从 KhronosGroup/KTX-Software GitHub Releases 获取最新 Darwin-${KTX_ARCH}.pkg 下载地址..."
  KTX_PKG_URL="$(python3 -c "
import json, urllib.request, sys
arch = '${KTX_ARCH}'
req = urllib.request.Request(
    'https://api.github.com/repos/KhronosGroup/KTX-Software/releases/latest',
    headers={'User-Agent': 'fushan-3a-setup'}
)
with urllib.request.urlopen(req, timeout=20) as resp:
    data = json.load(resp)
for asset in data.get('assets', []):
    name = asset.get('name', '')
    if 'Darwin' in name and arch in name and name.endswith('.pkg'):
        print(asset['browser_download_url'])
        sys.exit(0)
for asset in data.get('assets', []):
    name = asset.get('name', '')
    if 'Darwin' in name and name.endswith('.pkg'):
        print(asset['browser_download_url'])
        sys.exit(0)
" || true)"

  if [[ -z "${KTX_PKG_URL}" ]]; then
    warn "GitHub API 获取失败，使用稳定版 v4.3.2 回退地址..."
    KTX_PKG_URL="https://github.com/KhronosGroup/KTX-Software/releases/download/v4.3.2/KTX-Software-4.3.2-Darwin-${KTX_ARCH}.pkg"
  fi

  KTX_PKG_FILE="${TMP_DIR}/KTX-Software-Darwin-${KTX_ARCH}.pkg"
  log "正在下载: ${KTX_PKG_URL}"
  curl -fL --retry 3 -o "${KTX_PKG_FILE}" "${KTX_PKG_URL}"

  log "正在安装 KTX-Software .pkg（可能需要输入一次 macOS 登录密码以写入 /usr/local/bin）..."
  if sudo installer -pkg "${KTX_PKG_FILE}" -target /; then
    ok "KTX-Software 安装完成 (toktx & ktx 已就绪)"
  else
    warn "命令行 installer 未完成，已为你自动弹出图形安装包，请点击继续完成安装：${KTX_PKG_FILE}"
    open "${KTX_PKG_FILE}"
  fi
fi

# ------------------------------------------------------------------------------
# 3. 安装 Web 3A GLB 几何/纹理压缩工具链 (@gltf-transform/cli + gltfpack)
# ------------------------------------------------------------------------------
log "3/5 安装 @gltf-transform/cli 与 gltfpack (Draco / Meshopt / KTX2 管线)..."
npm install -g @gltf-transform/cli gltfpack
ok "gltf-transform ($(gltf-transform --version 2>/dev/null || echo 'ready')) & gltfpack 已就绪"

# ------------------------------------------------------------------------------
# 4. 安装开源 Blender MCP Server (mcp-for-blender + blenderwright) 及 Blender 插件
# ------------------------------------------------------------------------------
log "4/5 安装开源 Blender MCP Servers (uv)..."
if ! command -v uv >/dev/null 2>&1; then
  log "未检测到 uv，正在安装..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
fi

uv tool install --upgrade mcp-for-blender
uv tool install --upgrade blenderwright
ok "MCP CLI 已安装至 ${LOCAL_BIN}: mcp-for-blender & blenderwright"

log "正在下载并部署 Blender 端配套插件至: ${BLENDER_ADDONS_DIR}"
ADDON_BACKUP_DIR="${TMP_DIR}/blender-addons"
mkdir -p "${ADDON_BACKUP_DIR}"

# 4.1 下载 ahujasid/blender-mcp (mcp-for-blender) addon.py
MCP_BLENDER_ADDON="${BLENDER_ADDONS_DIR}/blender_mcp_addon.py"
if curl -fsSL "https://raw.githubusercontent.com/ahujasid/blender-mcp/main/addon.py" -o "${MCP_BLENDER_ADDON}"; then
  cp -f "${MCP_BLENDER_ADDON}" "${ADDON_BACKUP_DIR}/blender_mcp_addon.py"
  ok "已部署 mcp-for-blender 插件: ${MCP_BLENDER_ADDON}"
else
  warn "addon.py 下载失败，稍后可执行 'uvx mcp-for-blender install-addon' 手动安装"
fi

# 4.2 下载 HoldMyBeer-gg/blenderwright 最新 Release 插件 zip（若有）
BW_ZIP_URL="$(python3 -c "
import json, urllib.request, sys
try:
    req = urllib.request.Request(
        'https://api.github.com/repos/HoldMyBeer-gg/blenderwright/releases/latest',
        headers={'User-Agent': 'fushan-3a-setup'}
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.load(resp)
    for asset in data.get('assets', []):
        name = asset.get('name', '')
        if name.endswith('.zip'):
            print(asset['browser_download_url'])
            sys.exit(0)
except Exception:
    pass
" || true)"

BW_ZIP_FILE="${ADDON_BACKUP_DIR}/blenderwright_addon.zip"
if [[ -n "${BW_ZIP_URL}" ]] && curl -fsSL -L "${BW_ZIP_URL}" -o "${BW_ZIP_FILE}"; then
  ok "已下载 blenderwright 插件包: ${BW_ZIP_FILE}"
else
  BW_ZIP_FILE=""
  log "blenderwright 未提供独立 Release zip 或使用内置桥接，跳过 zip 下载"
fi

# 4.3 通过 Blender Headless 自动启用插件并保存用户首选项
log "正在通过 Blender Headless 自动注册并启用 MCP 插件..."
"${LOCAL_BIN}/blender" --background --python-expr "
import bpy, os
zip_path = '${BW_ZIP_FILE}'
if zip_path and os.path.exists(zip_path):
    try:
        bpy.ops.preferences.addon_install(filepath=zip_path, overwrite=True)
    except Exception as e:
        print('zip install notice:', e)

for mod in ('blender_mcp_addon', 'blenderwright'):
    try:
        bpy.ops.preferences.addon_enable(module=mod)
        print('Enabled Blender addon:', mod)
    except Exception as e:
        print('Addon enable skipped/notice for', mod, ':', e)

bpy.ops.wm.save_userpref()
" >/dev/null 2>&1 || warn "Blender 无头启用插件提示（首次打开 Blender GUI 时可在 Edit > Preferences > Add-ons 确认勾选）"

# ------------------------------------------------------------------------------
# 5. 幂等登记至 Meta-MCP Gateway (~/.agents/meta-mcp-gateway/servers.json)
#    实现 0 常驻上下文膨胀、按需懒加载调用
# ------------------------------------------------------------------------------
GATEWAY_SERVERS_JSON="${HOME}/.agents/meta-mcp-gateway/servers.json"
if [[ -f "${GATEWAY_SERVERS_JSON}" ]]; then
  log "5/5 登记 mcp-for-blender & blenderwright 至 Meta-MCP 懒加载网关..."
  python3 -c "
import json, pathlib
p = pathlib.Path('${GATEWAY_SERVERS_JSON}')
data = json.loads(p.read_text(encoding='utf-8'))
servers = data.setdefault('servers', {})
servers['mcp-for-blender'] = {
    'command': '${LOCAL_BIN}/uvx',
    'args': ['mcp-for-blender'],
    'authMode': 'direct',
    'requireEnv': False,
    'description': 'Blender MCP bridge with Poly Haven CC0 PBR textures/HDRI/models & Python modeling execution',
    'tags': ['3d', 'blender', 'pbr', 'polyhaven', 'glb', 'modeling']
}
servers['blenderwright'] = {
    'command': '${LOCAL_BIN}/uvx',
    'args': ['blenderwright'],
    'authMode': 'direct',
    'requireEnv': False,
    'description': 'Security-hardened Blender MCP with 270+ structured modeling, Geometry Nodes, UV, baking & viewport tools',
    'tags': ['3d', 'blender', 'geometry-nodes', 'bake', 'sculpt', 'glb']
}
p.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
"
  ok "已登记至 ${GATEWAY_SERVERS_JSON}（零上下文膨胀）"
else
  log "5/5 未找到 ${GATEWAY_SERVERS_JSON}，跳过网关登记"
fi

# 确保 ~/.local/bin 在 ~/.zshrc 的 PATH 中
if [[ -f "${HOME}/.zshrc" ]] && ! grep -q '\.local/bin' "${HOME}/.zshrc"; then
  echo 'export PATH="$HOME/.local/bin:$PATH"' >> "${HOME}/.zshrc"
  ok "已将 ~/.local/bin 写入 ~/.zshrc"
fi

echo ""
echo "======================================================================"
echo "  3A 建模与资产管线安装体检汇总"
echo "======================================================================"
printf "  %-20s : %s\n" "Blender CLI"      "$("${LOCAL_BIN}/blender" --version | head -n 1)"
printf "  %-20s : %s\n" "toktx / ktx"      "$(command -v ktx || command -v toktx || echo '请完成弹出的 .pkg 安装')"
printf "  %-20s : %s\n" "gltf-transform"   "$(command -v gltf-transform || echo '未就绪')"
printf "  %-20s : %s\n" "gltfpack"         "$(command -v gltfpack || echo '未就绪')"
printf "  %-20s : %s\n" "mcp-for-blender"  "$(command -v mcp-for-blender || echo 'uvx mcp-for-blender')"
printf "  %-20s : %s\n" "blenderwright"    "$(command -v blenderwright || echo 'uvx blenderwright')"
echo "======================================================================"
echo "提示：如需交互式实时控制 Blender GUI，打开 Blender 按 N 打开右侧栏 → 启动 MCP Server 即可；"
echo "      无头自动化批量建模烘焙（blender --background）现已可直接运行！"
