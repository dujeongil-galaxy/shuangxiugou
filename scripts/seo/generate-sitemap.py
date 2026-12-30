#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""sitemap.xml 生成器（真源版 · 2026-12-30 重写）

页面清单不再手写、不再写死 lastmod 常量。两处真源：

1. 品牌页：品牌数据真源 data/imported-brands.json 的 brands[].slug（priority 按 grade 推导，
   S/A→0.8、B/C→0.7、无评级→0.6）+ 磁盘 brand/<slug>.html（登记了却没页面＝报错）。
   data/recent-brands.json 的 entries[] 也参与核对：最新登记的品牌页必须在 sitemap 里。
2. 固定页：FIXED 白名单（首页 / 专题页 / 法务页），每个都必须是磁盘上真实存在的文件。

lastmod 一律取该文件最近一次 git 提交日期
（git log -1 --date=short --format=%ad -- <path>）：
没有提交记录的页面直接报错退出，**不允许**用「今天」兜底，
也不允许整站同一个日期 —— 那等于每天告诉爬虫「全站都更新了」，最后没人信。

用法：
    python scripts/seo/generate-sitemap.py             # 重新生成 sitemap.xml
    python scripts/seo/generate-sitemap.py --check     # 只校验，与磁盘文件有任何差异即退出 1
    python scripts/seo/generate-sitemap.py --fault NAME # 故障注入自检：断言必须拦住，拦不住退出 1
    python scripts/seo/generate-sitemap.py --stdout    # 打印内容不写盘

故障注入名单（--fault）：
    dup-lastmod      把所有 lastmod 改成同一天 → 必须被「批量刷日期」断言拦住
    missing-brand    从清单里摘掉一个品牌页   → 必须被「品牌页集合」断言拦住
    ghost-page       塞一条磁盘上不存在的路径（含未提交的新页）→ 必须被「文件存在」断言拦住
    future-date      把某条 lastmod 改成明天   → 必须被「未来日期」断言拦住
    noindex-page     把声明 noindex 的页塞进来 → 必须被「noindex 页」断言拦住
