import { spawn } from 'node:child_process';

/**
 * Local driver — each bot is a child process of the platform.
 * Simple, dependency-free, and perfect for a single VPS.
 * `RUNTIME=docker` swaps this for real container isolation.
 */
export const localRuntime = {
  id: 'local',
  label: 'Local process',
  isolation: 'process',

  spawn({ bot, cwd, env, command }) {
    const limits = bot.limits || {};
    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      env: {
        ...env,
        // Keep a Node bot honest about its plan's memory allowance.
        NODE_OPTIONS: [env.NODE_OPTIONS, limits.ramMb ? `--max-old-space-size=${limits.ramMb}` : '']
          .filter(Boolean)
          .join(' ')
          .trim() || undefined,
      },
    });
    return child;
  },

  async kill(child, signal = 'SIGTERM') {
    if (!child?.pid) return;
    if (process.platform === 'win32') {
      // Windows has no process groups; taskkill takes the whole tree.
      const { spawn: sp } = await import('node:child_process');
      sp('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      try { process.kill(-child.pid, signal); } catch { child.kill(signal); }
    }
  },

  async available() {
    return true;
  },
};

export default localRuntime;
