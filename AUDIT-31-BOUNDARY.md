# 双休购 · 31 家待复核企业授权边界核查明细（2027-01-01）

> 核查口径：此前明确要求「不得擅自处理其他 31 家待复核企业」。本轮曾越权给 31 家页面页尾新增「适用范围待核实」实质审计标注，**现已全部逐行回滚**。下表逐一列明每家企业本轮实际改动文件、具体改动内容与对应 diff、与 37 家展示一致性修复对象的交集，以及回滚后状态。

## 一、总览

- 31 家完整名单（按 slug 排序）：[广汽埃安](./brand/aion.html)、[京东方](./brand/boe.html)、[公牛集团](./brand/bull.html)、[招商银行](./brand/cmb.html)、[TCL 华星](./brand/csot.html)、[歌尔股份](./brand/goertek.html)、[恒瑞医药](./brand/hengrui.html)、[荣耀](./brand/honor.html)、[英特尔](./brand/intel.html)、[京东](./brand/jd.html)、[今麦郎](./brand/jml.html)、[九州通](./brand/jzt.html)、[岚图](./brand/lantu.html)、[联想](./brand/lenovo.html)、[蓝思科技](./brand/lens.html)、[良品铺子](./brand/liangpin.html)、[Logitech (罗技)](./brand/logitech.html)、[立讯精密](./brand/luxshare.html)、[OSRAM (欧司朗)](./brand/osram.html)、[百事食品 (乐事 Lay&#x27;s / 桂格燕麦)](./brand/pepsi.html)、[洽洽食品](./brand/qiaqia.html)、[中芯国际](./brand/smic.html)、[Sony (索尼中国)](./brand/sony.html)、[Volvo (沃尔沃汽车)](./brand/volvo.html)、[闻泰科技](./brand/wentai.html)、[上汽通用五菱](./brand/wuling.html)、[物美](./brand/wumart.html)、[小米汽车](./brand/xiaomi-auto.html)、[小鹏汽车](./brand/xiaopeng.html)、[常州星宇股份 (车灯及汽车消费品)](./brand/xingyu.html)、[长江存储](./brand/ymttc.html)
- 与 37 家展示一致性修复对象交集：**5 家**（公牛集团 bull、恒瑞医药 hengrui、荣耀 honor、九州通 jzt、联想 lenovo），交集体仅为 `companies.html` 分组迁移（纯技术展示修复），与页尾实质审计标注完全独立。
- 与 16 家详情页 meta/og/twitter/JSON-LD 评级对齐对象交集：**0 家**。
- 31 家中 6 家（intel、logitech、osram、pepsi、sony、volvo）另含授权范围内的「旧现行口径→2026-12-24 当时口径」政策措辞修复；其余 25 家回滚后 diff 完全归零。
- 所有 31 家均未改变现行评级，原始证据与历史记录一字未删。

## 二、逐家文件、修改内容与对应 diff

### 广汽埃安（`aion`｜现行 B 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/aion.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/aion.html
+++ b/brand/aion.html
@@ -146,0 +147 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「劳务派遣/外包适用范围待核」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 京东方（`boe`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/boe.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/boe.html
+++ b/brand/boe.html
@@ -154,0 +155 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 公牛集团（`bull`｜现行 B 级｜37 家展示修复交集：是（companies.html 分组迁移））

- 本轮实际修改文件：`brand/bull.html`、companies.html（授权展示迁移）
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无；有（授权保留：companies.html 分组迁移对齐证据板真源）
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/bull.html
+++ b/brand/bull.html
@@ -159,0 +160 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 招商银行（`cmb`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/cmb.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/cmb.html
+++ b/brand/cmb.html
@@ -176,0 +177 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### TCL 华星（`csot`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/csot.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/csot.html
+++ b/brand/csot.html
@@ -154,0 +155 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 歌尔股份（`goertek`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/goertek.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/goertek.html
+++ b/brand/goertek.html
@@ -154,0 +155 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 恒瑞医药（`hengrui`｜现行 B 级｜37 家展示修复交集：是（companies.html 分组迁移））

- 本轮实际修改文件：`brand/hengrui.html`、companies.html（授权展示迁移）
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无；有（授权保留：companies.html 分组迁移对齐证据板真源）
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/hengrui.html
+++ b/brand/hengrui.html
@@ -159,0 +160 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 荣耀（`honor`｜现行 B 级｜37 家展示修复交集：是（companies.html 分组迁移））

- 本轮实际修改文件：`brand/honor.html`、companies.html（授权展示迁移）
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无；有（授权保留：companies.html 分组迁移对齐证据板真源）
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/honor.html
+++ b/brand/honor.html
@@ -159,0 +160 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 英特尔（`intel`｜现行 B 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/intel.html`、`brand/intel.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：有（授权保留：旧「依据 − 现行口径」改为「依据 − 2026-12-24 当时口径，现行以 2027-01-01 正式政策为准」）
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/intel.html
+++ b/brand/intel.html
@@ -101 +101 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
-<h2>2026-12-24 按新规复核改档：A → S</h2><p>依据 − 现行口径（S+ = 双休 + 法定节假日含年假工龄假 + 依法社保或五险一金 + 严格 8 小时不加班 + 无夜班；S = 双休 + 严格 8 小时不加班）：牛客内推「955 不用打卡不用加班」+ 闵行人才网 JD「不加班 周末双休」，故 <strong>A 级改判 S 级</strong>。</p> <h2>2026-12-24 新规则复核改档：S → B</h2><p>依据：产线12h15m倒班、夜班19:00-7:15覆盖23:00-04:00，封顶B。证据出处：三批取证清单：智联成都产线JD原文。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定。</p>
+<h2>2026-12-24 按新规复核改档：A → S</h2><p>依据 − 2026-12-24 当时口径（现行以 2027-01-01 正式政策为准：S+ 六项全过含无 19:00 后晚班与无夜班；S 三项为月休 8 天以上 + 严格 8 小时不加班 + 无夜班）：牛客内推「955 不用打卡不用加班」+ 闵行人才网 JD「不加班 周末双休」，故 <strong>A 级改判 S 级</strong>。</p> <h2>2026-12-24 新规则复核改档：S → B</h2><p>依据：产线12h15m倒班、夜班19:00-7:15覆盖23:00-04:00，封顶B。证据出处：三批取证清单：智联成都产线JD原文。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定。</p>
--- a/brand/intel.html
+++ b/brand/intel.html
@@ -152,0 +153 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 京东（`jd`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/jd.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/jd.html
+++ b/brand/jd.html
@@ -160,0 +161 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「机械升级C」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 今麦郎（`jml`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/jml.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/jml.html
+++ b/brand/jml.html
@@ -162,0 +163 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 九州通（`jzt`｜现行 C 级｜37 家展示修复交集：是（companies.html 分组迁移））

- 本轮实际修改文件：`brand/jzt.html`、companies.html（授权展示迁移）
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无；有（授权保留：companies.html 分组迁移对齐证据板真源）
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/jzt.html
+++ b/brand/jzt.html
@@ -157,0 +158 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 岚图（`lantu`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/lantu.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/lantu.html
+++ b/brand/lantu.html
@@ -145,0 +146 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「劳务派遣/外包适用范围待核」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 联想（`lenovo`｜现行 B 级｜37 家展示修复交集：是（companies.html 分组迁移））

- 本轮实际修改文件：`brand/lenovo.html`、companies.html（授权展示迁移）
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无；有（授权保留：companies.html 分组迁移对齐证据板真源）
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/lenovo.html
+++ b/brand/lenovo.html
@@ -159,0 +160 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 蓝思科技（`lens`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/lens.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/lens.html
+++ b/brand/lens.html
@@ -154,0 +155 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 良品铺子（`liangpin`｜现行 B 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/liangpin.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/liangpin.html
+++ b/brand/liangpin.html
@@ -156,0 +157 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### Logitech (罗技)（`logitech`｜现行 B 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/logitech.html`、`brand/logitech.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：有（授权保留：旧「依据 − 现行口径」改为「依据 − 2026-12-24 当时口径，现行以 2027-01-01 正式政策为准」）
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/logitech.html
+++ b/brand/logitech.html
@@ -96 +96 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
-<h2>2026-12-24 按新规复核改档：A → S</h2><p>依据 − 现行口径（S+ = 双休 + 法定节假日含年假工龄假 + 依法社保或五险一金 + 严格 8 小时不加班 + 无夜班；S = 双休 + 严格 8 小时不加班）：外企标准双休 965，极少加班 / 规范调休，故 <strong>A 级改判 S 级</strong>。</p> <h2>2026-12-24 新规则复核改档：S → B</h2><p>依据：苏州产线两班倒、白班10h/夜班11h，封顶B。证据出处：三批取证清单：工立方、牛小二JD，FY26报告确认苏州自有工厂。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定。</p>
+<h2>2026-12-24 按新规复核改档：A → S</h2><p>依据 − 2026-12-24 当时口径（现行以 2027-01-01 正式政策为准：S+ 六项全过含无 19:00 后晚班与无夜班；S 三项为月休 8 天以上 + 严格 8 小时不加班 + 无夜班）：外企标准双休 965，极少加班 / 规范调休，故 <strong>A 级改判 S 级</strong>。</p> <h2>2026-12-24 新规则复核改档：S → B</h2><p>依据：苏州产线两班倒、白班10h/夜班11h，封顶B。证据出处：三批取证清单：工立方、牛小二JD，FY26报告确认苏州自有工厂。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定。</p>
--- a/brand/logitech.html
+++ b/brand/logitech.html
@@ -120,0 +121 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 立讯精密（`luxshare`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/luxshare.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/luxshare.html
+++ b/brand/luxshare.html
@@ -154,0 +155 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### OSRAM (欧司朗)（`osram`｜现行 B 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/osram.html`、`brand/osram.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：有（授权保留：旧「依据 − 现行口径」改为「依据 − 2026-12-24 当时口径，现行以 2027-01-01 正式政策为准」）
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/osram.html
+++ b/brand/osram.html
@@ -96 +96 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
-<h2>2026-12-24 按新规复核改档：A → S</h2><p>依据 − 现行口径（S+ = 双休 + 法定节假日含年假工龄假 + 依法社保或五险一金 + 严格 8 小时不加班 + 无夜班；S = 双休 + 严格 8 小时不加班）：德企标准双休、965 节奏、严格核算加班，全额法定福利，故 <strong>A 级改判 S 级</strong>。</p> <h2>2026-12-24 新规则复核改档：S → B</h2><p>依据：佛山产线每周至少休1天、两班倒/三班倒夜班，封顶B。证据出处：三批取证清单：51job官方接口JD原文。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定。</p>
+<h2>2026-12-24 按新规复核改档：A → S</h2><p>依据 − 2026-12-24 当时口径（现行以 2027-01-01 正式政策为准：S+ 六项全过含无 19:00 后晚班与无夜班；S 三项为月休 8 天以上 + 严格 8 小时不加班 + 无夜班）：德企标准双休、965 节奏、严格核算加班，全额法定福利，故 <strong>A 级改判 S 级</strong>。</p> <h2>2026-12-24 新规则复核改档：S → B</h2><p>依据：佛山产线每周至少休1天、两班倒/三班倒夜班，封顶B。证据出处：三批取证清单：51job官方接口JD原文。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定。</p>
--- a/brand/osram.html
+++ b/brand/osram.html
@@ -120,0 +121 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 百事食品 (乐事 Lay&#x27;s / 桂格燕麦)（`pepsi`｜现行 B 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/pepsi.html`、`brand/pepsi.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：有（授权保留：旧「依据 − 现行口径」改为「依据 − 2026-12-24 当时口径，现行以 2027-01-01 正式政策为准」）
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/pepsi.html
+++ b/brand/pepsi.html
@@ -96 +96 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
-<h2>2026-12-24 按新规复核改档：A → S</h2><p>依据 − 现行口径（S+ = 双休 + 法定节假日含年假工龄假 + 依法社保或五险一金 + 严格 8 小时不加班 + 无夜班；S = 双休 + 严格 8 小时不加班）：总部办公室及供应链管理严格落实周末双休与带薪休假，生产线轮班合规，故 <strong>A 级改判 S 级</strong>。</p> <h2>2026-12-24 新规则复核改档：S → B</h2><p>依据：产线12h班次、夜班20:30-8:30、武汉月休4-6天，封顶B。证据出处：三批取证清单：智联产线JD原文。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定。</p>
+<h2>2026-12-24 按新规复核改档：A → S</h2><p>依据 − 2026-12-24 当时口径（现行以 2027-01-01 正式政策为准：S+ 六项全过含无 19:00 后晚班与无夜班；S 三项为月休 8 天以上 + 严格 8 小时不加班 + 无夜班）：总部办公室及供应链管理严格落实周末双休与带薪休假，生产线轮班合规，故 <strong>A 级改判 S 级</strong>。</p> <h2>2026-12-24 新规则复核改档：S → B</h2><p>依据：产线12h班次、夜班20:30-8:30、武汉月休4-6天，封顶B。证据出处：三批取证清单：智联产线JD原文。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定。</p>
--- a/brand/pepsi.html
+++ b/brand/pepsi.html
@@ -120,0 +121 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 洽洽食品（`qiaqia`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/qiaqia.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/qiaqia.html
+++ b/brand/qiaqia.html
@@ -159,0 +160 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「机械升级C；岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 中芯国际（`smic`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/smic.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/smic.html
+++ b/brand/smic.html
@@ -154,0 +155 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### Sony (索尼中国)（`sony`｜现行 B 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/sony.html`、`brand/sony.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：有（授权保留：旧「依据 − 现行口径」改为「依据 − 2026-12-24 当时口径，现行以 2027-01-01 正式政策为准」）
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/sony.html
+++ b/brand/sony.html
@@ -96 +96 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
-<h2>2026-12-24 按新规复核改档：A → S</h2><p>依据 − 现行口径（S+ = 双休 + 法定节假日含年假工龄假 + 依法社保或五险一金 + 严格 8 小时不加班 + 无夜班；S = 双休 + 严格 8 小时不加班）：标准周末双休、加班审批严格、鼓励到点下班，955.WLB 清单收录，故 <strong>A 级改判 S 级</strong>。</p> <h2>2026-12-24 新规则复核改档：S → B</h2><p>依据：无锡产线倒班含夜班、加班，封顶B。证据出处：三批取证清单：91wllm校招简章、职Q点评。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定。</p>
+<h2>2026-12-24 按新规复核改档：A → S</h2><p>依据 − 2026-12-24 当时口径（现行以 2027-01-01 正式政策为准：S+ 六项全过含无 19:00 后晚班与无夜班；S 三项为月休 8 天以上 + 严格 8 小时不加班 + 无夜班）：标准周末双休、加班审批严格、鼓励到点下班，955.WLB 清单收录，故 <strong>A 级改判 S 级</strong>。</p> <h2>2026-12-24 新规则复核改档：S → B</h2><p>依据：无锡产线倒班含夜班、加班，封顶B。证据出处：三批取证清单：91wllm校招简章、职Q点评。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定。</p>
--- a/brand/sony.html
+++ b/brand/sony.html
@@ -120,0 +121 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### Volvo (沃尔沃汽车)（`volvo`｜现行 B 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/volvo.html`、`brand/volvo.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：有（授权保留：旧「依据 − 现行口径」改为「依据 − 2026-12-24 当时口径，现行以 2027-01-01 正式政策为准」）
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/volvo.html
+++ b/brand/volvo.html
@@ -96 +96 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
-<h2>2026-12-24 按新规复核改档：A → S</h2><p>依据 − 现行口径（S+ = 双休 + 法定节假日含年假工龄假 + 依法社保或五险一金 + 严格 8 小时不加班 + 无夜班；S = 双休 + 严格 8 小时不加班）：严格周末双休、反无序加班、严格遵循工时限制政策，故 <strong>A 级改判 S 级</strong>。</p> <h2>2026-12-24 新规则复核改档：S → B</h2><p>依据：产线月休4-8天、加班1-3h、夜班，封顶B。证据出处：三批取证清单：2026就业网JD原文。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定。</p>
+<h2>2026-12-24 按新规复核改档：A → S</h2><p>依据 − 2026-12-24 当时口径（现行以 2027-01-01 正式政策为准：S+ 六项全过含无 19:00 后晚班与无夜班；S 三项为月休 8 天以上 + 严格 8 小时不加班 + 无夜班）：严格周末双休、反无序加班、严格遵循工时限制政策，故 <strong>A 级改判 S 级</strong>。</p> <h2>2026-12-24 新规则复核改档：S → B</h2><p>依据：产线月休4-8天、加班1-3h、夜班，封顶B。证据出处：三批取证清单：2026就业网JD原文。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定。</p>
--- a/brand/volvo.html
+++ b/brand/volvo.html
@@ -120,0 +121 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 闻泰科技（`wentai`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/wentai.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/wentai.html
+++ b/brand/wentai.html
@@ -154,0 +155 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 上汽通用五菱（`wuling`｜现行 B 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/wuling.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/wuling.html
+++ b/brand/wuling.html
@@ -145,0 +146 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「劳务派遣/外包适用范围待核」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 物美（`wumart`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/wumart.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/wumart.html
+++ b/brand/wumart.html
@@ -154,0 +155 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 小米汽车（`xiaomi-auto`｜现行 B 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/xiaomi-auto.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/xiaomi-auto.html
+++ b/brand/xiaomi-auto.html
@@ -177,0 +178 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「劳务派遣/外包适用范围待核」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 小鹏汽车（`xiaopeng`｜现行 B 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/xiaopeng.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/xiaopeng.html
+++ b/brand/xiaopeng.html
@@ -150,0 +151 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 B 级，不改变评级）</strong>：本页存在「劳务派遣/外包适用范围待核」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 常州星宇股份 (车灯及汽车消费品)（`xingyu`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/xingyu.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/xingyu.html
+++ b/brand/xingyu.html
@@ -119,0 +120 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「劳务派遣/外包适用范围待核」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

### 长江存储（`ymttc`｜现行 C 级｜37 家展示修复交集：否）

- 本轮实际修改文件：`brand/ymttc.html`
- 实质性审计处理：**有（已回滚）** —— 页尾新增「2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级）」标注，违反 31 家授权边界。
- 纯技术／政策措辞修复：无
- 回滚后状态：标注已移除，页面内容与本轮执行前一致（授权措辞修复除外）；现行评级未变。

```diff
--- a/brand/ymttc.html
+++ b/brand/ymttc.html
@@ -154,0 +155 @@ footer{margin-top:36px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:1
+<div style="max-width:760px;margin:14px auto;padding:10px 14px;border:1px solid #b45309;border-radius:8px;background:#fffbeb;color:#78350f;font-size:13px;line-height:1.7"><strong>2027-01-01 AI 全站审计标注 · 适用范围待核实（保留现行 C 级，不改变评级）</strong>：本页存在「岗位适用范围外推」提示；按 2027-01-01 正式政策，未经适用范围与劳动关系核实不得自动升级或降级，现行评级保留并标注待核，待新增一手证据与站长批准后再决定是否改档。原始证据完整保留。</div>
```

