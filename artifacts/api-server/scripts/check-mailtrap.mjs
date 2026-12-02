import { build } from "esbuild";
import { randomInt } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Explicit, single test send. Never invoked on app startup or by a build.
const recipient = process.argv[2];
if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
  process.stderr.write("Précisez une adresse destinataire autorisée pour cet essai unique.\n");
  process.exit(1);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const outfile = path.join(root, "generated-artifacts/tests/mailtrap-check.mjs");
await build({
  entryPoints: [path.join(root, "artifacts/api-server/src/lib/mailtrap.ts")],
  outfile, bundle: true, platform: "node", target: "node22", format: "esm",
});
const { sendCodeEmail } = await import(pathToFileURL(outfile).href);
try {
  await sendCodeEmail(recipient, randomInt(0, 1_000_000).toString().padStart(6, "0"), "verify_email");
  process.stdout.write("Mailtrap a accepté le message de vérification. La réception dans la boîte reste à confirmer. Ce code d’essai n’active aucun compte.\n");
} catch {
  process.stderr.write("Envoi refusé ou indisponible. Vérifiez le jeton Email Sending, le domaine et les autorisations Mailtrap. Aucun secret ni détail du fournisseur n’a été affiché.\n");
  process.exitCode = 1;
}
