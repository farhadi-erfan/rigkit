// Files that hold secrets (API keys, tokens, private keys) never go into a
// project file, a shared character or a version: they stay where the user put
// them. A project kept as one file reads them from the folder beside it.
'use strict';
const path = require('path');

// .env and .env.local/.env.production… (not .env.example/.env.sample), private
// keys and certificates, package-manager and cloud credentials.
const SECRET = /(^|\/)(\.env(\.(?!example$|sample$|template$)[^/]+)?|\.npmrc|\.netrc|\.pypirc|credentials(\.[a-z]+)?|[^/]*\.(pem|key|p12|pfx))$/i;
const isSecret = (rel) => SECRET.test(String(rel).split(path.sep).join('/'));

// The folder a project file sits in, when this process works on one's working copy.
const projectFolder = () => (process.env.RIGKIT_PROJECT_FILE ? path.dirname(process.env.RIGKIT_PROJECT_FILE) : null);

module.exports = { isSecret, projectFolder };
