#!/bin/sh
# ============================================================
# Docker 容器入口脚本：用环境变量渲染 nginx.conf.template，再启动 nginx。
# 用法：docker run -e BACKEND_HOST=... -e BACKEND_PORT=... -e REFDB_URL=... image
# BACKEND_* 默认 host.docker.internal:8000；REFDB_URL 必填
# ============================================================
set -e

BACKEND_HOST="${BACKEND_HOST:-host.docker.internal}"
BACKEND_PORT="${BACKEND_PORT:-8000}"
: "${REFDB_URL:?REFDB_URL is required, e.g. https://<domain>/refdb/}"
# proxy_pass 用它替换 /sxo-refdb/ 前缀，必须以 / 结尾
case "$REFDB_URL" in
  */) ;;
  *) REFDB_URL="${REFDB_URL}/" ;;
esac
# export 后 envsubst 才读得到脚本里赋的默认值
export BACKEND_HOST BACKEND_PORT REFDB_URL

echo "[entrypoint] Backend: ${BACKEND_HOST}:${BACKEND_PORT}"
echo "[entrypoint] RefDB: ${REFDB_URL}"

# Alpine 的 nginx 站点配置目录是 http.d/（官方 nginx 镜像是 conf.d/），见 Dockerfile 注释
CONF_DIR=/etc/nginx/http.d

envsubst '${BACKEND_HOST} ${BACKEND_PORT} ${REFDB_URL}' \
  < "${CONF_DIR}/default.conf.template" \
  > "${CONF_DIR}/default.conf"

# brotli_static 是 ngx_brotli 模块提供的指令，模块不在时它是「未知指令」，
# 会让 nginx 直接启动失败。这里先探测：缺模块就摘掉相关指令，降级为纯 gzip_static，
# 服务照常可用。这样即便日后换回官方 nginx:alpine 基础镜像，容器也不会起不来。
if [ ! -f /etc/nginx/modules/10_http_brotli.conf ]; then
  echo "[entrypoint] ngx_brotli module not found — disabling brotli_static (falling back to gzip_static)"
  sed -i '/brotli_static/d' "${CONF_DIR}/default.conf"
else
  echo "[entrypoint] ngx_brotli module present — brotli_static enabled"
fi

# 配置有问题就立刻失败并打印原因，而不是留下一个起不来的容器
nginx -t

exec nginx -g 'daemon off;'
