// Safe command runner: never uses a shell, arguments are passed as an array.
const { execFile, spawn } = require('child_process');

function run(cmd, args = [], opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, timeout: opts.timeout || 600000, ...opts },
      (err, stdout, stderr) => {
        if (err) {
          err.message = `${cmd} ${args.join(' ')} failed: ${stderr || err.message}`.trim();
          return reject(err);
        }
        resolve(stdout.toString());
      });
  });
}

// Streams output line by line to a logger (used by background jobs)
function stream(cmd, args, log, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { ...opts, env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive', ...(opts.env || {}) } });
    const onData = d => d.toString().split('\n').filter(Boolean).forEach(l => log(l));
    p.stdout.on('data', onData);
    p.stderr.on('data', onData);
    p.on('error', reject);
    p.on('close', code => code === 0 ? resolve() : reject(new Error(`${cmd} exited with code ${code}`)));
  });
}

// Run a command feeding `input` on stdin (keeps secrets out of the process list)
function runInput(cmd, args, input, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, opts);
    let out = '', err = '';
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d));
    p.on('error', reject);
    p.on('close', code => code === 0 ? resolve(out) : reject(new Error(`${cmd} failed: ${err || code}`)));
    p.stdin.end(input);
  });
}

// Run a command as a site's Linux user
const asUser = (user, cmd, args, opts) => run('runuser', ['-u', user, '--', cmd, ...args], opts);

module.exports = { run, stream, asUser, runInput };
