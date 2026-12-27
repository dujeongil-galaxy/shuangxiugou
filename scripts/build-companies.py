"""生成纯静态企业总览页 companies.html：零 JS 依赖，197 家企业全量纯 HTML 铺开。
数据源：index.html 里现成的 details data-* + summary（与线上口径完全一致）。
"""
import re, os, html, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
s = open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()

# 解析 197 个 details 块
pat = re.compile(
    r'<details[^>]*id="ev-(?P<id>[^"]+)"[^>]*data-b="(?P<b>[^"]+)"[^>]*data-g="(?P<g>[^"]+)"'
    r'[^>]*data-n="(?P<n>[^"]+)"[^>]*data-l="(?P<l>[^"]+)"[^>]*>(?P<body>[\s\S]*?)</details>'
)
rows = []
for m in pat.finditer(s):
    sm = re.search(r'<summary>([\s\S]*?)</summary>', m.group('body'))
    if not sm:
        continue
    name = re.search(r'class="bn">([^<]*)<', sm.group(1))
    co = re.search(r'class="co">([^<]*)<', sm.group(1))
    rows.append({
        'id': m.group('b'),
        'grade': m.group('g'),
        'n': int(m.group('n')),
        'linked': int(m.group('l')),
        'name': html.unescape(name.group(1).strip()) if name else m.group('b'),
        'company': html.unescape(co.group(1).strip()) if co else '',
    })
assert len(rows) == 197, f'期望 197 家，实际 {len(rows)}'

# 评级说明（与站点口径一致）
GRADE_DESC = {
    'S': '双休落实最充分', 'A': '双休为主', 'B': '部分岗位双休',
    'C': '单休或大小周为主', 'D': '普遍超时加班', 'U': '证据不足待核'
}
GRADE_COLOR = {'S': '#6d28d9', 'A': '#0F766E', 'B': '#2563eb', 'C': '#b45309', 'D': '#b91c1c', 'U': '#6b7280'}
order = {'S': 0, 'A': 1, 'B': 2, 'C': 3, 'D': 4, 'U': 5}
rows.sort(key=lambda r: (order.get(r['grade'], 9), r['name']))

total_ev = sum(r['n'] for r in rows)
total_linked = sum(r['linked'] for r in rows)
from collections import Counter
gc = Counter(r['grade'] for r in rows)
today = datetime.date.today().isoformat()

def esc(x):
    return html.escape(x, quote=True)

# 分组渲染
groups = []
for g in ['S', 'A', 'B', 'C', 'D', 'U']:
    items = [r for r in rows if r['grade'] == g]
    if not items:
        continue
    lis = []
    for r in items:
        href = f"./brand/{esc(r['id'])}.html"
        co = f"<span class=\"co\">{esc(r['company'])}</span>" if r['company'] and r['company'] != r['name'] else ''
        lis.append(
            f'<li><span class="badge" style="background:{GRADE_COLOR[g]}">{g}</span>'
            f'<a href="{href}" title="{esc(r["name"])} 几点下班、双休吗、月休几天">{esc(r["name"])} 几点下班</a>{co}'
            f'<span class="ev">{r["n"]} 条证据</span></li>'
        )
    groups.append(
        f'<h2>{g} 级 · {len(items)} 家 <small>{GRADE_DESC[g]}</small></h2>\n<ul class="list">\n'
        + '\n'.join(lis) + '\n</ul>'
    )

ld = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    "name": "双休购 · 197 家企业双休评级总览",
    "description": f"查公司双休评级、避雷单休大小周 996。{len(rows)} 家企业、{total_ev} 条公开可查证据。",
    "url": "https://dujeongil-galaxy.github.io/shuangxiugou/companies.html",
    "numberOfItems": len(rows),
    "itemListElement": [
        {
            "@type": "ListItem",
            "position": i,
            "name": r['name'],
            "url": f"https://dujeongil-galaxy.github.io/shuangxiugou/brand/{r['id']}.html"
        } for i, r in enumerate(rows, 1)
    ]
}
import json
ld_json = json.dumps(ld, ensure_ascii=False, indent=2)

title = '双休公司名单 197 家｜查企业双休评级，避雷单休大小周 996｜双休购'
desc = (f'双休购收录 {len(rows)} 家企业双休评级，{total_ev} 条证据全部公开可查。'
        f'按 S/A/B/C/D/U 分级列出，查公司双休、单休、大小周、996，求职消费前先查一查。'
        f'评级口径与证据来源随页公示。')

