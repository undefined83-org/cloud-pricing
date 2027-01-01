import { runAction } from "../action.js";
process.exitCode = await runAction(process.env, {
    stderr: (text) => {
        process.stderr.write(text);
    },
});
