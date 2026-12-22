import { fileURLToPath, URL } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import tailwindcss from '@tailwindcss/vite';
import vueI18n from '@intlify/unplugin-vue-i18n/vite'
import { parseFrontmatter, parseMarkdown } from 'comark/parse'
import breaks from 'comark/plugins/breaks'
import frontmatter from 'comark/plugins/frontmatter'
import html from 'comark/plugins/html'
import taskList from 'comark/plugins/task-list'
import cjkFriendly from 'markdown-it-cjk-friendly'
import { llmRelayPlugin } from './scripts/llmRelay'
import { refdbProxyTarget } from './src/features/agent/plugins/tool-sxo-kegg/proxy'

/**
 * 动态（/news）和数据许可协议（/license）的 Markdown 在构建时解析，浏览器只拿结果，不用下载解析器。
 * 动态的文件是 src/features/news/content/<语言>/<YYYY-MM-DD-标识>.md：
 * - 带 ?meta 导入只得到 frontmatter 里的 title、summary，给列表页
 * - 直接导入得到整篇的 Comark 文档树，详情页用 MarkdownDocument 渲染
 * 插件和助手一样没开 components、attributes，原因见 markdownSyntax.ts。
 * 文件名或 frontmatter 不对时构建直接失败，并指出是哪个文件。
 */
const CONTENT_PARSER = {
  registerDefaultPlugins: false,
  plugins: [frontmatter(), html(), taskList(), breaks(), { name: 'cjk-friendly', markdownItPlugins: [cjkFriendly] }],
}

function contentMarkdown(): Plugin {
  return {
    name: 'content-markdown',
    async transform(code, id) {
      const match = /\/features\/(news|license)\/content\/(?:[^/]+\/)?([^/]+)\.md(\?meta)?$/.exec(id)
      if (!match) return
      const [, feature, name, meta] = match
      const { title, summary } = parseFrontmatter(code).data
      if (!title || !summary) this.error('frontmatter 要有 title 和 summary')
      if (feature === 'news' && !/^\d{4}-\d{2}-\d{2}-/.test(name!)) {
        this.error('动态的文件名要以 YYYY-MM-DD- 开头')
      }
      const value = meta ? { title, summary } : await parseMarkdown(code, CONTENT_PARSER)
      return `export default ${JSON.stringify(value)}`
    },
  }
}

/**
 * 构建期预压缩：为产物额外写出 .gz / .br，配合 nginx 的 gzip_static / brotli_static。
 *
 * 预压缩比 nginx 运行时压缩好在两点：能用上最高压缩等级（运行时用 level 11 太费 CPU），
 * 且每个请求省掉一次压缩计算。实测本项目最大的 index CSS：
 * nginx 默认 gzip level 1 = 40.3KB，level 6 = 32.0KB，预压缩 gzip -9 = 31.7KB，brotli q11 = 25.7KB。
 *
 * 只处理 bundle 产物（带 hash 的 assets + index.html）；public/ 拷贝来的文件由 nginx 运行时 gzip。
 */
