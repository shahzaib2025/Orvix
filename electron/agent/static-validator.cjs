const fs = require('node:fs');
const path = require('node:path');

let ts = null;
let tsAttempted = false;
function typeScript() {
  if (tsAttempted) return ts;
  tsAttempted = true;
  try {
    ts = require('typescript');
  } catch {
    // TypeScript is optional / best-effort
  }
  return ts;
}

/**
 * Fast static scan for JavaScript / TypeScript files to catch
 * Temporal Dead Zone (TDZ) and scoping bugs before runtime.
 * E.g., accessing a `const` or `let` before its declaration line.
 */
function checkScriptScope(content, filename = 'script.js') {
  const ts = typeScript();
  if (!ts || typeof content !== 'string') return [];
  const ext = path.extname(filename).toLowerCase();
  if (!['.js', '.cjs', '.mjs', '.ts'].includes(ext)) return [];

  let sf;
  try {
    sf = ts.createSourceFile(
      filename,
      content,
      ts.ScriptTarget.Latest,
      true,
      ext === '.ts' ? ts.ScriptKind.TS : ts.ScriptKind.JS
    );
  } catch {
    return [];
  }

  const declaredBlockVars = new Map();
  const tdzIssues = [];

  // Pass 1: Collect top-level block-scoped declarations (const / let)
  for (const statement of sf.statements) {
    if (ts.isVariableStatement(statement)) {
      const flags = statement.declarationList.flags;
      const isBlockScoped = (flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) !== 0;
      if (isBlockScoped) {
        for (const decl of statement.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            const { line } = sf.getLineAndCharacterOfPosition(decl.getStart(sf));
            if (!declaredBlockVars.has(decl.name.text)) {
              declaredBlockVars.set(decl.name.text, line + 1);
            }
          }
        }
      }
    }
  }

  if (declaredBlockVars.size === 0) return [];

  function isVariableAccess(node) {
    const parent = node.parent;
    if (!parent) return true;
    if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
    if (ts.isPropertyAssignment(parent) && parent.name === node) return false;
    if (ts.isMethodDeclaration(parent) && parent.name === node) return false;
    if (ts.isVariableDeclaration(parent) && parent.name === node) return false;
    if (ts.isFunctionDeclaration(parent) && parent.name === node) return false;
    if (ts.isImportSpecifier(parent)) return false;
    return true;
  }

  function findIdentifiers(node) {
    if (ts.isIdentifier(node) && isVariableAccess(node)) {
      const name = node.text;
      if (declaredBlockVars.has(name)) {
        const declLine = declaredBlockVars.get(name);
        const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        const useLine = line + 1;
        if (useLine < declLine) {
          tdzIssues.push({
            name,
            useLine,
            useCol: character + 1,
            declLine
          });
        }
      }
    }
    ts.forEachChild(node, findIdentifiers);
  }

  // Pass 2: Check top-level statements that run during module evaluation
  for (const statement of sf.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (decl.initializer) findIdentifiers(decl.initializer);
      }
    } else if (!ts.isFunctionDeclaration(statement) && !ts.isClassDeclaration(statement)) {
      findIdentifiers(statement);
    }
  }

  return tdzIssues;
}

/**
 * Fast static scan for JavaScript / TypeScript files to catch common
 * fatal frontend DOM and library runtime hazards before execution.
 * E.g. $(...).forEach, querySelector(...).forEach, querySelectorAll(...).addEventListener
 */
