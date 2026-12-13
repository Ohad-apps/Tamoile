import fs from 'fs';
import path from 'path';
import http from 'http';
import vm from 'vm';
import { execFileSync } from 'child_process';
import { chromium } from 'playwright';

const apiKey = process.env.NVIDIA_API_KEY;
const title = process.env.ISSUE_TITLE || '';
const body = process.env.ISSUE_BODY || '';

const NVIDIA_BASE = 'https://integrate.api.nvidia.com/v1';
const LOCAL_BASE = 'http://localhost:4173/';
const ROOT_DIR = process.cwd();

const CORE_FILES = new Set(['index.html', 'style.css', 'app.js', 'data.json']);
const BLOCKED_ROOT_FILES = new Set(['agent.mjs', 'package.json', 'package-lock.json']);
const EXTRA_FILE_REGEX = /^[a-zA-Z0-9_-]+\.(js|json|svg)$/i;

function isAllowedFile(fileName) {
  if (BLOCKED_ROOT_FILES.has(fileName.toLowerCase())) return false;
  if (CORE_FILES.has(fileName)) return true;
  return EXTRA_FILE_REGEX.test(fileName);
}

if (!apiKey) {
  console.error("Missing NVIDIA_API_KEY secret!");
  process.exit(1);
}

// זיהוי חכם: האם ה-Issue דורש יצירה או עריכה של data.json?
const dataExists = fs.existsSync('data.json');
const issueMentionsData = /\b(data\.json|cards?|items?|questions?|words?|dataset|content|database|list)\b|כרטיס|שאלות|מילים|מאגר|תוכן|נתונים/i.test(`${title}\n${body}`);
const shouldModifyData = !dataExists || issueMentionsData;

console.log(`📊 Data mode: ${shouldModifyData ? 'FULL EDIT/CREATE (data.json included)' : 'READ-ONLY SCHEMA PREVIEW (data.json preserved for speed)'}`);

function getRepoFiles(dir = '.', fileList = {}) {
  const ignore = new Set(['.git', 'node_modules', '.github', 'package-lock.json', 'agent.mjs']);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignore.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      getRepoFiles(fullPath, fileList);
    } else if (/\.(html|css|js|mjs|json|svg)$/i.test(entry.name)) {
      fileList[fullPath] = fs.readFileSync(fullPath, 'utf8');
    }
  }
  return fileList;
}

const repoFiles = getRepoFiles();
const contextStr = Object.entries(repoFiles)
  .map(([file, content]) => {
    if (file === 'data.json' && !shouldModifyData) {
      try {
        const parsed = JSON.parse(content);
        const sample = Array.isArray(parsed) ? parsed.slice(0, 3) : parsed;
        return `--- FILE: data.json (EXISTING - DO NOT REWRITE! Total items: ${Array.isArray(parsed) ? parsed.length : 'object'}. Sample schema below) ---\n${JSON.stringify(sample, null, 2)}`; } catch (_) { return `--- FILE: data.json (EXISTING - DO NOT REWRITE! First 500 chars) ---\n${content.slice(0, 500)}`;
      }
    }
    return `--- FILE: ${file} ---\n${content}`;
  })
  .join('\n\n');

const dataInstruction = shouldModifyData
  ? `4. "data.json": Valid JSON array of rich Hebrew game cards/items matching the issue requirements (output "data.json" FIRST, using compact formatting so it never truncates).`
  : `4. "data.json": ALREADY EXISTS AND IS LOCKED FOR THIS ISSUE. Do NOT output or modify "data.json" — save tokens and only output the code files you are updating (e.g., "index.html", "style.css", "app.js").`;

