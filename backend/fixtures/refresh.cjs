// Regenerate the offline CPU fixtures from the canonical React examples.
const fs = require('node:fs');
const path = require('node:path');
const frontend = process.argv[2] || path.resolve(__dirname, '../../frontend');
const esbuild = require(require.resolve('esbuild', { paths: [frontend] }));
async function readModule(relativePath) {
  const result = await esbuild.build({
    entryPoints: [path.join(frontend, relativePath)], bundle: true,
    write: false, platform: 'node', format: 'esm',
  });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
}
(async () => {
  const cases = (await readModule('src/data/showcaseCases.ts')).getInitialShowcaseCases();
  const report = (await readModule('src/data/evalData.ts')).SHOWCASE_EVAL_SUMMARY;
  for (const [file, value] of [['cases', cases], ['eval_showcase', report]]) {
    fs.writeFileSync(path.join(__dirname, file + '.json'), JSON.stringify(value, null, 2) + '\n');
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
