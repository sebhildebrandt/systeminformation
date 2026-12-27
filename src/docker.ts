import { cloneObj, joinList, nextTick } from './common';
import { WINDOWS } from './common/const';
import { isPrototypePolluted, sanitizeContainerID, sanitizeImageID } from './common/security';
import type {
  DockerContainerData,
  DockerContainerProcessData,
  DockerContainerStatsData,
  DockerImageData,
  DockerInfoData,
  DockerPortData,
  DockerStackData,
  DockerUpdateData,
  DockerVolumeData
} from './common/types';
import { DockerSocket } from './docker-socket';

let _docker_socket: DockerSocket;

// --------------------------
// get docker info

export const dockerInfo = async (): Promise<DockerInfoData> => {
  await nextTick();
  if (!_docker_socket) {
    _docker_socket = new DockerSocket();
  }
  const data: any = await _docker_socket.getInfo();
  if (data) {
    return {
      id: data.ID,
      containers: data.Containers,
      containersRunning: data.ContainersRunning,
      containersPaused: data.ContainersPaused,
      containersStopped: data.ContainersStopped,
      images: data.Images,
      driver: data.Driver,
      memoryLimit: data.MemoryLimit,
      swapLimit: data.SwapLimit,
      kernelMemory: data.KernelMemory,
      cpuCfsPeriod: data.CpuCfsPeriod,
      cpuCfsQuota: data.CpuCfsQuota,
      cpuShares: data.CPUShares,
      cpuSet: data.CPUSet,
      ipv4Forwarding: data.IPv4Forwarding,
      bridgeNfIptables: data.BridgeNfIptables,
      bridgeNfIp6tables: data.BridgeNfIp6tables,
      debug: data.Debug,
      nfd: data.NFd,
      oomKillDisable: data.OomKillDisable,
      ngoroutines: data.NGoroutines,
      systemTime: data.SystemTime,
      loggingDriver: data.LoggingDriver,
      cgroupDriver: data.CgroupDriver,
      nEventsListener: data.NEventsListener,
      kernelVersion: data.KernelVersion,
      operatingSystem: data.OperatingSystem,
      osType: data.OSType,
      architecture: data.Architecture,
      ncpu: data.NCPU,
      memTotal: data.MemTotal,
      dockerRootDir: data.DockerRootDir,
      httpProxy: data.HttpProxy,
      httpsProxy: data.HttpsProxy,
      noProxy: data.NoProxy,
      name: data.Name,
      labels: data.Labels,
      experimentalBuild: data.ExperimentalBuild,
      serverVersion: data.ServerVersion,
      clusterStore: data.ClusterStore,
      clusterAdvertise: data.ClusterAdvertise,
      defaultRuntime: data.DefaultRuntime,
      liveRestoreEnabled: data.LiveRestoreEnabled,
      isolation: data.Isolation,
      initBinary: data.InitBinary,
      productLicense: data.ProductLicense
    };
  } else {
    return cloneObj((await import('./common/defaults.js')).initDockerInfo);
  }
};

export const dockerImages = async (all = false): Promise<DockerImageData[]> => {
  await nextTick();
  if (!_docker_socket) {
    _docker_socket = new DockerSocket();
  }
  const workload: Promise<DockerImageData | null>[] = [];

  const data: any = await _docker_socket.listImages(String(all).trim() === 'true');
  let dockerImages: any = {};
  try {
    dockerImages = data;
    if (dockerImages && Object.prototype.toString.call(dockerImages) === '[object Array]' && dockerImages.length > 0) {
      dockerImages.forEach((element: any) => {
        if (element.Id && typeof element.Id === 'string') {
          workload.push(dockerImagesInspect(element.Id.trim(), element));
        }
      });
      if (workload.length) {
        return (await Promise.all(workload)).filter((image): image is DockerImageData => image !== null);
      } else {
        return [];
      }
    } else {
      return [];
    }
  } catch {
    return [];
  }
};

// --------------------------
// container inspect (for one container)

