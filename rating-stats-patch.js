/*
 * rating-stats-patch.js — 动态修正顶部四格统计数字
 * 
 * 背景：压缩 bundle 里四格统计数字（81/31/59/241）是硬编码常数，按铁律不许修改。
 * 但 2026-11-04 评级变动（Apple 当时保持 S 级、农行 C→A）后为 82/31/58；
 * 2026-12-23 新规复核：Apple 等 6 家旧 S 级改 A 级，红榜 S/A 总数不变；
 * 2026-11-05 小米 B→A（公司普遍每周双休）后，实际数字为 83/31/57。
 * 本补丁在 React 渲染完成后，通过 DOM 操作动态修正这三个数字。
 * 
 * 修正逻辑：
 *   1. 找到四格统计容器（.bg-emerald-50/60 等）
 *   2. 按标签文本定位每个格子（双休红榜/大小周观察/避雷预警）
 *   3. 更新数字节点的 textContent
 * 
 * 挂载时机：
 *   - DOMContentLoaded 后执行一次
 *   - MutationObserver 监听 #root 子树变化（React 重渲染会重置数字）
 * 
 * 2026-11-04 站长线下核实后评级变动：
 *   - Apple 2026-11-04 当时保持 S 级（核实的是授权经销商，非 Apple 官方直营店）；2026-12-23 按新规复查改 A 级
 *   - 农行 C→A（各网点每周关门一天不固定 + 员工轮流双休）
 *   - 红榜(S/A): 81 → 82（+1，农行 C→A）
 *   - 大小周(B): 31 → 31（不变）
 *   - 避雷(C): 59 → 58（-1，农行 C→A）
 *
 * 2026-11-08 新增「陆喜依」S 级（站长指定，依据公开放假通知与媒体采访）：
 *   - 红榜(S/A): 83 → 84（+1）
 *   - 大小周(B)、避雷(C) 不变
 *
 * 2026-11-05 小米 B→A（爱企查公开知识条目：公司普遍每周双休）：
 *   - 红榜(S/A): 82 → 83（+1）
 *   - 大小周(B): 32 → 31（-1）
 *   - 避雷(C): 57 不变
 *
 * 2026-11-11 新增「吉利汽车」C 级（站长指令：比亚迪不改，吉利/理想按本站月休口径评级；
 *   吉利依据：界面新闻披露集团加班打卡制 + 子公司「上六休一」+ 劳动监察在办投诉）：
 *   - 避雷(C): 57 → 58（+1）
 *   - 红榜(S/A)、大小周(B) 不变
 *
 * 2026-11-12 长城汽车 C→B（站长指令：官宣全员双休已落地办公/研发岗，产线仍单双休，属双休不稳；
 *   双休率按 2025 年报岗位人数结构加权换算 51%，平均下班 18:30 招聘口径）：
 *   - 大小周观察(B): 31 → 32（+1）
 *   - 避雷预警(C): 58 → 57（-1）
 *   - 红榜(S/A) 不变
 *
 * 2026-11-12 新增「广发银行」「四川天府银行」两张 A 级卡（站长指令）：
 *   - 红榜(S/A): 84 → 86（+2）
 *   - 大小周(B)、避雷(C) 不变
 *
 * 2026-11-13 小米汽车 C→B（站长人工介入，修改日期 2026-11-13，详见 brand/xiaomi-auto.html
 *   「⚑ 站长人工干预记录」）：建卡时 AI 按月休口径初评 C 级（产线月休不足 6 天）；站长当日
 *   上调 B 级——理由：①岗位/基地两级分化（研发/销售/职能岗通常双休、产线一厂六休一、
 *   二厂五休二、三厂传四休三，2026-06 网传排班表），单一 C 级对白领岗求职者偏低；
 *   ②证据均为招聘/资讯与自媒体二手转述，不足以支撑避雷定性；③一厂六休一最差口径
 *   未被推翻，不至 A。同日补有驾分厂排班证据入证据链。
 *   - 大小周观察(B): 32 → 33（+1）
 *   - 避雷预警(C): 59 → 58（-1）
 *   - 红榜(S/A) 不变
 *
 * 2026-11-13 新增「广汽丰田」B 级卡（第 128 张自定义卡）：研发/职能岗招聘自述做五休二
 *   （5 天 8 小时、朝八晚五），产线两班倒且 2023 被报道「欠班/补班、拿不到加班工资」，
 *   产线月休无可采信口径——C 档证据不足、A 档证据也不足，判 B（双休不稳）；数值留空。
 *   - 大小周观察(B): 33 → 34（+1）
 *   - 避雷预警(C)、红榜(S/A) 不变
 *
 * 2026-11-13 同日 BYD/奇瑞卡面备注补品牌动态线索（与工时无关不参与定档），四格不变。
 *
 * 2026-11-13 小米 A→B（站长要求下调，修改日期 2026-11-13；首页不另加备注亦为站长要求）：
 *   同一爱企查条目完整口径显示名义双休被工时文化侵蚀（实际下班 20:00-21:30、日均 11-12
 *   小时、工时排名影响绩效），叠加小米之家上六休一/工厂倒班 12 小时——A 档要求双休真实
 *   兑现，名实差距明显，按 B 档「双休不稳」定档（与长城同口径）。
 *   - 红榜(S/A): 86 → 85（-1）
 *   - 大小周观察(B): 34 → 35（+1）
 *   - 避雷预警(C) 不变
 *
 * 2026-12-27「榜单口径双休（待独立复核）」54 家逐家复核（按《54家核实表》）后重算：
 *   7 家补齐证据后去待复核（档位不变）；20 家证伪降档（19 家档位改写，京东维持 C）；
 *   5 家因集团与子公司并存保留待核；22 家补证据缺口。
 *   档位分布由 S+1/S5/A72/B43/C67/D3/U6 变为 S+1/S5/A55/B48/C76/D3/U9（仍 197 家）。
 *
 * 2026-12-31 D 级透明化：华为终端由 C 级改为 D 级（员工死亡后装死红线），
 *   档位分布变为 S+1/S5/A55/B48/C75/D4/U9（仍 197 家）；避雷预警格 = C+D 合计仍为 79，
 *   故下面 CORRECTIONS 的「避雷预警」数字不变，只有内部构成由 C76+D3 变为 C75+D4。
 *   - 红榜(S+/S/A): 78 → 61（A 72→55：A→C 7 家、A→B 7 家、A→U 3 家）
 *   - 大小周观察(B): 43 → 48（A→B 7 家转入，B→C 2 家转出，净 +5）
 *   - 避雷预警(C+D): 70 → 79（C 67→76，D 维持 3）；2026-12-31 后为 C 75 + D 4，合计仍 79
 *   2027-01-01 小米汽车按证据强度恢复 B 级（三份一手 JD 均为外包/派遣岗、一厂排班仅自媒体转述，
 *   12-24 新规未补足事实证据与适用对象缺口）：B 48→49、C 74→73、D 5 不变，避雷预警格 79→78。
 */

