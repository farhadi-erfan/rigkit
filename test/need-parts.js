// The tests use the examples' drawn parts (examples/*/parts/, git-ignored):
// say how to make them, instead of failing later on a missing file.
//   node test/need-parts.js
'use strict';
const fs = require('fs');
const path = require('path');
const ex = path.join(__dirname, '..', 'examples');
const missing = fs.readdirSync(ex).filter((d) => fs.existsSync(path.join(ex, d, 'draw.py')) && !fs.existsSync(path.join(ex, d, 'parts', 'layout.json')));
if (missing.length) {
  console.error(`The examples' parts aren't drawn yet (${missing.join(', ')}). Draw them once (needs Python 3 and shapely: pip install 'shapely>=2'):\n  npm run parts`);
  process.exit(1);
}