"""

import os
import re
import sys
import json
import subprocess
import datetime
from xml.dom import minidom

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BASE = 'https://dujeongil-galaxy.github.io/shuangxiugou'
OUT = os.path.join(ROOT, 'sitemap.xml')
DATA_DIR = os.path.join(ROOT, 'data')
BRAND_DIR = os.path.join(ROOT, 'brand')

# 固定页白名单：首页 + 专题页 + 法务页。顺序即 sitemap 输出顺序。
# 品牌页不在这里 —— 它们由品牌数据真源 + 磁盘扫描决定，写死会被新增品牌漏掉。
FIXED = [
    ('index.html', '/', 'daily', '1.0'),
    ('projects.html', '/projects.html', 'weekly', '0.8'),
    ('success-stories.html', '/success-stories.html', 'monthly', '0.7'),
    ('qq-nainai.html', '/qq-nainai.html', 'monthly', '0.7'),
    ('bystander.html', '/bystander.html', 'monthly', '0.7'),
    ('fifty-yuan.html', '/fifty-yuan.html', 'monthly', '0.7'),
    ('service-pack-story.html', '/service-pack-story.html', 'monthly', '0.7'),
    ('byd-report.html', '/byd-report.html', 'monthly', '0.7'),
    ('chaocha-report.html', '/chaocha-report.html', 'monthly', '0.7'),
    ('qq-browser-report.html', '/qq-browser-report.html', 'monthly', '0.7'),
    ('zunjie-report.html', '/zunjie-report.html', 'monthly', '0.7'),
    ('privacy.html', '/privacy.html', 'monthly', '0.3'),
    ('disclaimer.html', '/disclaimer.html', 'monthly', '0.3'),
    ('about.html', '/about.html', 'monthly', '0.5'),
    ('contact.html', '/contact.html', 'monthly', '0.3'),
    ('community-rules.html', '/community-rules.html', 'monthly', '0.3'),
    ('tea-rest-board.html', '/tea-rest-board.html', 'weekly', '0.7'),
    ('companies.html', '/companies.html', 'weekly', '0.9'),
]

PRIORITY_BY_GRADE = {'S': '0.8', 'A': '0.8', 'B': '0.7', 'C': '0.7'}
DEFAULT_PRIORITY = '0.6'
TODAY = datetime.date.today().isoformat()


class SitemapError(Exception):
    def __init__(self, code, msg):
        Exception.__init__(self, msg)
        self.code = code
        self.msg = msg


def fail(code, msg):
    raise SitemapError(code, msg)


# ---------- 真源读取 ----------

def read_json(name):
    path = os.path.join(DATA_DIR, name)
    if not os.path.exists(path):
        fail('S1', '品牌数据真源缺失：data/%s' % name)
    with open(path, 'r', encoding='utf-8') as f:
        return json.load(f)


def load_brand_truth():
    """返回 {slug: grade}。slug 来自 imported-brands.json，recent-brands.json 只做交叉核对。"""
    imported = read_json('imported-brands.json')
    brands = imported.get('brands')
    if not isinstance(brands, list) or not brands:
        fail('S1', 'data/imported-brands.json 里没有 brands 数组')
    truth = {}
    for b in brands:
        slug = (b or {}).get('slug')
        if not slug:
            fail('S1', 'data/imported-brands.json 里有一条缺少 slug')
        truth[slug] = (b.get('grade') or '').strip().upper()

    recent = read_json('recent-brands.json')
    for e in recent.get('entries') or []:
        slug = (e or {}).get('slug')
        if not slug:
            fail('S1', 'data/recent-brands.json 里有一条缺少 slug')
        truth.setdefault(slug, '')
    return truth


def disk_brand_slugs():
    if not os.path.isdir(BRAND_DIR):
        fail('S2', 'brand/ 目录不存在')
    out = []
    for name in sorted(os.listdir(BRAND_DIR)):
        if name.endswith('.html'):
            out.append(name[: -len('.html')])
    if not out:
        fail('S2', 'brand/ 目录里一个 html 都没有')
    return out


# ---------- git 日期 ----------

_LASTMOD_INDEX = None
_DIRTY_SET = None


def _decode(raw):
    return raw.decode('utf-8', 'replace')


def lastmod_index():
    """一次 git log 走完全历史，得到 {文件相对路径: 最近一次提交日期}。

    逐个文件跑 `git log -1 -- <path>` 要 200 多次进程启动（本机 3 分钟以上），
    这里一次拿全：log 从新到旧输出，某文件第一次出现时的日期就是它的最近提交日期。
    """
    global _LASTMOD_INDEX
    if _LASTMOD_INDEX is not None:
        return _LASTMOD_INDEX
    try:
        r = subprocess.run(
            ['git', 'log', '--date=short', '--pretty=format:__D__%ad', '--name-only', '--no-renames'],
            cwd=ROOT, capture_output=True,
        )
    except OSError:
        fail('S3', '无法执行 git，lastmod 必须取真实提交日期，不能在无 git 环境下生成')
    if r.returncode != 0:
        fail('S3', 'git log 失败，无法确定 lastmod（不要在浅克隆里生成 sitemap）')
    index = {}
    cur = None
    for line in _decode(r.stdout).splitlines():
        line = line.strip()
        if not line:
            continue
        if line.startswith('__D__'):
            cur = line[5:]
        elif cur and line not in index:
            index[line] = cur
    _LASTMOD_INDEX = index
    return index


def git_date(rel_path):
    """该文件最近一次 git 提交日期（YYYY-MM-DD）；无提交记录返回 None。"""
    return lastmod_index().get(rel_path)


def dirty_set():
    """工作区里还没提交的路径集合（lastmod 不该提前写进去）。"""
    global _DIRTY_SET
    if _DIRTY_SET is not None:
        return _DIRTY_SET
    r = subprocess.run(['git', 'status', '--porcelain', '--no-renames'],
                       cwd=ROOT, capture_output=True)
    paths = set()
    for line in _decode(r.stdout).splitlines():
        if len(line) < 4:
            continue
        paths.add(line[3:].strip().strip('"'))
    _DIRTY_SET = paths
    return paths


def is_dirty(rel_path):
    return rel_path in dirty_set()


# ---------- 清单 ----------

def build_entries(fault=None):
    entries = []
    brands = load_brand_truth()
    disk = disk_brand_slugs()

    # 页面真实存在但品牌真源没登记的（自建页），照旧收录，priority 走默认档。
    registered_missing = [s for s in brands if s not in disk]
    if registered_missing:
        fail('S4', '品牌数据真源登记了、但磁盘没有对应页面：%s' % ', '.join(sorted(registered_missing)))

    for f, loc, cf, pr in FIXED:
        entries.append({'file': f, 'loc': loc, 'changefreq': cf, 'priority': pr})

    picked = list(disk)
    if fault == 'missing-brand':
        picked = picked[:-1]  # 故意漏掉最后一个品牌页

    for slug in picked:
        grade = brands.get(slug, '')
        entries.append({
            'file': 'brand/%s.html' % slug,
            'loc': '/brand/%s.html' % slug,
            'changefreq': 'monthly',
            'priority': PRIORITY_BY_GRADE.get(grade, DEFAULT_PRIORITY),
        })

    if fault == 'ghost-page':
        entries.append({'file': 'brand/__ghost__.html', 'loc': '/brand/__ghost__.html',
                        'changefreq': 'monthly', 'priority': '0.7'})
    if fault == 'noindex-page':
        entries.append({'file': 'notes.html', 'loc': '/notes.html',
                        'changefreq': 'monthly', 'priority': '0.7'})
    return entries


def attach_lastmod(entries, fault=None):
    for e in entries:
        path = os.path.join(ROOT, e['file'].replace('/', os.sep))
        e['exists'] = os.path.exists(path)
        e['lastmod'] = git_date(e['file']) if e['exists'] else None
        e['dirty'] = is_dirty(e['file']) if e['exists'] else False
    if fault == 'future-date' and entries:
        tomorrow = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
        entries[0]['lastmod'] = tomorrow
    if fault == 'dup-lastmod':
        for e in entries:
            e['lastmod'] = TODAY
    return entries


# ---------- 断言 ----------

NOINDEX_RE = re.compile(r'<meta[^>]+name=["\']robots["\'][^>]*content=["\'][^"\']*noindex', re.I)


WARNINGS = []


def assert_entries(entries):
    problems = []
    warnings = WARNINGS
    for e in entries:
        if not e['exists']:
            problems.append(('A1', '清单里的页面在磁盘上不存在：%s' % e['file']))
            continue
        if not e['lastmod']:
            problems.append(('A2', '页面没有 git 提交记录，无法确定 lastmod：%s' % e['file']))
            continue
        if not re.match(r'^\d{4}-\d{2}-\d{2}$', e['lastmod']):
            problems.append(('A3', 'lastmod 格式不对：%s → %s' % (e['file'], e['lastmod'])))
        elif e['lastmod'] > TODAY:
            problems.append(('A3', 'lastmod 是未来日期：%s → %s' % (e['file'], e['lastmod'])))
        if e['dirty']:
            # 只提示不改判定：dirty 的页面 lastmod 仍是它上一次真实提交日期，
            # 并不会被写成「今天」，所以不构成「批量刷日期」。提交后重跑一次即可对齐。
            warnings.append('页面有未提交改动，lastmod 仍是上次提交日期：%s' % e['file'])
        try:
            with open(os.path.join(ROOT, e['file'].replace('/', os.sep)), 'r', encoding='utf-8') as f:
                head = f.read(4000)
        except OSError:
            head = ''
        if NOINDEX_RE.search(head):
            problems.append(('A5', '声明了 noindex 的页面不许进 sitemap：%s' % e['file']))

    locs = [e['loc'] for e in entries]
    seen = set()
    dup = []
    for l in locs:
        if l in seen and l not in dup:
            dup.append(l)
        seen.add(l)
    if dup:
        problems.append(('A6', 'URL 重复：%s' % ', '.join(sorted(dup))))

    dates = [e['lastmod'] for e in entries if e.get('lastmod')]
    if len(entries) > 5 and dates and len(set(dates)) == 1:
        problems.append(('A7', '全部 %d 条 lastmod 都是 %s —— 批量刷日期，lastmod 必须是各自 git 提交日期'
                         % (len(entries), dates[0])))

    # 品牌页集合必须与磁盘完全一致
    disk = set('brand/%s.html' % s for s in disk_brand_slugs())
    listed = set(e['file'] for e in entries if e['file'].startswith('brand/'))
    if disk - listed:
        problems.append(('A8', '品牌页没进 sitemap：%s' % ', '.join(sorted(disk - listed))))
    if listed - disk:
        problems.append(('A8', 'sitemap 里的品牌页在磁盘上不存在：%s' % ', '.join(sorted(listed - disk))))

    # 固定页必须齐全
    listed_loc = set(locs)
    for f, loc, cf, pr in FIXED:
        if loc not in listed_loc:
            problems.append(('A9', '固定页没进 sitemap：%s' % loc))

    if problems:
        code, msg = problems[0]
        extra = '' if len(problems) == 1 else '（另有 %d 条问题）' % (len(problems) - 1)
        fail(code, msg + extra)
    return True


# ---------- 渲染与结构自检 ----------

def render(entries):
    lines = ['<?xml version="1.0" encoding="UTF-8"?>',
             '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for e in entries:
        lines.append('  <url>')
        lines.append('    <loc>%s%s</loc>' % (BASE, e['loc']))
        lines.append('    <lastmod>%s</lastmod>' % e['lastmod'])
        lines.append('    <changefreq>%s</changefreq>' % e['changefreq'])
        lines.append('    <priority>%s</priority>' % e['priority'])
        lines.append('  </url>')
    lines.append('</urlset>')
    return '\n'.join(lines) + '\n'


def validate_xml(text):
    if '\r' in text:
        fail('X1', 'sitemap 里出现 CR，必须是 LF')
    if '<!--' in text:
        fail('X1', 'sitemap 里出现注释')
    if re.search(r'[\u4e00-\u9fff]', text):
        fail('X1', 'sitemap 里出现中文')
    try:
        dom = minidom.parseString(text.encode('utf-8'))
    except Exception as exc:
        fail('X1', 'XML 解析失败：%s' % exc)
    root = dom.documentElement
    if root.tagName != 'urlset':
        fail('X1', '根元素不是 urlset')
    if root.getAttribute('xmlns') != 'http://www.sitemaps.org/schemas/sitemap/0.9':
        fail('X1', 'urlset 命名空间不对')
    for url in root.getElementsByTagName('url'):
        loc = url.getElementsByTagName('loc')
        if len(loc) != 1 or not loc[0].firstChild:
            fail('X1', '<url> 缺 loc')
        value = loc[0].firstChild.nodeValue
        if not value.startswith('https://') or ' ' in value:
            fail('X1', 'loc 不是 https 绝对地址或含空格：%s' % value)
    return len(root.getElementsByTagName('url'))


# ---------- 入口 ----------

def generate(fault=None):
    entries = attach_lastmod(build_entries(fault), fault)
    assert_entries(entries)
    text = render(entries)
    validate_xml(text)
    for w in WARNINGS:
        sys.stderr.write('[WARN A4] %s\n' % w)
    return text, entries


FAULT_EXPECT = {
    'dup-lastmod': 'A7',
    'missing-brand': 'A8',
    'ghost-page': 'A1',
    'future-date': 'A3',
    'noindex-page': 'A5',
}


def main(argv):
    check = '--check' in argv
    to_stdout = '--stdout' in argv
    fault = None
    if '--fault' in argv:
        fault = argv[argv.index('--fault') + 1]

    if fault:
        if fault not in FAULT_EXPECT:
            print('未知故障：%s（可选：%s）' % (fault, ', '.join(sorted(FAULT_EXPECT))))
            return 2
        expect = FAULT_EXPECT[fault]
        try:
            generate(fault)
        except SitemapError as exc:
            if exc.code == expect:
                print('故障注入 %s 被断言 %s 拦住：%s' % (fault, exc.code, exc.msg))
                return 0
            print('故障注入 %s 被 %s 拦住，但预期是 %s：%s' % (fault, exc.code, expect, exc.msg))
            return 1
        print('故障注入 %s 没有被拦住 —— 断言失效' % fault)
        return 1

    try:
        text, entries = generate()
    except SitemapError as exc:
        print('[%s] %s' % (exc.code, exc.msg))
        return 1

    old = ''
    if os.path.exists(OUT):
        with open(OUT, 'r', encoding='utf-8', newline='') as f:
            old = f.read()

    if check:
        if old == text:
            print('sitemap.xml 与真源一致（%d 条 URL）' % len(entries))
            return 0
        old_lines = old.splitlines()
        new_lines = text.splitlines()
        diff = [(i + 1, a, b) for i, (a, b) in enumerate(zip(old_lines, new_lines)) if a != b]
        print('sitemap.xml 与真源不一致，共 %d 行不同：' % (len(diff) + abs(len(old_lines) - len(new_lines))))
        for lineno, a, b in diff[:20]:
            print('  第 %d 行\n    磁盘: %s\n    真源: %s' % (lineno, a.strip(), b.strip()))
        return 1

    if to_stdout:
        sys.stdout.write(text)
        return 0

    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    dates = sorted(set(e['lastmod'] for e in entries))
    print('已写入 sitemap.xml：%d 条 URL（品牌页 %d / 固定页 %d），lastmod 分布 %s ~ %s（%d 个不同日期）'
          % (len(entries), len([e for e in entries if e['file'].startswith('brand/')]),
             len(FIXED), dates[0], dates[-1], len(dates)))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