(function() {
  'use strict';

  const CORRECTIONS = {
    '双休红榜': 61, // 2026-12-27 54 家复核后重算：S+1+S5+A55      // S/A 级卡数（+1 农行 C→A，+1 小米 B→A，+1 陆喜依 S 级，+2 2026-11-12 广发/天府 A 级，-1 2026-11-13 小米 A→B 站长要求下调，+1 2026-12-23 BOSS直聘 D→A 按新规月休口径）
    '大小周观察': 50, // 2027-01-01 小米品牌卡按证据强度恢复 B 级（49→50）；2027-01-01 小米汽车按证据强度恢复 B 级（48→49） // 2026-12-27 54 家复核后重算：B 级 48    // B 级卡数（+1 Apple S→B，-1 小米 B→A，+1 2026-11-12 长城 C→B，+1 2026-11-13 小米汽车 C→B，+1 2026-11-13 广汽丰田 B 级，+1 2026-11-13 小米 A→B 站长要求下调，+1 2026-11-20 网易游戏 B 级新增）
    '避雷预警': 77, // 2027-01-01 小米品牌卡按证据强度恢复 B 级（C 72 + D 5 = 77，原 78）；2027-01-01 小米汽车按证据强度恢复 B 级（C 74→73 + D 5 = 78，原 79） // 2026-12-27 54 家复核后重算：C 级 76 + D 级 3；2026-12-31 D 级透明化后 C 级 75 + D 级 4（合计仍 79，故数字不变）      // C 级卡数（-1 农行 C→A，+1 2026-11-11 吉利 C 级，-1 2026-11-12 长城 C→B，+1 2026-11-12 零跑 C 级，+1 2026-11-13 建卡小米汽车 C 级，-1 2026-11-13 小米汽车 C→B 站长人工介入，+1 2026-11-15 沪上阿姨 C 级，+1 2026-12-03 茶瀑布 C 级，-1 2026-12-23 BOSS直聘 D→A 不再计入避雷格）
  };

  function applyCorrections() {
    // 找到所有统计格子
    const statBoxes = document.querySelectorAll('div[class*="bg-"][class*="rounded-xl"][class*="border"]');
    
    statBoxes.forEach(box => {
      // 找到标签元素（如「双休红榜」）
      const labelEl = box.querySelector('div[class*="text-"][class*="text-[11px]"]');
      if (!labelEl) return;
      
      const label = labelEl.textContent.trim();
      if (!(label in CORRECTIONS)) return;
      
      // 找到数字元素（.font-bold）
      const numEl = box.querySelector('div[class*="font-bold"][class*="text-base"]');
      if (!numEl) return;
      
      const currentNum = parseInt(numEl.textContent, 10);
      const correctNum = CORRECTIONS[label];
      
      if (currentNum !== correctNum) {
        numEl.textContent = correctNum;
        console.log(`[rating-stats-patch] 修正「${label}」: ${currentNum} → ${correctNum}`);
      }
    });
  }

  // 首次执行（延迟等待 React 渲染）
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(applyCorrections, 100));
  } else {
    setTimeout(applyCorrections, 100);
  }

  // MutationObserver 监听 React 重渲染
  let observer = null;
  function setupObserver() {
    if (observer) return;
    
    const root = document.getElementById('root');
    if (!root) {
      // React 还没挂载，延迟重试
      setTimeout(setupObserver, 50);
      return;
    }
    
    observer = new MutationObserver((mutations) => {
      // 检查是否有统计数字被重置
      let needsCorrection = false;
      for (const mut of mutations) {
        if (mut.type === 'childList' || mut.type === 'characterData') {
          needsCorrection = true;
          break;
        }
      }
      
      if (needsCorrection) {
        // 防抖：等 React 渲染稳定后再修正
        clearTimeout(applyCorrections._timer);
        applyCorrections._timer = setTimeout(applyCorrections, 50);
      }
    });
    
    observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    
    console.log('[rating-stats-patch] MutationObserver 已挂载');
  }

  setupObserver();
})();
