/* ==========================================================================
   notes 随笔加密脚本
   --------------------------------------------------------------------------
   用途：把 notes-plaintext.md 正文加密后写回 notes.enc（密文容器）。
   仓库里只留密文，访客在页面上输密码才能解开。密码不写进任何文件，也不进仓库。

   用法：
     node scripts/encrypt-notes.mjs            # 交互输入密码
     node scripts/encrypt-notes.mjs --key=xxx  # 直接给密码（仅本机调试用）

   ⚠️ 明文原文请自行留存在本地，不要提交。仓库里只应该有密文。
   ⚠️ 2026-12-15 起密文外移到 notes.enc，notes.html 只留轻量面板 + 按需 fetch。
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PAGE = path.join(ROOT, 'notes.html');
const ENC = path.join(ROOT, 'notes.enc');
const SOURCE = path.join(ROOT, 'notes-plaintext.md');

/* ---- 加密参数 ----
   PBKDF2 迭代次数：上限 100000，不能更高。
   2026-12-21 根因：正文解密已搬进 Cloudflare Worker（/api/notes/read），
   Workers 的 WebCrypto deriveBits 把 PBKDF2 迭代次数硬限制在 100000，
   超过会抛 NotSupportedError → /api/notes/read 返回 500（填什么口令都解不开）。
   旧 notes.enc 用 210000 加密，Worker 从第一天起就解不开，故降为 100000。
   （照片/LOGO 在浏览器端解密，不受此限，仍是 210000，不要一起改。）
   每次加密都重新随机生成 salt / iv —— 相同密码两次加密结果不同，
   这样密文本身不泄露「两次内容是否相同」。 */
const ITERATIONS = 100_000;
const KEYLEN = 32;
const SALT_BYTES = 16;
const IV_BYTES = 12;

function askPassword() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
  });
  return new Promise((resolve) => {
    process.stdout.write('请输入密码（至少 12 位，输入不回显）：');
    rl.question('', (pw) => {
      process.stdout.write('\n再输一次确认：');
      rl.question('', (pw2) => {
        rl.close();
        if (pw !== pw2) {
          console.error('\n两次输入不一致，已中止。');
          process.exit(1);
        }
        if (pw.length < 12) {
          console.error('\n密码太短，至少 12 位。');
          process.exit(1);
        }
        resolve(pw);
      });
    });
    // 关闭 echo
    rl._writeToOutput = function (str) {
      if (str.includes(pwEcho)) rl.output.write('*');
      else if (!str.includes(pwEcho)) rl.output.write(str);
    };
  });
}

let pwEcho = '';

/* ---- 主流程 ---- */

async function main() {
  if (!fs.existsSync(SOURCE)) {
    console.error(`找不到明文源文件：${SOURCE}`);
    console.error('请把正文原样存成 notes-plaintext.md（不要提交它）。');
    process.exit(1);
  }

  let password;
  const argKey = process.argv.find((a) => a.startsWith('--key='));
  if (argKey) {
    password = argKey.slice('--key='.length);
  } else {
    password = await askPassword();
  }

  const plaintext = fs.readFileSync(SOURCE, 'utf8');
  const salt = crypto.randomBytes(SALT_BYTES);
  const iv = crypto.randomBytes(IV_BYTES);

  const key = crypto.pbkdf2Sync(password, salt, ITERATIONS, KEYLEN, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  const payload = JSON.stringify({
    v: 1,
    kdf: 'pbkdf2-sha256',
    iter: ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: ciphertext.toString('base64'),
  });

  // ⚠️ 2026-12-15 起密文外移：payload 直接写 notes.enc，不再内联回 notes.html。
  //    notes.html 只保留轻量门禁面板与按需 fetch 逻辑，页面结构一字不动。
  if (!fs.existsSync(PAGE)) {
    console.error(`找不到目标页面：${PAGE}`);
    process.exit(1);
  }
  const pageBefore = fs.readFileSync(PAGE, 'utf8');
  if (!/notes\.enc/.test(pageBefore)) {
    console.error('自查失败：notes.html 未引用 notes.enc，密文外移链路断开，已中止。');
    process.exit(1);
  }
  // 页面本次不再改动，pageBefore 仅作「锁屏明文声明」泄露参照。

  // 门禁自查：payload 若含 </script>，页面会提前闭合导致泄露
  if (/<\/script/i.test(payload)) {
    console.error('自查失败：密文中含 </script 序列，已中止。');
    process.exit(1);
  }

  // 门禁自查：只查「正文可见文字」。
  // head/style 里的 noindex、font-family 这类样板在密文页模板中也会出现，
  // 拿它们做判据会永远误报 —— 真正要保证的是读者看不到的那部分内容。
  const bodyText = plaintext
    .slice(plaintext.indexOf('<body>'))
    .replace(/<script[\s\S]*?<\/script>/g, '')  // 脚本样板不算正文
    .replace(/<[^>]+>/g, '\n');
  // ⚠️ 2026-10-22 隐私纪律整改：旧版在这里硬编码了三段正文片段做判据
  //    （章节标题、动作原句等）——那等于把随笔正文抄进了公开仓库。
  //    现改为动态抽取：正文里所有 ≥4 字的中文片段全部查一遍，
  //    仓库里不存任何正文内容。短片段（标题往往不足 12 字）也因此
  //    首次纳入覆盖，不再需要硬编码清单兜底。
  const fragments = bodyText
    .split('\n')
    .map((s) => s.trim())
    // 只查中文片段：JS 片段、短标签在密文页里也会出现，会误报
    .filter((s) => s.length >= 4 && /[一-龥]/.test(s));
  for (const s of fragments) {
    // 锁屏上有意明文展示的内容（如声明副本）不算泄露 —— 以加密前的页面为准
    if (pageBefore.includes(s)) continue;
    if (payload.includes(s)) {
      // 报错只给长度 + sha256，不打印片段本身（本地日志也不落正文）
      const fp = crypto.createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16);
      console.error(`自查失败：明文片段出现在产物中（长度 ${s.length}，sha256 ${fp}…），已中止。`);
      process.exit(1);
    }
  }
  // 门禁自查：密文必须是纯 ASCII（base64 + JSON 外壳）。
  // 这条不是恒真检查：一旦有人改脚本、把明文直接塞进 payload
  // （或跳过加密），中文字符就会出现在密文里，这里立刻抓住。
  if (/[^\x20-\x7e]/.test(payload)) {
    console.error('自查失败：密文含非 ASCII 字符 → 可能误把明文写进了 payload，已中止。');
    process.exit(1);
  }
  fs.writeFileSync(ENC, payload, 'utf8');
  console.log(`已加密写入 ${path.relative(ROOT, ENC)}（密文容器，notes.html 面板不动）`);
  console.log(`明文长度 ${plaintext.length} 字符 → 密文 ${payload.length} 字符`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
