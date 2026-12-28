import { readdir, readFile } from 'node:fs/promises';
import { release } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { getValue, semverCompare } from './common';
import { DARWIN, FREEBSD, NETBSD, OPENBSD, VBOXMANAGE, WINDOWS } from './common/const';
import { darwinXcodeExists } from './common/darwin';
import { exec as execCmd, execSave as execSaveCmd } from './common/exec';
import { fileExists } from './common/files';
import type { VersionData } from './common/types';
import { ps } from './common/windows';

// bounded: a tool that never exits must not keep versions() pending forever
const EXEC_TIMEOUT = 10000;
// a version query must not go online: no corepack download (yarn, pnpm), no terraform update check
const env = () => ({ ...process.env, COREPACK_ENABLE_NETWORK: '0', CHECKPOINT_DISABLE: '1' });
const exec = (cmd: string) => execCmd(cmd, { encoding: 'utf8', timeout: EXEC_TIMEOUT, env: env() });
const execSave = (cmd: string) => execSaveCmd(cmd, { timeout: EXEC_TIMEOUT, env: env() });

// macOS: some commands are stubs that open an install dialog when the tool is missing
const xcodeOr =
  (...homebrewPaths: string[]) =>
  async () =>
    (await darwinXcodeExists()) || (await Promise.all(homebrewPaths.map(fileExists))).includes(true);
const javaInstalled = async () => {
  const { stdout } = await exec('/usr/libexec/java_home -V 2>&1');
  return stdout !== '' && !stdout.toLowerCase().includes('no java runtime');
};

// windows: every user may create folders in C:\ and these tools run code from there
// (node_modules, .gulp.js, .mvn), so they are not started - the version is read from their files
// no `where`: its output is not UTF-8, paths with special characters would be lost
const toolDir = async (file: string) => {
  for (const dir of (process.env.PATH || '').split(delimiter)) {
    if (isAbsolute(dir) && (await fileExists(join(dir, file)))) {
      return dir;
    }
  }
  throw new Error(`${file} not found`);
};
const packageVersion = (file: string, name: string) => async () => JSON.parse(await readFile(join(await toolDir(file), 'node_modules', name, 'package.json'), 'utf8')).version;
const mavenVersion = async () => (await readdir(join(await toolDir('mvn.cmd'), '..', 'lib'))).join('\n').match(/^maven-core-(.+)\.jar$/m)?.[1];

