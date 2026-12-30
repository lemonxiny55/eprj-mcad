#!/usr/bin/env node
import { runCli } from '../dist/src/cli.js';

runCli(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err) => {
    console.error(`[eprj-mcad error] ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
