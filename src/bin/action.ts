import { runAction } from '../action.ts';

process.exitCode = await runAction(process.env, {
  stderr: (text) => {
    process.stderr.write(text);
  },
});
