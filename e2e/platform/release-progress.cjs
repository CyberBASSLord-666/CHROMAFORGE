const { appendFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');

// JSON output is finalized when Playwright exits. Keep line-delimited progress even
// if the runner is terminated. Each entry is small and immediately flushed to disk.
class ReleaseProgress {
  onBegin(_config, suite) {
    this.path = process.env.CHROMAFORGE_RELEASE_PROGRESS;
    this.total = suite.allTests().length;
    this.finished = 0;
    writeFileSync(this.path, '');
    this.record({
      event: 'plan',
      tests: suite.allTests().map(test => ({
        id: test.id, file: path.basename(test.location.file), line: test.location.line, title: test.title,
      })),
    });
    process.stderr.write(`Verifying ${this.total} release scenarios.\n`);
  }
  printsToStdio() { return false; }
  record(value) {
    appendFileSync(this.path, JSON.stringify({ time: new Date().toISOString(), ...value }) + '\n');
  }
  onTestBegin(test) {
    this.record({ event: 'start', id: test.id, title: test.title });
    process.stderr.write(`[release ${this.finished + 1}/${this.total}] ${test.title}\n`);
  }
  onTestEnd(test, result) {
    this.finished++;
    this.record({ event: 'finish', id: test.id, title: test.title, status: result.status, durationMs: result.duration });
    process.stderr.write(`[release ${this.finished}/${this.total}] ${result.status} (${result.duration} ms)\n`);
    if (result.error?.message) process.stderr.write(result.error.message + '\n');
  }
  onEnd(result) {
    this.record({ event: 'end', status: result.status, durationMs: result.duration, finished: this.finished });
  }
}

module.exports = ReleaseProgress;
