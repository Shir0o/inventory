// Consent screen HTML, kept free of Worker globals so it can be unit-tested.
import { PRIVACY_POLICY_URL } from './config.ts';

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

export function renderConsentPage(client: string, handle: string, error: string | null): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect Claude to Lit-Ledger</title>
<style>
  :root { color-scheme: dark; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:#0f1115; color:#e8eaf0;
         font:15px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { width:min(24rem, calc(100vw - 3rem)); padding:2.25rem; background:#151821;
         border:1px solid #242938; border-radius:14px; }
  h1 { font-size:1.1rem; letter-spacing:-0.01em; margin:0 0 .35rem; }
  p { color:#9aa2b1; margin:0 0 1.25rem; font-size:.9rem; }
  label { display:block; font-size:.72rem; letter-spacing:.1em; text-transform:uppercase; color:#7d8595; margin-bottom:.4rem; }
  input[type=password] { width:100%; box-sizing:border-box; padding:.65rem .75rem; border-radius:8px;
         border:1px solid #2c3242; background:#0f1115; color:#e8eaf0; font:inherit; }
  input[type=password]:focus { outline:2px solid #5b8cff; outline-offset:1px; border-color:transparent; }
  .err { color:#ff9a9a; font-size:.85rem; margin:.75rem 0 0; }
  button { margin-top:1.25rem; width:100%; padding:.7rem 1rem; border:0; border-radius:8px;
         background:#5b8cff; color:#0b0d12; font:600 .9rem/1 inherit; cursor:pointer; }
  button:hover { background:#7aa2ff; }
  .fine { color:#69707f; font-size:.75rem; margin:1rem 0 0; }
  .fine a { color:#7aa2ff; }
</style>
</head>
<body>
<main>
  <h1>Connect Claude to Lit-Ledger</h1>
  <p><strong>${esc(client)}</strong> is asking to read the inventory and change stock levels.</p>
  <form method="post">
    <input type="hidden" name="handle" value="${esc(handle)}">
    <label for="credential">Personal access token</label>
    <input id="credential" name="credential" type="password" autocomplete="off" required autofocus>
    ${error ? `<p class="err">${esc(error)}</p>` : ''}
    <button type="submit">Connect</button>
  </form>
  <p class="fine">Per-user tokens identify your account in the audit log. Every change is logged. Read the
    <a href="${PRIVACY_POLICY_URL}" target="_blank" rel="noopener noreferrer">Privacy Policy &amp; Notice at Collection</a>.</p>
</main>
</body>
</html>`;
}