const dockerImagesInspect = async (imageID: string, payload: any): Promise<DockerImageData | null> => {
  await nextTick();
  imageID = imageID || '';
  if (typeof imageID !== 'string') {
    return null;
  }
  const imageIDSanitized = isPrototypePolluted() ? '' : sanitizeImageID(imageID);
  if (imageIDSanitized) {
    if (!_docker_socket) {
      _docker_socket = new DockerSocket();
    }

    try {
      const data: any = await _docker_socket.inspectImage(imageIDSanitized);
      if (!data || typeof data !== 'object') {
        return null;
      }
      return {
        id: payload.Id,
        container: data.Container,
        comment: data.Comment,
        os: data.Os,
        architecture: data.Architecture,
        parent: data.Parent,
        dockerVersion: data.DockerVersion,
        size: data.Size,
        sharedSize: payload.SharedSize,
        virtualSize: data.VirtualSize,
        author: data.Author,
        created: data.Created ? Math.round(new Date(data.Created).getTime() / 1000) : 0,
        containerConfig: data.ContainerConfig ? data.ContainerConfig : {},
        graphDriver: data.GraphDriver ? data.GraphDriver : {},
        repoDigests: data.RepoDigests ? data.RepoDigests : [],
        repoTags: data.RepoTags ? data.RepoTags : [],
        config: data.Config ? data.Config : {},
        rootFS: data.RootFS ? data.RootFS : {}
      };
    } catch {
      return null;
    }
  } else {
    return null;
  }
};

const getContainerName = (element: any): string => String(element.Names?.[0] || '').replace(/^\/|\/$/g, '');

export const dockerContainers = async (all = false): Promise<DockerContainerData[]> => {
  const result: DockerContainerData[] = [];
  await nextTick();
  if (!_docker_socket) {
    _docker_socket = new DockerSocket();
  }
  const workload: any[] = [];

  const data: any = await _docker_socket.listContainers(String(all).trim() === 'true');
  let docker_containers: any[] = [];
  try {
    docker_containers = data;
    if (docker_containers && Object.prototype.toString.call(docker_containers) === '[object Array]' && docker_containers.length > 0) {
      docker_containers.forEach((element) => {
        element.Name = getContainerName(element);
        if (element.Id && typeof element.Id === 'string') {
          workload.push(dockerContainerInspect(element.Id.trim(), element));
        }
      });
      if (workload.length) {
        const data = (await Promise.all(workload)).filter(Boolean);
        return data;
      } else {
        return result;
      }
    } else {
      return result;
    }
  } catch {}
  return result;
};

// --------------------------
// container inspect (for one container)

const dockerContainerInspect = async (containerId: string, payload: any) => {
  await nextTick();
  containerId = containerId || '';
  if (typeof containerId !== 'string') {
    return null;
  }
  const containerIdSanitized = isPrototypePolluted() ? '' : sanitizeContainerID(containerId);
  if (containerIdSanitized) {
    if (!_docker_socket) {
      _docker_socket = new DockerSocket();
    }

    try {
      const data: any = await _docker_socket.getInspect(containerIdSanitized);
      if (!data || typeof data !== 'object') {
        return null;
      }
      return {
        id: payload.Id,
        name: payload.Name,
        image: payload.Image,
        imageID: payload.ImageID,
        command: payload.Command,
        created: payload.Created,
        started: data.State?.StartedAt ? Math.round(new Date(data.State.StartedAt).getTime() / 1000) : 0,
        finished: data.State?.FinishedAt && !data.State.FinishedAt.startsWith('0001-01-01') ? Math.round(new Date(data.State.FinishedAt).getTime() / 1000) : 0,
        createdAt: data.Created ? data.Created : '',
        startedAt: data.State?.StartedAt ? data.State.StartedAt : '',
        finishedAt: data.State?.FinishedAt && !data.State.FinishedAt.startsWith('0001-01-01') ? data.State.FinishedAt : '',
        status: data.State?.Health?.Status ? data.State.Health.Status : '',
        state: payload.State,
        restartCount: data.RestartCount || 0,
        platform: data.Platform || '',
        driver: data.Driver || '',
        labels: data.Config?.Labels ? data.Config.Labels : {},
        ports: payload.Ports || [],
        mounts: payload.Mounts
      };
    } catch {
      return null;
    }
  } else {
    return null;
  }
};

// --------------------------
// helper functions for calculation of docker stats

