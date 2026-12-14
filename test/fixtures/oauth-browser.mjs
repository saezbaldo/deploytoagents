// Test-only replacement for the system browser. The CLI still starts its real
// localhost callback server, but this fixture never opens a browser or sends a
// request to the Google authorization URL.
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const realSpawn = childProcess.spawn;
childProcess.spawn = (command, args, options) => {
  if (!["rundll32.exe", "open", "xdg-open"].includes(command)) return realSpawn(command, args, options);
  const authorization = new URL(args.at(-1));
  if (authorization.origin !== "https://accounts.google.com") throw new Error("Unexpected synthetic authorization origin");
  const callback = new URL(authorization.searchParams.get("redirect_uri"));
  if (callback.protocol !== "http:" || callback.hostname !== "127.0.0.1" || callback.pathname !== "/callback")
    throw new Error("Unexpected synthetic callback origin");
  const state = authorization.searchParams.get("state");
  const code = `fixture-code-${state}`;
  callback.searchParams.set("state", state);
  callback.searchParams.set("code", code);
  if (process.env.D2A_FIXTURE_OAUTH_DENIAL === "1")
    callback.searchParams.set("error", `fixture-denial-${state}-${code}`);
  void fetch(callback).catch(() => {});
  return { unref() {} };
};
syncBuiltinESMExports();
