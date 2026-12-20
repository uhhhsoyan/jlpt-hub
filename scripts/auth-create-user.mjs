// Create the app's one account (Better Auth email + password), server-side.
//
//   npm run auth:create-user                 # the account for HUB_OWNER_EMAIL
//   npm run auth:create-user -- a@b.example  # any other email is refused by the owner-only hook
//
// Prompts for the password with hidden input (twice). Piped stdin works too, for automation:
// `printf '%s\n' "$PW" | npm run auth:create-user`. Needs DATABASE_URL, BETTER_AUTH_SECRET,
// BETTER_AUTH_URL and HUB_OWNER_EMAIL in .env.local, and the tables from `npm run db:push`.
// The app itself never allows sign-up; this builds the same instance with sign-up switched on
// (lib/auth-instance.ts, mode "create-owner"), and the hook still checks the email.
//
// To change the password later: delete the user (its account and sessions cascade) and run
// this again.
import { createInterface } from "node:readline";
import { createAuth } from "../lib/auth-instance.ts";
import { OWNER_EMAIL_ENV, readAuthEnv } from "../lib/auth-env.ts";

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

/** One line from a TTY without echoing it. */
function promptHidden(question) {
  return new Promise((resolve) => {
    const { stdin, stderr } = process;
    stderr.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          stderr.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          stderr.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

/** The first line of piped stdin. */
function readPipedLine() {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin });
    let first = null;
    rl.on("line", (line) => {
      if (first === null) first = line;
      rl.close();
    });
    rl.on("close", () => resolve(first ?? ""));
  });
}

async function readPassword() {
  if (!process.stdin.isTTY) return readPipedLine();
  const password = await promptHidden("Password (input is hidden): ");
  const again = await promptHidden("Same password again: ");
  if (password !== again) fail("The passwords don't match. Nothing was created.");
  return password;
}

const result = readAuthEnv();
if (!result.ok) fail(`Set ${result.missing.join(", ")} in .env.local first (npm run env:pull).`);
const { env } = result;

const email = (process.argv[2] ?? env.ownerEmail).trim().toLowerCase();
if (!email) fail(`No email: set ${OWNER_EMAIL_ENV}.`);

process.stderr.write(`Creating the account for ${email}\n`);
const password = await readPassword();
if (!password) fail("Empty password. Nothing was created.");

const auth = createAuth(env, "create-owner");
const { internalAdapter } = await auth.$context;
if (await internalAdapter.findUserByEmail(email)) {
  fail(`Not created: ${email} already has an account. To reset it, delete the user row and run this again.`);
}

let returnedId;
try {
  const { user } = await auth.api.signUpEmail({ body: { email, password, name: email.split("@")[0] } });
  returnedId = user.id;
} catch (error) {
  const body = error && typeof error === "object" && "body" in error ? error.body : null;
  const message = body?.message ?? (error instanceof Error ? error.message : String(error));
  fail(`Not created: ${message}`);
}

// With autoSignIn off, Better Auth answers a refused or duplicate sign-up with a made-up user
// (so the endpoint can't be used to probe for accounts). Check the database for the truth.
const created = await internalAdapter.findUserByEmail(email);
if (!created || created.user.id !== returnedId) {
  fail(`Not created: ${email} was refused. Only ${OWNER_EMAIL_ENV} (${env.ownerEmail}) can have an account.`);
}
process.stderr.write(`Created ${created.user.email} (id ${created.user.id}). Sign in at ${env.baseURL}/login\n`);