const docker_calcCPUPercent = (stats: any) => {
  const cpu_stats = stats.cpu_stats;
  const precpu_stats = stats.precpu_stats;
  if (!cpu_stats?.cpu_usage || !precpu_stats) {
    return 0;
  }
  const precpuTotal = precpu_stats.cpu_usage?.total_usage ? precpu_stats.cpu_usage.total_usage : 0;
  // calculate the change for the cpu usage of the container in between readings
  const cpuDelta = cpu_stats.cpu_usage.total_usage - precpuTotal;

  if (!WINDOWS) {
    let cpuPercent = 0.0;
    // calculate the change for the entire system between readings
    const systemDelta = cpu_stats.system_cpu_usage - (precpu_stats.system_cpu_usage || 0);

    if (systemDelta > 0.0 && cpuDelta > 0.0) {
      // calculate the change for the cpu usage of the container in between readings
      if (precpu_stats.online_cpus) {
        cpuPercent = (cpuDelta / systemDelta) * precpu_stats.online_cpus * 100.0;
      } else if (cpu_stats.cpu_usage.percpu_usage?.length) {
        cpuPercent = (cpuDelta / systemDelta) * cpu_stats.cpu_usage.percpu_usage.length * 100.0;
      }
    }

    return cpuPercent;
  } else {
    // as docker CLI: total_usage in 100 ns intervals, read / preread interval of this sample
    const possIntervals = (((Date.parse(stats.read) - Date.parse(stats.preread)) * 1e6) / 100) * (stats.num_procs || 0);
    return possIntervals > 0 && cpuDelta > 0 ? (cpuDelta / possIntervals) * 100.0 : 0;
  }
};

const docker_calcNetworkIO = (networks: any) => {
  let rx = 0;
  let wx = 0;
  for (const key in networks) {
    // skip loop if the property is from prototype
    if (!Object.keys(networks).includes(key)) {
      continue;
    }

    /**
     * @namespace
     * @property {number}  rx_bytes
     * @property {number}  tx_bytes
     */
    const obj = networks[key];
    if (!obj) {
      continue;
    }
    rx += +obj.rx_bytes || 0;
    wx += +obj.tx_bytes || 0;
  }
  return {
    rx,
    wx
  };
};

const docker_calcBlockIO = (blkio_stats: any) => {
  const result = {
    r: 0,
    w: 0
  };

  /**
   * @namespace
   * @property {Array}  io_service_bytes_recursive
   */
  if (blkio_stats?.io_service_bytes_recursive && Object.prototype.toString.call(blkio_stats.io_service_bytes_recursive) === '[object Array]' && blkio_stats.io_service_bytes_recursive.length > 0) {
    blkio_stats.io_service_bytes_recursive.forEach((element: any) => {
      /**
       * @namespace
       * @property {string}  op
       * @property {number}  value
       */

      if (element.op && element.op.toLowerCase() === 'read' && element.value) {
        result.r += element.value;
      }
      if (element.op && element.op.toLowerCase() === 'write' && element.value) {
        result.w += element.value;
      }
    });
  }
  return result;
};

// comma separated string or array of ids, '*' = all running containers
const getContainerIds = async (containerIds: string | string[]) => {
  let containerArray: string[] = [];
  containerIds = joinList(containerIds);
  if (typeof containerIds !== 'string') {
    return [];
  }
  containerIds = containerIds || '*';

  let containerIdsSanitized = containerIds.trim();
  if (containerIdsSanitized !== '*') {
    containerIdsSanitized = isPrototypePolluted() ? '' : sanitizeContainerID(containerIds);
  }
  containerArray = containerIdsSanitized
    .trim()
    .replace(/,+/g, '|')
    .split('|')
    .filter((item) => item.trim());
  if (containerArray.length && containerIdsSanitized.trim() === '*') {
    containerArray = [];
    // the plain list is enough here - dockerContainers() would inspect every container on top
    if (!_docker_socket) {
      _docker_socket = new DockerSocket();
    }
    const list: any = await _docker_socket.listContainers(false);
    if (Array.isArray(list)) {
      for (const container of list) {
        if (container?.Id && container.State === 'running') {
          containerArray.push(String(container.Id).substring(0, 12));
        }
      }
    }
  }
  return containerArray;
};

export const dockerContainerStats = async (containerIds: string | string[] = '*') => {
  await nextTick();
  const containerArray = await getContainerIds(containerIds);
  const result: DockerContainerStatsData[] = [];
  // console.log(containerArray);
  const workload = [];
  for (const containerId of containerArray) {
    workload.push(dockerContainerStatsSingle(containerId.trim()));
  }
  if (workload.length) {
    const data: any = (await Promise.all(workload)).filter((data: any) => {
      return data !== null;
    });
    return data;
  } else {
    return result;
  }
};