out = f'''<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>{title}</title>
<meta name="description" content="{esc(desc)}">
<meta name="keywords" content="双休公司名单,查公司双休,双休企业评级,双休公司排名,单休避雷,大小周公司,996,双休购,双休查询,企业双休制度">
<meta name="robots" content="index, follow, max-image-preview:large">
<link rel="canonical" href="https://dujeongil-galaxy.github.io/shuangxiugou/companies.html">
<meta property="og:type" content="website">
<meta property="og:site_name" content="双休购 ShuangxiuGo">
<meta property="og:locale" content="zh_CN">
<meta property="og:title" content="{title}">
<meta property="og:description" content="{esc(desc)}">
<meta property="og:url" content="https://dujeongil-galaxy.github.io/shuangxiugou/companies.html">
<meta property="og:image" content="https://dujeongil-galaxy.github.io/shuangxiugou/assets/og-cover.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="{title}">
<meta name="twitter:description" content="{esc(desc)}">
<link rel="icon" type="image/svg+xml" href="./favicon.svg">
<script type="application/ld+json">
{ld_json}
</script>
<style>
*{{box-sizing:border-box}}
body{{margin:0;font-family:system-ui,-apple-system,'PingFang SC','Microsoft YaHei',sans-serif;
line-height:1.7;color:#1f2937;background:#f3f4f6}}
.wrap{{max-width:900px;margin:0 auto;padding:28px 18px 60px;background:#fff;min-height:100vh}}
h1{{font-size:26px;font-weight:800;margin:0 0 8px;line-height:1.35}}
h2{{font-size:18px;font-weight:800;margin:32px 0 10px;padding-bottom:6px;border-bottom:2px solid #e5e7eb}}
h2 small{{font-size:13px;font-weight:400;color:#6b7280;margin-left:8px}}
.sub{{color:#6b7280;font-size:14px;margin:0 0 18px}}
.nav{{font-size:14px;margin:0 0 20px;padding-bottom:14px;border-bottom:1px solid #e5e7eb}}
a{{color:#0F766E;text-decoration:none}}
a:hover{{text-decoration:underline}}
.box{{background:#f0fdfa;border-left:4px solid #0F766E;padding:12px 16px;margin:0 0 20px;border-radius:0 8px 8px 0;font-size:14px}}
.list{{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:8px}}
.list li{{background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:9px 12px;font-size:14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}}
.list .badge{{display:inline-block;min-width:22px;text-align:center;padding:2px 6px;border-radius:6px;color:#fff;font-size:12px;font-weight:800}}
.list .co{{color:#6b7280;font-size:12px;flex:1 1 100%;margin-top:-2px}}
.list .ev{{margin-left:auto;color:#9ca3af;font-size:12px;white-space:nowrap}}
footer{{margin-top:40px;padding-top:16px;border-top:1px solid #e5e7eb;font-size:13px;color:#6b7280;line-height:1.8}}
</style>
<meta name="google-adsense-account" content="ca-pub-5270311938787209">
<script src="./ua-guard.js?v=24"></script>
</head>
<body>
<div class="wrap">
<p class="nav"><a href="./index.html">双休购首页</a> · <a href="./about.html">评级口径</a> · <a href="./projects.html">同类项目</a> · <a href="./sitemap.xml">站点地图</a></p>
<h1>双休公司名单：{len(rows)} 家企业双休评级总览</h1>
<p class="sub">按 S/A/B/C/D/U 六级排列 · {total_ev} 条证据公开可查 · 更新于 {today}</p>
<div class="box">本页是<b>纯静态索引</b>，不依赖 JavaScript 即可读取全部企业名单与评级。点企业名查看该企业的证据链、双休率与原始来源。评级口径见<a href="./about.html">关于本站</a>；本站为开源二次开发版本，与已停服的同名小程序无关。</div>
{chr(10).join(groups)}
<!-- sxg-legal-links（全站法务与信息页链接） -->
<footer class="sxg-legal" style="margin:18px auto 8px;max-width:760px;padding:0 18px;font-size:13px;line-height:1.9;text-align:center;color:#6b7280">
<p>双休购 ShuangxiuGo · 开源的劳工友好品牌索引与网购透镜。企业信息由站长人工核实，附公开证据链；评级仅反映公开资料与员工实测，不构成法律结论。</p>
<p>数据口径：{len(rows)} 家企业 / {total_ev} 条证据 / {total_linked} 条附原始链接 · 分级统计 {' · '.join(f'{g} {gc.get(g,0)} 家' for g in ['S','A','B','C','D','U'])}</p>
<p><a href="./privacy.html" style="color:#0F766E">隐私政策</a> · <a href="./disclaimer.html" style="color:#0F766E">免责声明</a> · <a href="./about.html" style="color:#0F766E">关于本站</a> · <a href="./contact.html" style="color:#0F766E">联系站长</a> · <a href="./community-rules.html" style="color:#0F766E">留言准则</a></p>
</footer>
<script defer src="./ai-link.js?v=4"></script>
</div>
</body>
</html>
'''

dst = os.path.join(ROOT, 'companies.html')
with open(dst, 'w', encoding='utf-8', newline='') as f:
    f.write(out)
print('written', dst, len(out.encode('utf-8')), 'bytes')
print('rows:', len(rows), 'evidence:', total_ev, 'grades:', dict(gc))
