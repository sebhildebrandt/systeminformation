import { execFile as execFileFunction, exec as execFunction, execSync as execSyncFunction, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { EXEC_CWD, MAX_BUFFER_SIZE } from './const';

// default cwd: never the caller's cwd (CWE-427, see EXEC_CWD)
// never pass an explicit undefined: bundlers (e.g. pkg) shift exec() arguments by position
const withCwd = (options?: any) => (EXEC_CWD && !options?.cwd ? { ...options, cwd: EXEC_CWD } : options || {});

const _exec = promisify(execFunction);
const _execFile = promisify(execFileFunction);
// cast keeps the promisify overloads (string vs Buffer result) for callers
export const exec = ((cmd: string, options?: any) => _exec(cmd, withCwd(options))) as typeof _exec;
export const execFile = ((file: string, args?: any, options?: any) => _execFile(file, args, withCwd(options))) as typeof _execFile;
export const execSync = ((cmd: string, options?: any) => execSyncFunction(cmd, withCwd(options))) as typeof execSyncFunction;

// share the result of concurrent identical calls (e.g. gpu() and displays() both
// query the same expensive base command when run in parallel via getStaticData)
const _inflight = new Map<string, Promise<any>>();
export const shareInflight = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
  if (!_inflight.has(key)) {
    _inflight.set(
      key,
      fn().finally(() => {
        _inflight.delete(key);
      })
    );
  }
  return _inflight.get(key) as Promise<T>;
};

export const execSecure = (cmd: string, args: any, options?: any) => {
  let result = '';
  // the timeout is handled here instead of being passed to spawn: node clears its own timer in the
  // "exit" handler, but a command that does not exist emits "error" and never "exit" - the timer
  // then keeps the event loop alive for its full duration, so a missing tool delayed process exit
  // by 5 seconds even though the call had already resolved
  const { timeout: timeoutMs, ...spawnOptions } = options || {};

  return new Promise<string>((resolve) => {
    process.nextTick(() => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const done = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        resolve(result);
      };
      try {
        // stderr is never read here - leaving it as a pipe lets a chatty command block at the pipe
        // buffer and run into the timeout, losing the stdout it had already produced. Same stdio
        // shape execOptsLinux uses for the exec() path. A caller supplied stdio still wins
        const child = spawn(cmd, args, withCwd({ stdio: ['pipe', 'pipe', 'ignore'], ...spawnOptions }));

        if (child?.pid) {
          if (timeoutMs) {
            // SIGKILL because SIGTERM can be ignored, and done() because a process in
            // uninterruptible sleep never closes either - the call sites rely on the timeout
            // actually settling the call, not just on the kill attempt
            timer = setTimeout(() => {
              child.kill('SIGKILL');
              // a grandchild can keep the inherited stdout pipe open after the child is gone,
              // which would hold the event loop even though the call has already settled
              child.stdout?.destroy();
              child.stderr?.destroy();
              child.unref();
              done();
            }, timeoutMs);
          }
          // decode as one stream: a multi-byte character split across two chunks must not turn into U+FFFD
          child.stdout.setEncoding('utf8');
          child.stdout.on('data', (data) => {
            // the ceiling exec()/execSave() get from maxBuffer, which spawn() has no equivalent
            // for. Keep draining past it so the child can still finish instead of blocking
            if (result.length < MAX_BUFFER_SIZE) {
              result = (result + data.toString()).substring(0, MAX_BUFFER_SIZE);
            }
          });
          child.on('close', () => {
            child.kill();
            done();
          });
          child.on('error', () => {
            child.kill();
            done();
          });
        } else {
          // an unhandled "error" event would throw - the listener has to stay
          child?.on('error', () => done());
          done();
        }
      } catch {
        done();
      }
    });
  });
};

export const timeout = (ms: number) => {
  return new Promise((resolve) => setTimeout(resolve, ms));
};

export const execSave = async (cmd: string, options: any = {}): Promise<{ stdout: string; stderr: string }> => {
  // includes try catch ... to avoid needing it for every exec call
  let stdout: Buffer;
  let stderr: Buffer;
  try {
    ({ stdout, stderr } = await exec(cmd, options));
    return { stdout: stdout.toString(), stderr: stderr.toString() };
  } catch (e: any) {
    return { stdout: String(e.stdout ?? ''), stderr: String(e.stderr ?? '') };
  }
};
