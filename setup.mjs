#!/usr/bin/env node

import { execSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir, platform } from 'node:os';

const __filename = fileURLToPath(import.meta.url);
const REPO_DIR = dirname(__filename);
const HOME = homedir();

console.log('\n🚀 Starting MemesStudio Automated One-Click Setup...\n');

// 1. Check and Auto-Install FFmpeg
console.log('📦 Step 1: Checking System Dependencies (FFmpeg)...');
let hasFfmpeg = false;
try {
  const check = spawnSync('command -v ffmpeg', { shell: true, stdio: 'pipe' });
  if (check.status === 0 && check.stdout.toString().trim()) {
    hasFfmpeg = true;
  }
} catch (_) {}

if (hasFfmpeg) {
  console.log('   ✅ FFmpeg is already installed!');
} else {
  console.log('   ⚠️ FFmpeg not found! Attempting automatic installation...');
  try {
    const isTermux = existsSync('/data/data/com.termux') || Boolean(process.env.TERMUX_VERSION);
    if (isTermux) {
      console.log('   📱 Termux detected, running: pkg install -y ffmpeg');
      execSync('pkg install -y ffmpeg', { stdio: 'inherit' });
    } else if (platform() === 'linux') {
      console.log('   🐧 Linux detected, running: apt-get install -y ffmpeg');
      execSync('sudo apt update && sudo apt install -y ffmpeg', { stdio: 'inherit' });
    } else if (platform() === 'darwin') {
      console.log('   🍏 macOS detected, running: brew install ffmpeg');
      execSync('brew install ffmpeg', { stdio: 'inherit' });
    }
    console.log('   ✅ FFmpeg installed successfully!');
  } catch (err) {
    console.warn('   ⚠️ Could not auto-install FFmpeg. Please install it manually with: pkg install ffmpeg');
  }
}

// 2. Configure MCP Server in mcp_config.json
console.log('\n🤖 Step 2: Configuring MCP Server...');
const potentialConfigPaths = [
  join(HOME, '.gemini/config/mcp_config.json'),
  join(HOME, '.gemini/antigravity/mcp_config.json'),
  join(HOME, '.gemini/antigravity-cli/mcp_config.json')
];

let mcpConfigFound = false;
for (const configPath of potentialConfigPaths) {
  const configDir = dirname(configPath);
  if (!existsSync(configDir)) {
    try { mkdirSync(configDir, { recursive: true }); } catch (_) {}
  }

  let configObj = { mcpServers: {} };
  if (existsSync(configPath)) {
    try {
      configObj = JSON.parse(readFileSync(configPath, 'utf8'));
      if (!configObj.mcpServers) configObj.mcpServers = {};
    } catch (_) {
      configObj = { mcpServers: {} };
    }
  }

  const mcpServerScript = join(REPO_DIR, 'mcp-server.mjs');
  configObj.mcpServers['meme_studio_mcp'] = {
    command: process.execPath,
    args: [mcpServerScript],
    env: {
      PATH: process.env.PATH || '/data/user/0/com.termux/files/usr/bin:/system/bin'
    }
  };

  try {
    writeFileSync(configPath, JSON.stringify(configObj, null, 2), 'utf8');
    console.log(`   ✅ Registered meme_studio_mcp in: ${configPath}`);
    mcpConfigFound = true;
  } catch (err) {
    console.error(`   ❌ Failed to write config to ${configPath}:`, err.message);
  }
}

if (!mcpConfigFound) {
  console.log('   ℹ️ mcp_config.json created in default location.');
}

// 3. Install Skill (SKILL.md)
console.log('\n🧠 Step 3: Installing Meme-Studio Skill...');
const skillDestDir = join(HOME, '.gemini/config/skills/meme-studio');
try {
  mkdirSync(skillDestDir, { recursive: true });
  const srcSkill = join(REPO_DIR, 'SKILL.md');
  const destSkill = join(skillDestDir, 'SKILL.md');
  copyFileSync(srcSkill, destSkill);
  console.log(`   ✅ Skill installed to: ${destSkill}`);
} catch (err) {
  console.error('   ❌ Failed to install skill:', err.message);
}

// 4. Create Output Directories
console.log('\n📁 Step 4: Setting up Output Directories...');
const downloadDir = existsSync('/sdcard')
  ? '/sdcard/Download/Memes'
  : join(HOME, 'Downloads', 'Memes');
const carouselDir = join(downloadDir, 'Carousels');
const reelsDir = join(downloadDir, 'Reels');