// --------------------------
// container stats (for one container)

const dockerContainerStatsSingle = async (containerId: string) => {
  containerId = containerId || '';
  const result: DockerContainerStatsData = {
    id: containerId,
    memUsage: 0,
    memLimit: 0,
    memPercent: 0,
    cpuPercent: 0,
    pids: 0,
    netIO: {
      rx: 0,
      wx: 0
    },
    blockIO: {
      r: 0,
      w: 0
    },
    restartCount: 0,
    cpuStats: {},
    precpuStats: {},
    memoryStats: {},
    networks: {}
  };
  await nextTick();
  if (containerId) {
    if (!_docker_socket) {
      _docker_socket = new DockerSocket();
    }

    // inspect only for RestartCount - both requests in parallel
    const [dataInspect, data]: any[] = await Promise.all([_docker_socket.getInspect(containerId), _docker_socket.getStats(containerId)]);
    try {
      try {
        const stats = data;
        if (stats && typeof stats === 'object' && !stats.message) {
          return {
            ...result,
            id: data.id ? data.id : containerId,
            memUsage: stats.memory_stats?.usage ? stats.memory_stats.usage : 0,
            memLimit: stats.memory_stats?.limit ? stats.memory_stats.limit : 0,
            memPercent: stats.memory_stats?.usage && stats.memory_stats.limit ? (stats.memory_stats.usage / stats.memory_stats.limit) * 100.0 : 0,
            cpuPercent: docker_calcCPUPercent(stats),
            pids: stats.pids_stats?.current ? stats.pids_stats.current : 0,
            restartCount: dataInspect.RestartCount ? dataInspect.RestartCount : 0,
            netIO: stats.networks ? docker_calcNetworkIO(stats.networks) : result.netIO,
            blockIO: stats.blkio_stats ? docker_calcBlockIO(stats.blkio_stats) : result.blockIO,
            cpuStats: stats.cpu_stats ? stats.cpu_stats : {},
            precpuStats: stats.precpu_stats ? stats.precpu_stats : {},
            memoryStats: stats.memory_stats ? stats.memory_stats : {},
            networks: stats.networks ? stats.networks : {}
          };
        }
      } catch {}
    } catch {}
    return null;
  } else {
    return null;
  }
};

// --------------------------
// container processes (for one container)

export const dockerContainerProcesses = async (containerId: string) => {
  const result: DockerContainerProcessData[] = [];
  await nextTick();
  containerId = containerId || '';
  if (typeof containerId !== 'string') {
    return result;
  }
  const containerIdSanitized = isPrototypePolluted() ? '' : sanitizeContainerID(containerId);

  if (containerIdSanitized) {
    if (!_docker_socket) {
      _docker_socket = new DockerSocket();
    }

    try {
      const data: any = await _docker_socket.getProcesses(containerIdSanitized);
      if (data?.Titles && data.Processes) {
        const titles = data.Titles.map((value: string) => {
          return value.toUpperCase();
        });
        const pos_pid = titles.indexOf('PID');
        const pos_ppid = titles.indexOf('PPID');
        const pos_pgid = titles.indexOf('PGID');
        const pos_vsz = titles.indexOf('VSZ');
        const pos_time = titles.indexOf('TIME');
        const pos_elapsed = titles.indexOf('ELAPSED');
        const pos_ni = titles.indexOf('NI');
        const pos_ruser = titles.indexOf('RUSER');
        const pos_user = titles.indexOf('USER');
        const pos_rgroup = titles.indexOf('RGROUP');
        const pos_group = titles.indexOf('GROUP');
        const pos_stat = titles.indexOf('STAT');
        const pos_rss = titles.indexOf('RSS');
        const pos_command = titles.indexOf('COMMAND');

        data.Processes.forEach((process: any) => {
          const num = (pos: number) => {
            const value = pos >= 0 ? parseInt(process[pos], 10) : NaN;
            return Number.isNaN(value) ? null : value;
          };
          result.push({
            pidHost: num(pos_pid),
            ppid: num(pos_ppid),
            pgid: num(pos_pgid),
            user: pos_user >= 0 ? process[pos_user] : '',
            ruser: pos_ruser >= 0 ? process[pos_ruser] : '',
            group: pos_group >= 0 ? process[pos_group] : '',
            rgroup: pos_rgroup >= 0 ? process[pos_rgroup] : '',
            stat: pos_stat >= 0 ? process[pos_stat] : '',
            time: pos_time >= 0 ? process[pos_time] : '',
            elapsed: pos_elapsed >= 0 ? process[pos_elapsed] : '',
            nice: num(pos_ni),
            rss: num(pos_rss),
            vsz: num(pos_vsz),
            command: pos_command >= 0 ? process[pos_command] : ''
          });
        });
      }
    } catch {}
    return result;
  } else {
    return result;
  }
};

