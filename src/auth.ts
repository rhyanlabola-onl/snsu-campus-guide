/**
 * Student login screen.
 * DEMO ONLY: this check runs in the browser, so it does not secure anything.
 * Before real use, replace verify() with a call to a school server.
 */
const KEY = 'snsu-student';
const DEMO = { id: '2026-0001', password: 'snsu123' };

async function verify(id: string, password: string): Promise<boolean> {
  return id === DEMO.id && password === DEMO.password;
}

const CSS = `
#snsu-login{position:fixed;inset:0;display:grid;place-items:center;padding:20px;overflow:auto;background:#0b6b3a;
 font-family:"Segoe UI",system-ui,Arial,sans-serif;color:#14281d}
#snsu-login *{box-sizing:border-box}
#snsu-login form{width:min(360px,100%);background:#fff;border-top:8px solid #ffd21f;border-radius:14px;padding:26px;display:grid;gap:12px;text-align:center}
#snsu-login img{width:96px;height:96px;object-fit:contain;margin:0 auto}
#snsu-login h1{font-size:20px;margin:0;color:#0b6b3a}
#snsu-login label{display:grid;gap:4px;text-align:left;font-size:13px;font-weight:600}
#snsu-login input{font:inherit;padding:10px;border:1px solid #b9cbbf;border-radius:8px}
#snsu-login input:focus,#snsu-login button:focus-visible{outline:3px solid #ffd21f}
#snsu-login button{font:inherit;font-weight:700;padding:11px;border:0;border-radius:8px;background:#ffd21f;color:#0b4d2a;cursor:pointer}
#snsu-login p{margin:0;min-height:1.2em;color:#b3261e;font-size:13px}
`;

export function logout(): void {
  sessionStorage.removeItem(KEY);
  location.reload();
}

/** Runs onSuccess only after a student has logged in. */
export function requireLogin(onSuccess: () => void): void {
  if (sessionStorage.getItem(KEY)) {
    onSuccess();
    return;
  }
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const root = document.createElement('main');
  root.id = 'snsu-login';
  root.innerHTML = `
    <form>
      <img src="/snsu-logo.png" alt="SNSU logo">
      <h1>SNSU Campus Guide</h1>
      <label>Student ID<input name="id" autocomplete="username" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      <p role="alert"></p>
      <button type="submit">Log in</button>
    </form>`;
  document.body.appendChild(root);

  const img = root.querySelector('img')!;
  img.addEventListener('error', () => img.remove());

  const form = root.querySelector('form')!;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const id = String(data.get('id')).trim();
    if (!(await verify(id, String(data.get('password'))))) {
      root.querySelector('p')!.textContent = 'Wrong student ID or password. Try again.';
      return;
    }
    sessionStorage.setItem(KEY, id);
    root.remove();
    style.remove();
    onSuccess();
  });
}