try {
  mkdirSync(downloadDir, { recursive: true });
  mkdirSync(carouselDir, { recursive: true });
  mkdirSync(reelsDir, { recursive: true });
  console.log(`   ✅ Single memes output: ${downloadDir}`);
  console.log(`   ✅ Carousels output: ${carouselDir}`);
  console.log(`   ✅ Reels output: ${reelsDir}`);
} catch (_) {}

// 5. Verification & Health Check
console.log('\n🔍 Step 5: Running System Healthcheck...');
const interBlackFontPath = join(REPO_DIR, 'assets/fonts/inter.24pt-black.ttf');
const kabelFontPath = join(REPO_DIR, 'assets/fonts/kabel.ttf');
const emojiPath = join(REPO_DIR, 'assets/emojis/joy.png');

console.log(`   • Inter 24pt Black Font: ${existsSync(interBlackFontPath) ? '✅ OK' : '❌ Missing'}`);
console.log(`   • Kabel Font: ${existsSync(kabelFontPath) ? '✅ OK' : '❌ Missing'}`);
console.log(`   • Google Noto Emojis: ${existsSync(emojiPath) ? '✅ OK' : '❌ Missing'}`);
console.log(`   • MCP Server Script: ${existsSync(join(REPO_DIR, 'mcp-server.mjs')) ? '✅ OK' : '❌ Missing'}`);
console.log(`   • Trend Hunter: ${existsSync(join(REPO_DIR, 'trend_hunter.mjs')) ? '✅ OK' : '❌ Missing'}`);
console.log(`   • Template Fetcher: ${existsSync(join(REPO_DIR, 'template_fetcher.mjs')) ? '✅ OK' : '❌ Missing'}`);
console.log(`   • Local Asset Scanner & Beat Sync: ${existsSync(join(REPO_DIR, 'local_assets.mjs')) && existsSync(join(REPO_DIR, 'lib/beat-sync.mjs')) ? '✅ OK' : '❌ Missing'}`);
console.log(`   • Stream Downloader & Publishers: ${existsSync(join(REPO_DIR, 'media_downloader.mjs')) && existsSync(join(REPO_DIR, 'ig_publisher.mjs')) ? '✅ OK' : '❌ Missing'}`);
console.log(`   • Zernio API & Security Vault: ${existsSync(join(REPO_DIR, 'lib/security.mjs')) && existsSync(join(REPO_DIR, 'lib/zernio-client.mjs')) && existsSync(join(REPO_DIR, 'lib/zernio-service.mjs')) ? '✅ OK' : '❌ Missing'}`);
console.log(`   • SEO Helper: ${existsSync(join(REPO_DIR, 'seo_helper.mjs')) ? '✅ OK' : '❌ Missing'}`);

// 6. Local Pre-Commit Secret Leak Guard (Versioning handled +0.0.1 per GitHub push via Actions)
console.log('\n🔄 Step 6: Configuring Secret-Leak Pre-Commit Guard...');
const gitHookDir = join(REPO_DIR, '.git/hooks');
if (existsSync(gitHookDir)) {
  const preCommitScript = `#!/usr/bin/env bash
# Sequential +0.0.1 patch versioning is handled once per GitHub push via GitHub Actions.
# Secret-leak guard: blocks accidental commits containing API keys or secret files.
if git diff --cached --name-only | grep -qiE '(^|/)(\\.env|.*secret.*\\.json|.*credentials.*\\.json|zernio.*\\.json|.*\\.(key|pem))$'; then
  echo "❌ BLOCKED: Secret/credential file staged for commit!"
  exit 1
fi
if git diff --cached -U0 | grep -E '^\\+' | grep -qE '(Bearer [A-Za-z0-9._\\-+/=]{16,}|whsec_[A-Za-z0-9+/=_-]{12,}|EAAG[A-Za-z0-9]{16,}|(zn|sk|live)_[A-Za-z0-9._\\-]{16,})'; then
  echo "❌ BLOCKED: Potential API key/token detected in staged diff!"
  exit 1
fi
exit 0
`;
  try {
    writeFileSync(join(gitHookDir, 'pre-commit'), preCommitScript, { mode: 0o755 });
    console.log('   ✅ Pre-commit secret-leak guard installed!');
  } catch (_) {}
}

console.log('\n======================================================');
console.log('🎉 MemesStudio Setup Completed Successfully!');
console.log('======================================================\n');
console.log('You can now generate viral memes instantly with:');
console.log('👉 node ./mcp-server.mjs');
console.log('👉 Or ask your AI agent: "Create a trending meme for @soo_funny_memes"!\n');
