/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const filename = path.resolve(__dirname, '../app/results/ResultItem.tsx');
const loaded = new Module(filename, module);
loaded.paths = Module._nodeModulePaths(path.dirname(filename));
loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText, filename);
const { ResultItem } = loaded.exports;
const documentRules = {
  pageSize: 'A4', marginLeftMm: 30, fontFamily: 'Times New Roman',
  fontSize: 12, lineSpacing: 1.5, maxFileSizeInMb: 20,
  mainTextMinPages: 30, pageNumberingStart: 3, abstractMaxLines: 15,
  tableCaptionFontSizeReduction: { min: 1, max: 2 },
};
const render = result => renderToStaticMarkup(React.createElement(ResultItem, {
  title: 'thesis.pdf', result, selectedDocument: { documentRules },
}));

test('results render every returned PDF check and all defense questions', () => {
  const pdf = Object.fromEntries(Object.keys(documentRules).map(key => [key, {
    valid: true, message: `check-${key}`,
  }]));
  pdf.mainTextMinPages = { valid: false, message: 'Hlavní text obsahuje pouze 27 stran (minimum 30).' };
  pdf.pageNumberingStart.valid = undefined;
  const questions = Array.from({ length: 5 }, (_, i) => `Defense question ${i + 1}?`);
  const html = render({ pdf, ai: { summary: 'Summary', violations: [], impossibleToDetermine: [], questions } });
  for (const check of Object.values(pdf)) assert.ok(html.includes(check.message), check.message);
  assert.ok(html.includes('Otázky k obhajobě'));
  for (const question of questions) assert.ok(html.includes(question), question);
  assert.equal((html.match(/<li\b/g) ?? []).length, 5);
});

test('older reports without optional checks or questions still render', () => {
  const pdf = { fontFamily: { valid: true, message: 'Existing check' } };
  assert.ok(render({ pdf }).includes('Existing check'));
  for (const questions of [undefined, []]) {
    const html = render({ pdf, ai: { summary: 'Summary', violations: [], impossibleToDetermine: [], questions } });
    assert.ok(html.includes('Summary'));
    assert.ok(!html.includes('Otázky k obhajobě'));
    assert.ok(!html.includes('undefined'));
  }
});

test('parameterized PDF checks replace legacy duplicates and show unsupported requirements', () => {
  const html = renderToStaticMarkup(React.createElement(ResultItem, {
    title: 'work.pdf',
    selectedDocument: { documentRules, unsupportedRules: [{ id: 'logo', description: 'University logo', reason: 'Image recognition is required' }] },
    result: { pdf: {
      fontSize: { valid: true, message: 'Legacy duplicate' },
      checks: [{ ruleId: 'other-university.font', engine: 'font_size', description: 'Configured font size', severity: 'error', status: 'indeterminate', legacyKey: 'fontSize', message: 'Insufficient evidence' }],
    } },
  }));
  assert.ok(html.includes('Configured font size'));
  assert.ok(html.includes('Insufficient evidence'));
  assert.ok(!html.includes('Legacy duplicate'));
  assert.ok(html.includes('University logo'));
  assert.ok(html.includes('Image recognition is required'));
});

test('legacy page numbering records render with the migrated profile', () => {
  const { pageNumberingStart, ...migratedRules } = documentRules;
  const html = renderToStaticMarkup(React.createElement(ResultItem, {
    title: 'work.pdf',
    selectedDocument: { documentRules: migratedRules },
    result: { pdf: { pageNumberingStart: { valid: false, message: 'Previous report' } } },
  }));
  assert.ok(html.includes('Začátek číslování stran'));
  assert.ok(html.includes('Previous report'));
  assert.ok(!html.includes('undefined'));
});
