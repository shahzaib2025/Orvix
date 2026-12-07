#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');

function parseArgs() {
  const args = process.argv.slice(2);
  let dir = process.cwd();
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--dir' && args[i + 1]) {
      dir = path.resolve(args[++i]);
    }
  }
  return { dir };
}

function findHtmlFiles(baseDir) {
  const htmlFiles = [];
  const ignoredDirs = new Set(['node_modules', '.git', 'dist', 'build', '.test', '.scratch', 'scratch']);

  function scan(currentDir, depth) {
    if (depth > 3) return;
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!ignoredDirs.has(entry.name) && !entry.name.startsWith('.')) {
          scan(path.join(currentDir, entry.name), depth + 1);
        }
      } else if (entry.isFile() && /\.html?$/i.test(entry.name)) {
        htmlFiles.push(path.join(currentDir, entry.name));
        if (htmlFiles.length >= 15) return;
      }
    }
  }

  scan(baseDir, 0);
  // Sort so index.html is first
  htmlFiles.sort((a, b) => {
    const aBase = path.basename(a).toLowerCase();
    const bBase = path.basename(b).toLowerCase();
    if (aBase === 'index.html') return -1;
    if (bBase === 'index.html') return 1;
    return aBase.localeCompare(bBase);
  });
  return htmlFiles;
}

function resolveAssetPath(htmlPath, baseDir, rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const clean = rawUrl.trim();
  if (!clean || /^(?:https?:|data:|blob:|mailto:|tel:|javascript:|#|\/\/)/i.test(clean)) {
    return null; // External or special scheme
  }
  const cleanPath = decodeURIComponent(clean.split(/[?#]/)[0]);
  if (!cleanPath) return null;
  if (cleanPath.startsWith('/')) {
    return path.resolve(baseDir, cleanPath.slice(1));
  }
  return path.resolve(path.dirname(htmlPath), cleanPath);
}

function checkHtmlFile(filePath, baseDir) {
  const errors = [];
  const relFile = path.relative(baseDir, filePath).replace(/\\/g, '/');
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    errors.push(`${relFile}: Could not read file (${err.message})`);
    return { errors, assetCount: 0, linkCount: 0 };
  }

  // Strip comments
  const clean = content.replace(/<!--[\s\S]*?-->/g, '');

  let assetCount = 0;
  let linkCount = 0;

  // 1. Check local stylesheet links
  for (const match of clean.matchAll(/<link\b([^>]*?)>/gi)) {
    const attrs = match[1];
    const relMatch = /(?:^|\s)rel\s*=\s*["']?([^"'\s>]+)/i.exec(attrs);
    const hrefMatch = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
    const rel = (relMatch?.[1] || '').toLowerCase();
    const href = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3];
    if (rel === 'stylesheet' && href) {
      assetCount++;
      const resolved = resolveAssetPath(filePath, baseDir, href);
      if (resolved && !fs.existsSync(resolved)) {
        errors.push(`${relFile}: Stylesheet not found on disk: "${href}"`);
      }
    }
  }

  // 2. Check local script sources
  for (const match of clean.matchAll(/<script\b([^>]*?)>/gi)) {
    const attrs = match[1];
    const srcMatch = /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
    const src = srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3];
    if (src) {
      assetCount++;
      const resolved = resolveAssetPath(filePath, baseDir, src);
      if (resolved && !fs.existsSync(resolved)) {
        errors.push(`${relFile}: Script not found on disk: "${src}"`);
      }
    }
  }

  // 3. Check local image & media sources
  for (const match of clean.matchAll(/<(?:img|source|video|audio)\b([^>]*?)>/gi)) {
    const attrs = match[1];
    const srcMatch = /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
    const src = srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3];
    if (src) {
      assetCount++;
      const resolved = resolveAssetPath(filePath, baseDir, src);
      if (resolved && !fs.existsSync(resolved)) {
        errors.push(`${relFile}: Media/image not found on disk: "${src}"`);
      }
    }
  }

  // 4. Check internal page links (<a href="foo.html">)
  for (const match of clean.matchAll(/<a\b([^>]*?)>/gi)) {
    const attrs = match[1];
    const hrefMatch = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
    const href = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3];
    if (href && /\.html?(?:[?#]|$)/i.test(href)) {
      linkCount++;
      const resolved = resolveAssetPath(filePath, baseDir, href);
      if (resolved && !fs.existsSync(resolved)) {
        errors.push(`${relFile}: Link target page not found on disk: "${href}"`);
      }
    }
  }

  // 5. Check duplicate IDs
  const seenIds = new Set();
  const dupIds = new Set();
  for (const match of clean.matchAll(/(?:^|\s)id\s*=\s*["']([^"']+)["']/gi)) {
    const id = match[1].trim();
    if (id) {
      if (seenIds.has(id)) {
        dupIds.add(id);
      } else {
        seenIds.add(id);
      }
    }
  }
  if (dupIds.size > 0) {
    errors.push(`${relFile}: Duplicate element IDs found: ${Array.from(dupIds).slice(0, 5).join(', ')}`);
  }

  // 6. Check label[for] references
  for (const match of clean.matchAll(/<label\b([^>]*?)>/gi)) {
    const attrs = match[1];
    const forMatch = /(?:^|\s)for\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const targetId = forMatch?.[1]?.trim();
    if (targetId && !seenIds.has(targetId)) {
      errors.push(`${relFile}: <label for="${targetId}"> references non-existent element id="${targetId}"`);
    }
  }

  return { errors, assetCount, linkCount };
}

function runStructureCheck() {
  const { dir } = parseArgs();
  const htmlFiles = findHtmlFiles(dir);

  if (htmlFiles.length === 0) {
    console.log('[Web Structure Check]: No HTML files found in directory. Skipping check.');
    process.exit(0);
  }

  const allErrors = [];
  let totalAssets = 0;
  let totalLinks = 0;

  for (const file of htmlFiles) {
    const res = checkHtmlFile(file, dir);
    allErrors.push(...res.errors);
    totalAssets += res.assetCount;
    totalLinks += res.linkCount;
  }

  if (allErrors.length > 0) {
    console.error('================================================================================');
    console.error(`[WEB STRUCTURE & ASSET INTEGRITY FAILED: ${allErrors.length} DEFECT(S) FOUND]`);
    console.error('================================================================================');
    for (const err of allErrors) {
      console.error(`- ${err}`);
    }
    console.error('================================================================================');
    console.error('CRITICAL: Resolve the above missing assets, broken page links, and DOM contract errors.');
    process.exit(1);
  }

  console.log(`[Web Structure Check PASSED]: Validated ${htmlFiles.length} HTML file(s), ${totalAssets} asset references, and ${totalLinks} navigation links. 0 broken paths.`);
  process.exit(0);
}

runStructureCheck();