export const TOOLS: { key: string; cmd: string; version: RegExp; darwinCheck?: () => Promise<boolean>; windowsVersion?: () => Promise<string | undefined> }[] = [
  { key: 'angular', cmd: 'ng version', version: /^angular cli[^:\n]*:\s*(\S+)/im, windowsVersion: packageVersion('ng.cmd', '@angular/cli') },
  { key: 'ansible', cmd: 'ansible --version', version: /^ansible (?:\[core )?(\d[^\s\]]*)/m },
  { key: 'apache', cmd: 'apachectl -v 2>&1', version: /^[^:\n]*:\s*Apache\/([^\s(]+)/ },
  { key: 'aws', cmd: 'aws --version', version: /^aws-cli\/(\S+)/m },
  { key: 'bash', cmd: 'bash --version', version: / version ([^\s(]+)/ },
  { key: 'bun', cmd: 'bun -v', version: /^(\S+)/ },
  { key: 'cargo', cmd: 'cargo -V', version: /^cargo (\S+)/ },
  { key: 'clang', cmd: 'clang --version', version: /clang version (\d\S*)/, darwinCheck: xcodeOr() },
  { key: 'cmake', cmd: 'cmake --version', version: /^cmake version (\S+)/m },
  { key: 'composer', cmd: 'composer --version', version: /^\S+ \S+ (\S+)/ },
  { key: 'curl', cmd: 'curl -V', version: /^curl (\S+)/ },
  { key: 'deno', cmd: 'deno -v', version: /^deno (\S+)/ },
  { key: 'docker', cmd: 'docker --version', version: /^\S+ \S+ (\S+),/ },
  { key: 'dockerCompose', cmd: 'docker-compose -v', version: /version (.*\S)/ },
  { key: 'ffmpeg', cmd: 'ffmpeg -version', version: /^ffmpeg version (\S+)/m },
  { key: 'fish', cmd: 'fish --version', version: / version (\S+)/ },
  { key: 'gh', cmd: 'gh --version', version: /^gh version (\S+)/m },
  { key: 'git', cmd: 'git --version', version: /^git version (\S+)/m, darwinCheck: xcodeOr('/usr/local/Cellar/git', '/opt/homebrew/bin/git') },
  { key: 'go', cmd: 'go version', version: /^go version .*?\bgo(\d\S*)/ },
  { key: 'gradle', cmd: 'gradle -v', version: /^gradle (\S+)/im },
  { key: 'grunt', cmd: 'grunt --version', version: /cli v(\S+)/i, windowsVersion: packageVersion('grunt.cmd', 'grunt-cli') },
  { key: 'gulp', cmd: 'gulp --version', version: /version:? (\S+)/i, windowsVersion: packageVersion('gulp.cmd', 'gulp-cli') },
  { key: 'helm', cmd: 'helm version --short', version: /^v(\d[^\s+]*)/m },
  { key: 'herd', cmd: 'herd --version', version: /^\S+ (\S+)/ },
  { key: 'homebrew', cmd: 'brew --version', version: /^homebrew (\S+)/i },
  // JAVA_TOOL_OPTIONS adds a line in front of the version
  { key: 'java', cmd: 'java -version 2>&1', version: /version "([^"]+)"/, darwinCheck: javaInstalled },
  // second format: kubectl before 1.28
  { key: 'kubectl', cmd: 'kubectl version --client', version: /(?:Client Version: |GitVersion:")v(\d[^\s"]*)/ },
  { key: 'laravel', cmd: 'laravel --version', version: /^\S+ \S+ (\S+)/ },
  { key: 'make', cmd: FREEBSD || NETBSD || OPENBSD ? 'gmake --version' : 'make --version', version: /^GNU Make (\S+)/m, darwinCheck: xcodeOr() },
  { key: 'mariadb', cmd: 'mariadb --version', version: /(\d[\d.]*)-MariaDB/i },
  { key: 'maven', cmd: 'mvn --version', version: /^\S+ \S+ (\S+)/, windowsVersion: mavenVersion },
  { key: 'mongodb', cmd: 'mongod --version', version: /^db version v([\d.]+)/ },
  { key: 'nginx', cmd: 'nginx -v 2>&1', version: /^\w+ version: [^/\n]+\/(\S+)/im },
  { key: 'node', cmd: 'node -v', version: /^v?(\S+)/ },
  { key: 'npm', cmd: 'npm -v', version: /^(\S+)/ },
  { key: 'perl', cmd: 'perl -v', version: /\(v([^)]+)\)/ },
  { key: 'php', cmd: 'php -v', version: /^PHP ([\d.]+)/ },
  { key: 'pip', cmd: 'pip -V 2>&1', version: /^pip (\S+)/m, darwinCheck: xcodeOr('/usr/local/Cellar/pip', '/opt/homebrew/bin/pip') },
  { key: 'pip3', cmd: 'pip3 -V 2>&1', version: /^pip (\S+)/m, darwinCheck: xcodeOr('/usr/local/Cellar/pip3', '/opt/homebrew/bin/pip3') },
  // the first start prints [PM2] messages in front of the version
  { key: 'pm2', cmd: 'pm2 -v', version: /(?:^|\n)(\d\S*)\s*$/, windowsVersion: packageVersion('pm2.cmd', 'pm2') },
  { key: 'pnpm', cmd: 'pnpm -v', version: /^(\d+\.\S+)/m },
  { key: 'podman', cmd: 'podman --version', version: /^\S+ \S+ (\S+)/ },
  { key: 'postfix', cmd: 'postconf -d | grep mail_version', version: /^mail_version = (\S+)/m },
  { key: 'python3', cmd: 'python3 -V 2>&1', version: /^python (\d\S*)/im, darwinCheck: xcodeOr('/usr/local/Cellar/python3', '/opt/homebrew/bin/python3') },
  // the 'rails' stub answers with a hint text when rails is not installed
  // windows: rails would run C:\bin\rails or C:\script\rails, gem without --norc plugins from C:\ProgramData\gemrc
  { key: 'rails', cmd: WINDOWS ? 'gem list --norc --local --exact rails' : 'rails -v', version: /^Rails\s+\(?(\d+(?:\.\d+)*)/i },
  { key: 'redis', cmd: 'redis-server --version', version: /\bv=(\S+)/ },
  { key: 'ruby', cmd: 'ruby -v', version: /^ruby (\S+)/ },
  { key: 'rust', cmd: 'rustc --version', version: /^rustc (\S+)/ },
  { key: 'sqlite3', cmd: 'sqlite3 --version', version: /^(\S+)/ },
  { key: 'terraform', cmd: 'terraform version', version: /^Terraform v(\S+)/m },
  { key: 'tsc', cmd: WINDOWS ? 'tsc.cmd --version' : 'tsc --version', version: /version (\S+)/i },
  { key: 'uv', cmd: 'uv --version', version: /^uv (\S+)/m },
  { key: 'valkey', cmd: 'valkey-server --version', version: /\bv=(\S+)/ },
  { key: 'vi', cmd: 'vi --version', version: /^([^(\n]*[^\s(])/ },
  { key: 'vim', cmd: 'vim --version', version: /^.*?(\d+(?:\.\d+)+)/ },
  { key: 'vue', cmd: 'vue --version', version: /^\S+ (\S+)/ },
  { key: 'yarn', cmd: 'yarn --version', version: /^(\S+)/ },
  { key: 'zsh', cmd: 'zsh --version', version: /^zsh (\S+)/ }
];

export const versions = async (apps?: string | string[]): Promise<VersionData> => {
  const versionObject: { [index: string]: any } = {
    kernel: release(),
    openssl: '',
    systemOpenssl: '',
    systemOpensslLib: '',
    node: '',
    v8: process.versions.v8,
    angular: '',
    ansible: '',
    apache: '',
    aws: '',
    bash: '',
    bun: '',
    cargo: '',
    clang: '',
    cmake: '',
    composer: '',
    curl: '',
    deno: '',
    docker: '',
    dockerCompose: '',
    dotnet: '',
    ffmpeg: '',
    fish: '',
    gcc: '',
    gh: '',
    git: '',
    go: '',
    gradle: '',
    grunt: '',
    gulp: '',
    helm: '',
    herd: '',
    homebrew: '',
    java: '',
    kubectl: '',
    laravel: '',
    make: '',
    mariadb: '',
    maven: '',
    mongodb: '',
    mysql: '',
    nginx: '',
    npm: '',
    perl: '',
    php: '',
    pip3: '',
    pip: '',
    pm2: '',
    pnpm: '',
    podman: '',
    postfix: '',
    postgresql: '',
    powershell: '',
    python3: '',
    python: '',
    rails: '',
    redis: '',
    ruby: '',
    rust: '',
    sqlite3: '',
    terraform: '',
    tsc: '',
    uv: '',
    valkey: '',
    virtualbox: '',
    vi: '',
    vim: '',
    vue: '',
    yarn: '',
    zsh: ''
  };

  const checkVersionParam = (apps: string | string[] = '') => {
    if (apps === '*') {
      return {
        versions: versionObject,
        counter: Object.keys(versionObject).length - 4
      };
    }
    if (!Array.isArray(apps)) {
      // non-string input yields no apps (same as v5)
      apps = typeof apps === 'string' ? apps.trim().toLowerCase().replace(/,+/g, '|').replace(/ /g, '|').split('|') : [];
    }
    const result: any = {
      versions: {},
      counter: 0
    };
    apps.forEach((el) => {
      if (el && typeof el === 'string') {
        // systemOpenssl* have no handler of their own, the openssl handler fills them
        const name = ['systemopenssl', 'systemopenssllib'].includes(el.toLowerCase()) ? 'openssl' : el.toLowerCase();
        for (const key in versionObject) {
          if (Object.keys(versionObject).includes(key)) {
            if (key.toLowerCase() === name && !Object.keys(result.versions).includes(key)) {
              result.versions[key] = versionObject[key];
              if (key === 'openssl') {
                result.versions.systemOpenssl = '';
                result.versions.systemOpensslLib = '';
              }
              if (!result.versions[key]) {
                result.counter++;
              }
            }
          }
        }
      }
    });
    return result;
  };

  return new Promise<VersionData>((resolve) => {
    process.nextTick(async () => {
      apps = apps || '*';
      const appsObj = checkVersionParam(apps);
      let totalFunctions = appsObj.counter;

      if (totalFunctions <= 0) {
        return resolve(appsObj.versions);
      }

      const functionProcessed = (() => () => {
        if (--totalFunctions === 0) {
          resolve(appsObj.versions);
        }
      })();

      try {
        const toolVersion = async ({ key, cmd, version, darwinCheck, windowsVersion }: (typeof TOOLS)[number]) => {
          try {
            if (WINDOWS && windowsVersion) {
              appsObj.versions[key] = (await windowsVersion()) || '';
            } else if (!DARWIN || !darwinCheck || (await darwinCheck())) {
              const { stdout } = await exec(cmd);
              appsObj.versions[key] = stdout.match(version)?.[1] || '';
            }
          } catch {}
          functionProcessed();
        };
        TOOLS.filter((tool) => Object.keys(appsObj.versions).includes(tool.key)).forEach(toolVersion);
        if (Object.keys(appsObj.versions).includes('openssl')) {
          appsObj.versions.openssl = process.versions.openssl;
          exec('openssl version')
            .then((res) => {
              if (res.stdout) {
                const openssl_string = res.stdout.split('\n')[0].trim();
                const openssl = openssl_string.split(' ');
                appsObj.versions.systemOpenssl = openssl.length > 0 ? openssl[1] : openssl[0];
                appsObj.versions.systemOpensslLib = openssl.length > 0 ? openssl[0] : 'openssl';
              }
              functionProcessed();
            })
            .catch(() => {
              functionProcessed();
            });
        }
        if (Object.keys(appsObj.versions).includes('mysql')) {
          exec('mysql -V')
            .then((res) => {
              if (res.stdout) {
                let mysql = res.stdout.split('\n')[0] || '';
                mysql = mysql.toLowerCase();
                if (mysql.indexOf(',') > -1) {
                  mysql = (mysql.split(',')[0] || '').trim();
                  const parts = mysql.split(' ');
                  appsObj.versions.mysql = (parts[parts.length - 1] || '').trim();
                } else {
                  if (mysql.indexOf(' ver ') > -1) {
                    mysql = mysql.split(' ver ')[1];
                    appsObj.versions.mysql = mysql.split(' ')[0];
                  }
                }
              }
              functionProcessed();
            })
            .catch(() => {
              functionProcessed();
            });
        }
        if (Object.keys(appsObj.versions).includes('postgresql')) {
          if (WINDOWS) {
            ps.exec('Get-CimInstance Win32_Service | select caption | fl')
              .then((stdout: any) => {
                const serviceSections = (stdout ? stdout.toString() : '').split(/\n\s*\n/);
                serviceSections.forEach((item: string) => {
                  const lines = item.trim().split('\r\n');
                  const srvCaption = getValue(lines, 'caption', ':', true).toLowerCase();
                  if (srvCaption.indexOf('postgresql') > -1) {
                    const parts = srvCaption.split(' server ');
                    if (parts.length > 1) {
                      appsObj.versions.postgresql = parts[1];
                    }
                  }
                });
                functionProcessed();
              })
              .catch(() => {
                functionProcessed();
              });
          } else {
            const parsePostgres = (stdout: string) => {
              const postgresql = stdout.split('\n')[0].split(' ') || [];
              let version = postgresql.length ? postgresql[postgresql.length - 1] : '';
              if (version.includes('(') && postgresql.length >= 2 && !postgresql[postgresql.length - 2].includes('(')) {
                version = postgresql[postgresql.length - 2];
              }
              return version.split('-')[0];
            };
            // no `locate`: its output is any user-writable path and must not be executed
            (async () => {
              for (const cmd of ['postgres -V', 'pg_config --version', 'psql -V']) {
                const { stdout } = await execSave(cmd);
                if (stdout) {
                  appsObj.versions.postgresql = parsePostgres(stdout);
                  break;
                }
              }
              functionProcessed();
            })();
          }
        }
        if (Object.keys(appsObj.versions).includes('python')) {
          if (DARWIN) {
            const { stdout } = await execSave('sw_vers');
            const lines = stdout.split('\n');
            const osVersion = getValue(lines, 'ProductVersion', ':');

            const pythonHomebrewExists1 = await fileExists('/usr/local/Cellar/python');
            const pythonHomebrewExists2 = await fileExists('/opt/homebrew/bin/python');
            if (((await darwinXcodeExists()) && semverCompare('12.0.1', osVersion) < 0) || pythonHomebrewExists1 || pythonHomebrewExists2) {
              const cmd = pythonHomebrewExists1 ? '/usr/local/Cellar/python -V 2>&1' : pythonHomebrewExists2 ? '/opt/homebrew/bin/python -V 2>&1' : 'python -V 2>&1';
              exec(cmd)
                .then((res) => {
                  if (res.stdout) {
                    const python = res.stdout.split('\n')[0] || '';
                    appsObj.versions.python = python.toLowerCase().replace('python', '').trim();
                  }
                  functionProcessed();
                })
                .catch(() => {
                  functionProcessed();
                });
            } else {
              functionProcessed();
            }
          } else {
            exec('python -V 2>&1')
              .then((res) => {
                if (res.stdout) {
                  const python = res.stdout.split('\n')[0] || '';
                  appsObj.versions.python = python.toLowerCase().replace('python', '').trim();
                }
                functionProcessed();
              })
              .catch(() => {
                functionProcessed();
              });
          }
        }
        if (Object.keys(appsObj.versions).includes('gcc')) {
          if ((DARWIN && (await darwinXcodeExists())) || !DARWIN) {
            exec('gcc -dumpversion')
              .then((res) => {
                if (res.stdout) {
                  appsObj.versions.gcc = res.stdout.split('\n')[0].trim() || '';
                }
                if (appsObj.versions.gcc.indexOf('.') > -1) {
                  functionProcessed();
                } else {
                  exec('gcc --version')
                    .then((res) => {
                      if (res.stdout) {
                        const gcc = res.stdout.split('\n')[0].trim();
                        if (gcc.indexOf('gcc') > -1 && gcc.indexOf(')') > -1) {
                          const parts = gcc.split(')');
                          appsObj.versions.gcc = parts[1].trim() || appsObj.versions.gcc;
                        }
                      }
                      functionProcessed();
                    })
                    .catch(() => {
                      functionProcessed();
                    });
                }
              })
              .catch(() => {
                functionProcessed();
              });
          } else {
            functionProcessed();
          }
        }
        if (Object.keys(appsObj.versions).includes('virtualbox')) {
          exec(`${VBOXMANAGE} -v 2>&1`)
            .then((res) => {
              if (res.stdout) {
                const vbox = res.stdout.split('\n')[0] || '';
                const parts = vbox.split('r');
                appsObj.versions.virtualbox = parts[0];
              }
              functionProcessed();
            })
            .catch(() => {
              functionProcessed();
            });
        }
        if (Object.keys(appsObj.versions).includes('powershell')) {
          if (WINDOWS) {
            ps.exec('$PSVersionTable')
              .then((stdout: any) => {
                appsObj.versions.powershell = String(stdout || '').match(/^PSVersion\s+(\S+)/im)?.[1] || '';
                functionProcessed();
              })
              .catch(() => {
                functionProcessed();
              });
          } else {
            functionProcessed();
          }
        }
        if (Object.keys(appsObj.versions).includes('dotnet')) {
          if (WINDOWS) {
            ps.exec(
              'gci "HKLM:\\SOFTWARE\\Microsoft\\NET Framework Setup\\NDP" -recurse | gp -name Version,Release -EA 0 | where { $_.PSChildName -match "^(?!S)\\p{L}"} | select PSChildName, Version, Release'
            )
              .then((stdout: any) => {
                const lines: string[] = (stdout ? stdout.toString() : '').split('\r\n');
                let dotnet = '';
                lines.forEach((line) => {
                  line = line.replace(/ +/g, ' ');
                  const parts = line.split(' ');
                  dotnet =
                    dotnet ||
                    (parts[0].toLowerCase().startsWith('client') && parts.length > 2 ? parts[1].trim() : parts[0].toLowerCase().startsWith('full') && parts.length > 2 ? parts[1].trim() : '');
                });
                appsObj.versions.dotnet = dotnet.trim();
                functionProcessed();
              })
              .catch(() => {
                functionProcessed();
              });
          } else {
            functionProcessed();
          }
        }
      } catch {
        resolve(appsObj.versions);
      }
    });
  });
};
