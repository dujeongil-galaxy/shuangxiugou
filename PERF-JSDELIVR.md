# 2026-12-13 大陆直连提速：静态资源切换 jsDelivr CDN

## 背景

大陆直连 GitHub Pages（github.io）没有国内节点，连接慢、时通时断。站长定方案：资源层走 jsDelivr（国内可达 CDN），HTML 本体仍留在 github.io（路线 1，后续如需可再上"超时跳镜像"）。

## 改动内容

- 提交：`perf: serve static assets via jsDelivr CDN for mainland access`（全站 27 个 HTML，162 处引用）
- 规则：`(src|href)="` 指向本仓库相对路径的 **js/css/png/jpg/jpeg/webp/svg/gif/mp3/woff2**，统一改写为
  `https://cdn.jsdelivr.net/gh/dujeongil-galaxy/shuangxiugou@main/<原路径>`
- 不改：页面锚点与 .html 跳转链接、绝对外链、JS 运行时动态拼接的资源地址（这类仍走 github.io）
- 原查询串（如 `?v=57`）在 CDN 上会被忽略，已随改写一并去掉

## 验证

- `assets/kinrou-bgm.mp3`（526,672 B）、`assets/index-YthXZ9eP.js`（448,297 B）经 jsDelivr 均 200
- 抽查 index.html / zunjie-report.html 改写后属性结构完整（`src="..."` 未被破坏）

## 注意事项

1. **缓存 12h**：jsDelivr 按"路径 + 分支"缓存约 12 小时。
   - JS/CSS 是带 hash 的文件名（`index-*.js/css`），更新即换名，天然不受影响；
   - 固定文件名资源（mp3、图片）更新后需等缓存过期，或手动刷 `https://purge.jsdelivr.net/gh/dujeongil-galaxy/shuangxiugou@main/<路径>`。
2. **同日音频改动**：`assets/kinrou-bgm.mp3` 由 2MB 压至 514KB（96kbps、剥封面/元数据，43.8s 完整）；index.html 加了无 UI 背景音乐（循环、音量 0.6，自动播放被浏览器拦时捕获阶段兜底触发；同页全局单例防重复播放）。
3. **遗留边界**：HTML 文档本身仍走 github.io，大陆"第一字节"依旧偏慢；如需彻底解决，后续上"超时 3 秒自动跳转全镜像页"或自有域名托管（见 2026-12-13 讨论记录）。

## 回滚方式

`git revert` 提交 `perf: serve static assets via jsDelivr CDN for mainland access` 即可整体恢复原引用。