export const dockerVolumes = async () => {
  const result: DockerVolumeData[] = [];
  await nextTick();
  if (!_docker_socket) {
    _docker_socket = new DockerSocket();
  }
  const data: any = await _docker_socket.listVolumes();
  let dockerVolumes: any = {};
  try {
    dockerVolumes = data;
    if (dockerVolumes?.Volumes && Object.prototype.toString.call(dockerVolumes.Volumes) === '[object Array]' && dockerVolumes.Volumes.length > 0) {
      dockerVolumes.Volumes.forEach((element: any) => {
        result.push({
          name: element.Name,
          driver: element.Driver,
          labels: element.Labels,
          mountpoint: element.Mountpoint,
          options: element.Options,
          scope: element.Scope,
          created: element.CreatedAt ? Math.round(new Date(element.CreatedAt).getTime() / 1000) : 0
        });
      });
      return result;
    } else {
      return result;
    }
  } catch {
    return result;
  }
};

// --------------------------
// docker compose projects

export const dockerStacks = async (): Promise<DockerStackData[]> => {
  await nextTick();
  if (!_docker_socket) {
    _docker_socket = new DockerSocket();
  }
  const list: any = await _docker_socket.listContainers(true);
  const stacks = new Map<string, DockerStackData>();
  for (const element of Array.isArray(list) ? list : []) {
    const labels = element?.Labels || {};
    const name = labels['com.docker.compose.project'];
    if (!name) {
      continue;
    }
    const stack: DockerStackData = stacks.get(name) || { name, workingDir: '', configFiles: [], services: [], containers: [], containersRunning: 0, containersTotal: 0 };
    stacks.set(name, stack);
    const service = labels['com.docker.compose.service'] || '';
    const configFiles = (labels['com.docker.compose.project.config_files'] || '').split(',');
    stack.workingDir = stack.workingDir || labels['com.docker.compose.project.working_dir'] || '';
    stack.configFiles = [...new Set([...stack.configFiles, ...configFiles])].filter(Boolean);
    stack.services = [...new Set([...stack.services, service])].filter(Boolean).sort();
    stack.containers.push({ id: element.Id, name: getContainerName(element), service, state: element.State });
    stack.containersRunning += element.State === 'running' ? 1 : 0;
    stack.containersTotal++;
  }
  return [...stacks.values()].sort((a, b) => a.name.localeCompare(b.name));
};

// --------------------------
// published ports (all = true: also ports configured for stopped containers)

export const dockerPorts = async (all = false): Promise<DockerPortData[]> => {
  await nextTick();
  if (!_docker_socket) {
    _docker_socket = new DockerSocket();
  }
  const includeStopped = String(all).trim() === 'true';
  const list: any = await _docker_socket.listContainers(includeStopped);
  const ports = await Promise.all(
    (Array.isArray(list) ? list : []).map(async (element: any): Promise<DockerPortData[]> => {
      const container = { containerId: element.Id, containerName: getContainerName(element), state: element.State };
      if (element.State === 'running' || element.State === 'paused') {
        // docker lists a port published on all addresses twice: 0.0.0.0 and ::
        const key = (item: any) => `${item.PublicPort}/${item.Type}/${item.PrivatePort}`;
        const published = (element.Ports || []).filter((item: any) => item.PublicPort);
        const allIPv4 = new Set(published.filter((item: any) => item.IP === '0.0.0.0').map(key));
        return published
          .filter((item: any) => item.IP !== '::' || !allIPv4.has(key(item)))
          .map((item: any) => ({ ip: item.IP || '', port: item.PublicPort, protocol: item.Type, containerPort: item.PrivatePort, ...container }));
      }
      // the container list has no ports of stopped containers
      const data: any = includeStopped ? await _docker_socket.getInspect(sanitizeContainerID(element.Id)) : null;
      return Object.entries<any>(data?.HostConfig?.PortBindings || {}).flatMap(([key, bindings]) => {
        const [containerPort, protocol] = key.split('/');
        return (bindings || [])
          .filter((item: any) => +item.HostPort > 0)
          .map((item: any) => ({ ip: item.HostIp || '0.0.0.0', port: +item.HostPort, protocol, containerPort: +containerPort, ...container }));
      });
    })
  );
  return ports.flat().sort((a, b) => a.port - b.port || a.protocol.localeCompare(b.protocol) || a.ip.localeCompare(b.ip));
};

