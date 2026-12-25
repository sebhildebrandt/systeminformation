// runs before "npm version": the docs are bumped with the change, so a wrong patch / minor / major shows up here
const { readFileSync } = require('fs');
const { join } = require('path');

const version = process.env.npm_new_version || '';
const read = (file) => readFileSync(join(__dirname, '..', file), 'utf8');
const found = {
  'docs/assets/site.js': (read('docs/assets/site.js').match(/VERSION = '([^']+)'/) || [])[1],
  'CHANGELOG.md': (read('CHANGELOG.md').match(/^\| (\d+\.\d+\.\d+) /m) || [])[1]
};

// pre-releases are not listed in the docs
const wrong = version.includes('-') ? [] : Object.keys(found).filter((file) => found[file] !== version);
if (wrong.length) {
  wrong.forEach((file) => console.error(`${file}: ${found[file]}, but the new version is ${version || 'unknown'}`));
  process.exit(1);
}