function precompressAssets(): Plugin {
  const COMPRESSIBLE = /\.(js|mjs|css|html|svg|json|txt|map)$/
  // 小文件压缩后常常更大，且 nginx 也有 gzip_min_length 下限，一并跳过
  const MIN_BYTES = 1024

  return {
    name: 'precompress-assets',
    apply: 'build',
    writeBundle(options, bundle) {
      const outDir = options.dir
      if (!outDir) return
      for (const fileName of Object.keys(bundle)) {
        if (!COMPRESSIBLE.test(fileName)) continue
        const full = path.join(outDir, fileName)
        let buf: Buffer
        try {
          buf = readFileSync(full)
        } catch {
          continue
        }
        if (buf.length < MIN_BYTES) continue
        writeFileSync(`${full}.gz`, zlib.gzipSync(buf, { level: 9 }))
        writeFileSync(
          `${full}.br`,
          zlib.brotliCompressSync(buf, {
            params: {
              [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
              [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length,
            },
          }),
        )
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // envDir 指向 env/ 目录：所有模式共用 env/.env，本机覆盖放 *.local
  const envDir = fileURLToPath(new URL('./env', import.meta.url))
  const env = loadEnv(mode, envDir, 'VITE_')
  const backendUrl = env.VITE_BACKEND_URL || 'http://localhost:8000'
  const refdbProxy = refdbProxyTarget(env.VITE_REFDB_URL)

  return {
    envDir: envDir,
    envPrefix: 'VITE_',
    plugins: [
      vue(),
      vueDevTools(),
      contentMarkdown(),
      tailwindcss(),
      vueI18n({
        include: [fileURLToPath(new URL('./src/i18n/locales/**', import.meta.url))],
        /**
         * 构建期把 json 消息预编译成函数，运行时就不必再带 message compiler（产物小一截）。
         *
         * 但 test 模式下必须关掉：单测里若直接用内联字符串消息造 i18n 实例，没有编译器会在
         * 运行时抛错。测试产物体积无所谓，这里换稳定性。
         */
        runtimeOnly: mode !== 'test',
        compositionOnly: true,   // 本项目只用 Composition API，不生成 legacy 兼容层
        fullInstall: false,      // 不注册用不到的 <i18n-d> / <i18n-n> 组件
      }),
      precompressAssets(),
      llmRelayPlugin(env.VITE_LLM_PROXY_URL),
    ],
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      proxy: {
        // HMDB XML、SXO KEGG JSON 与通路 PNG 共用固定 RefDB 源；保留 refdb 前缀。
        '/sxo-refdb': { ...refdbProxy, changeOrigin: true },
        // Live KEGG tools use the official REST API via same-origin requests.
        '/kegg-rest': {
          target: 'https://rest.kegg.jp',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/kegg-rest/, ''),
        },
        '/api': {
          target: backendUrl,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, '')
        },
      }
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url))
      },
    },
    // ESM workers: csvAnnotation.worker uses `new Worker(url, { type: 'module' })`.
    // Without this Vite defaults to iife workers, which fail to load an ESM
    // entry and silently fall back to the main-thread sync path.
    worker: {
      format: 'es',
    },
    build: {
      // 单 chunk 警告阈值提到 1500KB（echarts/ali-oss 这类大库会超）
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          // 手动分组 chunk，避免 Rollup 把跨路由共享模块拆成几十个微型 chunk。
          // src/shared/** 合并为一个 chunk，但排除 config/：其含运行时状态 _config，
          // 须与入口同 chunk 保证 loadConfig 求值时序（提前求值会抛错白屏）。
          // 重型库（echarts/ali-oss/zip）独立懒加载；其余业务代码按路由默认分包。
          manualChunks(id) {
            // 语言包保持随动态 import 独立成 chunk：只下载当前语言、当前路由需要的那一份。
            // 必须排在下面 shared 规则之前 —— 语言包一旦被并进那个 eager chunk，
            // 两种语言、所有 feature 的文案都会压进首屏，懒加载就白做了。
            if (id.includes('/src/i18n/locales/')) return
            // 国家名的非英文语言包同理（见 shared/utils/regionOptions.ts）：必须早于下面的
            // node_modules → vendor 规则返回，否则会被并进 eager 的 vendor chunk
            if (/\/i18n-iso-countries\/langs\/(?!en\.json)/.test(id)) return

            // src/shared 目录合并为一个 chunk（排除 config）
            if (
              id.includes('/src/shared/') &&
              !id.includes('/src/shared/config/')
            ) {
              return 'shared'
            }

            if (id.includes('node_modules')) {
              // Vue 运行时 + 路由 + Pinia：每页都用，尽早加载
              if (
                id.includes('node_modules/vue/') ||
                id.includes('node_modules/@vue/') ||
                id.includes('node_modules/vue-router/') ||
                id.includes('node_modules/pinia/') ||
                id.includes('plugin-vue/export-helper')
              ) {
                return 'vendor-vue'
              }
              // 重型库：仅特定路由用到，保持独立懒加载 chunk
              if (id.includes('node_modules/echarts/') || id.includes('node_modules/zrender/')) return 'vendor-echarts'
              if (id.includes('node_modules/ali-oss/')) return 'vendor-oss'
              // SXO-Harness 的依赖（Anthropic SDK、reka-ui、Comark、shiki）不设特殊规则：它们只被助手的
              // 异步组件引用，Rollup 默认分包会把它们归入懒加载 chunk，不会进首屏。
              // 其余 node_modules：不强制聚合进单一 vendor，交 Rollup 默认分包。
              // 项目通用库会被 Rollup 归入首屏共享 chunk（效果同旧 vendor 但自主分配），
              // 仅 SXO-Harness用的库则自然落到各自懒加载 chunk。
              return
            }
          },
        },
      },
    },
  }
})