const basePrompt = `You are a senior web developer building mobile-first Hebrew RTL party games and interactive web apps.
Solve this GitHub issue by creating or updating the files in the repository:
Title: ${title}
Description:
${body}

Current repository files:
${contextStr || '(Empty repository - creating from scratch)'}

CRITICAL OUTPUT & ARCHITECTURE RULES:
1. HYBRID ARCHITECTURE (Root Directory Only - NO subfolders):
   - Core files: "data.json", "index.html", "style.css", and "app.js".
   - Output ONLY the files that need to be created or modified!
   - Optional modular extensions (ONLY when complexity justifies it): Root-level files matching [a-zA-Z0-9_-]+.(js|json|svg). Any extra .js file MUST be loaded in "index.html".
2. KEEP CODE CONCISE: Write clean, modular, non-bloated CSS and JS (avoid redundant comments or repetitive CSS rules) so the response completes fast without truncation.
3. Output each file clearly labeled with its filename followed by a fenced code block, OR wrapped in <file path="filename">...</file> tags.
${dataInstruction}
5. "index.html": Semantic HTML5 structure (dir="rtl" lang="he"), importing Google Fonts ("Rubik" and "Heebo"), and linking style.css, any optional helper .js files, and app.js (with defer).
6. "style.css": Modern dark mobile-first iPhone portrait responsive UI (100dvh, zero horizontal overflow, safe-area insets, large touch targets, smooth transitions, high-contrast cards). Use "Rubik", sans-serif and CSS logical properties (margin-inline, padding-inline, inset-inline) for native RTL alignment.
7. "app.js": Game logic, Web Audio API sound effects (unlocked on first tap), state management, and UI handlers (plus a small built-in fallback card array in case fetch('data.json') fails).
8. Every single <button> and clickable element across ALL screens MUST have a valid, defined function or event listener — zero dead buttons.
9. HEBREW PUNCTUATION & STRING SAFETY (CRITICAL): Write natural Hebrew (e.g., צ'יפס, ג'ינס, צה"ל, בע"מ).
   - In ".json" files: ALWAYS wrap keys and string values in double quotes ("), and escape internal double quotes (e.g., "צה\\"ל").
   - In ".js" files: Prefer backticks (\`...\`) for strings containing Hebrew text, or escape internal quotes properly.
10. Never use blocking browser dialogs like alert(), confirm(), or prompt().`;

let liveModels = [];
try {
  const modelsRes = await fetch(`${NVIDIA_BASE}/models`, { headers: { "Authorization": `Bearer ${apiKey}` }
  });
  if (modelsRes.ok) {
    const modelsData = await modelsRes.json();
    const allIds = (modelsData.data || []).map(m => m.id);
    liveModels = allIds.filter(id =>
      !/(embed|rerank|guard|safety|parse|ocr|vision|reward|riva|translate|asr|tts|audio|image|clip|dino|pii|detector|calibration|4b|8b|12b|small)/i.test(id)
    );
  }
} catch (e) {
  console.log("Could not fetch live models list:", e.message);
}

// תמיד מתחילים מהמודלים החזקים ביותר לאיכות קוד מקסימלית (המהירות מגיעה מדילוג על data.json)
const preferred = [
  "nvidia/nemotron-3-ultra-550b-a55b",
  "nvidia/nemotron-3.5-super-vl-120b-a12b",
  "mistralai/mistral-large-4-1t-a52b",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning",
  "minimaxai/minimax-m3.1-flash",
  "z-ai/glm-5.3-flash"
];

const candidateModels = [...new Set([...preferred, ...liveModels])].slice(0, 8);
console.log("Candidate models:", candidateModels.join(", "));