function checkFrontendHazards(content, filename = 'script.js') {
  const ts = typeScript();
  if (!ts || typeof content !== 'string') return [];
  const ext = path.extname(filename).toLowerCase();
  if (!['.js', '.cjs', '.mjs', '.ts'].includes(ext)) return [];

  let sf;
  try {
    sf = ts.createSourceFile(
      filename,
      content,
      ts.ScriptTarget.Latest,
      true,
      ext === '.ts' ? ts.ScriptKind.TS : ts.ScriptKind.JS
    );
  } catch {
    return [];
  }

  const hazards = [];
  const querySelectorVars = new Set();

  function findDeclarations(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (ts.isCallExpression(node.initializer)) {
        const expr = node.initializer.expression;
        if (ts.isPropertyAccessExpression(expr) && expr.name.text === 'querySelector') {
          querySelectorVars.add(node.name.text);
        }
      }
    }
    ts.forEachChild(node, findDeclarations);
  }
  findDeclarations(sf);

  function inspectNodes(node) {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isPropertyAccessExpression(expr)) {
        const methodName = expr.name.text;
        const target = expr.expression;

        // Check 1: $(...).forEach / $(...).map or querySelector(...).forEach
        if (['forEach', 'map', 'filter', 'reduce'].includes(methodName)) {
          if (ts.isCallExpression(target)) {
            const callee = target.expression;
            const isDollar = ts.isIdentifier(callee) && callee.text === '$';
            const isQuerySelector = ts.isPropertyAccessExpression(callee) && callee.name.text === 'querySelector';

            if (isDollar || isQuerySelector) {
              const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
              const calleeName = isDollar ? '$' : 'querySelector';
              hazards.push({
                type: 'INVALID_COLLECTION_METHOD',
                line: line + 1,
                col: character + 1,
                message: `'${calleeName}(...).${methodName}()' causes runtime crash 'TypeError: ${calleeName}(...).${methodName} is not a function'. ${
                  isDollar
                    ? "In jQuery, $() returns a jQuery object which has .each(), not .forEach(). If using document.querySelector, querySelector returns a single Element, not a collection. Use document.querySelectorAll(...) or convert with Array.from($(...))"
                    : "document.querySelector returns a single Element (or null). To iterate multiple elements, use document.querySelectorAll(...) which returns a NodeList with .forEach()"
                }.`
              });
            }
          } else if (ts.isIdentifier(target) && querySelectorVars.has(target.text)) {
            // Check 2: Variable from querySelector called with .forEach
            const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            hazards.push({
              type: 'INVALID_VARIABLE_ITERATION',
              line: line + 1,
              col: character + 1,
              message: `Variable '${target.text}' was assigned from 'querySelector', returning a single Element. Calling .${methodName}() will fail at runtime with 'TypeError: ${target.text}.${methodName} is not a function'. Use 'querySelectorAll' when declaring '${target.text}'.`
            });
          }
        }

        // Check 3: querySelectorAll(...).addEventListener(...)
        if (['addEventListener', 'removeEventListener'].includes(methodName)) {
          if (ts.isCallExpression(target)) {
            const callee = target.expression;
            if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'querySelectorAll') {
              const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
              hazards.push({
                type: 'NODE_LIST_EVENT_LISTENER',
                line: line + 1,
                col: character + 1,
                message: `'querySelectorAll(...).${methodName}()' causes runtime crash 'TypeError: querySelectorAll(...).${methodName} is not a function'. querySelectorAll returns a NodeList; iterate with .forEach(el => el.${methodName}(...)).`
              });
            }
          }
        }
      }
    }
    ts.forEachChild(node, inspectNodes);
  }
  inspectNodes(sf);

  return hazards;
}

/**
 * Fast static scan for CSS / SCSS files to catch syntax defects
 * before runtime, including unclosed braces and unclosed media queries.
 */
function checkCssSyntax(content, filename = 'style.css') {
  if (typeof content !== 'string') return [];
  const ext = path.extname(filename).toLowerCase();
  if (!['.css', '.scss', '.less'].includes(ext)) return [];

  const errors = [];
  let inComment = false;
  let inString = false;
  let stringChar = '';
  let line = 1;
  let col = 0;
  const blockStack = [];

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    const next = content[i + 1] || '';

    if (ch === '\n') {
      line++;
      col = 0;
      continue;
    }
    col++;

    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i++;
        col++;
      }
      continue;
    }

    if (inString) {
      if (ch === '\\') {
        i++;
        col++;
        continue;
      }
      if (ch === stringChar) {
        inString = false;
        stringChar = '';
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      inComment = true;
      i++;
      col++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = true;
      stringChar = ch;
      continue;
    }

    if (ch === '{') {
      const lookback = content.slice(Math.max(0, i - 120), i).trim();
      const lastLine = lookback.split('\n').pop() || '';
      const blockName = lastLine.trim().slice(-60) || 'block';
      blockStack.push({ name: blockName, line, col });
    } else if (ch === '}') {
      if (blockStack.length === 0) {
        errors.push({
          type: 'UNEXPECTED_CLOSING_BRACE',
          line,
          col,
          message: `Unexpected closing brace '}' on line ${line}. No matching open brace exists.`
        });
      } else {
        blockStack.pop();
      }
    }
  }

  if (blockStack.length > 0) {
    const unclosed = blockStack[blockStack.length - 1];
    errors.push({
      type: 'UNCLOSED_CSS_BLOCK',
      line: unclosed.line,
      col: unclosed.col,
      name: unclosed.name,
      message: `Unclosed CSS block: '${unclosed.name}' opened on line ${unclosed.line} was never closed with '}'. This traps all subsequent rules inside this block.`
    });
  }

  return errors;
}

