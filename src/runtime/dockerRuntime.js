import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

const IMAGES = { node: 'node:20-alpine', python: 'python:3.12-alpine' };

/**
 * Docker driver — hard isolation plus real memory/CPU ceilings, which is
 * what you want once paying customers share a box. Same interface as the
 * local driver, so the supervisor never learns which one it is talking to.
 */
export const dockerRuntime = {
  id: 'docker',
  label: 'Docker container',
  isolation: 'container',

  containerName: (botId) => `timtech_${botId}`,

  spawn({ bot, cwd, env, command }) {
    const limits = bot.limits || {};
    const envArgs = Object.entries(env)
      .filter(([, v]) => v != null)
      .flatMap(([k, v]) => ['-e', `${k}=${v}`]);

    const args = [
      'run', '--rm',
      '--name', this.containerName(bot.id),
      '--memory', `${limits.ramMb || 512}m`,
      '--memory-swap', `${limits.ramMb || 512}m`,
      '--cpus', String(limits.cpu || 1),
      '--pids-limit', '256',
      '--security-opt', 'no-new-privileges',
      '-v', `${cwd}:/app`,
      '-w', '/app',
      ...envArgs,
      IMAGES[bot.stack] || IMAGES.node,
      'sh', '-lc', command,
    ];

    return spawn('docker', args, { windowsHide: true });
  },

  async kill(child, _signal, bot) {
    try {
      await exec('docker', ['stop', '-t', '10', this.containerName(bot.id)]);
    } catch {
      child?.kill('SIGKILL');
    }
  },

  async available() {
    try {
      await exec('docker', ['version', '--format', '{{.Server.Version}}']);
      return true;
    } catch {
      return false;
    }
  },
};

export default dockerRuntime;