function extractFilesFromOutput(rawText) {
  const cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const files = {};
  const fence = '`' + '`' + '`';

  const xmlRegex = /<file\s+path=["']([^"']+)["']\s*>([\s\S]*?)<\/file>/gi;
  let match;
  while ((match = xmlRegex.exec(cleaned)) !== null) {
    const fp = match[1].trim();
    const content = match[2].replace(/^```[a-z]*\s*/i, "").replace(/```\s*$/i, "").trim();
    if (content) files[fp] = content;
  }
  if (Object.keys(files).length > 0) return files;

  const namedBlockRegex = /(?:^|\n)[^\n`]*?\b([a-zA-Z0-9_./-]+\.(?:html|css|js|mjs|json|svg))\b[^\n`]*\n+```[a-zA-Z]*\s*\n([\s\S]*?)```/gi;
  while ((match = namedBlockRegex.exec(cleaned)) !== null) {
    const fp = match[1].trim();
    const content = match[2].trim();
    if (content) files[fp] = content;
  }

  const lastFenceIdx = cleaned.lastIndexOf(fence);
  if (lastFenceIdx !== -1) {
    const tail = cleaned.slice(lastFenceIdx);
    if (!tail.slice(3).includes(fence)) {
      const headerBeforeFence = cleaned.slice(0, lastFenceIdx).split('\n').slice(-3).join('\n');
      const fileHeaderMatch = headerBeforeFence.match(/\b([a-zA-Z0-9_./-]+\.(?:html|css|js|mjs|json|svg))\b/i);
      if (fileHeaderMatch) {
        const fp = fileHeaderMatch[1].trim();
        const content = tail.replace(/^```[a-zA-Z]*\s*\n?/, '').trim();
        if (content && !files[fp]) {
          console.log(`⚠️ Recovered truncated block for ${fp} (${content.length} chars)`);
          files[fp] = content;
        }
      }
    }
  }
  if (Object.keys(files).length > 0) return files;

  const langMap = { html: 'index.html', css: 'style.css', js: 'app.js', javascript: 'app.js', json: 'data.json', svg: 'graphic.svg' };
  const genericBlockRegex = /```(html|css|javascript|js|json|svg)\s*\n([\s\S]*?)```/gi;
  while ((match = genericBlockRegex.exec(cleaned)) !== null) {
    const lang = match[1].toLowerCase();
    const targetFile = langMap[lang];
    const content = match[2].trim();
    if (targetFile && content) files[targetFile] = content;
  }
  if (Object.keys(files).length > 0) return files;

  throw new Error(`Could not extract files (len=${cleaned.length}). Preview: ${cleaned.slice(0, 150).replace(/\n/g, ' ')}`);
}

async function generateFiles(promptText) {
  for (const model of candidateModels) {
    console.log(`\n🚀 Trying model (Live Stream): ${model}...`);
    const controller = new AbortController();
    let idleTimer = setTimeout(() => controller.abort(new Error("Stalled for 45s")), 45000);
    const resetIdleTimer = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => controller.abort(new Error("Stalled for 45s")), 45000);
    };

    try {
      const response = await fetch(`${NVIDIA_BASE}/chat/completions`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: promptText }],
          temperature: 0.2,
          max_tokens: shouldModifyData ? 32768 : 16384,
          stream: true
        })
      });

      if (!response.ok) {
        clearTimeout(idleTimer);
        console.log(`🔴 Model ${model} HTTP ${response.status}, skipping...`);
        continue;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      let fullThinking = "";
      let fullContent = "";
      let thinkingPrintBuffer = "";
      let startedCoding = false;
      let charCount = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        resetIdleTimer();

        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split("\n");
        sseBuffer = lines.pop() || "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === "[DONE]") continue;

          try {
            const json = JSON.parse(payload);
            const delta = json.choices?.[0]?.delta || {};

            if (delta.reasoning_content) {
              fullThinking += delta.reasoning_content;
              thinkingPrintBuffer += delta.reasoning_content;
              if (thinkingPrintBuffer.includes("\n") || thinkingPrintBuffer.length >= 140) {
                console.log(`💭 ${thinkingPrintBuffer.replace(/\n+/g, " ").trim()}`);
                thinkingPrintBuffer = "";
              }
            }

            if (delta.content) {
              if (!startedCoding) {
                if (thinkingPrintBuffer.trim()) {
                  console.log(`💭 ${thinkingPrintBuffer.replace(/\n+/g, " ").trim()}`);
                  thinkingPrintBuffer = "";
                }
                console.log(`✍️ Model finished thinking and started writing code...`);
                startedCoding = true;
              }
              fullContent += delta.content;
              charCount += delta.content.length;
              if (charCount % 3000 < delta.content.length) {
                console.log(`   ...generated ${charCount} chars of code so far`);
              }
            }
          } catch (_) {}
        }
      }

      clearTimeout(idleTimer);
      if (thinkingPrintBuffer.trim()) {
        console.log(`💭 ${thinkingPrintBuffer.replace(/\n+/g, " ").trim()}`);
      }

      const combinedOutput = fullContent.trim() ? fullContent : fullThinking;

      if (combinedOutput.trim()) {
        const parsed = extractFilesFromOutput(combinedOutput);
        console.log(`✅ Extracted files [${Object.keys(parsed).join(', ')}] from: ${model}`);
        return parsed;
      } else {
        console.log(`🟡 Model ${model} closed stream with 0 characters, trying next...`);
      }
    } catch (err) {
      clearTimeout(idleTimer);
      console.log(`🔴 Model ${model} failed: ${err.message}`);
    }
  }
  throw new Error("No working model produced extractable files.");
}

function startLocalServer(port = 4173) {
  const mime = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml'
  };
  const server = http.createServer((req, res) => {
    const reqPath = req.url === '/' ? 'index.html' : req.url.split('?')[0].replace(/^\//, '');
    const safePath = path.resolve(ROOT_DIR, reqPath);
    if (!safePath.startsWith(ROOT_DIR) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(safePath);
    res.writeHead(200, { 'Content-Type': `${mime[ext] || 'text/plain'}; charset=utf-8` });
    fs.createReadStream(safePath).pipe(res);
  });
  return new Promise(resolve => server.listen(port, () => resolve(server)));
}

async function fillVisibleInputs(page) {
  const visibleInputs = page.locator('input:visible:not([disabled])');
  const inputCount = await visibleInputs.count();
  for (let k = 0; k < inputCount; k++) {
    const inp = visibleInputs.nth(k);
    const type = (await inp.getAttribute('type')) || 'text';
    if (['text', 'search', ''].includes(type)) {
      const val = await inp.inputValue();
      if (!val.trim()) {
        await inp.fill(`שחקן ${k + 1}`);
      }
    }
  }
}

async function verifyAllScreensAndButtons() {
  for (const requiredFile of CORE_FILES) {
    if (!fs.existsSync(requiredFile)) {
      throw new Error(`Missing required core file: ${requiredFile}`);
    }
  }

  const html = fs.readFileSync('index.html', 'utf8');
  if (!html.includes('</html>')) {
    throw new Error('Truncated index.html: missing closing </html> tag.');
  }

  const rootEntries = fs.readdirSync(ROOT_DIR, { withFileTypes: true });
  for (const entry of rootEntries) {
    if (!entry.isFile() || BLOCKED_ROOT_FILES.has(entry.name.toLowerCase())) continue;

    if (/\.json$/i.test(entry.name)) {
      try {
        JSON.parse(fs.readFileSync(entry.name, 'utf8'));
      } catch (e) {
        throw new Error(`Invalid JSON syntax in ${entry.name}: ${e.message}`);
      }
    }

    if (/\.js$/i.test(entry.name)) {
      const jsSource = fs.readFileSync(entry.name, 'utf8');
      const isModule = /\b(import|export)\b/.test(jsSource);
      try {
        if (isModule) {
          execFileSync(process.execPath, ['--check', '--input-type=module'], {
            input: jsSource,
            stdio: ['pipe', 'pipe', 'pipe']
          });
        } else {
          execFileSync(process.execPath, ['--check', entry.name], { stdio: 'pipe' });
        }
      } catch (e) {
        const stderr = e.stderr ? e.stderr.toString().trim() : e.message;
        throw new Error(`JavaScript syntax error in ${entry.name}:\n${stderr}`);
      }
    }
  }

  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  scripts.forEach((m, idx) => {
    new vm.Script(m[1], { filename: `inline-script-${idx}.js` });
  });

  const server = await startLocalServer(4173);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(`PageError: ${err.message}`));
    page.on('requestfailed', req => errors.push(`FailedRequest: ${req.url()}`));
    page.on('dialog', async dialog => {
      errors.push(`Blocking dialog used: ${dialog.message()}`);
      await dialog.dismiss();
    });

    await page.goto(LOCAL_BASE, { waitUntil: 'networkidle' });

    const missingHandlers = await page.evaluate(() => {
      const missing = [];
      document.querySelectorAll('[onclick]').forEach(el => {
        const code = el.getAttribute('onclick') || '';
        const fnMatch = code.match(/^([a-zA-Z0-9_$]+)\s*\(/);
        if (fnMatch && typeof window[fnMatch[1]] !== 'function') {
          missing.push(`Button "${el.innerText.trim()}" calls undefined function ${fnMatch[1]}()`);
        }
      });
      return missing;
    });
    if (missingHandlers.length > 0) {
      throw new Error('Broken onclick handlers: ' + missingHandlers.join(' | '));
    }

    const checkLayoutAndErrors = async (contextLabel) => {
      const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      if (hasOverflow) {
        throw new Error(`Mobile layout bug (${contextLabel}): Horizontal overflow detected on iPhone portrait screen (390px).`);
      }
      if (errors.length > 0) {
        throw new Error(`Runtime errors (${contextLabel}): ` + errors.join(' | '));
      }
    };

    await checkLayoutAndErrors('initial screen');

    const btnSelector = 'button:visible:not([disabled]), [role="button"]:visible:not([aria-disabled="true"]), .mode-card:visible';

    const initialCount = await page.locator(btnSelector).count();
    const maxBranches = Math.min(initialCount, 12);
    console.log(`🔍 Detected ${initialCount} entry controls on start screen. Exploring all ${maxBranches} branches...`);

    const globalTestedTransitions = new Set();

    for (let branchIdx = 0; branchIdx < maxBranches; branchIdx++) {
      await page.goto(LOCAL_BASE, { waitUntil: 'networkidle' });
      await fillVisibleInputs(page);

      const entryBtns = page.locator(btnSelector);
      if (branchIdx >= await entryBtns.count()) break;

      const entryBtn = entryBtns.nth(branchIdx);
      const entryInfo = await entryBtn.evaluate((el, idx) => ({
        sig: `${el.tagName}|${el.id}|${el.className}|${el.innerText.trim()}|${idx}`,
        text: el.innerText.trim()
      }), branchIdx);

      console.log(`  ➡️ Branch ${branchIdx + 1}/${maxBranches}: Clicking "${entryInfo.text || entryInfo.sig}"`);

      const beforeEntryDOM = await page.innerHTML('body');
      await entryBtn.click({ timeout: 2500 });
      await page.waitForTimeout(350);
      const afterEntryDOM = await page.innerHTML('body');

      if (/הבא|המשך|התחל|שחק|next|start/i.test(entryInfo.text) && beforeEntryDOM === afterEntryDOM) {
        throw new Error(`Dead Entry Button: Clicking "${entryInfo.text}" did not change the screen.`);
      }
      await checkLayoutAndErrors(`branch ${branchIdx + 1} entry`);

      const branchClicked = new Set([entryInfo.sig]);
      for (let step = 0; step < 20; step++) {
        await fillVisibleInputs(page);

        const visibleButtons = page.locator(btnSelector);
        const count = await visibleButtons.count();
        if (count === 0) break;

        let targetBtn = null;
        let targetInfo = null;
        for (let i = 0; i < count; i++) {
          const candidate = visibleButtons.nth(i);
          const info = await candidate.evaluate((el, idx) => ({
            sig: `${el.tagName}|${el.id}|${el.className}|${el.innerText.trim()}|${idx}`,
            text: el.innerText.trim()
          }), i);

          if (step < 4 && /חזור|ביטול|סגור|back|close|cancel/i.test(info.text)) {
            continue;
          }

          const transitionKey = `${branchIdx}:${info.sig}`;
          if (!branchClicked.has(info.sig) && !globalTestedTransitions.has(transitionKey)) {
            targetBtn = candidate;
            targetInfo = info;
            branchClicked.add(info.sig);
            globalTestedTransitions.add(transitionKey);
            break;
          }
        }
        if (!targetBtn) break;

        const beforeDOM = await page.innerHTML('body');
        await targetBtn.click({ timeout: 2500 });
        await page.waitForTimeout(350);
        const afterDOM = await page.innerHTML('body');

        if (/הבא|המשך|התחל|שחק|next|start/i.test(targetInfo.text) && beforeDOM === afterDOM) {
          throw new Error(`Dead Navigation Button in branch "${entryInfo.text}": Clicking "${targetInfo.text}" did not advance the screen or update the UI.`);
        }

        await checkLayoutAndErrors(`branch "${entryInfo.text}" -> "${targetInfo.text}"`);
      }
    }

    const dynamicMissing = await page.evaluate(() => {
      const missing = [];
      document.querySelectorAll('[onclick]').forEach(el => {
        const code = el.getAttribute('onclick') || '';
        const fnMatch = code.match(/^([a-zA-Z0-9_$]+)\s*\(/);
        if (fnMatch && typeof window[fnMatch[1]] !== 'function') {
          missing.push(`Dynamic button "${el.innerText.trim()}" calls undefined ${fnMatch[1]}()`);
        }
      });
      return missing;
    });
    if (dynamicMissing.length > 0) {
      throw new Error(dynamicMissing.join(' | '));
    }
  } finally {
    await browser.close();
    server.close();
  }
}

let currentPrompt = basePrompt;
let success = false;

for (let attempt = 1; attempt <= 3; attempt++) {
  console.log(`\n--- Attempt ${attempt} of 3 ---`);
  const filesMap = await generateFiles(currentPrompt);

  const validExtracted = {};
  for (const [rawPath, content] of Object.entries(filesMap)) {
    const normalizedPath = rawPath.replace(/^\.\/+/, '').trim();
    if (!isAllowedFile(normalizedPath)) {
      console.warn(`⚠️ Skipping unauthorized or nested file path from model: ${rawPath}`);
      continue;
    }
    if (normalizedPath === 'data.json' && !shouldModifyData) {
      console.log(`🛡️ Preserving existing data.json (skipping unnecessary rewrite)`);
      continue;
    }
    const targetPath = path.resolve(ROOT_DIR, normalizedPath);
    if (!targetPath.startsWith(ROOT_DIR)) {
      throw new Error(`Security violation: Path traversal attempt detected (${rawPath})`);
    }
    validExtracted[normalizedPath] = content;
  }

  for (const [fileName, content] of Object.entries(validExtracted)) {
    const targetPath = path.resolve(ROOT_DIR, fileName);
    fs.writeFileSync(targetPath, content, 'utf8');
    console.log(`Wrote ${fileName} (${content.length} bytes)`);
  }

  try {
    await verifyAllScreensAndButtons();
    console.log("✅ 100% Multi-Branch E2E iPhone portrait verification passed! All paths & buttons work.");
    success = true;
    break;
  } catch (err) {
    console.error(`❌ Attempt ${attempt} failed verification: ${err.message}`);
    if (attempt < 3) {
      const missingCore = [...CORE_FILES].filter(f => !fs.existsSync(f));
      if (missingCore.length > 0) {
        currentPrompt = `Your previous response ran out of tokens and omitted these required files: ${missingCore.join(', ')}.\n\nOriginal request:\nTitle: ${title}\n${body}\n\nIMPORTANT: Output ONLY the missing file(s) [${missingCore.join(', ')}] right now, completely and concisely, with filenames and fenced code blocks. Do NOT rewrite existing files.`;
      } else {
        const latestFiles = Object.entries(getRepoFiles())
          .filter(([f]) => !(f === 'data.json' && !shouldModifyData))
          .map(([f, c]) => `### ${f}\n\`\`\`\n${c}\n\`\`\``)
          .join('\n\n');
        currentPrompt = `Your previous output failed automated multi-branch E2E iPhone portrait browser testing with this exact error:\n${err.message}\n\nCurrent files:\n${latestFiles}\n\nFix this bug completely across all files (and complete any truncated file) and output ONLY the updated files with their filenames and fenced code blocks.`;
      }
    }
  }
}

if (!success) {
  console.error("Failed to generate verified working code after 3 attempts.");
  process.exit(1);
}
