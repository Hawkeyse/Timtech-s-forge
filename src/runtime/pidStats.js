import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/**
 * CPU% + memory for a running bot, without a native dependency.
 *
 * We measure the whole process TREE, not just the pid we spawned: start
 * commands go through a shell (`npm start` → cmd.exe/sh → node), so the
 * direct child is usually a wrapper using 4 MB while the bot itself sits
 * underneath it. Summing descendants is what makes the numbers honest.
 */
const lastCpu = new Map(); // rootPid -> { seconds, at }

export async function pidStats(pid) {
  if (!pid) return null;
  try {
    return process.platform === 'win32' ? await windows(pid) : await posix(pid);
  } catch {
    return null; // the process exited between the check and the sample
  }
}

export const forgetPid = (pid) => lastCpu.delete(pid);

/* ── POSIX: one `ps` call, tree assembled here ─────────────────────────── */

async function posix(root) {
  const { stdout } = await exec('ps', ['-eo', 'pid=,ppid=,rss=,pcpu=']);

  const children = new Map();
  const rows = new Map();
  for (const line of stdout.trim().split('\n')) {
    const [pid, ppid, rss, cpu] = line.trim().split(/\s+/).map(Number);
    if (!Number.isFinite(pid)) continue;
    rows.set(pid, { rss, cpu });
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }
  if (!rows.has(root)) return null;

  let memKb = 0;
  let cpu = 0;
  for (const pid of descendants(root, children)) {
    const row = rows.get(pid);
    if (!row) continue;
    memKb += row.rss;
    cpu += row.cpu;
  }
  return { memMb: round(memKb / 1024), cpu: round(cpu) };
}

/* ── Windows: PowerShell walks the tree and sums it ────────────────────── */

async function windows(root) {
  // $pid is a reserved automatic variable in PowerShell, hence $target.
  const script = `
$all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId
$ids = @(${root})
$i = 0
while ($i -lt $ids.Count) {
  $target = $ids[$i]
  $ids += @($all | Where-Object { $_.ParentProcessId -eq $target } | ForEach-Object { $_.ProcessId })
  $i++
}
$ps = Get-Process -Id $ids -ErrorAction SilentlyContinue
if (-not $ps) { "0 0" } else {
  $mem = ($ps | Measure-Object WorkingSet64 -Sum).Sum
  $cpu = ($ps | Measure-Object CPU -Sum).Sum
  "$mem $cpu"
}`.trim();

  const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
  const [bytes, cpuSeconds] = stdout.trim().split(/\s+/).map(Number);
  if (!Number.isFinite(bytes) || bytes === 0) return null;

  // PowerShell reports cumulative CPU seconds; turn that into a % of one core.
  const at = Date.now();
  const previous = lastCpu.get(root);
  lastCpu.set(root, { seconds: cpuSeconds || 0, at });

  let cpu = 0;
  if (previous && at > previous.at) {
    const delta = (cpuSeconds || 0) - previous.seconds;
    // A restarted child can make the cumulative total drop — clamp rather than lie.
    cpu = Math.max(0, (delta / ((at - previous.at) / 1000)) * 100);
  }
  return { memMb: round(bytes / 1048576), cpu: round(Math.min(cpu, 800)) };
}

/* ── helpers ───────────────────────────────────────────────────────────── */

function descendants(root, children) {
  const found = [root];
  for (let i = 0; i < found.length; i++) {
    for (const child of children.get(found[i]) || []) {
      if (!found.includes(child)) found.push(child);
    }
  }
  return found;
}

const round = (n) => Math.round(n * 10) / 10;
