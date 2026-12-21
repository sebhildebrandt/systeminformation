import { nextTick } from '../common';
import { LINUX } from '../common/const';
import { execSecure } from '../common/exec';
import { readProcStats } from '../common/files';
import { calcProcStatLinux, mergeCpuBaseline, parseProcStat } from '../common/parse';
import { isPrototypePolluted, sanitizeServiceString } from '../common/security';
import type { ProcessLoadData, ProcStatData, ProcStatsData } from '../common/types';

// execSecure only settles on close - a process stuck in uninterruptible sleep must not leave
// processLoad() pending forever
const EXEC_OPTS = { timeout: 5000 };

const _process_cpu = {
  all: 0,
  all_utime: 0,
  all_stime: 0,
  list: {},
  ms: 0,
  result: {}
};

export const processLoad = async (processNames: string): Promise<ProcessLoadData[]> => {
  await nextTick();
  const result: ProcessLoadData[] = [];
  if (!isPrototypePolluted()) {
    let stdout = '';
    const processes = sanitizeServiceString(processNames);

    if (processes.length) {
      const args = ['-axo', 'pid,ppid,pcpu,pmem,comm'];
      stdout = await execSecure('ps', args, EXEC_OPTS);
      if (stdout) {
        const procStats: ProcStatsData[] = [];
        const lines = stdout.split('\n').filter((line: string) => {
          if (processes.length === 1 && processes[0] === '*') {
            return true;
          }
          if (line.toLowerCase().indexOf('grep') !== -1) {
            return false;
          } // remove this??
          let found = false;
          processes.forEach((item: string) => {
            found = found || line.toLowerCase().indexOf(item.toLowerCase()) >= 0;
          });
          return found;
        });

        if (processes.length === 1 && processes[0] === '*') {
          lines.shift();
        }

        lines.forEach((line) => {
          const data = line.trim().replace(/ +/g, ' ').split(' ');
          if (data.length > 4) {
            procStats.push({
              name: data[4].substring(data[4].lastIndexOf('/') + 1),
              pid: parseInt(data[0], 10) || 0,
              ppid: parseInt(data[1], 10) || 0,
              cpu: parseFloat(data[2].replace(',', '.')),
              mem: parseFloat(data[3].replace(',', '.'))
            });
          }
        });

        const all = processes.length === 1 && processes[0] === '*';
        procStats.forEach((item) => {
          let listPos = -1;
          let inList = false;
          let name = item.name;
          for (let j = 0; j < result.length; j++) {
            // '*' groups by exact name, otherwise 'node' would also collect 'nodemon'
            const proc = result[j].proc.toLowerCase();
            if (all ? item.name.toLowerCase() === proc : item.name.toLowerCase().indexOf(proc) >= 0) {
              listPos = j;
            }
          }
          processes.forEach((proc: string) => {
            if (item.name.toLowerCase().indexOf(proc.toLowerCase()) >= 0 && !inList) {
              inList = true;
              name = proc;
            }
          });
          // console.log(item);
          // console.log(listPos);
          if (all || inList) {
            if (listPos < 0) {
              result.push({
                proc: name,
                pid: item.pid,
                pids: [item.pid],
                cpu: item.cpu,
                mem: item.mem
              });
            } else {
              if (item.ppid < 10) {
                result[listPos].pid = item.pid;
              }
              result[listPos].pids.push(item.pid);
              result[listPos].cpu += item.cpu;
              result[listPos].mem += item.mem;
            }
          }
        });

        if (processes.length !== 1 || processes[0] !== '*') {
          // add missing processes
          const processesMissing = processes.filter((name: string) => {
            return procStats.filter((item) => item.name.toLowerCase().indexOf(name) >= 0).length === 0;
          });
          processesMissing.forEach((procName: string) => {
            result.push({
              proc: procName,
              pid: null,
              pids: [],
              cpu: 0,
              mem: 0
            });
          });
        }
        if (LINUX) {
          // calc process_cpu - ps is not accurate in linux!
          result.forEach((item) => {
            item.cpu = 0;
          });
          const pids: any[] = [];
          for (const i in result) {
            pids.push(...result[i].pids);
          }
          // freeze the baseline before awaiting - see #1007
          const cpuBaseline = { ..._process_cpu };
          const stats = await readProcStats(pids);
          const all = parseProcStat(stats.all);
          const curr_processes = stats.procs;

          // process
          const list_new: any = {};

          curr_processes.forEach((element) => {
            const resultProcess: ProcStatData = calcProcStatLinux(element, all, cpuBaseline);

            if (resultProcess.pid) {
              // find result item
              let resultItemId = -1;
              for (let i = 0; i < result.length; i++) {
                if (result[i].pids.indexOf(resultProcess.pid) >= 0) {
                  resultItemId = i;
                }
              }
              // store pcpu in outer result
              if (resultItemId >= 0) {
                result[resultItemId].cpu += resultProcess.cpuu + resultProcess.cpus;
              }

              // save new values
              list_new[resultProcess.pid] = {
                cpuu: resultProcess.cpuu,
                cpus: resultProcess.cpus,
                utime: resultProcess.utime,
                stime: resultProcess.stime,
                all
              };
            }
          });

          result.forEach((item) => {
            item.cpu = Math.round(item.cpu * 100) / 100;
          });

          _process_cpu.all = all;
          _process_cpu.list = mergeCpuBaseline(_process_cpu.list, list_new);
          _process_cpu.ms = Date.now();
          _process_cpu.result = Object.assign({}, result);
          return result;
        } else {
          return result;
        }
      } else {
        return result;
      }
    }
  }
  return result;
};