// --------------------------
// newer image for the used tag (contacts the image registries)

export const dockerUpdates = async (containerIds: string | string[] = '*'): Promise<DockerUpdateData[]> => {
  await nextTick();
  const ids = await getContainerIds(containerIds);
  if (!_docker_socket) {
    _docker_socket = new DockerSocket();
  }
  // image name from inspect: the container list only shows the image id once the tag was moved by a new pull
  const inspected: any[] = await Promise.all(ids.map((id) => _docker_socket.getInspect(id.trim())));
  const containers = inspected.filter((data) => data?.Id && data.Config);

  const digests = new Map<string, string[]>();
  await Promise.all(
    [...new Set(containers.map((data) => data.Image))].map(async (imageId) => {
      const data: any = await _docker_socket.inspectImage(sanitizeImageID(imageId) || undefined);
      digests.set(
        imageId,
        (data?.RepoDigests || []).map((item: string) => item.split('@')[1])
      );
    })
  );

  // no registry request for images without digest, pinned digests and image ids
  const latest = new Map<string, string>();
  const images = [...new Set(containers.filter((data) => digests.get(data.Image)?.length).map((data) => data.Config.Image))].filter(
    (image) => image && !image.includes('@') && !image.startsWith('sha256:') && sanitizeImageID(image) === image
  );
  for (let i = 0; i < images.length; i += 5) {
    await Promise.all(
      images.slice(i, i + 5).map(async (image) => {
        const data: any = await _docker_socket.getDistribution(image);
        latest.set(image, data?.Descriptor?.digest || '');
      })
    );
  }

  return containers.map((data) => {
    const current = digests.get(data.Image) || [];
    const latestDigest = latest.get(data.Config.Image) || '';
    const upToDate = current.includes(latestDigest);
    return {
      id: data.Id,
      name: String(data.Name || '').replace(/^\//, ''),
      image: data.Config.Image || '',
      currentDigest: upToDate ? latestDigest : current[0] || '',
      latestDigest,
      updateAvailable: latestDigest ? !upToDate : null
    };
  });
};

export const dockerAll = async () => {
  await nextTick();
  const result = await dockerContainers(true);
  if (result && Object.prototype.toString.call(result) === '[object Array]' && result.length > 0) {
    await Promise.all(
      result.map(async (element: any) => {
        // stats and processes only exist for running and paused containers
        const running = element.state === 'running' || element.state === 'paused';
        const res = running ? await dockerContainerStats(element.id) : [];
        const stats: any = res?.[0] || {
          memUsage: 0,
          memLimit: 0,
          memPercent: 0,
          cpuPercent: 0,
          pids: 0,
          netIO: { rx: 0, wx: 0 },
          blockIO: { r: 0, w: 0 },
          cpuStats: {},
          precpuStats: {},
          memoryStats: {},
          networks: {}
        };
        element.memUsage = stats.memUsage;
        element.memLimit = stats.memLimit;
        element.memPercent = stats.memPercent;
        element.cpuPercent = stats.cpuPercent;
        element.pids = stats.pids;
        element.netIO = stats.netIO;
        element.blockIO = stats.blockIO;
        element.cpuStats = stats.cpuStats;
        element.precpuStats = stats.precpuStats;
        element.memoryStats = stats.memoryStats;
        element.networks = stats.networks;

        element.processes = running ? await dockerContainerProcesses(element.id) : [];
      })
    );
    return result;
  } else {
    return result;
  }
};