/**
 * Fast static scan for HTML files to verify that local static asset references
 * (e.g. data-preview, src, href to images/svgs) exist on disk before browser execution.
 */
function checkHtmlAssetReferences(content, filename = 'index.html', baseDir = '.') {
  if (typeof content !== 'string') return [];
  const ext = path.extname(filename).toLowerCase();
  if (!['.html', '.htm'].includes(ext)) return [];

  const errors = [];
  const lines = content.split('\n');
  const assetRegex = /(?:data-preview|src|href)\s*=\s*["']([^"']+)["']/gi;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineText = lines[idx];
    const lineNum = idx + 1;

    if (lineText.trim().startsWith('<!--') && lineText.includes('-->')) continue;

    let match;
    assetRegex.lastIndex = 0;
    while ((match = assetRegex.exec(lineText)) !== null) {
      const assetUrl = match[1].trim();

      if (!assetUrl || assetUrl.startsWith('#') || assetUrl.startsWith('data:') ||
          /^(?:https?:|\/\/|mailto:|tel:|javascript:|\{\{)/i.test(assetUrl)) {
        continue;
      }

      if (match[0].toLowerCase().startsWith('href')) {
        const tagSlice = lines.slice(idx, idx + 3).join(' ');
        const openIdx = lineText.lastIndexOf('<', match.index);
        const relStart = openIdx >= 0 ? openIdx : 0;
        const closeRel = tagSlice.indexOf('>', Math.max(0, match.index - relStart) + relStart);
        const tagHtml = closeRel >= 0 ? tagSlice.slice(relStart, closeRel + 1) : tagSlice.slice(relStart);
        if (/^<a\b/i.test(tagHtml) && /\bdownload\b/i.test(tagHtml)) continue;
      }

      const isMediaOrData = match[0].toLowerCase().startsWith('data-preview') ||
        /\.(?:png|jpe?g|svg|webp|avif|gif|ico|woff2?|ttf|mp4|webm)$/i.test(assetUrl.split(/[?#]/)[0]);

      if (!isMediaOrData) continue;

      const cleanPath = decodeURIComponent(assetUrl.split(/[?#]/)[0]);
      const resolved = path.resolve(baseDir, cleanPath);

      if (!fs.existsSync(resolved)) {
        errors.push({
          type: 'MISSING_LOCAL_ASSET',
          line: lineNum,
          asset: assetUrl,
          message: `Referenced local asset '${assetUrl}' on line ${lineNum} does not exist at '${resolved}'. This will cause HTTP 404 errors.`
        });
      }
    }
  }

  return errors;
}

/**
 * Fast static scan for CSS files to catch root overflow hazards that break
 * position: sticky (e.g. setting overflow-x: hidden on body or html).
 */
function checkCssContainmentHazards(content, filename = 'style.css') {
  if (typeof content !== 'string') return [];
  const ext = path.extname(filename).toLowerCase();
  if (!['.css', '.scss', '.less'].includes(ext)) return [];

  const errors = [];
  const stripped = content.replace(/\/\*[\s\S]*?\*\//g, '');
  const ruleRegex = /(?:(?<=^|\}))\s*([^{}]+)\{([^}]+)\}/g;
  let match;
  while ((match = ruleRegex.exec(stripped)) !== null) {
    const selector = match[1].trim();
    const body = match[2];
    const targetsRoot = /(?:^|[\s,>+~])(?:html|body)(?:$|[\s,:{.#>+~])/i.test(selector);
    if (!targetsRoot) continue;
    const hasHiddenOverflow = /(?:^|[;\s])overflow(?:-x)?\s*:\s*hidden\b/i.test(body);
    if (hasHiddenOverflow) {
      const indexInOriginal = content.indexOf(selector);
      let lineNum = 1;
      if (indexInOriginal !== -1) {
        lineNum = content.slice(0, indexInOriginal).split('\n').length;
      }
      errors.push({
        type: 'CSS_STICKY_CONTAINMENT_HAZARD',
        line: lineNum,
        selector,
        message: `Setting 'overflow-x: hidden' on '${selector}' breaks 'position: sticky' throughout the page in Chromium and WebKit browsers. Under CSS standards, 'overflow-x: hidden' computes 'overflow-y: auto' or establishes an overflow clipping boundary on the viewport scroll port. Replace with 'overflow-x: clip' to prevent horizontal overflow without disabling sticky positioning.`
      });
    }
  }
  return errors;
}

module.exports = {
  checkScriptScope,
  checkFrontendHazards,
  checkCssSyntax,
  checkCssContainmentHazards,
  checkHtmlAssetReferences,
};
