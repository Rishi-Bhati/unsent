/** Line icons (lucide outlines). dash, logs, prov, int and docs belong to the five views. */
const ICONS = {
  dash: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  logs: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  prov: '<circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H16a3.5 3.5 0 0 0 0-7H8a3.5 3.5 0 0 1 0-7h7.5"/>',
  int: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M16 7l3 3"/>',
  docs: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  again: '<path d="M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7"/>',
  clip: '<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L14.5 7"/>',
  sent: '<path d="m4.5 12.5 5 5 10-11"/>',
  failed: '<path d="M17 7 7 17M7 7l10 10"/>',
  queued: '<circle cx="12" cy="12" r="7"/>',
  sending: '<circle cx="12" cy="12" r="7"/><path d="M12 5v14a7 7 0 0 0 0-14z" fill="currentColor"/>',
};
const icon = (name: keyof typeof ICONS): string => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

const LOGO = '<span class="logo" role="img" aria-label="unsent"><i>un</i>sent</span>';

/** View, hash, tab and label. The hashes are the ones people have bookmarked. */
const NAV = [
  ['v-dash', 'dashboard', 'dash', 'Home'],
  ['v-logs', 'logs', 'logs', 'Emails'],
  ['v-prov', 'providers', 'prov', 'Providers'],
  ['v-int', 'integrations', 'int', 'Keys'],
  ['v-docs', 'docs', 'docs', 'Docs'],
] as const;

const GHOST = '<div role="status"><span class="sr">Loading</span><ul class="list ghost" aria-hidden="true">' + '<li><i></i><i></i><i></i><i></i></li>'.repeat(6) + '</ul></div>';
const accountMenu = (id: string, label: string, cls: string): string =>
  `<details class="menu" id="${id}"><summary class="${cls}" aria-label="Account">${label}</summary><div>
    <span class="who" data-user="Signed in as "></span>
    <button type="button" onclick="toggleTheme()" data-theme-switch>Use the dark theme</button>
    <a href="https://reportary.onrender.com/p/ux9b2b8F4pikYYwWBtPU5aCaB-4yT1ywXLPdU9k2EnQepHVsdO5EoSaUcehcwCEt/" target="_blank" rel="noopener noreferrer">Report a problem</a>
    <hr><button type="button" onclick="logout()">Sign out</button></div></details>`;

/** `receivedMail`: show the Received Mail section and its row in the API docs. */
export function renderDashboard(receivedMail: boolean): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Unsent</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23161617'/%3E%3Cpath d='M6 10h20v12H6z' fill='none' stroke='%23ffd21f' stroke-width='2' stroke-linejoin='round'/%3E%3Cpath d='M6 11l10 6.5 10-6.5' fill='none' stroke='%23ffd21f' stroke-width='2' stroke-linejoin='round'/%3E%3C/svg%3E">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@100..125,400..700&amp;family=JetBrains+Mono:wght@400;500&amp;display=swap" rel="stylesheet">
  <script>
    (function() {
      try {
        var saved = localStorage.getItem('unsent_theme');
        var theme = saved || 'light';
        document.documentElement.setAttribute('data-theme', theme);
      } catch (e) {
        document.documentElement.setAttribute('data-theme', 'light');
      }
    })();
  </script>
  <style>
/* ---------- tokens ---------- */
:root{
  color-scheme:light;
  --page:#ffffff; --side:#f5f5f4; --raised:#f1f1f0; --press:#e7e7e5;
  --line:#e4e4e2; --line-strong:#8a8a88;
  --ink:#161617; --ink-2:#4b4b4e; --ink-3:#6a6a6e;
  --yellow:#ffd21f; --on-yellow:#161617; --on-yellow-2:#4a4012;
  --now-track:#fff0b0; --now-ring:#fff0b0;
  --good:#1a7a48; --bad:#c22f1c; --bad-wash:#fdf0ed;
  --btn:#161617; --on-btn:#ffffff;
  --float:0 16px 48px rgb(0 0 0/.16),0 2px 6px rgb(0 0 0/.08);
  --sans:"Archivo",ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  --mono:"JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
  --ease:cubic-bezier(.22,1,.36,1);
}
:root[data-theme=dark]{
  color-scheme:dark;
  --page:#151516; --side:#0f0f10; --raised:#222224; --press:#2d2d30;
  --line:#2c2c2f; --line-strong:#77777d;
  --ink:#eeeeef; --ink-2:#b4b4b9; --ink-3:#94949a;
  --now-track:#2d2d30; --now-ring:#ffd21f;
  --good:#5cc48c; --bad:#ff8672; --bad-wash:#2b1a17;
  --btn:#eeeeef; --on-btn:#161617;
  --float:0 0 0 1px #37373a,0 16px 48px rgb(0 0 0/.6);
}
/* ---------- base ---------- */
*{box-sizing:border-box;min-width:0}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--page);color:var(--ink);font:400 16px/1.5 var(--sans);font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;overflow-x:clip}
h1,h2,h3,p,ol,ul,dl,dd,pre{margin:0;padding:0}
ol,ul{list-style:none}
h1{font-size:40px;line-height:1.08;font-weight:600;font-stretch:112%;letter-spacing:-.02em;text-wrap:balance}
h2{font-size:20px;line-height:1.3;font-weight:600}
h3{font-size:16px;line-height:1.4;font-weight:600}
a{color:inherit;text-underline-offset:3px;text-decoration-thickness:1px}
button,input,select,textarea{font:inherit;color:inherit}
button{cursor:pointer;background:none;border:0;padding:0;text-align:start}
svg{display:block;flex:none;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px;border-radius:6px}
code,.mono{font-family:var(--mono);font-size:.88em;overflow-wrap:anywhere}
.soft{color:var(--ink-2)} .dim{color:var(--ink-3)} .small{font-size:14px;line-height:1.45}
.cut{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

/* signature: "un" gets crossed out */
.logo{display:inline-block;font-weight:600;font-stretch:125%;letter-spacing:-.03em;line-height:1;font-size:21px;text-decoration:none}
.side>a,.top>a{text-decoration:none}
.logo i{display:inline-block;font-style:normal;position:relative;color:var(--ink-3)}
.logo i::after{content:"";position:absolute;left:-.07em;right:-.05em;top:.52em;height:.09em;background:var(--ink)}

/* ---------- buttons ---------- */
.btn{flex:none;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 18px;border-radius:10px;background:var(--raised);font-weight:500;white-space:nowrap;text-decoration:none;transition:background-color .14s var(--ease),transform .14s var(--ease)}
.btn:hover{background:var(--press)} .btn:active{transform:scale(.98)}
.btn.main{background:var(--btn);color:var(--on-btn)} .btn.main:hover{opacity:.88}
.btn.risk{background:var(--bad);color:#fff} :root[data-theme=dark] .btn.risk{color:#161617}
.btn[disabled]{opacity:.55;cursor:default}
.icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:10px;color:var(--ink-2)}
.icon:hover{background:var(--raised);color:var(--ink)}
.link{font-weight:500;text-decoration:underline;min-height:44px;display:inline-flex;align-items:center}
.row-btns{display:flex;flex-wrap:wrap;gap:8px}


/* ---------- shell ---------- */
.app{display:grid;grid-template-columns:240px minmax(0,1fr);min-height:100vh}
.side{background:var(--side);padding:28px 16px 20px;display:flex;flex-direction:column}
.side .logo{margin:0 12px 32px;align-self:start}
.nav{display:grid;gap:4px}
.nav a,.side .menu>summary{display:flex;align-items:center;gap:12px;min-height:44px;padding:0 12px;border-radius:10px;text-decoration:none;color:var(--ink-2);font-weight:500}
.nav a:hover,.side .menu>summary:hover{background:var(--raised);color:var(--ink)}
.nav a[aria-current]{background:var(--press);color:var(--ink)}
.side .menu{margin-top:auto} .side .menu>div{bottom:100%;top:auto;inset-inline:0 auto;width:208px}
.top{display:none}
main{padding:44px clamp(20px,4vw,56px) 96px;max-width:1120px;width:100%}
.head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:32px}
.head h1{font-size:32px;padding-top:4px}
.head .row-btns{flex:none;flex-wrap:nowrap}
.head p{margin-top:8px;color:var(--ink-2);max-width:60ch}

/* ---------- menus ---------- */
.menu{position:relative;flex:none}
.menu>summary{list-style:none;cursor:pointer} .menu>summary::-webkit-details-marker{display:none}
.menu>div{position:absolute;z-index:20;top:calc(100% + 4px);inset-inline-end:0;width:max-content;min-width:200px;max-width:280px;padding:6px;border-radius:14px;background:var(--page);box-shadow:var(--float);display:grid}
.menu>div>*{display:flex;align-items:center;gap:10px;min-height:44px;padding:0 12px;border-radius:8px;text-decoration:none;width:100%}
.menu>div>button:hover,.menu>div>a:hover{background:var(--raised)}
.menu .risky{color:var(--bad)} .menu .who{color:var(--ink-3);font-size:14px}
.menu hr{min-height:0;height:1px;padding:0;margin:6px 0;border:0;background:var(--line);width:auto}

/* ---------- home ---------- */
.state{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:20px 32px;align-items:start;margin-bottom:56px}
.state .say{margin-top:14px;font-size:18px;color:var(--ink-2);max-width:56ch}
.state.needs{background:var(--yellow);color:var(--on-yellow);border-radius:18px;padding:32px}
.state.needs .say,.state.needs blockquote{color:var(--on-yellow)}
.state.needs .btn.main{background:#161617;color:#fff}
.state.needs .btn:not(.main){background:rgb(0 0 0/.1);color:#161617}
.state blockquote{margin:16px 0 0;font-size:15px}
.state .row-btns{margin-top:24px}
.tally{display:flex;flex-wrap:wrap;gap:4px 24px;margin-top:16px;font-size:17px}
.tally a{white-space:nowrap;display:inline-flex;align-items:center;min-height:44px;gap:6px;color:var(--ink-2);text-decoration:none}
.tally b{font-weight:600;color:var(--ink)} .tally a:hover span{text-decoration:underline}
.needs .tally a,.needs .tally b{color:var(--on-yellow)}
section+section{margin-top:56px}
.sec{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:12px;min-height:44px}
.sec p{color:var(--ink-2);margin-top:4px;max-width:62ch}

/* the route: one track, one stretch per provider, filled as the day's limit is used */
.route{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:4px}
.route li{display:grid;gap:4px 12px;grid-template-columns:minmax(0,1fr)}
.route .bar{height:20px;margin-bottom:8px}
.route li:first-child .bar{border-start-start-radius:10px;border-end-start-radius:10px}
.route li:last-child .bar{border-start-end-radius:10px;border-end-end-radius:10px}
.route b{font-weight:600}
.bar{display:block;background:var(--press);overflow:hidden}
.bar i{display:block;height:100%;background:var(--ink-3)}
.now .bar{background:var(--now-track);box-shadow:inset 0 0 0 2px var(--now-ring)} .now .bar i{background:var(--yellow)}
.calm .now .bar{background:var(--press);box-shadow:none} .calm .now .bar i{background:var(--ink)}

/* ---------- list rows ---------- */
.list{border-top:1px solid var(--line)}
.list>li{border-bottom:1px solid var(--line)}
.mail{display:grid;width:100%;grid-template-columns:20px minmax(0,1.1fr) minmax(0,1.5fr) 88px 84px;gap:0 16px;align-items:center;min-height:60px;padding:8px;margin-inline:-8px;width:calc(100% + 16px);border-radius:10px}
.mail:hover{background:var(--raised)}
.mail .to{font-weight:500} .mail .subj{color:var(--ink-2)} .mail time{color:var(--ink-3);text-align:end;font-size:15px}
.st{font-size:15px;color:var(--ink-2)} .st.failed{color:var(--bad);font-weight:500}
.g{width:20px;height:20px;color:var(--ink-3)} .g.sent{color:var(--good)} .g.failed{color:var(--bad)} .g svg{width:20px;height:20px}
.clip svg{display:inline;width:14px;height:14px;vertical-align:-2px;margin-inline-start:6px;color:var(--ink-3)}
.pr{color:var(--ink);font-weight:500}

.item{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 16px;align-items:center;padding:16px 0}
.item h3{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline}
.item h3 small{font-weight:400;font-size:14px;color:var(--ink-3)}
.prov{grid-template-columns:32px minmax(0,1fr) minmax(160px,240px) 44px;padding:20px 0}
.prov .n{font-size:24px;font-weight:600;color:var(--ink-3)} .prov.now .n{color:var(--ink)}
.prov .bar{height:10px;border-radius:5px;margin-top:8px}
.group{margin-top:40px} .group>h2{margin-bottom:4px} .group>p{color:var(--ink-2);margin-bottom:16px}

/* ---------- filters ---------- */
.find{display:flex;gap:8px;margin-bottom:12px}
.search{flex:1;position:relative} .search svg{position:absolute;inset-inline-start:14px;top:14px;color:var(--ink-3);pointer-events:none}
.search input{padding-inline-start:42px}
.tabs{display:flex;gap:4px;overflow-x:auto;scrollbar-width:none;margin-inline:-4px;padding:4px}
.tabs button{flex:none;min-height:44px;padding:0 14px;border-radius:10px;color:var(--ink-2);font-weight:500}
.tabs button:hover{background:var(--raised)}
.tabs button[aria-pressed=true],.tabs button[aria-selected=true]{background:var(--press);color:var(--ink)}
.tabs span{color:var(--ink-3);font-weight:400;margin-inline-start:4px}
.more-filters{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;padding:20px;border-radius:14px;background:var(--side);margin:8px 0 12px}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 10px;border-radius:8px;background:var(--raised);font:400 13px var(--mono);overflow-wrap:anywhere}
.chip svg{width:14px;height:14px}
.pager{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:16px;color:var(--ink-2)}

/* ---------- fields ---------- */
.f{display:grid;gap:6px;align-content:start} .f>span,legend{font-weight:500;font-size:15px} .f>small,.hint{color:var(--ink-3);font-size:14px;line-height:1.45}
input:not([type=radio],[type=checkbox],[type=file]),select,textarea{width:100%;min-height:44px;padding:8px 12px;border-radius:10px;border:1px solid var(--line-strong);background:var(--page);font-size:16px}
textarea{min-height:104px;resize:vertical} input::placeholder,textarea::placeholder{color:var(--ink-3)}
input[type=radio],input[type=checkbox]{width:20px;height:20px;margin:2px 0 0;accent-color:var(--ink);flex:none}
fieldset{border:0;margin:0;padding:0;display:grid;gap:4px} legend{padding:0;margin-bottom:6px}
.pick{display:flex;gap:12px;padding:10px 0;cursor:pointer} .pick small{display:block;color:var(--ink-3);font-size:14px;line-height:1.4}
.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
details.fold{border-top:1px solid var(--line)}
details.fold>summary{cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;min-height:52px;font-weight:500}
details.fold>summary::-webkit-details-marker{display:none}
details.fold>summary::after{content:"";width:8px;height:8px;border:solid var(--ink-3);border-width:0 1.6px 1.6px 0;transform:rotate(45deg) translate(-2px,-2px);margin-inline-end:6px;transition:transform .16s var(--ease)}
details.fold[open]>summary::after{transform:rotate(225deg) translate(-2px,-2px)}
details.fold>div{display:grid;gap:20px;padding:4px 0 24px}

/* ---------- dialogs ---------- */
dialog{border:0;padding:0;color:var(--ink);background:var(--page);box-shadow:var(--float);width:min(560px,calc(100vw - 32px));max-height:min(820px,calc(100dvh - 48px));border-radius:18px;overflow:auto;overscroll-behavior:contain}
dialog::backdrop{background:rgb(0 0 0/.4)}
dialog[open]{animation:rise .3s var(--ease)}
@keyframes rise{from{opacity:0;transform:translateY(10px)}}
dialog.panel{margin:0 0 0 auto;width:min(640px,100vw);height:100dvh;max-height:none;border-radius:18px 0 0 18px}
.dh{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:8px;padding:16px 16px 12px 28px;background:var(--page)}
.dh h2{flex:1;font-size:22px}
.db{padding:8px 28px 28px;display:grid;gap:20px}
.df{position:sticky;bottom:0;display:flex;justify-content:flex-end;gap:8px;padding:16px 28px 20px;background:var(--page);border-top:1px solid var(--line)}

/* ---------- one email ---------- */
.subject{font-size:26px;line-height:1.2;font-weight:600;letter-spacing:-.01em}
.people{display:grid;grid-template-columns:56px minmax(0,1fr);gap:4px 8px} .people dt{color:var(--ink-3)}
.steps{display:grid}
.steps li{position:relative;display:grid;grid-template-columns:20px minmax(0,1fr) auto;gap:2px 14px;padding-bottom:22px}
.steps li:last-child{padding-bottom:0}
.steps li:not(:last-child)::before{content:"";position:absolute;left:9px;top:24px;bottom:2px;width:2px;background:var(--line)}
.steps .g{grid-column:1;grid-row:1} .steps b{grid-column:2;grid-row:1} .steps time{grid-column:3;grid-row:1} .steps p{grid-row:2}
.steps b{font-weight:500} .steps time{color:var(--ink-3);font-size:15px} .steps p{grid-column:2/4;color:var(--ink-2);font-size:15px}
.paper{border:1px solid var(--line);border-radius:12px;background:#fff;color:#1b1b1c;padding:28px;font:16px/1.55 Helvetica,Arial,sans-serif}
.paper h4{margin:0 0 12px;font-size:22px} .paper p{margin:0 0 12px} .paper span{display:inline-block;background:#1b1b1c;color:#fff;border-radius:6px;padding:10px 16px}
.kv{display:grid;grid-template-columns:minmax(96px,150px) minmax(0,1fr);gap:12px 16px;font-size:15px} .kv dt{color:var(--ink-3)}
.kv button{text-decoration:underline;margin-inline-start:8px}

/* ---------- code ---------- */
.code{position:relative;border-radius:14px;background:#1b1b1d;color:#ececed}
.code pre{overflow-x:auto;padding:20px;font:400 14px/1.65 var(--mono);white-space:pre}
.code .cap{display:flex;align-items:center;justify-content:space-between;padding:4px 8px 0 20px;color:#a9a9ae;font-size:14px}
.code .cap button{min-height:44px;padding:0 12px;color:#ececed;font-weight:500}
.tbl{overflow-x:auto} table{border-collapse:collapse;width:100%;font-size:15px}
th{font-weight:500;color:var(--ink-3);text-align:start;padding:8px 16px 8px 0;border-bottom:1px solid var(--line);white-space:nowrap}
td{padding:12px 16px 12px 0;border-bottom:1px solid var(--line);vertical-align:top}
.conn{display:grid;gap:4px;background:var(--side);border-radius:14px;padding:8px 8px 12px 20px;margin-bottom:32px}
.conn>div{display:grid;grid-template-columns:130px minmax(0,1fr) auto;align-items:center;gap:12px;min-height:48px}
.conn .row-btns{flex-wrap:nowrap} .conn .pick{padding-top:12px;border-top:1px solid var(--line);margin-inline-end:12px}
.howto{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px;margin:8px 0 28px} .howto p{color:var(--ink-2);font-size:15px;margin-top:4px}

/* ---------- empty, failed, loading ---------- */
.blank{padding:40px 0;max-width:52ch} .blank h3{font-size:20px;margin-bottom:6px} .blank p{color:var(--ink-2);margin-bottom:20px}
.fail{background:var(--bad-wash);border-radius:14px;padding:24px;max-width:none} .fail h3{color:var(--bad)}
.ghost li{display:grid;grid-template-columns:20px 1.1fr 1.5fr 80px;gap:16px;align-items:center;min-height:60px}
.ghost i{height:12px;border-radius:6px;background:var(--raised)} .ghost i:nth-child(3){width:70%}
.start{border-top:1px solid var(--line)} .start li{display:grid;grid-template-columns:32px minmax(0,1fr) auto;gap:4px 12px;align-items:center;padding:20px 0;border-bottom:1px solid var(--line)}
.start .n{font-size:24px;font-weight:600;color:var(--ink-3);align-self:start}

/* ---------- sign in ---------- */
.gate{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);min-height:100vh}
.gate>div:first-child{background:var(--yellow);color:#161617;display:flex;align-items:flex-end;padding:clamp(24px,5vw,64px)}
.gate .logo{font-size:clamp(64px,11vw,152px)} .gate .logo i{color:#161617} .gate .logo i::after{background:#161617}
.gate form{display:grid;gap:20px;align-content:center;padding:clamp(24px,5vw,64px);max-width:480px;width:100%}
.gate h1{font-size:32px}

.toast{position:fixed;z-index:60;left:50%;bottom:32px;transform:translateX(-50%);background:var(--ink);color:var(--page);padding:12px 18px;border-radius:12px;box-shadow:var(--float);max-width:calc(100vw - 32px);width:max-content}
.toast:empty{display:none}

/* ---------- phone ---------- */
@media(max-width:800px){
  .app{display:block}
  .side{position:fixed;z-index:30;inset:auto 0 0 0;padding:4px 4px max(4px,env(safe-area-inset-bottom));border-top:1px solid var(--line);display:block;background:var(--page)}
  .side .logo,.side .menu{display:none}
  .nav{grid-template-columns:repeat(5,minmax(0,1fr));gap:0}
  .nav a{flex-direction:column;justify-content:center;gap:4px;min-height:56px;padding:0;font-size:13px}
  .nav a[aria-current]{background:none} .nav a[aria-current] svg{stroke-width:2.2}
  .nav a svg{width:22px;height:22px}
  .top{display:flex;align-items:center;justify-content:space-between;padding:8px 8px 0 20px}
  main{padding:20px 20px 120px}
  h1{font-size:34px} .head h1{font-size:30px} .head{margin-bottom:24px}
  .state{grid-template-columns:minmax(0,1fr);margin-bottom:44px} .state.needs{padding:24px 20px;margin-inline:-8px}
  .state>.btn{width:100%} .state .say{font-size:17px}
  section+section{margin-top:44px}
  .tally{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 16px}
  .route{grid-auto-flow:row;gap:20px}
  .route li{display:flex;flex-wrap:wrap;justify-content:space-between} .route b{max-width:100%}
  .route .bar,.route li:first-child .bar,.route li:last-child .bar{order:3;width:100%;height:12px;border-radius:6px;margin:0}
  .mail{grid-template-columns:20px minmax(0,1fr) auto;gap:2px 12px;padding:12px 8px;min-height:72px}
  .mail .g{grid-column:1;grid-row:1} .mail .to{grid-column:2;grid-row:1} .mail time{grid-column:3;grid-row:1}
  .mail .subj{grid-column:2;grid-row:2} .mail .st{grid-column:3;grid-row:2;text-align:end}
  .ghost li{grid-template-columns:20px 1fr 60px;min-height:72px} .ghost i:nth-child(3){display:none}
  .prov{grid-template-columns:24px minmax(0,1fr) 44px} .prov .n{grid-column:1;grid-row:1} .prov>div{grid-column:2;grid-row:1} .prov>.menu{grid-column:3;grid-row:1} .prov .use{grid-column:2/4;grid-row:2;margin-top:4px}
  .more-filters,.two,.howto{grid-template-columns:minmax(0,1fr)} .howto{gap:16px}
  .conn>div{grid-template-columns:minmax(0,1fr) auto;gap:0 8px;padding-block:6px} .conn dt{grid-column:1/3;grid-row:1;font-size:14px} .conn dd{grid-column:1;grid-row:2} .conn>div>:last-child{grid-column:2;grid-row:2}
  .start li{grid-template-columns:28px minmax(0,1fr)} .start .btn{grid-column:2;justify-self:start;margin-top:8px}
  dialog,dialog.panel{width:100vw;max-width:none;margin:auto 0 0;border-radius:18px 18px 0 0;max-height:92dvh}
  dialog.panel{height:100dvh;max-height:none;border-radius:0}
  .dh{padding:12px 8px 8px 20px} .db{padding:8px 20px 24px} .df{padding:12px 20px max(16px,env(safe-area-inset-bottom))} .df .btn{flex:1}
  .gate{grid-template-columns:minmax(0,1fr);grid-template-rows:auto 1fr} .gate>div:first-child{padding:56px 20px 28px} .gate form{align-content:start;padding:32px 20px}
  .toast{bottom:88px}
}
@media(prefers-reduced-motion:reduce){*,*::before,*::after,dialog[open]{animation:none!important;transition:none!important}}

/* ---------- views, sign-in switch, dropdown and toast ---------- */
[hidden]{display:none!important}
.view{display:none} .view.active{display:block}
#auth-overlay:not([style*="none"]) ~ .app{display:none}
#auth-err{color:var(--bad);font-weight:500}
.nav a.active{background:var(--press);color:var(--ink)}
.menu .who{overflow-wrap:anywhere;padding-block:8px}
.bad{color:var(--bad);font-weight:500}
.wrap{overflow-wrap:anywhere}

.c-select-wrapper{position:relative;width:100%;user-select:none}
.c-select-trigger{position:relative;display:flex;align-items:center;width:100%;min-height:44px;padding:8px 40px 8px 12px;border:1px solid var(--line-strong);border-radius:10px;background:var(--page);font-size:16px}
.c-select-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.c-select-arrow{position:absolute;inset-inline-end:12px;top:13px;color:var(--ink-3);transition:transform .16s var(--ease)}
.open>.c-select-trigger .c-select-arrow{transform:rotate(180deg)}
.c-select-menu{display:none;position:absolute;z-index:20;left:0;right:0;max-height:264px;overflow-y:auto;padding:6px;border-radius:14px;background:var(--page);box-shadow:var(--float)}
.open>.c-select-menu{display:block}
.c-select-option{display:flex;align-items:center;gap:10px;min-height:44px;padding:8px 12px;border-radius:8px;cursor:pointer;overflow-wrap:anywhere}
.c-select-option:hover{background:var(--raised)} .c-select-option.selected{background:var(--press);font-weight:500}
.c-select-option>span:first-child{flex:1}
.c-select-check svg{color:var(--ink)}
.c-select-native-hidden{position:absolute!important;width:0!important;height:0!important;min-height:0!important;padding:0!important;border:0!important;opacity:0!important;pointer-events:none!important}

/* placeToast() sets top, so that no tab or button is covered. */
#toast{position:fixed;z-index:60;inset-inline:16px;top:0;margin-inline:auto;width:fit-content;max-width:min(480px,calc(100vw - 32px));max-height:45vh;overflow:hidden;overflow-wrap:anywhere;padding:12px 18px;border-radius:12px;background:var(--ink);color:var(--page);box-shadow:var(--float);display:flex;gap:10px;align-items:baseline;opacity:0;pointer-events:none;transition:opacity .16s var(--ease)}
#toast.show{opacity:1}
#toast.terr::before{content:"";flex:none;width:10px;height:10px;border-radius:50%;background:#ff8672} :root[data-theme=dark] #toast.terr::before{background:#c22f1c}
/* ---------- home ---------- */
.state code{font:400 14px/1.6 var(--mono);overflow-wrap:anywhere} .state blockquote.wrap{max-width:72ch}
.state .row-btns .btn{max-width:100%}
.route.long{grid-auto-flow:row;gap:20px} .route.long .bar,.route.long li .bar{height:12px;border-radius:6px}
.file{display:flex;align-items:center;gap:8px;min-height:32px;font-size:15px} .file svg{flex:none} .file .cut{flex:1}

/* OLD-START: styles of the views that still wait for the new look */
    :root, :root[data-theme="light"] {
      --bg-base: #f4f4f6;
      --bg-surface: #ffffff;
      --bg-subtle: #ebecef;
      --border-subtle: #e1e2e7;
      --border-hover: #cacad3;
      --border-focus: #0f172a;
      --text-primary: #0f172a;
      --text-muted: #64748b;
      --btn-primary-bg: #0f172a;
      --btn-primary-fg: #ffffff;
      --status-delivered: #059669;
      --status-staged: #4f46e5;
      --status-failed: #dc2626;
      --card-shadow: 0 1px 3px rgba(0, 0, 0, 0.05);
    }
    :root[data-theme="dark"] {
      color-scheme: dark;
      --bg-base: #0e1013;
      --bg-surface: #16191e;
      --bg-subtle: #1d2127;
      --border-subtle: rgba(255, 255, 255, 0.08);
      --border-hover: rgba(255, 255, 255, 0.18);
      --border-focus: #f8fafc;
      --text-primary: #f8fafc;
      --text-muted: #94a3b8;
      --btn-primary-bg: #f8fafc;
      --btn-primary-fg: #0e1013;
      --status-delivered: #10b981;
      --status-staged: #818cf8;
      --status-failed: #ef4444;
      --card-shadow: 0 1px 3px rgba(0, 0, 0, 0.4);
    }
    :root {
      --font-sans: 'Inter', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: 'JetBrains Mono', ui-monospace, "Geist Mono", Menlo, Monaco, Consolas, monospace;
    }
    
    :root, :root[data-theme="light"] { --status-warn: #d97706; }
    :root[data-theme="dark"] { --status-warn: #f59e0b; }
    @keyframes pulse-ring {
      0% { transform: scale(0.8); opacity: 0.8; }
      50% { transform: scale(1.6); opacity: 0; }
      100% { transform: scale(0.8); opacity: 0; }
    }
@scope (.old) {
    .mono {
      font-family: var(--font-mono);
    }
    .header-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .runtime-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 500;
      color: var(--text-muted);
      padding: 4px 10px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-subtle);
      border-radius: 9999px;
      user-select: none;
    }
    .runtime-dot {
      position: relative;
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--status-delivered);
      display: inline-block;
    }
    .runtime-dot::after {
      content: '';
      position: absolute;
      inset: -2px;
      border-radius: 50%;
      border: 1.5px solid var(--status-delivered);
      animation: pulse-ring 2.2s cubic-bezier(0.24, 0, 0.38, 1) infinite;
    }
    .theme-toggle-btn {
      background: transparent;
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      width: 32px;
      height: 32px;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      color: var(--text-muted);
      transition: all 0.15s ease;
    }
    .theme-toggle-btn:hover {
      color: var(--text-primary);
      border-color: var(--border-hover);
      background: var(--bg-subtle);
    }
    .btn-subtle {
      height: 32px;
      padding: 0 12px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 500;
      font-family: var(--font-sans);
      background: transparent;
      color: var(--text-primary);
      border: 1px solid var(--border-subtle);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      transition: all 0.15s ease;
      text-decoration: none;
      white-space: nowrap;
    }
    .btn-subtle:hover {
      background: var(--bg-subtle);
      border-color: var(--border-hover);
    }
    .btn-subtle-danger {
      color: var(--status-failed);
      border-color: rgba(220, 38, 38, 0.25);
    }
    .btn-subtle-danger:hover {
      background: rgba(220, 38, 38, 0.08);
      border-color: var(--status-failed);
    }
    .btn-danger-solid {
      background: var(--status-failed);
      color: #ffffff;
      border-color: var(--status-failed);
    }
    .btn-danger-solid:hover {
      background: #b91c1c;
      border-color: #b91c1c;
      color: #ffffff;
    }
    
    main {
      flex: 1;
      width: 100%;
    }
    .dashboard-shell {
      max-width: 1280px;
      margin: 0 auto;
      padding: 32px 24px 80px;
      display: flex;
      flex-direction: column;
      gap: 24px;
      width: 100%;
    }
    
    .metrics-row {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 16px;
    }
    @media (max-width: 900px) {
      .metrics-row {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
    @media (max-width: 520px) {
      .metrics-row {
        gap: 10px;
      }
      .metrics-row .metric-card {
        min-width: 0;
        padding: 14px;
      }
    }
    .metric-card {
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      box-shadow: var(--card-shadow);
      padding: 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      transition: border-color 0.15s ease;
    }
    .metric-card:hover {
      border-color: var(--border-hover);
    }
    .metric-title {
      font-size: 12px;
      color: var(--text-muted);
      font-weight: 500;
      letter-spacing: 0.02em;
      text-transform: uppercase;
    }
    .metric-number {
      font-size: 32px;
      font-weight: 600;
      color: var(--text-primary);
      font-family: var(--font-mono);
      font-variant-numeric: tabular-nums;
      line-height: 1.1;
    }
    .metric-caption {
      font-size: 12px;
      color: var(--text-muted);
    }
    
    .metric-caption.not-loaded { display: none; }
    .metrics-row.load-failed .metric-caption { display: none; }
    .metrics-row.load-failed .metric-caption.not-loaded { display: block; }
    
    .workspace-layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr) clamp(320px, 31vw, 380px);
      gap: 24px;
      align-items: start;
    }
    @media (max-width: 1040px) {
      .workspace-layout {
        grid-template-columns: minmax(0, 1fr);
      }
    }
    
    .card {
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      box-shadow: var(--card-shadow);
      overflow: hidden;
    }
    .card-header {
      padding: 16px 20px;
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .card-title {
      font-size: 15px;
      font-weight: 600;
      color: var(--text-primary);
    }
    
    .table-container {
      overflow-x: auto;
      width: 100%;
      container-type: inline-size;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      text-align: left;
    }
    th {
      padding: 10px 18px;
      font-size: 12px;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--text-muted);
      background: var(--bg-subtle);
      text-align: left;
      border-bottom: 1px solid var(--border-subtle);
      white-space: nowrap;
      user-select: none;
    }
    td {
      padding: 12px 18px;
      font-size: 13.5px;
      height: 44px;
      border-bottom: 1px solid var(--border-subtle);
      vertical-align: middle;
      color: var(--text-primary);
    }
    tbody tr {
      transition: background-color 0.1s ease;
      cursor: pointer;
    }
    tbody tr:hover:not(.detail-row) {
      background: var(--bg-subtle);
    }
    
    
    @media not all and (max-width: 860px) {
      .mail-table { table-layout: fixed; }
      .mail-table th { white-space: normal; }
      .mail-table .c-caret { width: 48px; padding: 0; text-align: center; }
      .mail-table .c-to { width: 20%; }
      .mail-table .c-status { width: 170px; }
      .mail-table .c-circuit { width: 150px; }
      .mail-table .c-attempts { width: 108px; }
      .mail-table .c-time { width: 156px; }
      @container (max-width: 1100px) {
        .mail-table th, .mail-table td { padding-left: 12px; padding-right: 12px; }
        .mail-table .c-caret { width: 40px; }
        .mail-table .c-to { width: 23%; }
        .mail-table .c-status, .mail-table .c-circuit { width: 124px; }
        .mail-table .c-attempts { width: 98px; }
        .mail-table .c-time { width: 88px; }
      }
      @container (max-width: 700px) {
        .mail-table th, .mail-table td { padding-left: 8px; padding-right: 8px; }
        .mail-table .c-caret { width: 32px; }
        .mail-table .c-status, .mail-table .c-circuit { width: 102px; }
        .mail-table .c-time { width: 78px; }
      }
      /* The logs have one column more. */
      @container (max-width: 960px) {
        .logs-table th, .logs-table td { padding-left: 8px; padding-right: 8px; }
        .logs-table .c-caret { width: 32px; }
        .logs-table .c-to { width: 21%; }
        .logs-table .c-status, .logs-table .c-circuit { width: 110px; }
        .logs-table .c-attempts { width: 86px; }
        .logs-table .c-time { width: 78px; }
      }
      .mail-table .c-to .clamp-2 { font-size: 13px; }
    }
    .mail-table .status-tag, .mail-table .tag-sub { white-space: normal; }
    .mail-table .status-tag { align-items: baseline; }
    
    .clamp-2 {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      overflow: hidden;
      overflow-wrap: anywhere;
    }
    
    .clamp-2 .prio-badge { display: inline; }
    .subject-line { display: flex; align-items: center; gap: 6px; }
    .subject-line .clamp-2 { min-width: 0; }
    .subject-line > span:not(.clamp-2) { flex-shrink: 0; }
    .mail-table .c-circuit .circuit-pill {
      display: -webkit-inline-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      overflow: hidden;
      overflow-wrap: anywhere;
      max-width: 100%;
      vertical-align: middle;
    }
    .empty-state {
      padding: 64px 20px;
      text-align: center;
      color: var(--text-muted);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    
    .status-tag {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      font-weight: 500;
      white-space: nowrap;
    }
    .tag-dot {
      font-size: 9px;
      line-height: 1;
    }
    .tag-sub {
      margin-top: 2px;
      font-size: 11.5px;
      color: var(--text-muted);
      white-space: nowrap;
    }
    .error-box {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      padding: 10px 14px;
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 6px;
      color: var(--status-staged);
    }
    .error-box.failed {
      background: rgba(220, 38, 38, 0.08);
      border-color: rgba(220, 38, 38, 0.25);
      color: var(--status-failed);
    }
    .error-box .btn-subtle { background: var(--bg-card); border-color: var(--border); }
    .error-box-text {
      flex: 1 1 220px;
      min-width: 0;
      font-family: var(--font-mono);
      font-size: 12px;
      overflow-wrap: anywhere;
    }
    .tag-dispatched {
      color: var(--status-delivered);
    }
    .tag-staged {
      color: var(--status-staged);
    }
    .tag-failed {
      color: var(--status-failed);
    }
    .circuit-pill {
      display: inline-flex;
      padding: 2px 7px;
      font-size: 11.5px;
      font-family: var(--font-mono);
      background: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      border-radius: 4px;
      color: var(--text-muted);
    }
    .default-pill {
      font-size: 10px;
      font-weight: 600;
      font-family: var(--font-mono);
      padding: 1px 6px;
      border-radius: 4px;
      background: rgba(79, 70, 229, 0.1);
      border: 1px solid rgba(79, 70, 229, 0.25);
      color: var(--status-staged);
      margin-left: 6px;
    }
    
    .caret-btn {
      width: 28px;
      height: 28px;
      padding: 0;
      border: none;
      border-radius: 6px;
      background: transparent;
      cursor: pointer;
      color: var(--text-muted);
      font-size: 11px;
      display: inline-block;
      transition: transform 0.15s ease;
      user-select: none;
    }
    .caret-btn.rotated {
      transform: rotate(90deg);
      color: var(--text-primary);
    }
    .detail-row td {
      padding: 0 !important;
      height: auto !important;
      background: var(--bg-subtle);
      border-bottom: 1px solid var(--border-subtle);
      cursor: default;
    }
    .drawer-body {
      padding: 18px 22px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .drawer-meta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 10px;
    }
    .meta-card {
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      padding: 8px 12px;
    }
    .meta-card.wide { grid-column: 1 / -1; }
    .meta-k {
      font-size: 11px;
      font-weight: 500;
      color: var(--text-muted);
      margin-bottom: 2px;
    }
    .meta-v {
      font-size: 12px;
      font-family: var(--font-mono);
      color: var(--text-primary);
      overflow-wrap: anywhere;
    }
    .drawer-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      border-bottom: 1px solid var(--border-subtle);
      padding-bottom: 8px;
    }
    .drawer-tab {
      background: transparent;
      border: none;
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 500;
      color: var(--text-muted);
      padding: 5px 12px;
      border-radius: 4px;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .drawer-tab:hover {
      color: var(--text-primary);
    }
    .drawer-tab.active {
      background: var(--bg-surface);
      color: var(--text-primary);
      border: 1px solid var(--border-subtle);
    }
    .drawer-frame {
      width: 100%;
      min-height: 240px;
      height: 540px;
      background: #ffffff;
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.04);
      display: block;
      resize: vertical;
    }
    .drawer-frame.expanded {
      min-height: 850px;
      height: 900px;
    }
    .drawer-code {
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      padding: 14px 16px;
      font-family: var(--font-mono);
      font-size: 12px;
      line-height: 1.55;
      color: var(--text-primary);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      max-height: 540px;
      overflow-y: auto;
    }
    
    .form-control {
      display: flex;
      flex-direction: column;
      margin-bottom: 16px;
    }
    .form-control label {
      font-size: 13px;
      font-weight: 500;
      color: var(--text-primary);
      margin-bottom: 6px;
    }
    .form-control input, .form-control select, .form-control textarea {
      height: 38px;
      padding: 0 12px;
      font-size: 14px;
      font-family: var(--font-sans);
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      background: var(--bg-subtle);
      color: var(--text-primary);
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .form-control input.mono, .form-control select.mono {
      font-family: var(--font-mono);
      font-size: 13px;
    }
    .form-control textarea {
      height: 140px;
      padding: 10px 12px;
      font-family: var(--font-mono);
      line-height: 1.5;
      resize: vertical;
    }
    .form-control input:focus, .form-control textarea:focus, .form-control select:focus {
      outline: none;
      border-color: var(--border-focus);
      box-shadow: 0 0 0 1px var(--border-focus);
    }
    .btn-action-primary {
      background: var(--btn-primary-bg);
      color: var(--btn-primary-fg);
      height: 40px;
      border-radius: 6px;
      font-weight: 500;
      font-size: 14px;
      font-family: var(--font-sans);
      border: 1px solid transparent;
      cursor: pointer;
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      transition: opacity 0.15s cubic-bezier(0.4, 0, 0.2, 1), transform 0.15s cubic-bezier(0.4, 0, 0.2, 1);
    }
    .btn-action-primary:hover {
      opacity: 0.92;
      transform: translateY(-0.5px);
    }
    .btn-action-primary:active {
      transform: translateY(0);
    }
    .btn-action-primary:disabled {
      opacity: 0.5;
      cursor: not-allowed;
      transform: none;
    }
    
    .telemetry-table {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .tel-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      font-size: 12.5px;
      padding: 6px 0;
      border-bottom: 1px solid var(--border-subtle);
    }
    .tel-row:last-child {
      border-bottom: none;
    }
    .tel-key {
      color: var(--text-muted);
    }
    .tel-val {
      min-width: 0;
      font-size: 12.5px;
      font-weight: 500;
      text-align: right;
      overflow-wrap: anywhere;
    }
    
    .quota-container {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .quota-rail {
      flex: 1;
      height: 5px;
      background: var(--bg-subtle);
      border-radius: 9999px;
      overflow: hidden;
      min-width: 60px;
      border: 1px solid var(--border-subtle);
    }
    .quota-meter {
      height: 100%;
      background: var(--status-delivered);
      border-radius: 9999px;
      transition: width 0.3s ease;
    }
    .quota-meter.warn {
      background: #f59e0b;
    }
    .quota-meter.danger {
      background: var(--status-failed);
    }
    
    .toolbar-bar {
      padding: 12px 20px;
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
      background: var(--bg-surface);
    }
    .logs-toolbar-group {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .search-box-wrapper {
      position: relative;
      display: inline-flex;
      align-items: center;
      width: 320px;
    }
    .search-box-icon {
      position: absolute;
      left: 12px;
      width: 14px;
      height: 14px;
      color: var(--text-muted);
      pointer-events: none;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .toolbar-search-input {
      width: 100%;
      height: 36px;
      padding: 0 12px 0 34px;
      font-size: 13px;
      font-family: var(--font-sans);
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      background: var(--bg-subtle);
      color: var(--text-primary);
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease;
    }
    .toolbar-search-input::placeholder {
      color: var(--text-muted);
      opacity: 0.8;
    }
    .toolbar-search-input:focus {
      border-color: var(--border-focus);
      background: var(--bg-surface);
      box-shadow: 0 0 0 1px var(--border-focus);
    }
    .custom-select-wrapper {
      position: relative;
      display: inline-flex;
      align-items: center;
    }
    .toolbar-custom-select {
      appearance: none;
      -webkit-appearance: none;
      -moz-appearance: none;
      height: 36px;
      padding: 0 32px 0 12px;
      font-size: 13px;
      font-weight: 500;
      font-family: var(--font-sans);
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      background: var(--bg-subtle);
      color: var(--text-primary);
      cursor: pointer;
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease, background-color 0.15s ease;
    }
    .toolbar-custom-select:hover {
      border-color: var(--border-hover);
    }
    .toolbar-custom-select:focus {
      border-color: var(--border-focus);
      background: var(--bg-surface);
      box-shadow: 0 0 0 1px var(--border-focus);
    }
    .select-chevron-icon {
      position: absolute;
      right: 10px;
      width: 14px;
      height: 14px;
      color: var(--text-muted);
      pointer-events: none;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .logs-toolbar-group .c-select-wrapper,
    .logs-toolbar .c-select-wrapper {
      width: auto;
      min-width: 145px;
    }
    .logs-toolbar-group .c-select-trigger,
    .logs-toolbar .c-select-trigger {
      height: 36px;
      font-size: 13px;
    }
    .code-panel-actions {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .pagination-bar {
      padding: 12px 20px;
      border-top: 1px solid var(--border-subtle);
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12.5px;
      color: var(--text-muted);
    }
    
    .code-panel {
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      background: var(--bg-surface);
      margin: 10px 0 22px;
      overflow: hidden;
    }
    .code-panel-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px 12px;
      padding: 8px 14px;
      background: var(--bg-subtle);
      border-bottom: 1px solid var(--border-subtle);
      font-size: 12px;
      font-family: var(--font-mono);
      color: var(--text-muted);
    }
    pre {
      padding: 14px 16px;
      font-family: var(--font-mono);
      font-size: 12.5px;
      line-height: 1.6;
      color: var(--text-primary);
      overflow-x: auto;
    }
    .ckw { color: #8b5cf6; }
    .cstr { color: var(--status-delivered); }
    .cfn { color: #3b82f6; }
    .ccm { color: var(--text-muted); }
    .cnum { color: #f59e0b; }
    .cprop { color: #3b82f6; }
    
    .docs-subnav {
      display: flex;
      gap: 8px;
      border-bottom: 1px solid var(--border-subtle);
      margin-bottom: 24px;
      padding-bottom: 12px;
      flex-wrap: wrap;
    }
    .docs-subtab {
      background: transparent;
      border: 1px solid transparent;
      color: var(--text-muted);
      padding: 8px 16px;
      border-radius: 6px;
      font-size: 13.5px;
      font-weight: 500;
      cursor: pointer;
      transition: all 0.15s ease;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .docs-subtab:hover {
      color: var(--text-primary);
      background: var(--bg-subtle);
    }
    .docs-subtab.active {
      color: var(--text-primary);
      background: var(--bg-subtle);
      border-color: var(--border-subtle);
      font-weight: 600;
    }
    .creds-card {
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      background: var(--bg-surface);
      padding: 22px 24px;
      margin-bottom: 28px;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02);
    }
    .creds-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 16px;
      flex-wrap: wrap;
      gap: 12px;
    }
    .creds-title {
      font-size: 15px;
      font-weight: 600;
      color: var(--text-primary);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .creds-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(280px, 100%), 1fr));
      gap: 16px;
      margin-bottom: 18px;
    }
    .creds-item {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .creds-label {
      font-size: 12px;
      font-weight: 500;
      color: var(--text-muted);
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .creds-input-row {
      display: flex;
      position: relative;
    }
    .creds-input {
      width: 100%;
      height: 38px;
      background: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      min-width: 0;
      padding: 0 64px 0 12px;
      font-family: var(--font-mono);
      font-size: 13px;
      color: var(--text-primary);
      outline: none;
    }
    
    .creds-input-row:has(.creds-btn + .creds-btn) .creds-input { padding-right: 122px; }
    .creds-input:focus {
      border-color: var(--border-focus);
    }
    .creds-actions {
      position: absolute;
      right: 4px;
      top: 4px;
      display: flex;
      gap: 4px;
    }
    .creds-btn {
      height: 30px;
      padding: 0 8px;
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 4px;
      color: var(--text-primary);
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .creds-btn:hover {
      background: var(--bg-subtle);
      border-color: var(--border-focus);
    }
    .creds-env-wrap {
      background: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      padding: 12px 16px;
      margin-bottom: 16px;
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
    }
    .creds-env-code {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--text-primary);
      line-height: 1.5;
      white-space: pre;
      overflow-x: auto;
    }
    .creds-toggle-row {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 13px;
      color: var(--text-primary);
      user-select: none;
      cursor: pointer;
    }
    .creds-unauth-box {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 18px 20px;
      background: var(--bg-subtle);
      border: 1px dashed var(--border-subtle);
      border-radius: 8px;
      flex-wrap: wrap;
    }
    
    .lang-tabs {
      display: flex;
      gap: 6px;
      margin-bottom: 14px;
      flex-wrap: wrap;
      padding-bottom: 4px;
    }
    .lang-tab {
      height: 32px;
      padding: 0 14px;
      border-radius: 6px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-surface);
      color: var(--text-muted);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      transition: all 0.15s ease;
    }
    .lang-tab:hover {
      color: var(--text-primary);
      border-color: var(--text-muted);
    }
    .lang-tab.active {
      background: var(--btn-primary-bg);
      color: var(--btn-primary-fg);
      border-color: var(--btn-primary-bg);
      font-weight: 600;
    }
    
    .tpl-grid {
      display: flex;
      flex-direction: column;
      gap: 24px;
      margin-top: 16px;
    }
    .tpl-card {
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      background: var(--bg-surface);
      overflow: hidden;
    }
    .tpl-card-header {
      padding: 14px 20px;
      border-bottom: 1px solid var(--border-subtle);
      background: var(--bg-subtle);
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
    }
    .tpl-info {
      flex: 1;
      min-width: 240px;
    }
    .tpl-info h4 {
      margin: 0 0 4px;
      font-size: 14.5px;
      font-weight: 600;
      color: var(--text-primary);
    }
    .tpl-info p {
      margin: 0;
      font-size: 12.5px;
      color: var(--text-muted);
    }
    .tpl-header-controls {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .tpl-view-switcher {
      display: inline-flex;
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      padding: 2px;
      gap: 2px;
    }
    .tpl-view-btn {
      background: transparent;
      border: none;
      font-family: var(--font-sans);
      font-size: 12px;
      font-weight: 500;
      color: var(--text-muted);
      padding: 4px 10px;
      border-radius: 4px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      transition: all 0.15s ease;
    }
    .tpl-view-btn:hover {
      color: var(--text-primary);
    }
    .tpl-view-btn.active {
      background: var(--bg-subtle);
      color: var(--text-primary);
      font-weight: 600;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
    }
    .tpl-actions .btn-load-tpl { width: auto; white-space: nowrap; }
    .tpl-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }
    .tpl-body {
      min-height: 520px;
      position: relative;
    }
    .tpl-body.tpl-mode-preview {
      display: block;
    }
    .tpl-body.tpl-mode-preview .tpl-preview-pane {
      display: flex;
      width: 100%;
      border-right: none;
    }
    .tpl-body.tpl-mode-preview .tpl-code-pane {
      display: none;
    }
    .tpl-body.tpl-mode-code {
      display: block;
    }
    .tpl-body.tpl-mode-code .tpl-preview-pane {
      display: none;
    }
    .tpl-body.tpl-mode-code .tpl-code-pane {
      display: flex;
      width: 100%;
    }
    .tpl-body.tpl-mode-split {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .tpl-body.tpl-mode-split .tpl-preview-pane {
      display: flex;
      border-right: 1px solid var(--border-subtle);
    }
    .tpl-body.tpl-mode-split .tpl-code-pane {
      display: flex;
    }
    @media (max-width: 960px) {
      .tpl-body.tpl-mode-split {
        grid-template-columns: 1fr;
      }
      .tpl-body.tpl-mode-split .tpl-preview-pane {
        border-right: none;
        border-bottom: 1px solid var(--border-subtle);
      }
    }
    .tpl-preview-pane {
      padding: 24px;
      background: var(--bg-subtle);
      min-width: 0;
      display: flex;
      align-items: flex-start;
      justify-content: center;
      min-height: 520px;
      overflow: hidden;
    }
    .tpl-preview-frame {
      width: 100%;
      max-width: 580px;
      height: 520px;
      min-height: 480px;
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      background: #FFFFFF;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.05);
      display: block;
      transition: height 0.2s ease;
      resize: vertical;
    }
    .tpl-code-pane {
      position: relative;
      background: var(--bg-surface);
      display: flex;
      flex-direction: column;
      min-width: 0;
      overflow: hidden;
      width: 100%;
    }
    .tpl-code-pane pre {
      flex: 1;
      margin: 0;
      padding: 18px 20px;
      max-height: 540px;
      overflow: auto;
      font-family: var(--font-mono);
      font-size: 12.5px;
      line-height: 1.55;
      color: var(--text-primary);
      background: transparent;
      border: none;
    }
    
    .method-badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 4px;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.05em;
    }
    .method-post {
      background: rgba(5, 150, 105, 0.12);
      color: var(--status-delivered);
      border: 1px solid rgba(5, 150, 105, 0.25);
    }
    .method-get {
      background: rgba(59, 130, 246, 0.12);
      color: #3b82f6;
      border: 1px solid rgba(59, 130, 246, 0.25);
    }
    .param-pill-req {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 10.5px;
      font-weight: 600;
      background: rgba(220, 38, 38, 0.1);
      color: var(--status-failed);
    }
    .param-pill-opt {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 10.5px;
      font-weight: 500;
      background: var(--bg-subtle);
      color: var(--text-muted);
    }
    
    .docs-h {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
      margin: 28px 0 8px;
    }
    .docs-sub {
      font-size: 13px;
      line-height: 1.55;
      color: var(--text-muted);
      margin: 0 0 10px;
    }
    .docs-sub code, .docs-var-note code, .docs-var-extra code, .docs-ol code, .docs-table code, .docs-step-d code {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--text-primary);
      background: var(--bg-subtle);
      padding: 1px 5px;
      border-radius: 4px;
    }
    .docs-steps {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 10px;
    }
    .docs-step {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      padding: 14px 16px;
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      background: var(--bg-surface);
      min-width: 0;
    }
    .docs-step > div { min-width: 0; }
    .docs-step-n {
      flex-shrink: 0;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      background: var(--btn-primary-bg);
      color: var(--btn-primary-fg);
      font-size: 12px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .docs-step-t {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
      margin-bottom: 4px;
    }
    .docs-step-d {
      font-size: 12.5px;
      color: var(--text-muted);
      line-height: 1.6;
    }
    .docs-step-d code {
      display: inline-block;
      white-space: nowrap;
      margin: 0 2px 3px 0;
    }
    .docs-step-code {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--text-primary);
      overflow-wrap: anywhere;
    }
    .docs-details {
      margin: 4px 0 8px;
    }
    .docs-details > summary {
      cursor: pointer;
      font-size: 12.5px;
      font-weight: 500;
      color: var(--text-muted);
      padding: 4px 0;
      user-select: none;
    }
    .docs-details > summary:hover { color: var(--text-primary); }
    .docs-details[open] > summary { margin-bottom: 6px; }
    .docs-ol {
      margin: 4px 0 12px 18px;
      padding: 0;
      font-size: 13px;
      line-height: 1.8;
      color: var(--text-muted);
    }
    .docs-ol b { color: var(--text-primary); font-weight: 600; }
    .docs-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin: 12px 0 10px;
    }
    .docs-chip {
      height: 30px;
      padding: 0 12px;
      border-radius: 15px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-surface);
      color: var(--text-muted);
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
    }
    .docs-chip:hover { color: var(--text-primary); border-color: var(--text-muted); }
    .docs-chip.active {
      background: var(--bg-subtle);
      color: var(--text-primary);
      border-color: var(--text-muted);
      font-weight: 600;
    }
    .docs-var-note {
      font-size: 13px;
      line-height: 1.55;
      color: var(--text-muted);
      margin: 0 0 6px;
    }
    .docs-var-extra {
      font-size: 12.5px;
      color: var(--text-muted);
      line-height: 2;
    }
    .docs-chip-id { cursor: pointer; }
    .docs-endpoint {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      margin: 18px 0 8px;
    }
    .docs-endpoint-path {
      font-family: var(--font-mono);
      font-size: 14px;
      font-weight: 600;
      color: var(--text-primary);
    }
    .docs-endpoint-desc {
      font-size: 13px;
      color: var(--text-muted);
    }
    .docs-table {
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      margin-bottom: 10px;
      overflow-x: auto;
    }
    .docs-table td { font-size: 12.5px; vertical-align: top; }
    .docs-card { padding: 28px; }
    .docs-ref-section + .docs-ref-section {
      border-top: 1px solid var(--border-subtle);
      margin-top: 28px;
      padding-top: 20px;
    }
    .method-delete {
      background: rgba(220, 38, 38, 0.1);
      color: var(--status-failed);
      border: 1px solid rgba(220, 38, 38, 0.25);
    }
    
    .modal-overlay {
      position: fixed;
      inset: 0;
      background: rgba(15, 23, 42, 0.45);
      backdrop-filter: blur(4px);
      display: none;
      justify-content: center;
      align-items: center;
      z-index: 1000;
      padding: 20px;
    }
    .modal-overlay.show {
      display: flex;
    }
    .modal-card {
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 10px;
      width: 100%;
      max-width: 520px;
      max-height: 90vh;
      overflow-y: auto;
      box-shadow: 0 20px 40px rgba(0, 0, 0, 0.15);
    }
    .modal-header {
      padding: 18px 22px;
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .modal-title {
      font-size: 16px;
      font-weight: 600;
      color: var(--text-primary);
    }
    .modal-body {
      padding: 22px;
    }
    .modal-actions {
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      margin-top: 20px;
      padding-top: 16px;
      border-top: 1px solid var(--border-subtle);
    }
    .form-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }
    .auth-mode-switch {
      display: flex;
      background: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      padding: 3px;
      margin-bottom: 20px;
      gap: 2px;
    }
    .auth-mode-btn {
      flex: 1;
      height: 32px;
      background: transparent;
      border: none;
      font-family: var(--font-sans);
      font-size: 13px;
      font-weight: 500;
      color: var(--text-muted);
      border-radius: 6px;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .auth-mode-btn.active {
      background: var(--bg-surface);
      color: var(--text-primary);
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
    }
    .prio-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 10.5px;
      font-weight: 600;
      font-family: var(--font-mono);
      letter-spacing: 0.02em;
      padding: 1px 6px;
      border-radius: 4px;
      border: 1px solid var(--border-subtle);
      color: var(--text-muted);
      background: transparent;
      vertical-align: middle;
      white-space: nowrap;
      line-height: 1.5;
    }
    .prio-high {
      color: var(--status-failed);
      background: rgba(220, 38, 38, 0.08);
      border-color: rgba(220, 38, 38, 0.25);
    }
    .prio-bulk {
      color: var(--status-staged);
      background: rgba(79, 70, 229, 0.08);
      border-color: rgba(79, 70, 229, 0.22);
    }
    .prio-normal { font-weight: 500; }
    .meta-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin-top: 4px;
    }
    .meta-chip {
      display: inline-block;
      max-width: min(220px, 100%);
      font-family: var(--font-mono);
      font-size: 11px;
      line-height: 1.5;
      padding: 0 6px;
      border-radius: 4px;
      background: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      color: var(--text-primary);
      text-align: left;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .meta-chip .mk { color: var(--text-muted); }
    button.meta-chip { cursor: pointer; }
    button.meta-chip:hover { border-color: var(--border-hover); }
    .detail-row .meta-chip { background: var(--bg-surface); max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
    .meta-chip-more {
      font-size: 11px;
      color: var(--text-muted);
      align-self: center;
    }
    .filter-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 26px;
      padding: 0 4px 0 8px;
      border-radius: 13px;
      font-family: var(--font-mono);
      font-size: 11.5px;
      background: var(--bg-subtle);
      border: 1px solid var(--border-hover);
      color: var(--text-primary);
      max-width: 260px;
    }
    .filter-chip span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .filter-chip button {
      border: none;
      background: transparent;
      color: var(--text-muted);
      cursor: pointer;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      font-size: 11px;
      line-height: 1;
      flex-shrink: 0;
    }
    .filter-chip button:hover { background: var(--border-subtle); color: var(--text-primary); }
    .meta-filter-input {
      width: 190px;
      padding-left: 12px !important;
      font-family: var(--font-mono) !important;
      font-size: 12.5px !important;
    }
    .logs-filter-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 0 20px 12px;
      background: var(--bg-surface);
      border-bottom: 1px solid var(--border-subtle);
      margin-top: -1px;
    }
    .logs-filter-chips:empty { display: none; }
    .drawer-section-title {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--text-muted);
      margin-bottom: 6px;
    }
    .kv-list {
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      overflow: hidden;
    }
    .kv-row {
      display: grid;
      grid-template-columns: minmax(120px, 200px) 1fr;
      gap: 12px;
      padding: 7px 12px;
      font-family: var(--font-mono);
      font-size: 12px;
      border-bottom: 1px solid var(--border-subtle);
    }
    .kv-row:last-child { border-bottom: none; }
    .kv-row .k { color: var(--text-muted); overflow-wrap: anywhere; }
    .kv-row .v { color: var(--text-primary); overflow-wrap: anywhere; }
    @media (max-width: 640px) {
      .kv-row { grid-template-columns: 1fr; gap: 2px; }
      .event-item { grid-template-columns: 14px 1fr; gap: 4px 10px; }
      .event-time { grid-column: 2; }
    }
    
    .event-timeline {
      list-style: none;
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      padding: 4px 0;
    }
    .event-item {
      display: grid;
      grid-template-columns: 14px 1fr auto;
      gap: 10px;
      align-items: baseline;
      padding: 7px 12px;
      font-size: 12.5px;
    }
    .event-item + .event-item { border-top: 1px solid var(--border-subtle); }
    .event-dot { font-size: 9px; line-height: 1; }
    .ev-delivered { color: var(--status-delivered); }
    .ev-bounced { color: var(--status-failed); }
    .ev-complained { color: var(--status-warn); }
    .ev-other { color: var(--text-muted); }
    .event-main { min-width: 0; }
    .event-type { font-weight: 600; }
    .event-sub {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--text-muted);
      overflow-wrap: anywhere;
    }
    .event-time {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--text-muted);
      white-space: nowrap;
    }
    
    .prio-split {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-top: 2px;
    }
    .prio-split-bar {
      display: flex;
      height: 4px;
      border-radius: 9999px;
      overflow: hidden;
      background: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
    }
    .prio-split-bar span { height: 100%; }
    .prio-split-bar .s-high { background: var(--status-failed); }
    .prio-split-bar .s-normal { background: var(--text-muted); opacity: 0.55; }
    .prio-split-bar .s-bulk { background: var(--status-staged); }
    .prio-split-legend {
      display: flex;
      gap: 10px;
      font-size: 11.5px;
      color: var(--text-muted);
      font-family: var(--font-mono);
      flex-wrap: wrap;
    }
    .prio-split-legend b { color: var(--text-primary); font-weight: 600; }
    .prio-split-legend i {
      display: inline-block;
      width: 6px;
      height: 6px;
      border-radius: 50%;
      margin-right: 4px;
      vertical-align: 1px;
    }
    
    .card-sub {
      font-size: 12.5px;
      color: var(--text-muted);
      margin-top: 2px;
    }
    .card-header-actions {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }
    .btn-primary-sm {
      background: var(--btn-primary-bg) !important;
      color: var(--btn-primary-fg) !important;
      border-color: transparent !important;
    }
    .btn-primary-sm:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn-xs {
      height: 28px !important;
      font-size: 12px !important;
      padding: 0 10px !important;
    }
    .row-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .int-table td { cursor: default; }
    .int-table tbody tr { cursor: default; }
    .int-table .cell-sub {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--text-muted);
    }
    .int-table .cell-time {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--text-muted);
      white-space: nowrap;
    }
    .url-cell {
      font-family: var(--font-mono);
      font-size: 12.5px;
      font-weight: 500;
      overflow-wrap: anywhere;
      max-width: 340px;
    }
    
    .stack-table .may-wrap { overflow-wrap: anywhere; min-width: 130px; }
    
    .sender-list .meta-chip { max-width: 238px; }
    @media (min-width: 861px) and (max-width: 1160px) {
      .stack-table:not(.mail-table) th, .stack-table:not(.mail-table) td { padding-left: 10px; padding-right: 10px; }
      .stack-table:not(.mail-table) th { white-space: normal; }
      .sender-list .meta-chip { max-width: 168px; }
    }
    @media (min-width: 861px) and (max-width: 960px) {
      .stack-table .may-wrap { min-width: 110px; }
      .stack-table:not(.mail-table) .status-tag { white-space: normal; }
      .sender-list .meta-chip { max-width: 128px; }
    }
    
    @media (min-width: 1240px) {
      .prov-table .c-actions { width: 306px; }
    }
    .root-row td { background: var(--bg-subtle); }
    .root-row:hover td { background: var(--bg-subtle); }
    .muted-note { font-size: 12px; color: var(--text-muted); }
    .notice-box {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      margin: 16px 20px;
      padding: 14px 16px;
      background: var(--bg-subtle);
      border: 1px dashed var(--border-hover);
      border-radius: 8px;
      font-size: 13px;
      color: var(--text-muted);
      line-height: 1.5;
    }
    .notice-box b { color: var(--text-primary); }
    .reveal-warning {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      padding: 10px 12px;
      border-radius: 6px;
      background: rgba(217, 119, 6, 0.08);
      border: 1px solid rgba(217, 119, 6, 0.3);
      color: var(--text-primary);
      font-size: 12.5px;
      line-height: 1.5;
      margin-bottom: 16px;
    }
    .reveal-warning .rw-icon { color: var(--status-warn); font-weight: 700; }
    .reveal-field { margin-bottom: 12px; }
    .reveal-field .creds-label { display: block; margin-bottom: 6px; }
    .reveal-value {
      display: flex;
      align-items: center;
      gap: 8px;
      background: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      padding: 8px 8px 8px 12px;
    }
    .reveal-value code {
      flex: 1;
      min-width: 0;
      font-family: var(--font-mono);
      font-size: 12.5px;
      color: var(--text-primary);
      word-break: break-all;
      user-select: all;
    }
    .addr-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      min-height: 38px;
      padding: 6px 8px;
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      background: var(--bg-subtle);
      align-items: center;
      cursor: text;
    }
    .addr-chips:focus-within {
      border-color: var(--border-focus);
      box-shadow: 0 0 0 1px var(--border-focus);
    }
    .addr-chips input {
      flex: 1;
      min-width: 160px;
      border: none !important;
      background: transparent !important;
      height: 26px !important;
      padding: 0 4px !important;
      box-shadow: none !important;
      font-family: var(--font-mono) !important;
      font-size: 13px !important;
      outline: none;
    }
    .addr-chips .filter-chip { background: var(--bg-surface); }
    
    #kf-addr-chips .filter-chip { height: auto; min-height: 26px; max-width: 100%; padding-top: 3px; padding-bottom: 3px; }
    #kf-addr-chips .filter-chip span { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
    .addr-suggest {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 8px;
      align-items: center;
    }
    .addr-suggest-btn {
      height: 24px;
      padding: 0 8px;
      border-radius: 12px;
      border: 1px dashed var(--border-hover);
      background: transparent;
      color: var(--text-muted);
      font-family: var(--font-mono);
      font-size: 11.5px;
      cursor: pointer;
    }
    .addr-suggest-btn:hover { color: var(--text-primary); border-style: solid; }
    .radio-row {
      display: flex;
      gap: 8px;
      margin-bottom: 10px;
      flex-wrap: wrap;
    }
    .radio-opt {
      flex: 1;
      min-width: 160px;
      display: flex;
      gap: 8px;
      align-items: flex-start;
      padding: 10px 12px;
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      cursor: pointer;
      font-size: 13px;
    }
    .radio-opt:has(input:checked) {
      border-color: var(--border-focus);
      background: var(--bg-subtle);
    }
    .radio-opt input { margin-top: 3px; accent-color: var(--border-focus); }
    .radio-opt small {
      display: block;
      color: var(--text-muted);
      font-size: 11.5px;
      margin-top: 1px;
    }
    .form-control .radio-opt input { height: auto; padding: 0; }
    .check-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
      gap: 6px;
    }
    .check-opt {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 7px 10px;
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      font-family: var(--font-mono);
      font-size: 12.5px;
      cursor: pointer;
      color: var(--text-primary);
    }
    .check-opt:has(input:checked) { border-color: var(--border-hover); background: var(--bg-subtle); }
    .form-control .check-opt input { height: auto; padding: 0; accent-color: var(--border-focus); }
    .field-hint {
      font-size: 12px;
      color: var(--text-muted);
      margin-top: 6px;
      line-height: 1.45;
    }
    .result-banner {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      padding: 10px 12px;
      border-radius: 6px;
      font-size: 13px;
      margin-bottom: 14px;
      line-height: 1.45;
      overflow-wrap: anywhere;
    }
    .result-banner.ok {
      background: rgba(5, 150, 105, 0.08);
      border: 1px solid rgba(5, 150, 105, 0.3);
    }
    .result-banner.bad {
      background: rgba(220, 38, 38, 0.08);
      border: 1px solid rgba(220, 38, 38, 0.28);
    }
    .result-banner .rb-mark { font-weight: 700; }
    .result-banner.ok .rb-mark { color: var(--status-delivered); }
    .result-banner.bad .rb-mark { color: var(--status-failed); }
    .webhook-sig {
      border-top: 1px solid var(--border-subtle);
      padding: 4px 20px 6px;
    }
    .webhook-sig .code-panel { margin: 8px 0 14px; }
    .prov-section {
      margin: 6px 0 16px;
      padding: 14px 14px 2px;
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
    }
    .prov-section-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
      margin-bottom: 2px;
    }
    .prov-section-sub {
      font-size: 12px;
      color: var(--text-muted);
      line-height: 1.45;
      margin-bottom: 12px;
    }
    .set-pill {
      font-size: 10.5px;
      font-weight: 600;
      color: var(--status-delivered);
      margin-left: 6px;
    }
    .method-patch {
      background: rgba(217, 119, 6, 0.1);
      color: var(--status-warn);
      border: 1px solid rgba(217, 119, 6, 0.25);
    }
    .modal-card.wide { max-width: 760px; }
    .inbound-note {
      padding: 12px 20px;
      border-bottom: 1px solid var(--border-subtle);
      font-size: 12.5px;
      line-height: 1.5;
      color: var(--text-muted);
    }
    .form-control .check-opt.check-text { font-family: var(--font-sans); font-size: 13px; margin-bottom: 0; }
    
    @media (max-width: 860px) {
      .nav-inner {
        height: auto;
        flex-wrap: wrap;
        padding: 10px 16px;
        gap: 10px;
      }
      .nav-tabs {
        order: 3;
        width: 100%;
        flex-wrap: wrap;
        justify-content: center;
        border-radius: 12px;
        padding: 4px;
        gap: 4px;
      }
      .nav-tab {
        white-space: nowrap;
        flex: 1 1 auto;
        text-align: center;
        font-size: 12.5px;
        padding: 6px 10px;
      }
      .runtime-badge { display: none; }
      .dashboard-shell { padding: 20px 12px 60px; }
      .search-box-wrapper { width: 100%; }
      .meta-filter-input { width: 100%; }
      .card-header { flex-wrap: wrap; gap: 10px; }
      .notice-box { margin: 12px; }
      .webhook-sig { padding: 4px 14px 6px; }
      /* Each row becomes a block, so the table needs no sideways scrolling. That takes the table meaning away
         from screen readers, so these tables carry their roles in the markup and keep their header names. */
      .stack-table, .stack-table tbody, .stack-table tr, .stack-table td { display: block; }
      .stack-table { position: relative; }
      .stack-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
      .stack-table tr { padding: 10px 20px; border-bottom: 1px solid var(--border-subtle); }
      .stack-table tr:last-child { border-bottom: none; }
      .stack-table td { height: auto; padding: 5px 0; border-bottom: none; }
      .stack-table td[data-label] { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 10px; align-items: baseline; }
      .stack-table td[data-label]::before { content: attr(data-label); content: attr(data-label) / ""; font-size: 12px; font-family: var(--font-sans); font-weight: 400; color: var(--text-muted); }
      .stack-table td[data-label] > div { min-width: 0; overflow-wrap: anywhere; }
      .docs-table .stack-table tr { padding: 8px 14px; }
      .stack-table tr:not(.detail-row) { position: relative; }
      .stack-table td.row-no { position: absolute; top: 10px; right: 20px; display: flex; gap: 0; }
      .stack-table td.row-no + td { padding-right: 32px; }
      .stack-table .root-row { background: var(--bg-subtle); }
      .mail-table .c-caret { position: absolute; top: 4px; right: 10px; padding: 0; } /* room for the corners of the button while it turns */
      .mail-table .caret-btn { width: 44px; height: 44px; }
      .mail-table .c-to, .mail-table .c-subject { padding-right: 38px; }
      /* A 60-character address in full, but many recipients in a few lines; the opened mail has them all. */
      .mail-table .c-to .clamp-2 { -webkit-line-clamp: 3; }
      .stack-table .status-tag { white-space: normal; }
      .sender-list .meta-chip { max-width: 100%; }
      .mail-table .detail-row { padding: 0; }
      .stack-table .url-cell { max-width: none; }
    }
    @media (max-width: 520px) { .mail-table .c-to .clamp-2 { -webkit-line-clamp: 5; } }
    @media (max-width: 360px) { .mail-table .c-to .clamp-2 { -webkit-line-clamp: 7; } }
    @media (max-width: 768px) {
      .drawer-body {
        padding: 14px 12px;
      }
      .drawer-meta-grid {
        grid-template-columns: 1fr;
      }
      .drawer-tabs {
        flex-wrap: wrap;
        gap: 6px;
      }
      .drawer-tabs > div {
        margin-left: 0 !important;
        width: 100%;
      }
      .drawer-frame {
        height: 360px;
      }
    }
    @media (max-width: 560px) {
      .nav-inner { padding: 10px 12px; }
      .nav-tab { font-size: 12px; padding: 6px 8px; }
      .form-grid { grid-template-columns: 1fr; gap: 0; }
      .modal-overlay { padding: 10px; }
      #toast { right: 12px; }
      .modal-body { padding: 16px; }
      .docs-card { padding: 16px; }
      .creds-card { padding: 16px; }
      .tpl-preview-pane { padding: 12px; }
      .header-actions .btn-subtle span { display: none; }
    }
}
/* OLD-END */
  </style>
</head>
<body>

<!-- SIGN IN -->
<div id="auth-overlay" class="gate">
  <div>${LOGO}</div>
  <form onsubmit="doAuth();return false" novalidate>
    <h1>Sign in</h1>
    <label class="f"><span>Username</span><input type="text" id="login-username" autocomplete="username" autocapitalize="none" spellcheck="false" /></label>
    <label class="f"><span>Password</span><input type="password" id="login-password" autocomplete="current-password" /></label>
    <button type="submit" class="btn main" id="btn-signin">Sign in</button>
    <p id="auth-err" role="alert" style="display:none"></p>
  </form>
</div>

<!-- SHELL: sidebar on a laptop, bottom bar on a phone -->
<div class="app">
<header class="side">
  <a href="#dashboard" onclick="return navTo(event,'v-dash')" aria-label="Unsent, home">${LOGO}</a>
  <nav class="nav" aria-label="Main">
    ${NAV.map(([view, slug, tab, name]) => `<a href="#${slug}" id="tab-${tab}" class="nav-tab" onclick="return navTo(event,'${view}')">${icon(tab)}<span>${name}</span></a>`).join('\n    ')}
  </nav>
  ${accountMenu('side-account', `${icon('user')}<span class="cut" data-user>Account</span>`, '')}
</header>
<div>
<div class="top"><a href="#dashboard" onclick="return navTo(event,'v-dash')" aria-label="Unsent, home">${LOGO}</a>${accountMenu('top-account', icon('user'), 'icon')}</div>
<main id="main">
    <!-- ── VIEW: HOME ───────────────────────────────────────────── -->
    <div id="v-dash" class="view active">
      <div class="state" id="dash-state">
        <div>
          <h1 id="dash-title">Checking your mail</h1>
          <div id="dash-say"><p class="say">One moment</p></div>
          <div class="tally" id="dash-metrics" hidden>
            <a href="#logs?status=queued"><b id="count-staged">—</b><span>queued</span></a>
            <a href="#logs?status=sending"><b id="count-transit">—</b><span>sending</span></a>
            <a href="#logs?status=sent"><b id="count-sent">—</b><span>sent in all</span></a>
            <a href="#logs?status=failed"><b id="count-failed">—</b><span>failed in all</span></a>
          </div>
          <div class="row-btns" id="dash-do" hidden></div>
        </div>
        <button type="button" class="btn main" id="dash-send" onclick="openModal('test-modal')" hidden>Send a test email</button>
      </div>
      <ol class="start" id="dash-start" hidden>
        <li><span class="n">1</span><div><h3>Add a provider</h3><p class="soft">The account that delivers your mail, such as Resend or any SMTP server</p></div><button type="button" class="btn main" onclick="openAddProv()">Add a provider</button></li>
        <li><span class="n">2</span><div><h3>Send a test email</h3><p class="soft">To yourself, to see that it arrives</p></div><button type="button" class="btn" onclick="openModal('test-modal')">Send a test</button></li>
        <li><span class="n">3</span><div><h3>Connect your app</h3><p class="soft">Make a key for it and copy the example</p></div><button type="button" class="btn" onclick="navTo(event,'v-docs')">See how</button></li>
      </ol>
      <section id="dash-route-box" hidden>
        <div class="sec"><h2>Today's route</h2><a class="link" href="#providers" onclick="return navTo(event,'v-prov')">Providers</a></div>
        <div id="dash-route"></div>
      </section>
      <section id="dash-latest">
        <div class="sec"><h2>Latest emails</h2><div class="row-btns"><button type="button" class="icon" onclick="fetchDash(this)" aria-label="Refresh" title="Refresh">${icon('again')}</button><a class="link" href="#logs" onclick="return navTo(event,'v-logs')">All emails</a></div></div>
        <div id="dash-emails">${GHOST}</div>
      </section>
    </div>

    <!-- ── VIEW: PROVIDERS ──────────────────────────────────────── -->
    <div id="v-prov" class="old view">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Configured Provider Circuits</h2>
          <div style="display:flex;gap:8px;">
            <button class="btn-subtle" onclick="fetchProviders(this)">Refresh</button>
            <button class="btn-subtle" style="background:var(--btn-primary-bg);color:var(--btn-primary-fg);border-color:transparent;" onclick="openAddProv()">+ Add Provider</button>
          </div>
        </div>
        <div class="table-container">
          <table class="stack-table prov-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" style="width:36px">#</th>
                <th role="columnheader">Provider ID &amp; Name</th>
                <th role="columnheader">Type</th>
                <th role="columnheader">Routing Policy</th>
                <th role="columnheader">From Address</th>
                <th role="columnheader">Daily Quota</th>
                <th role="columnheader">Status</th>
                <th role="columnheader">Actions</th>
              </tr>
            </thead>
            <tbody role="rowgroup" id="prov-body">
              <tr role="row"><td role="cell" colspan="8"><div class="empty-state load-note">Loading…</div></td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- ── VIEW: LOGS ───────────────────────────────────────────── -->
    <div id="v-logs" class="old view">
      <div class="card">
        <div class="card-header">
          <h2 class="card-title">Delivery Logs</h2>
          <div style="display:flex;gap:8px;">
            <button class="btn-subtle" onclick="exportCsv(currentLogsCache)">Export CSV</button>
            <button class="btn-subtle" onclick="exportJsonl(currentLogsCache)">Export JSONL</button>
          </div>
        </div>
        <div class="toolbar-bar">
          <div class="logs-toolbar-group">
            <div class="search-box-wrapper">
              <span class="search-box-icon">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
              </span>
              <input class="toolbar-search-input" type="text" id="lf-q" placeholder="Filter by recipient, subject, or ID…" onkeydown="if(event.key==='Enter') applyLogsFilter();" />
            </div>
            <div style="min-width:145px;">
              <select id="lf-status" onchange="applyLogsFilter()">
                <option value="">All Statuses</option>
                <option value="queued">Queued</option>
                <option value="sending">Sending</option>
                <option value="sent">Delivered</option>
                <option value="failed">Failed</option>
              </select>
            </div>
            <div style="min-width:140px;">
              <select id="lf-prio" onchange="applyLogsFilter()">
                <option value="">All Priorities</option>
                <option value="high">High</option>
                <option value="normal">Normal</option>
                <option value="bulk">Bulk</option>
              </select>
            </div>
            <input class="toolbar-search-input meta-filter-input" type="text" id="lf-meta" placeholder="metadata key=value" title="Filter by metadata: type key=value and press Enter (up to 5, all must match)" autocomplete="off" spellcheck="false" onkeydown="if(event.key==='Enter'){event.preventDefault();addMetaFilterFromInput();}" />
            <button class="btn-subtle" id="btn-lf-apply" onclick="applyLogsFilter(this)">Filter</button>
            <button class="btn-subtle" id="btn-lf-reset" onclick="resetLogsFilter()" style="display:none;">Clear</button>
          </div>
        </div>
        <div class="logs-filter-chips" id="lf-meta-chips"></div>
        <div class="table-container">
          <table class="mail-table logs-table stack-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" class="c-caret"></th>
                <th role="columnheader" class="c-to">Recipient</th>
                <th role="columnheader" class="c-subject">Subject</th>
                <th role="columnheader" class="c-status">Status</th>
                <th role="columnheader" class="c-circuit">Circuit</th>
                <th role="columnheader" class="c-attempts">Failed attempts</th>
                <th role="columnheader" class="c-time">Time (local)</th>
              </tr>
            </thead>
            <tbody role="rowgroup" id="logs-body">
              <tr role="row"><td role="cell" colspan="7"><div class="empty-state load-note">Loading…</div></td></tr>
            </tbody>
          </table>
        </div>
        <div class="pagination-bar">
          <span id="pag-info">Loading…</span>
          <div style="display:flex;gap:8px;">
            <button class="btn-subtle" id="btn-prev" onclick="prevLogs()" disabled>Previous</button>
            <button class="btn-subtle" id="btn-next" onclick="nextLogs()" disabled>Next</button>
          </div>
        </div>
      </div>
    </div>

    <!-- ── VIEW: KEYS & WEBHOOKS ────────────────────────────────── -->
    <div id="v-int" class="old view">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">API Keys</h2>
            <p class="card-sub">One key per app or instance. A key can be limited to some sender addresses and only sees the emails it sent.</p>
          </div>
          <div class="card-header-actions">
            <button class="btn-subtle" onclick="fetchApiKeys(this)">Refresh</button>
            <button class="btn-subtle btn-primary-sm" id="btn-new-key" onclick="openKeyModal()">+ New Key</button>
          </div>
        </div>
        <div class="table-container">
          <table class="int-table stack-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader">Label</th>
                <th role="columnheader">Key</th>
                <th role="columnheader">Allowed Senders</th>
                <th role="columnheader">Status</th>
                <th role="columnheader">Created</th>
                <th role="columnheader">Last Used</th>
                <th role="columnheader">Actions</th>
              </tr>
            </thead>
            <tbody role="rowgroup" id="keys-body">
              <tr role="row"><td role="cell" colspan="7"><div class="empty-state load-note">Loading…</div></td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Status Webhooks</h2>
            <p class="card-sub">Unsent POSTs signed events to these URLs when an email is sent, fails, bounces, gets a complaint or is delivered.</p>
          </div>
          <div class="card-header-actions">
            <button class="btn-subtle" onclick="fetchWebhooks(this)">Refresh</button>
            <button class="btn-subtle btn-primary-sm" id="btn-new-wh" onclick="openWebhookModal()">+ Add Endpoint</button>
          </div>
        </div>
        <div id="wh-unsupported" class="notice-box" style="display:none">
          <span style="font-size:18px;line-height:1;">⚠</span>
          <div><b>Webhooks need a newer server.</b> This Unsent deployment does not offer <code class="mono">/api/webhooks</code> yet. Deploy the latest version and run its database migrations, then refresh.</div>
        </div>
        <div class="table-container" id="wh-table-wrap">
          <table class="int-table stack-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader">Endpoint</th>
                <th role="columnheader">Events</th>
                <th role="columnheader">Scope</th>
                <th role="columnheader">Status</th>
                <th role="columnheader">Last Delivery</th>
                <th role="columnheader">Actions</th>
              </tr>
            </thead>
            <tbody role="rowgroup" id="wh-body">
              <tr role="row"><td role="cell" colspan="6"><div class="empty-state load-note">Loading…</div></td></tr>
            </tbody>
          </table>
        </div>
        <details class="docs-details webhook-sig" id="wh-sig-help">
          <summary>How to verify a delivery (Unsent-Signature)</summary>
          <p class="docs-sub">Every delivery carries <code class="mono">Unsent-Webhook-Id</code>, <code class="mono">Unsent-Webhook-Timestamp</code> (Unix seconds) and <code class="mono">Unsent-Signature: v1=&lt;hex&gt;</code>. The signature is HMAC-SHA256 over <code class="mono">id.timestamp.rawBody</code>, keyed with the whole secret (including <code class="mono">whsec_</code>). During a secret rotation the header holds two signatures separated by a space; accept the request if any of them matches. Reject timestamps more than 5 minutes off and ignore ids you have already processed.</p>
          <div class="code-panel">
            <div class="code-panel-header"><span>verify.js (Node.js)</span><div class="code-panel-actions"><button class="btn-subtle" style="height:24px;font-size:11px;padding:0 8px;" onclick="copySnippet(this)">Copy</button></div></div>
            <pre><code id="wh-verify-snippet"></code></pre>
          </div>
        </details>
      </div>

${receivedMail ? `      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Received Mail</h2>
            <p class="card-sub">Unsent sends a signed notice to a webhook when Resend receives mail for an address listed here.</p>
          </div>
          <div class="card-header-actions">
            <button class="btn-subtle" onclick="fetchInbound(this)">Refresh</button>
            <button class="btn-subtle btn-primary-sm" id="btn-new-inbound" onclick="openInboundModal()" disabled>+ Add Address</button>
          </div>
        </div>
        <div class="inbound-note">Only listed addresses raise a notice, and it never contains the sender or the text of the mail. In Resend, <code class="mono">email.received</code> must also be switched on for the webhook that points to Unsent.</div>
        <div id="inbound-missing" class="notice-box" style="display:none"></div>
        <div class="table-container">
          <table class="int-table stack-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader">Address</th>
                <th role="columnheader">Provider</th>
                <th role="columnheader">Webhook</th>
                <th role="columnheader">Status</th>
                <th role="columnheader">Actions</th>
              </tr>
            </thead>
            <tbody role="rowgroup" id="inbound-body">
              <tr role="row"><td role="cell" colspan="5"><div class="empty-state load-note">Loading…</div></td></tr>
            </tbody>
          </table>
        </div>
      </div>
` : ''}    </div>

    <!-- ── VIEW: API DOCS ───────────────────────────────────────── -->
    <div id="v-docs" class="old view">
      <p>Address <span class="mono" id="qr-base">—</span></p>
      <div class="card docs-card">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:20px;flex-wrap:wrap;gap:12px;">
          <div>
            <h2 class="card-title" style="font-size:18px;margin-bottom:6px;">API Docs</h2>
            <p style="font-size:13.5px;color:var(--text-muted);margin:0;">Send email with one POST request. Examples below use your live credentials when you are signed in.</p>
          </div>
        </div>

        <!-- ── ACTIVE CREDENTIALS & SECRETS COMMAND CENTER ──────── -->
        <div id="creds-container">
          <!-- Populated by renderCredentialsCard() -->
        </div>

        <!-- ── DOCS SUB-NAVIGATION ──────────────────────────────── -->
        <div class="docs-subnav">
          <button class="docs-subtab active" id="dtab-sdks" onclick="switchDocsSubTab('sdks')">
            Send an email
          </button>
          <button class="docs-subtab" id="dtab-reference" onclick="switchDocsSubTab('reference')">
            API reference
          </button>
          <button class="docs-subtab" id="dtab-templates" onclick="switchDocsSubTab('templates')">
            Email templates
          </button>
        </div>

        <!-- ── SECTION 1: QUICKSTART & SDKS ─────────────────────── -->
        <div id="docs-sec-sdks">
          <div id="docs-send-steps"></div>
          <div class="docs-h">Full example</div>
          <div class="lang-tabs">
            <button class="lang-tab active" id="ltab-curl" onclick="switchLangTab('curl')">cURL (Bash)</button>
            <button class="lang-tab" id="ltab-ts" onclick="switchLangTab('ts')">TypeScript / Node.js</button>
            <button class="lang-tab" id="ltab-python" onclick="switchLangTab('python')">Python</button>
            <button class="lang-tab" id="ltab-go" onclick="switchLangTab('go')">Go</button>
            <button class="lang-tab" id="ltab-nextjs" onclick="switchLangTab('nextjs')">Next.js</button>
          </div>

          <div id="lang-pane-content">
            <!-- Populated dynamically by renderDocCodeSnippets() -->
          </div>
          <div id="docs-variations"></div>
        </div>

        <!-- ── SECTION 2: HTML EMAIL TEMPLATES ──────────────────── -->
        <div id="docs-sec-templates" style="display:none;">
          <div style="margin-bottom:18px;">
            <h3 style="font-size:15px;font-weight:600;margin-bottom:4px;color:var(--text-primary);">Production-Ready Responsive Email Templates</h3>
            <p style="font-size:13px;color:var(--text-muted);margin:0;">Tested across Gmail, Apple Mail, Outlook, and mobile clients. Click <strong>Copy HTML</strong> to integrate into your application or <strong>Load in Dispatcher</strong> to test instantly.</p>
          </div>

          <div class="tpl-grid" id="tpl-grid-container">
            <!-- Populated dynamically by renderEmailTemplates() -->
          </div>
        </div>

        <!-- ── SECTION 3: REST API REFERENCE ────────────────────── -->
        <div id="docs-sec-reference" style="display:none;">
          <div id="docs-ref-container">
            <!-- Populated dynamically by renderApiReference() -->
          </div>
        </div>

      </div>
    </div>

  </main>
</div>
</div>

<div class="old">
<!-- ── MODAL: ADD / EDIT PROVIDER ─────────────────────────────── -->
<div class="modal-overlay" id="prov-modal">
  <div class="modal-card">
    <div class="modal-header">
      <h3 class="modal-title" id="prov-modal-title">Add Provider</h3>
      <button class="btn-subtle" style="height:28px;width:28px;padding:0;" onclick="closeProvModal()">✕</button>
    </div>
    <div class="modal-body">
      <form id="prov-form" onsubmit="saveProv(event)">
        <input type="hidden" id="prov-editing-id">
        <div class="form-grid">
          <div class="form-control">
            <label>Provider ID *</label>
            <input class="mono" type="text" id="pf-id" placeholder="e.g. smtp_main" pattern="[a-zA-Z0-9_-]+" required>
          </div>
          <div class="form-control">
            <label>Display Name *</label>
            <input type="text" id="pf-name" placeholder="e.g. Primary SMTP" required>
          </div>
        </div>

        <div class="form-control">
          <label>Provider Type *</label>
          <select class="mono" id="pf-type" onchange="onTypeChange()">
            <option value="">Select a provider type</option>
            <option value="smtp">SMTP</option>
            <option value="resend">Resend API</option>
            <option value="sendgrid">SendGrid API</option>
            <option value="mailgun">Mailgun API</option>
            <option value="postmark">Postmark API</option>
          </select>
        </div>

        <!-- SMTP FIELDS -->
        <div id="cfg-smtp">
          <div class="form-grid">
            <div class="form-control">
              <label>SMTP Host *</label>
              <input class="mono" type="text" id="pf-smtp-host" placeholder="smtp.gmail.com">
            </div>
            <div class="form-control">
              <label>SMTP Port *</label>
              <input class="mono" type="number" id="pf-smtp-port" placeholder="587" value="587">
            </div>
          </div>
          <div class="form-grid">
            <div class="form-control">
              <label>Username *</label>
              <input class="mono" type="text" id="pf-smtp-user" placeholder="user@gmail.com" autocomplete="off">
            </div>
            <div class="form-control">
              <label>Password / App Secret *</label>
              <input class="mono" type="password" id="pf-smtp-pass" placeholder="••••••••" autocomplete="new-password">
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:14px;">
            <input type="checkbox" id="pf-smtp-starttls" checked style="accent-color:var(--border-focus);cursor:pointer;">
            <label for="pf-smtp-starttls" style="cursor:pointer;font-size:13px;color:var(--text-muted)">Enable STARTTLS (port 587)</label>
          </div>
        </div>

        <!-- API KEY FIELDS -->
        <div id="cfg-api" style="display:none">
          <div class="form-control">
            <label id="pf-apikey-label">API Key *</label>
            <input class="mono" type="password" id="pf-apikey" placeholder="••••••••" autocomplete="new-password">
          </div>
          <div class="prov-section" id="cfg-events">
            <div class="prov-section-title">Bounce &amp; complaint events <span style="font-weight:400;color:var(--text-muted)">(optional)</span></div>
            <div class="prov-section-sub" id="pf-ev-hint">Point this provider's event webhook at Unsent so bounces, complaints and deliveries show up on each email and are forwarded to your status webhooks.</div>
            <div class="form-control" id="pf-ev-url-group" style="display:none">
              <label>Inbound URL (paste into the provider)</label>
              <div class="creds-input-row">
                <input type="text" class="creds-input mono" id="pf-ev-url" readonly style="padding-right:64px;">
                <div class="creds-actions"><button type="button" class="creds-btn" onclick="copyCredValue(document.getElementById('pf-ev-url').value, this)">Copy</button></div>
              </div>
            </div>
            <div class="form-control" id="pf-ev-url-pending" style="display:none">
              <div class="field-hint" style="margin-top:0">Save the provider first; the inbound URL uses its ID.</div>
            </div>
            <div class="form-control" data-ev="resend">
              <label>Signing secret <span class="set-pill" id="pf-ev-set-webhook_secret"></span></label>
              <input class="mono" type="password" id="pf-ev-webhook_secret" placeholder="whsec_…" autocomplete="new-password" spellcheck="false">
            </div>
            <div class="form-control" data-ev="resend">
              <label>Also accept events from</label>
              <select id="pf-ev-from"></select>
              <div class="field-hint">For providers of the same Resend account. Pick the one whose webhook is set up in Resend; it then also reports events for emails sent through this provider, so this one needs no webhook of its own.</div>
            </div>
            <div class="form-control" data-ev="sendgrid">
              <label>Verification public key <span class="set-pill" id="pf-ev-set-webhook_public_key"></span></label>
              <input class="mono" type="password" id="pf-ev-webhook_public_key" placeholder="MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE…" autocomplete="new-password" spellcheck="false">
            </div>
            <div class="form-control" data-ev="mailgun">
              <label>HTTP webhook signing key <span class="set-pill" id="pf-ev-set-webhook_signing_key"></span></label>
              <input class="mono" type="password" id="pf-ev-webhook_signing_key" placeholder="••••••••" autocomplete="new-password" spellcheck="false">
            </div>
            <div class="form-grid" data-ev="postmark">
              <div class="form-control">
                <label>Basic auth username <span class="set-pill" id="pf-ev-set-webhook_username"></span></label>
                <input class="mono" type="text" id="pf-ev-webhook_username" placeholder="unsent" autocomplete="off" spellcheck="false">
              </div>
              <div class="form-control">
                <label>Basic auth password <span class="set-pill" id="pf-ev-set-webhook_password"></span></label>
                <input class="mono" type="password" id="pf-ev-webhook_password" placeholder="••••••••" autocomplete="new-password">
              </div>
            </div>
          </div>
        </div>

        <div class="form-grid">
          <div class="form-control">
            <label>From Email *</label>
            <input class="mono" type="email" id="pf-from" placeholder="noreply@example.com" required>
          </div>
          <div class="form-control">
            <label>Sender Name</label>
            <input type="text" id="pf-fromname" placeholder="Unsent Service">
          </div>
        </div>

        <div class="form-control" style="margin-bottom:14px;">
          <label>Priority &amp; Routing Waterfall Policy *</label>
          <select id="pf-routing-policy" onchange="onRoutingPolicyChange()" style="width:100%;">
            <option value="priority">Include in Priority Waterfall (Default)</option>
            <option value="direct_only">Exclude from Priority: Target Only (Default when excluded — never auto-selected)</option>
            <option value="last_resort">Exclude from Priority: Last Resort Backup (Used only if all priority providers fail)</option>
          </select>
          <div id="pf-routing-hint" style="font-size:12px;color:var(--text-muted);margin-top:6px;line-height:1.45;"></div>
        </div>

        <div class="form-grid">
          <div class="form-control" id="pf-prio-group">
            <label>Priority (1 = highest)</label>
            <input class="mono" type="number" id="pf-prio" value="1" min="1" max="100">
          </div>
          <div class="form-control">
            <label>Daily Limit (0 = unlimited)</label>
            <input class="mono" type="number" id="pf-limit" value="0" min="0">
          </div>
        </div>

        <div class="modal-actions">
          <button type="button" class="btn-subtle" onclick="closeProvModal()">Cancel</button>
          <button type="submit" class="btn-action-primary" style="width:auto;padding:0 18px;" id="pf-save-btn">Save Provider</button>
        </div>
      </form>
    </div>
  </div>
</div>

<!-- ── MODAL: TEST PROVIDER ───────────────────────────────────── -->
<div class="modal-overlay" id="tp-modal">
  <div class="modal-card" style="max-width:440px;">
    <div class="modal-header">
      <h3 class="modal-title">Test Provider Connection</h3>
      <button class="btn-subtle" style="height:28px;width:28px;padding:0;" onclick="closeTestModal()">✕</button>
    </div>
    <div class="modal-body">
      <form onsubmit="doTestProv(event)">
        <input type="hidden" id="tp-prov-id">
        <div class="form-control">
          <label>Recipient Address *</label>
          <input class="mono" type="email" id="tp-to" placeholder="recipient@example.com" required>
        </div>
        <p style="font-size:12.5px;color:var(--text-muted);margin:10px 0 16px;">
          Sends an immediate test email to verify credentials and SMTP connectivity.
        </p>
        <div class="modal-actions">
          <button type="button" class="btn-subtle" onclick="closeTestModal()">Cancel</button>
          <button type="submit" class="btn-action-primary" style="width:auto;padding:0 18px;" id="tp-btn">Send Test Email</button>
        </div>
      </form>
    </div>
  </div>
</div>

<!-- ── MODAL: CREATE / EDIT API KEY ───────────────────────────── -->
<div class="modal-overlay" id="key-modal">
  <div class="modal-card">
    <div class="modal-header">
      <h3 class="modal-title" id="key-modal-title">New API Key</h3>
      <button class="btn-subtle" style="height:28px;width:28px;padding:0;" onclick="closeModal('key-modal')">✕</button>
    </div>
    <div class="modal-body">
      <form onsubmit="saveApiKey(event)">
        <input type="hidden" id="kf-id">
        <div class="form-control">
          <label>Label *</label>
          <input type="text" id="kf-label" maxlength="100" placeholder="e.g. Shop production" required autocomplete="off">
        </div>
        <div class="form-control">
          <label>Allowed sender addresses</label>
          <div class="radio-row">
            <label class="radio-opt"><input type="radio" name="kf-scope" value="any" checked onchange="onKeyScopeChange()"><span>Any sender<small>Every active provider address</small></span></label>
            <label class="radio-opt"><input type="radio" name="kf-scope" value="list" onchange="onKeyScopeChange()"><span>Only these addresses<small>Sends from other addresses get 403</small></span></label>
          </div>
          <div id="kf-addr-wrap" style="display:none">
            <div class="addr-chips" id="kf-addr-chips" onclick="document.getElementById('kf-addr-input').focus()">
              <input type="text" id="kf-addr-input" list="kf-addr-datalist" placeholder="news@example.com" autocomplete="off" spellcheck="false" onkeydown="onAddrKey(event)" onblur="addAddrFromInput(true)">
            </div>
            <datalist id="kf-addr-datalist"></datalist>
            <div class="addr-suggest" id="kf-addr-suggest"></div>
            <div class="field-hint">Press Enter or comma to add. The first address is used when a send omits <code class="mono">from</code>.</div>
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn-subtle" onclick="closeModal('key-modal')">Cancel</button>
          <button type="submit" class="btn-action-primary" style="width:auto;padding:0 18px;" id="kf-save-btn">Create Key</button>
        </div>
      </form>
    </div>
  </div>
</div>

<!-- ── MODAL: CREATE / EDIT WEBHOOK ───────────────────────────── -->
<div class="modal-overlay" id="wh-modal">
  <div class="modal-card">
    <div class="modal-header">
      <h3 class="modal-title" id="wh-modal-title">Add Webhook Endpoint</h3>
      <button class="btn-subtle" style="height:28px;width:28px;padding:0;" onclick="closeModal('wh-modal')">✕</button>
    </div>
    <div class="modal-body">
      <form onsubmit="saveWebhook(event)">
        <input type="hidden" id="wf-id">
        <div class="form-control">
          <label>Endpoint URL *</label>
          <input class="mono" type="url" id="wf-url" placeholder="https://app.example.com/webhooks/unsent" required autocomplete="off" spellcheck="false">
          <div class="field-hint">Must be <code class="mono">https://</code> on a public host.</div>
        </div>
        <div class="form-control">
          <label>Events</label>
          <div class="check-grid" id="wf-events"></div>
          <div class="field-hint">Leave all checked to receive every event type.</div>
        </div>
        <div class="form-control">
          <label>Scope</label>
          <select id="wf-scope"></select>
          <div class="field-hint">Limit events to emails sent with one API key.</div>
        </div>
        <div class="form-control">
          <label>Description</label>
          <input type="text" id="wf-desc" maxlength="500" placeholder="Optional note" autocomplete="off">
        </div>
        <div class="modal-actions">
          <button type="button" class="btn-subtle" onclick="closeModal('wh-modal')">Cancel</button>
          <button type="submit" class="btn-action-primary" style="width:auto;padding:0 18px;" id="wf-save-btn">Add Endpoint</button>
        </div>
      </form>
    </div>
  </div>
</div>

${receivedMail ? `<!-- ── MODAL: ADD / EDIT RECEIVED-MAIL ADDRESS ────────────────── -->
<div class="modal-overlay" id="inbound-modal" role="dialog" aria-modal="true" aria-labelledby="inbound-modal-title">
  <div class="modal-card">
    <div class="modal-header">
      <h3 class="modal-title" id="inbound-modal-title">Add Address</h3>
      <button type="button" class="btn-subtle" style="height:28px;width:28px;padding:0;" onclick="closeModal('inbound-modal')" aria-label="Close">✕</button>
    </div>
    <div class="modal-body">
      <form onsubmit="saveInbound(event)">
        <div class="form-control">
          <label for="if-address">Address *</label>
          <input class="mono" type="email" id="if-address" placeholder="support@example.com" required maxlength="254" autocomplete="off" spellcheck="false" aria-describedby="if-address-hint">
          <div class="field-hint" id="if-address-hint">One full address. Wildcards are not supported.</div>
        </div>
        <div class="form-control">
          <label>Provider *</label>
          <select id="if-provider" tabindex="-1"></select>
          <div class="field-hint">The Resend provider whose own webhook is set up in Resend. Providers that accept events from another one are not listed.</div>
        </div>
        <div class="form-control">
          <label>Webhook *</label>
          <select id="if-webhook" tabindex="-1"></select>
          <div class="field-hint">The notice goes to this endpoint, whatever events and scope are set for it.</div>
        </div>
        <div class="form-control">
          <label class="check-opt check-text"><input type="checkbox" id="if-subject" aria-describedby="if-subject-hint">Include the subject</label>
          <div class="field-hint" id="if-subject-hint">Subjects can be personal. If included, they are stored until the notice is delivered, or up to 7 days if it is not.</div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn-subtle" onclick="closeModal('inbound-modal')">Cancel</button>
          <button type="submit" class="btn-action-primary" style="width:auto;padding:0 18px;" id="if-save-btn">Add Address</button>
        </div>
      </form>
    </div>
  </div>
</div>

` : ''}<!-- ── MODAL: WEBHOOK DELIVERIES ──────────────────────────────── -->
<div class="modal-overlay" id="whd-modal">
  <div class="modal-card wide" style="max-width:960px">
    <div class="modal-header">
      <div style="min-width:0;">
        <h3 class="modal-title">Recent Deliveries</h3>
        <div class="cell-sub mono" id="whd-url" style="font-size:11.5px;color:var(--text-muted);overflow-wrap:anywhere;"></div>
      </div>
      <div style="display:flex;gap:6px;flex-shrink:0;">
        <button class="btn-subtle btn-xs" id="whd-refresh" onclick="loadDeliveries()">Refresh</button>
        <button class="btn-subtle" style="height:28px;width:28px;padding:0;" onclick="closeModal('whd-modal')">✕</button>
      </div>
    </div>
    <div class="modal-body">
      <div id="whd-result"></div>
      <div id="whd-body"></div>
    </div>
  </div>
</div>

<!-- ── MODAL: SHOW-ONCE SECRET REVEAL ─────────────────────────── -->
<div class="modal-overlay" id="reveal-modal">
  <div class="modal-card">
    <div class="modal-header">
      <h3 class="modal-title" id="reveal-title">Copy your secret</h3>
    </div>
    <div class="modal-body">
      <div class="reveal-warning"><span class="rw-icon">!</span><div id="reveal-warning-text">This is the only time the secret is shown. Store it now; Unsent keeps only an encrypted copy and cannot show it again.</div></div>
      <div id="reveal-fields"></div>
      <div class="modal-actions">
        <button type="button" class="btn-subtle" id="reveal-copy-all">Copy all</button>
        <button type="button" class="btn-action-primary" style="width:auto;padding:0 18px;" onclick="closeReveal()">I have saved it</button>
      </div>
    </div>
  </div>
</div>

<!-- ── MODAL: CONFIRM ACTION ──────────────────────────────────── -->
<div class="modal-overlay" id="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title" onclick="if(event.target===this)resolveConfirm(false)">
  <div class="modal-card" style="max-width:440px;">
    <div class="modal-header">
      <h3 class="modal-title" id="confirm-title">Confirm Action</h3>
      <button type="button" class="btn-subtle" style="height:28px;width:28px;padding:0;" onclick="resolveConfirm(false)" aria-label="Close">✕</button>
    </div>
    <div class="modal-body">
      <p id="confirm-message" style="font-size:13.5px;color:var(--text-primary);line-height:1.5;margin:0;overflow-wrap:anywhere;"></p>
      <div class="modal-actions">
        <button type="button" class="btn-subtle" id="confirm-cancel-btn" onclick="resolveConfirm(false)">Cancel</button>
        <button type="button" class="btn-subtle btn-danger-solid" id="confirm-ok-btn" onclick="resolveConfirm(true)">Confirm</button>
      </div>
    </div>
  </div>
</div>

</div>
<dialog id="test-modal" aria-labelledby="test-title">
  <div class="dh"><h2 id="test-title">Send a test email</h2><button type="button" class="icon" onclick="closeModal('test-modal')" aria-label="Close">${icon('x')}</button></div>
  <form onsubmit="sendTest(event)">
    <div class="db">
      <label class="f"><span>To</span><input type="email" id="te-to" placeholder="you@example.com" required autocomplete="off" /></label>
      <label class="f"><span>Subject</span><input type="text" id="te-subj" value="Test email from Unsent" required /></label>
      <label class="f"><span>Message</span><textarea id="te-body" rows="4">This is a test email from Unsent.</textarea></label>
      <details class="fold"><summary>More options</summary><div>
        <div class="f"><span id="te-prov-label">Send through</span><select id="te-prov" aria-labelledby="te-prov-label"><option value="">Whichever is next</option></select></div>
        <label class="pick"><input type="checkbox" id="te-ishtml" /><span>The message is HTML</span></label>
        <label class="f"><span>Plain text version</span><textarea id="te-text" rows="3"></textarea><small>For mail apps that don't show HTML</small></label>
        <label class="f"><span>Attachments</span><input type="file" id="te-files" multiple accept="*/*" onchange="updateFileList(this)" /><small>Up to 20 files, about 1.4 MB together</small></label>
        <div id="te-file-list" style="display:none"></div>
      </div></details>
    </div>
    <div class="df"><button type="button" class="btn" onclick="closeModal('test-modal')">Cancel</button><button type="submit" class="btn main" id="te-btn">Send</button></div>
  </form>
</dialog>

<div id="toast" role="status"></div>

<script>
// ── Theme Engine (Light-First by Default) ──────────────────
const ICONS = ${JSON.stringify(ICONS)};
const icon = name => '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICONS[name] + '</svg>';

function updateThemeIcon(t) {
  document.querySelectorAll('[data-theme-switch]').forEach(function(b) {
    b.textContent = t === 'dark' ? 'Use the light theme' : 'Use the dark theme';
  });
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') || 'light';
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('unsent_theme', next);
  updateThemeIcon(next);
}

updateThemeIcon(document.documentElement.getAttribute('data-theme') || 'light');

// ── State ──────────────────────────────────────────────────
let authMode = 'apikey', authToken = '', authSecret = '';
let serverApiKey = '', serverApiSecret = '', serverSecurityMode = 'full';
let serverBaseUrl = window.location.origin;
let injectKeysInDocs = true;
let activeDocsSubTab = 'sdks', activeLangTab = 'curl';
let logsPage = 0, logsShownPage = 0, logsPerPage = 20, logsTotal = 0;
let activeLogEmailId = null;
let logsFetchSeq = 0;
let provsCache = [];
let provsLoaded = false;
let currentLogsCache = [];

// ── Helpers ────────────────────────────────────────────────
let toastBaseMsg = '';
let toastBaseIsLoad = false;

function toast(msg, ok = true) {
  const el = document.getElementById('toast');
  hideToast();
  toastBaseMsg = msg;
  toastBaseIsLoad = false;
  el.innerHTML = '<span style="min-width:0">' + escWrap(msg) + '</span>';
  el.style.top = '';
  placeToast();
  el.className = 'show ' + (ok ? 'tok' : 'terr');
  // Errors and long messages take longer to read.
  el._t = setTimeout(hideToast, Math.min(15000, Math.max(ok ? 3200 : 6000, el.textContent.length * 70)));
  // The page can scroll, reload a list or open a dialog under the toast.
  el._p = setInterval(() => { if (Date.now() - toastScrolledAt > 200) placeToast(); }, 300);
}

function loadErrorToast(msg) {
  const overlay = document.getElementById('auth-overlay');
  if (overlay && overlay.style.display !== 'none') return;
  const el = document.getElementById('toast');
  if (el && String(el.className || '').includes('show') && toastBaseMsg && !toastBaseIsLoad) {
    el.innerHTML = '<span style="min-width:0"><div>' + escWrap(toastBaseMsg) + '</div><div style="margin-top:4px;opacity:0.9;">' + escWrap(msg) + '</div></span>';
    el.className = 'show terr';
    clearTimeout(el._t);
    el._t = setTimeout(hideToast, Math.min(15000, Math.max(6000, (toastBaseMsg.length + msg.length) * 70)));
    placeToast();
    return;
  }
  toast(msg, false);
  toastBaseIsLoad = true;
}

function hideToast() {
  const el = document.getElementById('toast');
  clearTimeout(el._t);
  clearInterval(el._p);
  toastBaseMsg = '';
  toastBaseIsLoad = false;
  el.className = '';
}

let toastScrolledAt = 0;
window.addEventListener('scroll', () => { toastScrolledAt = Date.now(); }, { capture: true, passive: true });

// Puts the toast at the lowest spot where it covers no control, and leaves it there while that spot stays free.
// In a crowded form it may cover a text field, but never a tab or a button if any other spot is left.
function placeToast() {
  const el = document.getElementById('toast');
  // An open dialog lies above everything else, so the toast has to be inside it.
  const home = topDialog() || document.body;
  if (el.parentNode !== home) home.appendChild(el);
  const gap = 6, edge = window.innerWidth > 560 ? 24 : 10;
  const view = window.visualViewport;
  const end = view ? Math.min(window.innerHeight, view.offsetTop + view.height) : window.innerHeight;
  const box = el.getBoundingClientRect(), height = box.height, left = box.left, right = box.right;
  const rectsOf = selector => Array.from(document.querySelectorAll(selector)).filter(function(c) {
    const b = c.getBoundingClientRect();
    if (!b.width || !b.height || b.bottom <= 0 || b.top >= end || b.right <= left || b.left >= right) return false;
    // Only what can be seen: not hidden behind a dialog or the header, not cut off by a scrolling box.
    const x1 = Math.max(b.left, 0), x2 = Math.min(b.right, window.innerWidth), y1 = Math.max(b.top, 0), y2 = Math.min(b.bottom, end);
    return [[0.5, 0.5], [0.1, 0.2], [0.9, 0.2], [0.1, 0.8], [0.9, 0.8]].some(function(f) {
      const hit = document.elementFromPoint(x1 + (x2 - x1) * f[0], y1 + (y2 - y1) * f[1]);
      return hit && c.contains(hit);
    });
  }).map(c => c.getBoundingClientRect());
  const covered = (rects, top) => rects.filter(b => b.bottom > top - gap && b.top < top + height + gap);
  const now = parseFloat(el.style.top);
  for (const selector of ['header, button, a[href], input, select, textarea, summary, .c-select-trigger', 'header, button, a[href], .c-select-trigger']) {
    const rects = rectsOf(selector);
    if (now >= 0 && now + height <= end && !covered(rects, now).length) return;
    let top = end - edge - height;
    for (let hit; top >= gap && (hit = covered(rects, top)).length;) top = Math.min(...hit.map(b => b.top)) - height - gap - 1;
    if (top >= gap) { el.style.top = top + 'px'; return; }
  }
  if (!(now >= 0 && now + height <= end)) el.style.top = Math.max(gap, end - edge - height) + 'px';
}

async function sha256hex(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, '0')).join('');
}

async function hmacHex(key, msg) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const s = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg));
  return 'sha256=' + Array.from(new Uint8Array(s)).map(x => x.toString(16).padStart(2, '0')).join('');
}

async function buildHdrs(bodyStr, qual = '') {
  if (authMode === 'apikey') return { 'Content-Type': 'application/json', 'X-API-Key': authToken };
  const ts = Math.floor(Date.now() / 1000).toString(), n = crypto.randomUUID();
  const bh = await sha256hex(bodyStr);
  const canon = (qual ? [ts, n, qual, bh] : [ts, n, bh]).join(String.fromCharCode(10));
  const sig = await hmacHex(authSecret, canon);
  return { 'Content-Type': 'application/json', 'X-API-Key': authToken, 'X-Timestamp': ts, 'X-Nonce': n, 'X-Signature': sig };
}

function isConfirmedChange(data) {
  const isObj = v => Boolean(v && typeof v === 'object' && !Array.isArray(v));
  return data.success === true
    || isObj(data.api_key)
    || isObj(data.webhook)
    || isObj(data.inbound_address)
    || typeof data.delivered === 'boolean';
}

function unconfirmedResult(status, detail) {
  const obj = { error: detail || 'No clear answer from Unsent' + (status ? ' (HTTP ' + status + ')' : '') };
  if (status !== undefined) Object.defineProperty(obj, '_status', { value: status, enumerable: false });
  Object.defineProperty(obj, '_unconfirmed', { value: true, enumerable: false });
  return obj;
}

async function api(path, opts = {}) {
  const method = opts.method || 'GET';
  const bodyStr = opts.body ? JSON.stringify(opts.body) : '';
  const hdrs = { 'Content-Type': 'application/json' };
  const sessionToken = sessionStorage.getItem('unsent_session_token');
  if (sessionToken) {
    hdrs['Authorization'] = 'Bearer ' + sessionToken;
  }
  if (opts.provId) hdrs['X-Provider-Id'] = opts.provId;
  if (opts.senderEmail) hdrs['X-Sender-Email'] = opts.senderEmail;
  let res;
  try {
    res = await fetch(path, { method, headers: hdrs, body: bodyStr || undefined, credentials: 'omit' });
  } catch (e) {
    return unconfirmedResult(undefined, 'Connection error');
  }
  if (res.status === 401) {
    sessionStorage.removeItem('unsent_session_token');
    sessionStorage.removeItem('unsent_admin_user');
    const overlay = document.getElementById('auth-overlay');
    if (overlay && overlay.style.display === 'none') {
      hideToast();
      overlay.style.display = '';
      const errEl = document.getElementById('auth-err');
      if (errEl) {
        errEl.textContent = 'Your session ended or the password was changed. Sign in again';
        errEl.style.display = '';
      }
    }
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (res.status === 204 || !ct.includes('application/json')) {
    return unconfirmedResult(res.status);
  }
  let data;
  try {
    data = await res.json();
  } catch (e) {
    return unconfirmedResult(res.status);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return unconfirmedResult(res.status);
  }
  if (!res.ok) {
    if (typeof data.error === 'string' && data.error.trim()) {
      Object.defineProperty(data, '_status', { value: res.status, enumerable: false });
      return data;
    }
    return unconfirmedResult(res.status);
  }
  if (String(method).toUpperCase() !== 'GET' && !isConfirmedChange(data)) {
    return unconfirmedResult(res.status);
  }
  Object.defineProperty(data, '_status', { value: res.status, enumerable: false });
  return data;
}

const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').split(String.fromCharCode(96)).join('&#96;').split(String.fromCharCode(47)).join('&#47;').split(String.fromCharCode(92)).join('&#92;');

// Escapes raw text for HTML and lets a long address break after / . - and the like instead of inside a word.
// Takes the raw text, never escaped HTML. <wbr> adds nothing to text that is copied.
const escWrap = s => (String(s || '').match(/[^/.?&=_:@-]*[/.?&=_:@-]+|[^/.?&=_:@-]+/g) || []).map(esc).join('<wbr>');

const fmt = iso => {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

// ── Custom Dropdown Component (Fixes OS / Linux select click-and-hold bug) ──
function initCustomSelect(selectId) {
  const sel = typeof selectId === 'string' ? document.getElementById(selectId) : selectId;
  if (!sel) return;

  let wrapper = sel.closest('.c-select-wrapper');
  if (wrapper) {
    syncCustomSelect(sel.id);
    return;
  }

  wrapper = document.createElement('div');
  wrapper.className = 'c-select-wrapper' + (sel.className.includes('mono') ? ' mono' : '');
  wrapper.setAttribute('data-target-id', sel.id);

  sel.parentNode.insertBefore(wrapper, sel);
  wrapper.appendChild(sel);
  sel.classList.add('c-select-native-hidden');

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'c-select-trigger' + (sel.className.includes('mono') ? ' mono' : '');
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.innerHTML = '<span class="c-select-label"></span><svg class="c-select-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>';
  wrapper.appendChild(trigger);

  const menu = document.createElement('div');
  menu.className = 'c-select-menu';
  menu.setAttribute('role', 'listbox');
  wrapper.appendChild(menu);

  trigger.addEventListener('click', function(ev) {
    ev.preventDefault();
    ev.stopPropagation();
    const wasOpen = wrapper.classList.contains('open');
    closeAllCustomSelects();
    if (!wasOpen) {
      syncCustomSelect(sel.id);
      const card = sel.closest('dialog, .modal-card');
      const containerRect = card ? card.getBoundingClientRect() : { bottom: window.innerHeight, top: 0 };
      const rect = trigger.getBoundingClientRect();
      const spaceBelow = containerRect.bottom - rect.bottom;
      if (spaceBelow < 200 && (rect.top - containerRect.top) > 180) {
        menu.style.top = 'auto';
        menu.style.bottom = 'calc(100% + 4px)';
      } else {
        menu.style.top = 'calc(100% + 4px)';
        menu.style.bottom = 'auto';
      }
      wrapper.classList.add('open');
      trigger.setAttribute('aria-expanded', 'true');
    }
  });

  trigger.addEventListener('keydown', function(ev) {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (!wrapper.classList.contains('open')) {
        trigger.click();
      } else {
        const options = sel.options;
        if (!options.length) return;
        let newIdx = sel.selectedIndex + (ev.key === 'ArrowDown' ? 1 : -1);
        if (newIdx < 0) newIdx = 0;
        if (newIdx >= options.length) newIdx = options.length - 1;
        sel.selectedIndex = newIdx;
        sel.value = options[newIdx].value;
        syncCustomSelect(sel.id);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
  });

  sel.addEventListener('change', function() {
    syncCustomSelect(sel.id);
  });

  syncCustomSelect(sel.id);
}

function syncCustomSelect(selectId) {
  const sel = typeof selectId === 'string' ? document.getElementById(selectId) : selectId;
  if (!sel) return;
  const wrapper = sel.closest('.c-select-wrapper');
  if (!wrapper) return;

  const labelEl = wrapper.querySelector('.c-select-label');
  const menu = wrapper.querySelector('.c-select-menu');
  if (!labelEl || !menu) return;

  let idx = sel.selectedIndex;
  if ((idx < 0 || idx >= sel.options.length) && sel.options.length > 0) {
    for (let i = 0; i < sel.options.length; i++) {
      if (sel.options[i].value === sel.value) {
        idx = i;
        sel.selectedIndex = i;
        break;
      }
    }
  }
  if (idx < 0) idx = 0;

  const selectedOpt = sel.options[idx] || sel.options[0];
  const isRouting = sel.id === 'pf-routing-policy';

  if (isRouting && selectedOpt) {
    if (selectedOpt.value === 'direct_only') {
      labelEl.innerHTML = '<span class="tag-dot" style="background:#ef4444;flex-shrink:0;">●</span><span style="font-weight:600;color:#ef4444;">Target Only</span> <span style="font-size:12px;color:var(--text-muted);">(Excluded)</span>';
    } else if (selectedOpt.value === 'last_resort') {
      labelEl.innerHTML = '<span class="tag-dot" style="background:#f59e0b;flex-shrink:0;">●</span><span style="font-weight:600;color:#f59e0b;">Last Resort Backup</span>';
    } else {
      labelEl.innerHTML = '<span class="tag-dot" style="background:#3b82f6;flex-shrink:0;">●</span><span style="font-weight:600;">Priority Waterfall</span> <span style="font-size:12px;color:var(--text-muted);">(Default)</span>';
    }
  } else {
    labelEl.textContent = selectedOpt ? selectedOpt.textContent : '';
  }

  wrapper.querySelector('.c-select-trigger').setAttribute('aria-label', (sel.getAttribute('aria-label') || '') + ': ' + labelEl.textContent);

  menu.innerHTML = '';
  Array.from(sel.options).forEach((opt, optIdx) => {
    const item = document.createElement('div');
    item.className = 'c-select-option' + (sel.className.includes('mono') ? ' mono' : '');
    item.setAttribute('role', 'option');
    if (optIdx === idx) {
      item.classList.add('selected');
      item.setAttribute('aria-selected', 'true');
    }

    if (isRouting) {
      let iconColor = '#3b82f6';
      let title = 'Include in Priority Waterfall';
      let sub = 'Standard priority failover (Default)';
      let badge = '';
      if (opt.value === 'direct_only') {
        iconColor = '#ef4444';
        title = 'Exclude from Priority: Target Only';
        sub = 'Direct request only (provider_id or header). Never in fallback.';
        badge = '<span class="status-tag" style="background:rgba(239,68,68,0.12);color:#ef4444;font-size:10.5px;padding:1px 6px;">Excluded</span>';
      } else if (opt.value === 'last_resort') {
        iconColor = '#f59e0b';
        title = 'Exclude from Priority: Last Resort Backup';
        sub = 'Attempted if all normal priority providers fail (before env fallback).';
        badge = '<span class="status-tag" style="background:rgba(245,158,11,0.12);color:#f59e0b;font-size:10.5px;padding:1px 6px;">Backup</span>';
      }
      item.innerHTML = '<div style="display:flex;align-items:flex-start;gap:8px;flex:1;">'
        + '<span class="tag-dot" style="background:' + iconColor + ';margin-top:4px;flex-shrink:0;">●</span>'
        + '<div style="flex:1;">'
          + '<div style="font-weight:600;font-size:13px;display:flex;align-items:center;gap:6px;">' + title + ' ' + badge + '</div>'
          + '<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;font-weight:normal;line-height:1.35;">' + sub + '</div>'
        + '</div>'
      + '</div>'
      + (optIdx === idx ? '<span class="c-select-check">' + icon('sent') + '</span>' : '');
    } else {
      item.innerHTML = '<span style="flex:1;overflow:hidden;text-overflow:ellipsis;">' + esc(opt.textContent) + '</span>'
        + (optIdx === idx ? '<span class="c-select-check">' + icon('sent') + '</span>' : '');
    }

    item.addEventListener('click', function(ev) {
      ev.preventDefault();
      ev.stopPropagation();
      sel.value = opt.value;
      sel.selectedIndex = optIdx;
      wrapper.classList.remove('open');
      const tr = wrapper.querySelector('.c-select-trigger');
      if (tr) tr.setAttribute('aria-expanded', 'false');
      syncCustomSelect(sel.id);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });

    menu.appendChild(item);
  });
}

function closeAllCustomSelects() {
  document.querySelectorAll('.c-select-wrapper.open').forEach(w => {
    w.classList.remove('open');
    const tr = w.querySelector('.c-select-trigger');
    if (tr) tr.setAttribute('aria-expanded', 'false');
  });
}

document.addEventListener('click', function(ev) {
  if (!ev.target.closest('.c-select-wrapper')) {
    closeAllCustomSelects();
  }
});

document.addEventListener('keydown', function(ev) {
  if (ev.key === 'Escape') {
    closeAllCustomSelects();
    const cm = document.getElementById('confirm-modal');
    if (cm && cm.classList.contains('show')) resolveConfirm(false);
  }
});

// ── Status Tags ───────────────────────────────────────────
function sbadge(e) {
  const s = e.status;
  const tag = function(cls, dot, label, title) {
    return '<span class="status-tag ' + cls + '"' + (title ? ' title="' + title + '"' : '') + '><span class="tag-dot">' + dot + '</span>' + label + '</span>';
  };
  const next = e.next_try_at ? '<div class="tag-sub">next try ' + fmt(e.next_try_at) + '</div>' : '';
  if (s === 'queued' && e.attempts > 0) return tag('tag-staged', '↻', 'Waiting for next try', 'The last try failed. Unsent tries again by itself.') + next;
  if (s === 'sending' && e.next_try_at) return tag('tag-staged', '◐', 'Waiting for confirmation', 'Resend did not answer. Unsent repeats the same request, which Resend does not send twice.') + next;
  if (s === 'failed' && e.delivery_uncertain) return tag('tag-failed', '?', 'Delivery uncertain', 'The provider may have accepted this email.');
  if (s === 'sent') return '<span class="status-tag tag-dispatched"><span class="tag-dot">●</span>Dispatched</span>';
  if (s === 'queued') return '<span class="status-tag tag-staged"><span class="tag-dot">○</span>Staged</span>';
  if (s === 'sending') return '<span class="status-tag tag-staged"><span class="tag-dot">◐</span>In Transit</span>';
  if (s === 'failed') return '<span class="status-tag tag-failed"><span class="tag-dot">✕</span>Failed</span>';
  return '<span class="status-tag"><span class="tag-dot">●</span>' + esc(s) + '</span>';
}

function tbadge(t) {
  return '<span class="circuit-pill">' + esc(t) + '</span>';
}

function qbar(sent, lim) {
  if (!lim) return '<span style="font-family:var(--font-mono);font-size:12px;color:var(--text-muted)">Unlimited</span>';
  const p = Math.min(100, Math.round(sent / lim * 100));
  const c = p >= 90 ? 'danger' : p >= 70 ? 'warn' : '';
  return '<div class="quota-container"><div class="quota-rail"><div class="quota-meter ' + c + '" style="width:' + p + '%"></div></div><span style="font-family:var(--font-mono);font-size:12px;color:var(--text-muted)">' + sent + ' / ' + lim + '</span></div>';
}

function copySnippet(btn) {
  const panel = btn.closest('.code-panel');
  const code = panel ? panel.querySelector('pre code').innerText : '';
  navigator.clipboard.writeText(code).then(() => {
    const orig = btn.textContent;
    btn.textContent = 'Copied! ✓';
    setTimeout(() => { btn.textContent = orig; }, 2000);
  });
}

function copyFullSnippet(btn) {
  const panel = btn.closest('.code-panel');
  if (!panel) return;
  const snippetId = panel.getAttribute('data-snippet-id');
  let code = '';
  if (snippetId && typeof SNIPPET_GENERATORS !== 'undefined' && typeof SNIPPET_GENERATORS[snippetId] === 'function') {
    code = SNIPPET_GENERATORS[snippetId](true);
  } else {
    code = panel.querySelector('pre code').innerText;
  }
  navigator.clipboard.writeText(code).then(() => {
    const orig = btn.textContent;
    btn.textContent = 'Copied! ✓';
    setTimeout(() => { btn.textContent = orig; }, 2000);
  });
}

function copyVal(val, btn) {
  navigator.clipboard.writeText(val).then(() => {
    const orig = btn.textContent;
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = orig; }, 1800);
  });
}

// ── Auth ───────────────────────────────────────────────────
async function doAuth() {
  const errEl = document.getElementById('auth-err');
  errEl.style.display = 'none';
  const btn = document.getElementById('btn-signin');
  const origText = btn ? btn.textContent : '';

  const username = (document.getElementById('login-username').value || '').trim();
  const password = document.getElementById('login-password').value || '';

  if (!username) {
    errEl.textContent = 'Enter your username';
    errEl.style.display = '';
    return;
  }
  if (!password) {
    errEl.textContent = 'Enter your password';
    errEl.style.display = '';
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Signing in…';
  }

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const r = await res.json();
    if (!res.ok || r.error) {
      errEl.textContent = r.error || 'Sign-in failed';
      errEl.style.display = '';
      return;
    }

    sessionStorage.setItem('unsent_session_token', r.token);
    sessionStorage.setItem('unsent_admin_user', r.username || username);
    document.getElementById('auth-overlay').style.display = 'none';
    document.getElementById('qr-base').innerHTML = escWrap(window.location.origin);

    fetchDash();
    fetchProviders();
    fetchKeys();
    if (document.getElementById('v-int').classList.contains('active')) fetchIntegrations();
    else fetchApiKeys(null, true);
    fetchLogs();
  } catch (e) {
    errEl.textContent = 'Connection error: ' + e.message;
    errEl.style.display = '';
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }
}

function logout() {
  serverApiKey = '';
  serverApiSecret = '';
  sessionStorage.removeItem('unsent_session_token');
  sessionStorage.removeItem('unsent_admin_user');
  sessionStorage.removeItem('unsent_api_key');
  sessionStorage.removeItem('unsent_api_secret');
  renderCredentialsCard();
  renderDocCodeSnippets();
  hideToast();
  document.getElementById('auth-overlay').style.display = '';
}

// ── Nav & View Routing ─────────────────────────────────────
const VIEW_SLUGS = {
  'v-dash': 'dashboard',
  'v-prov': 'providers',
  'v-logs': 'logs',
  'v-int': 'integrations',
  'v-docs': 'docs'
};

const SLUG_TO_VIEW = {
  'dash': 'v-dash',
  'dashboard': 'v-dash',
  'prov': 'v-prov',
  'providers': 'v-prov',
  'logs': 'v-logs',
  'log': 'v-logs',
  'integrations': 'v-int',
  'keys': 'v-int',
  'api-keys': 'v-int',
  'webhooks': 'v-int',
  'docs': 'v-docs',
  'doc': 'v-docs',
  'api': 'v-docs',
  'api-docs': 'v-docs',
  'sdks': 'v-docs',
  'templates': 'v-docs',
  'reference': 'v-docs'
};

function buildLogsHash(emailId) {
  let hash = '#logs';
  if (emailId !== null && emailId !== undefined && String(emailId) !== '') {
    hash += '/' + encodeURIComponent(String(emailId));
  }
  const params = new URLSearchParams();
  const qEl = document.getElementById('lf-q');
  const stEl = document.getElementById('lf-status');
  const prioEl = document.getElementById('lf-prio');
  const rawQ = qEl ? qEl.value.trim() : '';
  const rawSt = stEl ? stEl.value : '';
  const rawPrio = prioEl ? prioEl.value : '';
  if (rawQ) params.set('q', rawQ);
  if (rawSt) params.set('status', rawSt);
  if (rawPrio) params.set('priority', rawPrio);
  logsMetaFilters.forEach(function(f) {
    params.set('metadata.' + f.key, f.value);
  });
  const qs = params.toString();
  if (qs) hash += '?' + qs;
  return hash;
}

function syncLogsUrl(useReplace) {
  const logsView = document.getElementById('v-logs');
  if (!logsView || !logsView.classList.contains('active')) return;
  const targetHash = buildLogsHash(activeLogEmailId);
  if (window.location.hash !== targetHash) {
    if (useReplace !== false) {
      history.replaceState({ viewId: 'v-logs', logEmailId: activeLogEmailId }, '', targetHash);
    } else {
      history.pushState({ viewId: 'v-logs', logEmailId: activeLogEmailId }, '', targetHash);
    }
  }
}

function applyLogFiltersFromRoute(filters) {
  if (!filters) return false;
  const qEl = document.getElementById('lf-q');
  const stEl = document.getElementById('lf-status');
  const prioEl = document.getElementById('lf-prio');
  let changed = false;
  const nextQ = filters.q || '';
  const nextSt = filters.status || '';
  const nextPrio = filters.priority || '';
  const nextMeta = Array.isArray(filters.metadata) ? filters.metadata : [];

  if (qEl && qEl.value !== nextQ) { qEl.value = nextQ; changed = true; }
  if (stEl && stEl.value !== nextSt) { stEl.value = nextSt; syncCustomSelect('lf-status'); changed = true; }
  if (prioEl && prioEl.value !== nextPrio) { prioEl.value = nextPrio; syncCustomSelect('lf-prio'); changed = true; }

  if (JSON.stringify(logsMetaFilters) !== JSON.stringify(nextMeta)) {
    logsMetaFilters = nextMeta.map(function(f) { return { key: f.key, value: f.value }; });
    renderMetaFilterChips();
    changed = true;
  }
  const resetBtn = document.getElementById('btn-lf-reset');
  if (resetBtn) resetBtn.style.display = (nextQ || nextSt || nextPrio || logsMetaFilters.length) ? '' : 'none';
  return changed;
}

function resolveCurrentRoute() {
  const urlParams = new URLSearchParams(window.location.search);
  const qv = urlParams.get('view');

  let rawHash = window.location.hash || '';
  if (rawHash.startsWith('#')) rawHash = rawHash.substring(1);
  if (rawHash.startsWith('/')) rawHash = rawHash.substring(1);

  const qIdx = rawHash.indexOf('?');
  const hashPath = (qIdx !== -1 ? rawHash.slice(0, qIdx) : rawHash).toLowerCase();
  const hashQuery = qIdx !== -1 ? rawHash.slice(qIdx + 1) : '';

  const parts = hashPath.split('/').filter(Boolean);
  const mainSlug = parts[0] || '';
  const subSlug = parts[1] || '';

  let targetView = null;
  let targetDocsSubTab = null;
  let targetLogEmailId = null;
  let targetLogFilters = null;

  if (qv && SLUG_TO_VIEW[qv]) {
    targetView = SLUG_TO_VIEW[qv];
  } else if (mainSlug && SLUG_TO_VIEW[mainSlug]) {
    targetView = SLUG_TO_VIEW[mainSlug];
    if (['sdks', 'templates', 'reference'].indexOf(mainSlug) !== -1) {
      targetDocsSubTab = mainSlug;
    } else if (subSlug && ['sdks', 'templates', 'reference'].indexOf(subSlug) !== -1) {
      targetDocsSubTab = subSlug;
    } else if (targetView === 'v-logs' && subSlug && /^[0-9]+$/.test(subSlug)) {
      targetLogEmailId = subSlug;
    }
  } else {
    try {
      const saved = localStorage.getItem('unsent_active_view');
      if (saved && document.getElementById(saved)) targetView = saved;
    } catch (e) {}
  }

  if (!targetView || !document.getElementById(targetView)) {
    targetView = 'v-dash';
  }

  if (targetView === 'v-logs') {
    const hp = new URLSearchParams(hashQuery);
    const rawSt = hp.get('status') || '';
    const rawPrio = hp.get('priority') || '';
    const metaList = [];
    hp.forEach(function(val, key) {
      if (key.startsWith('metadata.') && metaList.length < 5) {
        const mk = key.slice('metadata.'.length);
        if (META_KEY_RE.test(mk)) {
          const existingIdx = metaList.findIndex(function(f) { return f.key === mk; });
          if (existingIdx !== -1) metaList[existingIdx].value = val;
          else metaList.push({ key: mk, value: val });
        }
      }
    });
    targetLogFilters = {
      q: hp.get('q') || '',
      status: ['queued', 'sending', 'sent', 'failed'].indexOf(rawSt) !== -1 ? rawSt : '',
      priority: ['high', 'normal', 'bulk'].indexOf(rawPrio) !== -1 ? rawPrio : '',
      metadata: metaList
    };
  }

  if (!targetDocsSubTab) {
    try {
      const savedSub = localStorage.getItem('unsent_docs_subtab');
      if (savedSub && ['sdks', 'templates', 'reference'].indexOf(savedSub) !== -1) {
        targetDocsSubTab = savedSub;
      }
    } catch (e) {}
  }

  try {
    const savedLang = localStorage.getItem('unsent_active_lang');
    if (savedLang && ['curl', 'ts', 'nextjs', 'python', 'go', 'php', 'hmac'].indexOf(savedLang) !== -1) {
      activeLangTab = savedLang;
      document.querySelectorAll('.lang-tab').forEach(function(b) {
        b.classList.toggle('active', b.id === 'ltab-' + savedLang);
      });
    }
  } catch (e) {}

  return {
    viewId: targetView,
    docsSubTab: targetDocsSubTab || 'sdks',
    logEmailId: targetLogEmailId,
    logFilters: targetLogFilters
  };
}

// A plain click changes the view in place. With Ctrl, Cmd or Shift the browser opens the link itself.
function navTo(ev, id) {
  if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) return true;
  switchView(id);
  window.scrollTo(0, 0);
  return false;
}

function switchView(id, updateHistory) {
  if (typeof updateHistory === 'undefined') updateHistory = true;
  if (!document.getElementById(id)) return;

  if (updateHistory && id === 'v-logs') {
    activeLogEmailId = null;
  }

  // A message belongs to the view it was raised in. Reloading the same view keeps it.
  if (!document.getElementById(id).classList.contains('active')) hideToast();

  document.querySelectorAll('.view').forEach(function(v) { v.classList.remove('active'); });
  document.querySelectorAll('.nav-tab').forEach(function(t) { t.classList.remove('active'); t.removeAttribute('aria-current'); });
  document.getElementById(id).classList.add('active');

  const m = { 'v-dash': 'tab-dash', 'v-prov': 'tab-prov', 'v-logs': 'tab-logs', 'v-int': 'tab-int', 'v-docs': 'tab-docs' };
  if (m[id] && document.getElementById(m[id])) {
    document.getElementById(m[id]).classList.add('active');
    document.getElementById(m[id]).setAttribute('aria-current', 'page');
  }

  try {
    localStorage.setItem('unsent_active_view', id);
  } catch (e) {}

  const slug = VIEW_SLUGS[id] || 'dashboard';
  let targetHash = '#' + slug;
  if (id === 'v-docs' && activeDocsSubTab && activeDocsSubTab !== 'sdks') {
    targetHash = '#' + slug + '/' + activeDocsSubTab;
  } else if (id === 'v-logs') {
    targetHash = buildLogsHash(activeLogEmailId);
  }

  if (updateHistory) {
    if (window.location.hash !== targetHash) {
      history.pushState({ viewId: id, docsSubTab: activeDocsSubTab, logEmailId: id === 'v-logs' ? activeLogEmailId : null }, '', targetHash);
    }
  } else {
    if (window.location.hash !== targetHash && window.location.search.indexOf('view=') === -1) {
      history.replaceState({ viewId: id, docsSubTab: activeDocsSubTab, logEmailId: id === 'v-logs' ? activeLogEmailId : null }, '', targetHash);
    }
  }

  const hasAuth = !!sessionStorage.getItem('unsent_session_token') || !!authToken;
  if (id === 'v-dash') {
    if (hasAuth) fetchDash();
  } else if (id === 'v-logs') {
    if (hasAuth) fetchLogs();
  } else if (id === 'v-prov') {
    if (hasAuth) fetchProviders();
  } else if (id === 'v-int') {
    if (hasAuth) fetchIntegrations();
  } else if (id === 'v-docs') {
    renderCredentialsCard();
    renderDocCodeSnippets();
    renderEmailTemplates();
    renderApiReference();
  }
}

// ── Dashboard Data ─────────────────────────────────────────
let dashEmailsLoaded = false;
let dashFetchSeq = 0;
const HOME_FAILED_LIMIT = 100;

// A list that never loaded says so: it must not look empty.
function loadFailedRow(cols, text) {
  return '<tr role="row"><td role="cell" colspan="' + cols + '"><div class="empty-state load-note" style="padding:40px 20px"><div style="font-size:12.5px;overflow-wrap:anywhere;">' + escWrap(text) + '</div></div></td></tr>';
}



async function fetchDash(btn) {
  const seq = ++dashFetchSeq;
  if (btn) btn.disabled = true;
  const ask = path => api(path).catch(e => ({ error: e.message }));
  const [st, em, prov, bad, old] = await Promise.all([
    ask('/api/status'),
    ask('/api/emails?limit=7'),
    ask('/api/providers'),
    ask('/api/logs?status=failed&sort=updated_at_desc&limit=' + HOME_FAILED_LIMIT),
    ask('/api/logs?status=queued&sort=created_at_asc&limit=1'),
  ]);
  if (btn) btn.disabled = false;
  if (seq !== dashFetchSeq) return;

  const list = r => !r.error && Array.isArray(r.emails);
  const counted = !st.error && [st.queued, st.sending, st.sent, st.failed].every(Number.isFinite);
  const routed = !prov.error && Array.isArray(prov.providers);
  if (counted) {
    document.getElementById('count-staged').textContent = num(st.queued);
    document.getElementById('count-transit').textContent = num(st.sending);
    document.getElementById('count-sent').textContent = num(st.sent);
    document.getElementById('count-failed').textContent = num(st.failed);
    renderQueuedByPriority(st.queued_by_priority);
  }
  if (routed) {
    provsCache = prov.providers;
    document.getElementById('dash-route').innerHTML = routeHtml(provsCache);
  }
  if (list(em)) {
    dashEmailsLoaded = true;
    document.getElementById('dash-emails').innerHTML = em.emails.length
      ? mailList(em.emails)
      : blankHtml('No emails yet', 'Emails your apps send show up here');
  } else if (!dashEmailsLoaded) {
    document.getElementById('dash-emails').innerHTML = failedHtml('Your emails', errText(em), 'fetchDash(this)');
  }
  // An answer made of old or missing parts would be a guess, so one failed call is enough to say so.
  const missing = [[st, counted], [em, list(em)], [prov, routed], [bad, list(bad)], [old, list(old)]].find(x => !x[1]);
  renderHome(missing
    ? { kind: 'failed', error: errText(missing[0]) }
    : homeAnswer({ status: st, latest: em.emails, providers: prov.providers, failed: bad.emails, failedLimit: HOME_FAILED_LIMIT, oldest: old.emails[0] }, Date.now()));
}

/** Is my mail going out? The first of these that is true. */
function homeAnswer(d, now) {
  const on = d.providers.filter(p => p.is_active);
  // The SMTP settings of the server itself are not in the list of providers.
  const serverSmtp = d.latest.some(e => e.status === 'sent' && e.provider_used === 'Env SMTP');
  if (!on.length && !serverSmtp) return { kind: 'first', waiting: d.status.queued, sent: d.status.sent };

  // Newest first, so a full page that reaches back more than a day still holds every failure of the day.
  const recent = d.failed.filter(e => now - e.updated_at < 24 * 3600 * 1000);
  if (recent.length) {
    const groups = new Map();
    for (const e of recent) {
      const f = failureOf(e);
      const key = JSON.stringify([f.provider, f.text]);
      const g = groups.get(key) || { provider: f.provider, text: f.text, count: 0 };
      g.count++;
      groups.set(key, g);
    }
    const top = [...groups.values()].sort((a, b) => b.count - a.count)[0];
    const same = on.filter(p => p.name === top.provider);
    const backups = on.filter(p => p.routing_policy === 'last_resort');
    const usual = on.filter(p => p.routing_policy !== 'last_resort' && p.routing_policy !== 'direct_only');
    return {
      kind: 'needs',
      count: recent.length,
      atLeast: recent.length >= d.failedLimit,
      uncertain: recent.filter(e => e.delivery_uncertain).length,
      provider: top.provider,
      providerId: same.length === 1 ? same[0].id : '',
      text: top.text,
      others: recent.length - top.count,
      nextFailsToo: !usual.some(hasRoom) && backups.length === 1 && same.length === 1 && backups[0].id === same[0].id,
    };
  }
  if (d.oldest && now - d.oldest.created_at > 5 * 60 * 1000) return { kind: 'late', since: d.oldest.created_at, error: d.oldest.error_message || '' };
  if (!d.status.sent) return { kind: 'first', waiting: 0, sent: 0 };
  return { kind: 'ok' };
}

/** Who refused an email and in which words. Without one clear provider: the stored error as it is. */
function failureOf(e) {
  const full = String(e.error_message || e.error || '');
  let tries = [];
  try { tries = JSON.parse(e.failover_history || '[]'); } catch (err) { /* the stored error is enough */ }
  const asked = new Map();
  for (const t of Array.isArray(tries) ? tries : []) {
    // A provider that was full for the day was not asked.
    if (!t || t.type === 'none' || !t.error || /^(Daily limit reached|The daily limit could not be read)/.test(t.error)) continue;
    if (full.includes('[' + t.provider + ']: ' + t.error)) asked.set(t.provider, t.error);
  }
  if (asked.size !== 1) return { provider: '', text: full || 'No error was stored' };
  const [[provider, text]] = asked;
  return { provider, text };
}

function renderHome(a) {
  const el = id => document.getElementById(id);
  const button = (text, action, main) => '<button type="button" class="btn' + (main ? ' main' : '') + '" onclick="' + action + '">' + text + '</button>';
  const say = text => '<p class="say">' + text + '</p>';
  const quote = (who, text) => '<blockquote class="wrap"><span>' + who + '</span> <code>' + esc(text) + '</code></blockquote>';
  const some = (n, one, many) => num(n) + ' ' + (n === 1 ? one : many);
  const test = button('Send a test email', "openModal(\\'test-modal\\')");
  let title, text = '', buttons = '';
  if (a.kind === 'failed') {
    title = "Can't check your mail right now";
    text = say("The dashboard couldn't get an answer it needs, so nothing here is up to date. Your apps may still be sending.") + quote('The error:', a.error);
    buttons = button('Try again', 'fetchDash(this)', true);
  } else if (a.kind === 'first') {
    title = a.waiting ? some(a.waiting, "email can't go out", "emails can't go out") : a.sent ? 'No provider is switched on' : 'Nothing has been sent yet';
    text = say(a.waiting ? 'No provider is switched on. Add one, and mail that is still waiting goes out.'
      : a.sent ? 'New mail has no way out until you add one'
      : 'Three steps and your first email is out');
  } else if (a.kind === 'needs') {
    const n = a.count, they = n === 1 ? 'It' : 'They';
    title = (a.atLeast ? 'At least ' : '') + (a.uncertain === n
      ? some(n, 'email may not have arrived', 'emails may not have arrived')
      : some(n, "email didn't go out", "emails didn't go out"));
    text = say(they + ' failed in the last 24 hours.'
      + (a.others ? ' This is the most common error. ' + some(a.others, 'other has', 'others have') + ' a different one.' : '')
      + (a.uncertain && a.uncertain < n ? ' ' + some(a.uncertain, 'may have arrived', 'may have arrived') + ' after all.' : '')
      + (a.nextFailsToo ? ' No other provider is free today, so new mail will fail too until this is fixed.' : ''))
      + quote(a.provider ? esc(a.provider) + ' answered:' : 'The error:', a.text);
    buttons = button(n === 1 ? 'See the email' : a.atLeast ? 'See the failed emails' : 'See the ' + num(n) + ' emails', "location.hash=\\'logs?status=failed\\'", true)
      + (a.providerId ? '<button type="button" class="btn cut" data-id="' + esc(a.providerId) + '" onclick="openEditProv(this.dataset.id)">Fix ' + esc(a.provider) + '</button>' : '')
      + test;
  } else if (a.kind === 'late') {
    title = 'Mail is waiting longer than it should';
    text = say('The oldest email has been in the queue since ' + fmt(a.since) + '.') + (a.error ? quote('Its last try failed:', a.error) : '');
    buttons = button('See waiting emails', "location.hash=\\'logs?status=queued\\'", true) + test;
  } else {
    title = 'Your mail is going out';
  }
  const yellow = a.kind === 'needs' || a.kind === 'late' || (a.kind === 'first' && a.waiting > 0);
  el('dash-state').className = 'state' + (yellow ? ' needs' : '');
  el('dash-title').textContent = title;
  el('dash-say').innerHTML = text;
  el('dash-do').innerHTML = buttons;
  el('dash-do').hidden = !buttons;
  // Numbers next to "can't check" would look current.
  el('dash-metrics').hidden = a.kind === 'failed' || a.kind === 'first';
  el('dash-send').hidden = a.kind !== 'ok';
  el('dash-start').hidden = a.kind !== 'first';
  el('dash-route-box').hidden = a.kind === 'failed' || a.kind === 'first';
  el('dash-route-box').className = yellow ? 'calm' : '';
  el('dash-latest').hidden = !dashEmailsLoaded || (a.kind === 'first' && !a.sent && !a.waiting);
}

// ── Pieces used on more than one screen ────────────────────
function num(n) { return Number(n || 0).toLocaleString('en'); }

function ago(t) {
  const min = Math.floor((Date.now() - t) / 60000);
  if (min < 1) return 'Now';
  if (min < 60) return min + ' min';
  if (min < 24 * 60) return Math.floor(min / 60) + ' h';
  if (min < 48 * 60) return 'Yesterday';
  const d = new Date(t), y = d.getFullYear() !== new Date().getFullYear();
  return d.toLocaleDateString('en', y ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' });
}

/** The state of an email: icon, one word for a row, the full words and what they mean. */
function mailState(e) {
  if (e.status === 'queued' && e.attempts > 0) return { cls: 'queued', word: 'Retrying', label: 'Waiting for next try', note: 'The last try failed. Unsent tries again by itself.' };
  if (e.status === 'sending' && e.next_try_at) return { cls: 'sending', word: 'Checking', label: 'Waiting for confirmation', note: 'Resend did not answer. Unsent repeats the same request, which Resend does not send twice.' };
  if (e.status === 'failed' && e.delivery_uncertain) return { cls: 'failed', word: 'Uncertain', label: 'Delivery uncertain', note: 'The provider may have accepted this email.' };
  const word = { queued: 'Queued', sending: 'Sending', sent: 'Sent', failed: 'Failed' }[e.status] || String(e.status || '');
  return { cls: ICONS[e.status] ? e.status : 'queued', word, label: word, note: '' };
}

function mailRow(e) {
  const s = mailState(e), to = Array.isArray(e.to) ? e.to : [e.to || ''];
  const more = to.length + (e.cc || []).length + (e.bcc || []).length - 1;
  return '<li><button type="button" class="mail" data-id="' + esc(e.id) + '" onclick="openMail(this.dataset.id)">'
    + '<span class="g ' + s.cls + '">' + icon(s.cls) + '</span>'
    + '<span class="to cut">' + esc(to[0]) + (more > 0 ? ' <span class="dim">+' + more + '</span>' : '') + '</span>'
    + '<span class="subj cut">' + (e.priority === 'high' && e.status !== 'sent' ? '<span class="pr">High priority</span> ' : '') + esc(e.subject || '(no subject)')
    + ((e.attachments || []).length ? '<span class="clip">' + icon('clip') + '<span class="sr">has attachment</span></span>' : '') + '</span>'
    + '<span class="st ' + s.cls + '"' + (s.note ? ' title="' + s.label + '. ' + s.note + '"' : '') + '>' + esc(s.word) + '</span>'
    + '<time datetime="' + new Date(e.created_at || 0).toISOString() + '" title="' + esc(fmt(e.created_at)) + '">' + ago(e.created_at) + '</time></button></li>';
}

function mailList(emails) { return '<ul class="list">' + emails.map(mailRow).join('') + '</ul>'; }

function openMail(id) { location.hash = 'logs/' + encodeURIComponent(id); }

function blankHtml(title, text, button) {
  return '<div class="blank"><h3>' + title + '</h3><p>' + text + '</p>' + (button || '') + '</div>';
}

/** A list that never loaded says so: it must not look empty. */
function failedHtml(what, message, retry) {
  return '<div class="blank fail" role="alert"><h3>' + what + " didn't load</h3><p>This says nothing about whether mail is going out.</p>"
    + '<p class="wrap small">The error: ' + esc(message) + '</p><button type="button" class="btn main" onclick="' + retry + '">Try again</button></div>';
}

// The count belongs to a day in UTC. The server sets it back only when it next sends.
function usedToday(p) {
  return p.last_reset_date && p.last_reset_date < new Date().toISOString().slice(0, 10) ? 0 : p.daily_sent_count || 0;
}
function hasRoom(p) { return !(p.daily_limit > 0) || usedToday(p) < p.daily_limit; }
function useText(p) {
  if (!(p.daily_limit > 0)) return num(usedToday(p)) + ' today, no limit';
  return num(usedToday(p)) + ' of ' + num(p.daily_limit) + (hasRoom(p) ? ' today' : ', full today');
}
function useBar(p) {
  return '<span class="bar"><i style="width:' + (p.daily_limit > 0 ? Math.min(100, usedToday(p) / p.daily_limit * 100).toFixed(1) : 0) + '%"></i></span>';
}

/** Providers in the order the server asks them: the default one, then by number, then the backups. */
function routeOrder(provs) {
  const byNumber = (a, b) => (a.priority - b.priority) || String(a.id).localeCompare(String(b.id));
  const usual = provs.filter(p => p.is_active && p.routing_policy !== 'last_resort' && p.routing_policy !== 'direct_only');
  return usual.sort((a, b) => (b.is_default ? 1 : 0) - (a.is_default ? 1 : 0) || byNumber(a, b))
    .concat(provs.filter(p => p.is_active && p.routing_policy === 'last_resort').sort(byNumber));
}

function routeHtml(provs) {
  const route = routeOrder(provs), now = route.find(hasRoom);
  if (!route.length) return '<p class="soft">No provider takes mail by itself. Mail goes out only when an app names one.</p>';
  return '<ol class="route' + (route.length > 5 ? ' long' : '') + '">' + route.map(p => {
    const backup = p.routing_policy === 'last_resort';
    const role = p === now ? (backup ? 'Backup, in use now, ' : 'In use now, ') : backup ? 'Backup, ' : '';
    return '<li' + (p === now ? ' class="now"' : '') + '>' + useBar(p) + '<b class="cut">' + esc(p.name) + '</b><small class="small soft">' + role + useText(p) + '</small></li>';
  }).join('') + '</ol>';
}

// ── Quick Dispatch ─────────────────────────────────────────
function updateFileList(input) {
  const listEl = document.getElementById('te-file-list');
  if (!input.files || input.files.length === 0) {
    listEl.style.display = 'none';
    listEl.innerHTML = '';
    return;
  }
  listEl.style.display = 'block';
  listEl.innerHTML = Array.from(input.files).map(function(f) {
    const sz = f.size < 1024 ? f.size + ' B'
              : f.size < 1024*1024 ? (f.size/1024).toFixed(1) + ' KB'
              : (f.size/(1024*1024)).toFixed(1) + ' MB';
    return '<div class="file">' + icon('clip') + '<span class="cut">' + esc(f.name) + '</span><span class="dim">' + sz + '</span></div>';
  }).join('');
}

function readFileAsBase64(file) {
  return new Promise(function(resolve, reject) {
    const reader = new FileReader();
    reader.onload = function() {
      const result = reader.result;
      const b64 = result.split(',')[1] || '';
      resolve({ filename: file.name, content: b64, mimeType: file.type || 'application/octet-stream' });
    };
    reader.onerror = function() { reject(new Error('Failed to read file: ' + file.name)); };
    reader.readAsDataURL(file);
  });
}

async function sendTest(ev) {
  ev.preventDefault();
  const btn = document.getElementById('te-btn');
  btn.textContent = 'Sending…';
  btn.disabled = true;
  const to = document.getElementById('te-to').value.trim();
  const subj = document.getElementById('te-subj').value.trim() || 'Test email from Unsent';
  const message = document.getElementById('te-body').value.trim() || 'This is a test email from Unsent.';
  const isHtml = document.getElementById('te-ishtml').checked;
  const html = isHtml ? message : '<p>' + esc(message).split(String.fromCharCode(10)).join('<br>') + '</p>';
  const textVal = document.getElementById('te-text').value.trim() || (isHtml ? '' : message);
  const provId = document.getElementById('te-prov').value;
  const filesInput = document.getElementById('te-files');
  let requestSent = false;
  try {
    // Convert selected files to base64 attachments
    let attachments = [];
    if (filesInput && filesInput.files && filesInput.files.length > 0) {
      if (filesInput.files.length > 20) {
        toast('At most 20 files fit in one email', false);
        btn.textContent = 'Send';
        btn.disabled = false;
        return;
      }
      const totalBytes = Array.from(filesInput.files).reduce(function(n, f) { return n + f.size; }, 0);
      if (totalBytes > 1.4 * 1024 * 1024) {
        toast('The files are too large. Together they can be about 1.4 MB', false);
        btn.textContent = 'Send';
        btn.disabled = false;
        return;
      }
      btn.textContent = 'Reading files…';
      attachments = await Promise.all(Array.from(filesInput.files).map(readFileAsBase64));
    }

    const payload = { to, subject: subj, html };
    if (textVal) payload.text = textVal;
    if (provId) payload.provider_id = provId;
    if (attachments.length > 0) payload.attachments = attachments;

    const opts = { method: 'POST', body: payload };
    if (provId) opts.provId = provId;
    btn.textContent = 'Sending…';
    requestSent = true;
    const r = await api('/api/send', opts);
    if (r.error) {
      toast(failureText(r, 'send', 'Not sent: '), false);
    } else {
      toast('Your test email is in the queue');
      closeModal('test-modal');
      if (filesInput) { filesInput.value = ''; updateFileList(filesInput); }
      fetchDash();
    }
  } catch (e) {
    toast(requestSent ? UNCONFIRMED_TEXT.send : 'Not sent: ' + e.message, false);
  } finally {
    btn.textContent = 'Send';
    btn.disabled = false;
  }
}

// ── Providers ──────────────────────────────────────────────
async function fetchProviders(btn) {
  if (btn) { btn.textContent = 'Loading…'; btn.disabled = true; }
  try {
    const r = await api('/api/providers');
    if (r.error || !Array.isArray(r.providers)) {
      providersLoadFailed(errText(r));
      return;
    }
    provsCache = r.providers;
    provsLoaded = true;
    renderProvs(provsCache);
    renderInbound();
    fillTestSelect(provsCache);
    if (activeDocsSubTab === 'sdks') renderDocCodeSnippets();
  } catch (e) {
    providersLoadFailed(e.message);
  } finally {
    if (btn) { btn.textContent = 'Refresh'; btn.disabled = false; }
  }
}

function providersLoadFailed(message) {
  loadErrorToast('Error loading providers: ' + message);
  if (!provsLoaded) document.getElementById('prov-body').innerHTML = loadFailedRow(8, 'Could not load the providers: ' + message);
}

function renderProvs(provs) {
  const tb = document.getElementById('prov-body');
  if (!provs.length) {
    tb.innerHTML = '<tr role="row"><td role="cell" colspan="8"><div class="empty-state"><div style="font-weight:600;font-size:14px;color:var(--text-primary);margin-bottom:4px;">No Providers Configured</div><div style="font-size:12.5px;color:var(--text-muted);">Add your first SMTP or API provider circuit to start sending.</div></div></td></tr>';
    return;
  }
  tb.innerHTML = provs.map((p, i) => {
    const defBadge = p.is_default ? '<span class="default-pill">Default</span>' : '';
    const ab = p.is_active
      ? '<span class="status-tag tag-dispatched"><span class="tag-dot">●</span>Active</span>'
      : '<span class="status-tag" style="color:var(--text-muted)"><span class="tag-dot">○</span>Disabled</span>';

    let policyBadge = '';
    if (p.routing_policy === 'direct_only') {
      policyBadge = '<span class="status-tag" style="background:rgba(239,68,68,0.1);color:#ef4444;border:1px solid rgba(239,68,68,0.25);" title="Excluded from automatic waterfall. Can only be dispatched when explicitly targeted."><span class="tag-dot" style="background:#ef4444;">●</span>Target Only (Excluded)</span>';
    } else if (p.routing_policy === 'last_resort') {
      policyBadge = '<span class="status-tag" style="background:rgba(245,158,11,0.1);color:#f59e0b;border:1px solid rgba(245,158,11,0.25);" title="Excluded from normal waterfall. Attempted only if all normal providers fail."><span class="tag-dot" style="background:#f59e0b;">●</span>Last Resort (Prio ' + esc(p.priority) + ')</span>';
    } else {
      policyBadge = '<span class="status-tag" style="background:rgba(59,130,246,0.1);color:#3b82f6;border:1px solid rgba(59,130,246,0.25);" title="Included in automatic priority waterfall."><span class="tag-dot" style="background:#3b82f6;">●</span>Priority ' + esc(p.priority) + '</span>';
    }

    const setDefBtn = (!p.is_default && p.routing_policy !== 'direct_only') ? '<button class="btn-subtle" style="height:28px;font-size:12px;" onclick="setDefault(\\'' + esc(p.id) + '\\')">Set Default</button>' : '';
    return '<tr role="row">'
      + '<td role="cell" class="row-no" data-label="#" style="color:var(--text-muted);font-weight:500"><div>' + (i + 1) + '</div></td>'
      + '<td role="cell" class="may-wrap" data-label="Provider ID &amp; Name"><div><b>' + esc(p.name) + '</b> ' + defBadge + '<br><span class="mono" style="font-size:11.5px;color:var(--text-muted)">' + esc(p.id) + '</span></div></td>'
      + '<td role="cell" data-label="Type"><div>' + tbadge(p.type) + '</div></td>'
      + '<td role="cell" data-label="Routing Policy"><div>' + policyBadge + '</div></td>'
      + '<td role="cell" data-label="From Address" class="mono may-wrap" style="font-size:13px"><div>' + esc(p.from_email || '—') + '</div></td>'
      + '<td role="cell" data-label="Daily Quota"><div>' + qbar(p.daily_sent_count || 0, p.daily_limit || 0) + '</div></td>'
      + '<td role="cell" data-label="Status"><div>' + ab + '</div></td>'
      + '<td role="cell" class="c-actions"><div class="row-actions">'
        + setDefBtn
        + '<button class="btn-subtle" style="height:28px;font-size:12px;" onclick="openTestProv(\\'' + esc(p.id) + '\\')">Test</button>'
        + '<button class="btn-subtle" style="height:28px;font-size:12px;" onclick="openEditProv(\\'' + esc(p.id) + '\\')">Edit</button>'
        + '<button class="btn-subtle btn-subtle-danger" style="height:28px;font-size:12px;" onclick="deleteProv(\\'' + esc(p.id) + '\\')">Delete</button>'
      + '</div></td>'
    + '</tr>';
  }).join('');
}

function fillTestSelect(provs) {
  const sel = document.getElementById('te-prov');
  const cur = sel.value;
  sel.innerHTML = '<option value="">Whichever is next</option>'
    + provs.filter(p => p.is_active).map(p => {
        let tag = '';
        if (p.routing_policy === 'direct_only') tag = ', only when asked';
        else if (p.routing_policy === 'last_resort') tag = ', backup';
        return '<option value="' + esc(p.id) + '">' + esc(p.name) + tag + '</option>';
      }).join('');
  sel.value = cur;
  initCustomSelect('te-prov');
  syncCustomSelect('te-prov');
}

function onRoutingPolicyChange() {
  const sel = document.getElementById('pf-routing-policy');
  const hint = document.getElementById('pf-routing-hint');
  if (!sel || !hint) return;
  const val = sel.value;
  if (val === 'direct_only') {
    hint.innerHTML = '<span style="color:#ef4444;font-weight:600">Excluded from Priority List:</span> Used ONLY when explicitly targeted in request (<code class="mono">provider_id</code> or <code class="mono">X-Provider-Id</code>). If all normal providers fail, Unsent uses env SMTP credentials, <span style="font-weight:600;color:#ef4444">never</span> this provider.';
  } else if (val === 'last_resort') {
    hint.innerHTML = '<span style="color:#f59e0b;font-weight:600">Last Resort Backup:</span> Excluded from normal priority waterfall, but attempted as a last resort if all normal providers fail, before falling back to env SMTP credentials.';
  } else {
    hint.innerHTML = '<span style="color:#3b82f6;font-weight:600">Standard Priority:</span> Included in the automatic priority failover waterfall sorted by priority (1 = highest).';
  }
}

function onTypeChange() {
  const t = document.getElementById('pf-type').value;
  const isSmtp = t === 'smtp';
  document.getElementById('cfg-smtp').style.display = isSmtp ? '' : 'none';
  document.getElementById('cfg-api').style.display = (!isSmtp && t) ? '' : 'none';
  const label = document.getElementById('pf-apikey-label');
  if (label) {
    label.textContent = t === 'postmark' ? 'Server Token *' : 'API Key *';
  }
  syncProviderEventFields(t);
}

function openAddProv() {
  document.getElementById('prov-modal-title').textContent = 'Add Provider';
  document.getElementById('prov-editing-id').value = '';
  document.getElementById('prov-form').reset();
  document.getElementById('pf-id').disabled = false;
  document.getElementById('pf-routing-policy').value = 'priority';
  resetProviderEventFields(null, null);
  onRoutingPolicyChange();
  onTypeChange();
  initCustomSelect('pf-type');
  initCustomSelect('pf-routing-policy');
  syncCustomSelect('pf-type');
  syncCustomSelect('pf-routing-policy');
  document.getElementById('prov-modal').classList.add('show');
}

function openEditProv(id) {
  const p = provsCache.find(x => x.id === id);
  if (!p) return;
  document.getElementById('prov-modal-title').textContent = 'Edit Provider: ' + p.name;
  document.getElementById('prov-editing-id').value = p.id;
  document.getElementById('pf-id').value = p.id;
  document.getElementById('pf-id').disabled = true;
  document.getElementById('pf-name').value = p.name || '';
  document.getElementById('pf-type').value = p.type || 'smtp';
  document.getElementById('pf-from').value = p.from_email || '';
  document.getElementById('pf-fromname').value = p.from_name || '';
  document.getElementById('pf-routing-policy').value = p.routing_policy || 'priority';
  document.getElementById('pf-prio').value = p.priority || 1;
  document.getElementById('pf-limit').value = p.daily_limit || 0;
  resetProviderEventFields(p.credentials, p.id);
  onRoutingPolicyChange();
  onTypeChange();
  initCustomSelect('pf-type');
  initCustomSelect('pf-routing-policy');
  syncCustomSelect('pf-type');
  syncCustomSelect('pf-routing-policy');
  if (p.type === 'smtp') {
    const creds = p.credentials || {};
    document.getElementById('pf-smtp-host').value = creds.host || p.smtp_host || '';
    document.getElementById('pf-smtp-port').value = creds.port || p.smtp_port || 587;
    document.getElementById('pf-smtp-user').value = creds.username || p.smtp_user || '';
    document.getElementById('pf-smtp-pass').value = '';
    document.getElementById('pf-smtp-pass').placeholder = '•••••••• (leave blank to keep)';
    document.getElementById('pf-smtp-starttls').checked = creds.starttls !== false;
  } else {
    document.getElementById('pf-apikey').value = '';
    document.getElementById('pf-apikey').placeholder = '•••••••• (leave blank to keep)';
  }
  document.getElementById('prov-modal').classList.add('show');
}

function closeProvModal() {
  closeAllCustomSelects();
  document.getElementById('prov-modal').classList.remove('show');
}

async function saveProv(ev) {
  ev.preventDefault();
  const btn = document.getElementById('pf-save-btn');
  btn.textContent = 'Saving…';
  btn.disabled = true;
  const editingId = document.getElementById('prov-editing-id').value;
  const isEdit = Boolean(editingId);
  const type = document.getElementById('pf-type').value;

  if (!type) {
    toast('Please select a provider type', false);
    btn.disabled = false;
    btn.textContent = 'Save Provider';
    return;
  }

  let creds = {};
  if (type === 'smtp') {
    creds = {
      host: document.getElementById('pf-smtp-host').value.trim(),
      port: parseInt(document.getElementById('pf-smtp-port').value, 10) || 587,
      username: document.getElementById('pf-smtp-user').value.trim(),
      password: document.getElementById('pf-smtp-pass').value || (isEdit ? '••••••••' : ''),
      starttls: document.getElementById('pf-smtp-starttls').checked,
    };
  } else if (type === 'postmark') {
    creds = {
      server_token: document.getElementById('pf-apikey').value.trim() || (isEdit ? '••••••••' : ''),
    };
  } else {
    creds = {
      api_key: document.getElementById('pf-apikey').value.trim() || (isEdit ? '••••••••' : ''),
    };
  }

  if (type !== 'smtp') collectProviderEventFields(type, creds);

  const payload = {
    name: document.getElementById('pf-name').value.trim(),
    type,
    from_email: document.getElementById('pf-from').value.trim(),
    from_name: document.getElementById('pf-fromname').value.trim() || undefined,
    routing_policy: document.getElementById('pf-routing-policy').value || 'priority',
    priority: parseInt(document.getElementById('pf-prio').value, 10) || 1,
    daily_limit: parseInt(document.getElementById('pf-limit').value, 10) || 0,
    credentials: creds,
  };
  // Sent only when changed, so saving an old form does not bring back a link removed meanwhile.
  const evFrom = document.getElementById('pf-ev-from');
  if (type === 'resend' && evFrom.value !== evFrom.dataset.initial) payload.events_from_provider_id = evFrom.value || null;
  if (!isEdit) payload.id = document.getElementById('pf-id').value.trim();

  try {
    const method = isEdit ? 'PUT' : 'POST';
    const path = isEdit ? '/api/providers?id=' + encodeURIComponent(editingId) : '/api/providers';
    if (isEdit) payload.id = editingId;
    const r = await api(path, { method, body: payload });
    if (r.error) {
      toast(failureText(r, 'change'), false);
    } else {
      toast(isEdit ? 'Provider updated' : 'Provider added');
      closeProvModal();
      fetchProviders();
    }
  } catch (e) {
    toast(UNCONFIRMED_TEXT.change, false);
  } finally {
    btn.textContent = 'Save Provider';
    btn.disabled = false;
  }
}

async function setDefault(id) {
  try {
    const r = await api('/api/providers/set-default', { method: 'POST', body: { id } });
    if (r.error) toast(failureText(r, 'change'), false);
    else { toast('Default provider updated'); fetchProviders(); }
  } catch (e) {
    toast(UNCONFIRMED_TEXT.change, false);
  }
}

async function deleteProv(id) {
  const p = provsCache.find(x => x.id === id);
  const inboundNote = RECEIVED_MAIL && p && p.type === 'resend' ? ' Its addresses under Received Mail are removed too.' : '';
  if (!confirm('Are you sure you want to delete provider "' + id + '"?' + inboundNote)) return;
  try {
    const r = await api('/api/providers?id=' + encodeURIComponent(id), { method: 'DELETE' });
    if (r.error) toast(failureText(r, 'change'), false);
    else { toast('Provider deleted'); fetchProviders(); }
  } catch (e) {
    toast(UNCONFIRMED_TEXT.change, false);
  }
}

function openTestProv(id) {
  document.getElementById('tp-prov-id').value = id;
  document.getElementById('tp-modal').classList.add('show');
}

function closeTestModal() {
  document.getElementById('tp-modal').classList.remove('show');
}

async function doTestProv(ev) {
  ev.preventDefault();
  const id = document.getElementById('tp-prov-id').value;
  const to = document.getElementById('tp-to').value.trim();
  const btn = document.getElementById('tp-btn');
  btn.textContent = 'Testing…';
  btn.disabled = true;
  try {
    const r = await api('/api/providers/test', { method: 'POST', body: { id, to } });
    if (r.error) toast(failureText(r, 'provider_test', 'Test failed: '), false);
    else {
      toast('Test email sent successfully');
      closeTestModal();
      fetchProviders();
    }
  } catch (e) {
    toast(UNCONFIRMED_TEXT.provider_test, false);
  } finally {
    btn.textContent = 'Send Test Email';
    btn.disabled = false;
  }
}

// ── Logs ───────────────────────────────────────────────────
let logsLoaded = false;

function logsLoadFailed(message) {
  loadErrorToast('Error loading logs: ' + message);
  if (!logsLoaded) {
    document.getElementById('logs-body').innerHTML = loadFailedRow(7, 'Could not load the logs: ' + message);
    document.getElementById('pag-info').textContent = 'Could not load';
  }
  if (logsPage !== logsShownPage) { logsPage = logsShownPage; syncLogsUrl(true); }
}

async function fetchLogs(btn) {
  const seq = ++logsFetchSeq;
  if (btn) { btn.textContent = 'Filtering…'; btn.disabled = true; }
  const rawQ = document.getElementById('lf-q').value.trim();
  const rawSt = document.getElementById('lf-status').value;
  const rawPrio = document.getElementById('lf-prio').value;
  const q = encodeURIComponent(rawQ);
  const st = encodeURIComponent(rawSt);

  const resetBtn = document.getElementById('btn-lf-reset');
  if (resetBtn) resetBtn.style.display = (rawQ || rawSt || rawPrio || logsMetaFilters.length) ? '' : 'none';

  const offset = logsPage * logsPerPage;
  const url = '/api/logs?offset=' + offset + '&limit=' + logsPerPage + (q ? '&q=' + q : '') + (st ? '&status=' + st : '')
    + (rawPrio ? '&priority=' + encodeURIComponent(rawPrio) : '')
    + logsMetaFilters.map(f => '&' + encodeURIComponent('metadata.' + f.key) + '=' + encodeURIComponent(f.value)).join('');
  try {
    const r = await api(url);
    if (seq !== logsFetchSeq) return;
    if (r.error || !Array.isArray(r.emails)) {
      if (r.error && !r._unconfirmed && logsLoaded) {
        toast('Filter rejected: ' + errText(r), false);
        currentLogsCache = [];
        renderLogs([]);
        document.getElementById('pag-info').textContent = 'No logs found';
        document.getElementById('btn-prev').disabled = true;
        document.getElementById('btn-next').disabled = true;
        return;
      }
      logsLoadFailed(errText(r));
      return;
    }
    const emails = r.emails;
    logsLoaded = true;
    logsTotal = r.total || emails.length;
    currentLogsCache = emails;
    renderLogs(emails);
    logsShownPage = logsPage;
    const start = emails.length ? offset + 1 : 0;
    const end = Math.min(offset + emails.length, logsTotal);
    document.getElementById('pag-info').textContent = emails.length ? 'Showing ' + start + '–' + end + ' of ' + logsTotal : 'No logs found';
    document.getElementById('btn-prev').disabled = logsPage === 0;
    document.getElementById('btn-next').disabled = end >= logsTotal;
    if (activeLogEmailId) {
      await ensureLogEmailExpanded(activeLogEmailId, seq);
    }
  } catch (e) {
    if (seq === logsFetchSeq) logsLoadFailed(e.message);
  } finally {
    if (btn) { btn.textContent = 'Filter'; btn.disabled = false; }
  }
}

function setCaret(cr, open) {
  cr.classList.toggle('rotated', open);
  cr.setAttribute('aria-expanded', String(open));
}

function collapseAllLogRows() {
  document.querySelectorAll('#logs-body tr.detail-row').forEach(function(dr) {
    dr.style.display = 'none';
    const bid = dr.id.replace(/^detail-/, '');
    const cr = document.getElementById('caret-' + bid);
    if (cr) setCaret(cr, false);
  });
}

function expandLogRowById(id) {
  const bid = 'log-' + id;
  const dr = document.getElementById('detail-' + bid);
  const cr = document.getElementById('caret-' + bid);
  if (!dr) return false;
  dr.style.display = '';
  if (cr) setCaret(cr, true);
  loadDrawerEvents(id, bid);
  const summaryRow = dr.previousElementSibling;
  if (summaryRow && summaryRow.scrollIntoView) {
    summaryRow.scrollIntoView({ block: 'nearest' });
  }
  return true;
}

async function ensureLogEmailExpanded(id, expectedSeq) {
  if (!id) return;
  const strId = String(id);
  if (expandLogRowById(strId)) return;
  const hasAuth = !!sessionStorage.getItem('unsent_session_token') || !!authToken;
  if (!hasAuth) return;
  try {
    const r = await api('/api/emails/' + encodeURIComponent(strId));
    if (expectedSeq && expectedSeq !== logsFetchSeq) return;
    if (String(activeLogEmailId) !== strId) return;
    if (r && r._unconfirmed) {
      loadErrorToast('Error loading email #' + strId + ': ' + errText(r));
      return;
    }
    if (!r || r.error || !r.email) {
      toast('Email #' + strId + ' not found', false);
      activeLogEmailId = null;
      syncLogsUrl(true);
      return;
    }
    const tb = document.getElementById('logs-body');
    if (tb && !document.getElementById('detail-log-' + strId)) {
      const emptyEl = tb.querySelector('.empty-state:not(.load-note)');
      if (emptyEl) tb.innerHTML = '';
      tb.insertAdjacentHTML('afterbegin', renderLogRow(r.email, 'log-', 7));
      if (!currentLogsCache.some(function(x) { return String(x.id) === strId; })) {
        currentLogsCache = [r.email].concat(currentLogsCache);
      }
    }
    expandLogRowById(strId);
  } catch (e) {
    if (!expectedSeq || expectedSeq === logsFetchSeq) {
      loadErrorToast('Error loading email #' + strId + ': ' + e.message);
    }
  }
}

function renderLogs(emails) {
  const tb = document.getElementById('logs-body');
  if (!emails.length) {
    tb.innerHTML = '<tr role="row"><td role="cell" colspan="7"><div class="empty-state"><div style="font-weight:600;font-size:14px;color:var(--text-primary);margin-bottom:4px;">No Logs Found</div><div style="font-size:12.5px;color:var(--text-muted);">No records matched your search query.</div></div></td></tr>';
    return;
  }
  tb.innerHTML = emails.map(e => renderLogRow(e, 'log-', 7)).join('');
}

function applyLogsFilter(btn) {
  if (!consumeMetaFilterInput()) return;
  logsPage = 0;
  logsShownPage = 0;
  activeLogEmailId = null;
  syncLogsUrl(true);
  fetchLogs(btn);
}
function resetLogsFilter() {
  document.getElementById('lf-q').value = '';
  document.getElementById('lf-status').value = '';
  syncCustomSelect('lf-status');
  document.getElementById('lf-prio').value = '';
  syncCustomSelect('lf-prio');
  document.getElementById('lf-meta').value = '';
  logsMetaFilters = [];
  renderMetaFilterChips();
  const resetBtn = document.getElementById('btn-lf-reset');
  if (resetBtn) resetBtn.style.display = 'none';
  logsPage = 0;
  logsShownPage = 0;
  activeLogEmailId = null;
  syncLogsUrl(true);
  fetchLogs();
}
function prevLogs() { if (logsPage > 0) { logsPage--; activeLogEmailId = null; syncLogsUrl(true); fetchLogs(); } }
function nextLogs() { logsPage++; activeLogEmailId = null; syncLogsUrl(true); fetchLogs(); }

// ── Accordion Inspection Drawer ────────────────────────────
const EMAIL_PREVIEW_SANDBOX = 'allow-popups allow-popups-to-escape-sandbox';
const EMAIL_PREVIEW_CSP = "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'";
const drawerRawHtml = Object.create(null);

// Rely on the opaque-origin iframe sandbox (no allow-same-origin, no allow-scripts,
// no allow-forms, no allow-top-navigation) plus a strict meta CSP rather than a
// regex <script> stripper, which is easily bypassed and can mangle legitimate content.
function buildEmailPreviewSrcdoc(rawPayload, isHtml) {
  const body = isHtml
    ? String(rawPayload || '')
    : '<pre style="margin:0;padding:12px;white-space:pre-wrap;word-break:break-word;font-family:-apple-system,BlinkMacSystemFont,sans-serif;font-size:14px;line-height:1.5;color:#111;">'
      + esc(rawPayload || '(no payload available)')
      + '</pre>';
  return '<!DOCTYPE html><html><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="' + EMAIL_PREVIEW_CSP + '">'
    + '<base target="_blank">'
    + '</head><body>'
    + body
    + '</body></html>';
}

function renderLogRow(e, pfx, cols) {
  const to = Array.isArray(e.to) ? e.to.join(', ') : (e.to || '—');
  const bid = pfx + esc(e.id);
  const jsonString = esc(JSON.stringify(e, null, 2));
  const latency = (e.updated_at && e.created_at) ? Math.max(14, e.updated_at - e.created_at) : 38;
  const hasHtmlBody = Boolean(e.html_body);
  const rawPayload = e.html_body || e.text_body || '(no payload available)';
  drawerRawHtml[bid] = e.html_body || e.text_body || '';
  const previewSrcdoc = buildEmailPreviewSrcdoc(rawPayload, hasHtmlBody);
  const attachments = Array.isArray(e.attachments) ? e.attachments : [];
  const attachCount = attachments.length;
  logEmailCache[String(e.id)] = e;

  // Build attachments panel HTML
  let attachHtml = '';
  if (attachCount > 0) {
    const attItems = attachments.map(function(a, i) {
      const approxBytes = Number(a.size) || 0;
      const sizeStr = approxBytes < 1024 ? approxBytes + ' B'
                    : approxBytes < 1024 * 1024 ? (approxBytes / 1024).toFixed(1) + ' KB'
                    : (approxBytes / (1024 * 1024)).toFixed(1) + ' MB';
      const mime = esc(a.mimeType || 'application/octet-stream');
      const fname = esc(a.filename || 'attachment-' + (i + 1));
      return '<div style="display:flex;align-items:center;gap:10px;padding:8px 10px;background:var(--bg-card);border:1px solid var(--border);border-radius:6px;margin-bottom:6px;">'
           + '<span style="font-size:22px;line-height:1;">📎</span>'
           + '<div style="flex:1;min-width:0;">'
           + '<div style="font-weight:500;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + fname + '</div>'
           + '<div style="font-size:11px;color:var(--text-muted);">' + mime + ' · ' + sizeStr + '</div>'
           + '</div>'
           + '<button class="btn-subtle" style="height:24px;font-size:11px;padding:0 8px;flex-shrink:0;" onclick="event.stopPropagation();downloadAttachment(\\'' + esc(e.id) + '\\',' + i + ',this)" title="Download">↓ Download</button>'
           + '</div>';
    }).join('');
    attachHtml = '<div style="padding-top:4px;">' + attItems + '</div>';
  } else {
    attachHtml = '<div style="padding:16px;color:var(--text-muted);font-size:13px;">No attachments on this email.</div>';
  }

  const attBadge = attachCount > 0
    ? ' <span style="display:inline-flex;align-items:center;gap:3px;background:var(--accent-muted,rgba(99,102,241,0.12));color:var(--accent,#6366f1);border-radius:10px;padding:1px 7px;font-size:10.5px;font-weight:600;vertical-align:middle;">📎 ' + attachCount + '</span>'
    : '';

  const subject = e.subject || '(no subject)';
  const cell = (name, label, content) => '<td role="cell" class="c-' + name + '" data-label="' + label + '"><div>' + content + '</div></td>';

  // The row shortens long texts; the opened mail has them in full. A click on the button reaches the row.
  return '<tr role="row" onclick="toggleDetail(\\'' + esc(e.id) + '\\',\\'' + pfx + '\\')">'
    + '<td role="cell" class="c-caret"><button type="button" class="caret-btn" id="caret-' + bid + '" aria-expanded="false" aria-controls="detail-' + bid + '" aria-label="' + esc(subject) + '">▶</button></td>'
    + cell('to', 'Recipient', '<span class="mono clamp-2" style="font-weight:500">' + esc(to) + '</span>')
    + cell('subject', 'Subject', '<div class="subject-line"><span class="clamp-2">' + (pbadge(e.priority) ? pbadge(e.priority) + '&nbsp;' : '') + esc(subject) + '</span>' + attBadge + '</div>' + metaChips(e.metadata, 3, true))
    + cell('status', 'Status', sbadge(e))
    + cell('circuit', 'Circuit', tbadge(e.provider_used || 'auto'))
    + (cols === 7 ? cell('attempts', 'Failed attempts', '<span class="mono" style="font-size:12.5px">' + (e.attempts || 0) + '</span>') : '')
    + cell('time', 'Time (local)', '<span class="mono" style="font-size:12px;color:var(--text-muted)">' + fmt(e.created_at) + '</span>')
  + '</tr>'
  + '<tr role="row" id="detail-' + bid + '" class="detail-row" style="display:none">'
    + '<td role="cell" colspan="' + cols + '"><div class="drawer-body" onclick="event.stopPropagation()">'
      + '<div class="drawer-meta-grid">'
        + '<div class="meta-card wide">'
          + '<div class="meta-k">Recipient</div>'
          + '<div class="meta-v">' + escWrap(to) + '</div>'
        + '</div>'
        + '<div class="meta-card wide">'
          + '<div class="meta-k">Subject</div>'
          + '<div class="meta-v">' + escWrap(subject) + '</div>'
        + '</div>'
        + '<div class="meta-card">'
          + '<div class="meta-k">Transmission ID</div>'
          + '<div class="meta-v" style="display:flex;align-items:center;justify-content:space-between;gap:6px;">'
            + '<span>' + escWrap(e.id) + '</span>'
            + '<button class="btn-subtle" style="height:22px;padding:0 6px;font-size:11px;" onclick="copyVal(\\'' + esc(e.id) + '\\', this)">Copy</button>'
          + '</div>'
        + '</div>'
        + '<div class="meta-card">'
          + '<div class="meta-k">Status</div>'
          + '<div class="meta-v">' + sbadge(e) + '</div>'
        + '</div>'
        + '<div class="meta-card">'
          + '<div class="meta-k">Execution Latency</div>'
          + '<div class="meta-v">' + latency + 'ms</div>'
        + '</div>'
        + '<div class="meta-card">'
          + '<div class="meta-k">Provider Routed</div>'
          + '<div class="meta-v">' + escWrap(e.provider_used || 'auto') + '</div>'
        + '</div>'
        + '<div class="meta-card">'
          + '<div class="meta-k">Failed attempts</div>'
          + '<div class="meta-v">' + (e.attempts || 0) + '</div>'
        + '</div>'
        + drawerExtraCards(e)
      + '</div>'
      + drawerExtraSections(e, bid)
      + errorBox(e)
      + '<div>'
        + '<div class="drawer-tabs">'
          + '<button class="drawer-tab active" onclick="switchBodyTab(event,\\'' + bid + '\\',\\'preview\\')">HTML Preview</button>'
          + '<button class="drawer-tab" onclick="switchBodyTab(event,\\'' + bid + '\\',\\'raw\\')">Raw Payload</button>'
          + (attachCount > 0 ? '<button class="drawer-tab" onclick="switchBodyTab(event,\\'' + bid + '\\',\\'attachments\\')">📎 Attachments (' + attachCount + ')</button>' : '')
          + '<button class="drawer-tab" onclick="switchBodyTab(event,\\'' + bid + '\\',\\'json\\')">JSON Inspector</button>'
          + '<div style="margin-left:auto;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">'
            + '<button class="btn-subtle" style="height:24px;font-size:11px;padding:0 8px;" onclick="toggleDrawerExpand(\\'' + bid + '\\', this)" title="Toggle expanded height">⤢ Expand</button>'
            + '<button class="btn-subtle" style="height:24px;font-size:11px;padding:0 8px;" onclick="openDrawerPreview(\\'' + bid + '\\')" title="Open HTML in new tab">↗ Pop-out</button>'
            + '<button class="btn-subtle" style="height:24px;font-size:11px;padding:0 8px;" onclick="copyDrawerHtml(\\'' + bid + '\\', this)">Copy HTML</button>'
            + '<button class="btn-subtle" style="height:24px;font-size:11px;padding:0 8px;" onclick="copyDrawerJson(\\'' + bid + '\\', this)">Copy JSON</button>'
          + '</div>'
        + '</div>'
        + '<div id="' + bid + '-preview" style="padding-top:4px;"><iframe id="iframe-' + bid + '" class="drawer-frame" sandbox="' + EMAIL_PREVIEW_SANDBOX + '" referrerpolicy="no-referrer" srcdoc="' + esc(previewSrcdoc) + '"></iframe></div>'
        + '<div id="' + bid + '-raw" style="display:none;padding-top:4px;"><div class="drawer-code">' + esc(e.html_body || e.text_body || '(empty payload)') + '</div></div>'
        + '<div id="' + bid + '-attachments" style="display:none;padding-top:4px;">' + attachHtml + '</div>'
        + '<div id="' + bid + '-json" style="display:none;padding-top:4px;"><div class="drawer-code">' + jsonString + '</div></div>'
      + '</div>'
    + '</div></td>'
  + '</tr>';
}

// What went wrong, and "Send again" once Unsent has given up. Below 3 attempts it has not (src/retry.ts).
function errorBox(e) {
  const text = e.error_message || e.error;
  const givenUp = e.status === 'failed' && e.attempts >= 3;
  const expired = e.expires_at && e.expires_at <= Date.now();
  if (!text && !givenUp) return '';
  const label = e.status === 'failed' ? 'Error:' : e.status === 'queued' ? 'Last try:' : 'Status:';
  return '<div class="error-box' + (e.status === 'failed' ? ' failed' : '') + '">'
    + '<div class="error-box-text"><b>' + label + '</b> ' + escWrap(text || 'No details stored') + '</div>'
    + (givenUp && !expired ? '<button class="btn-subtle" onclick="event.stopPropagation();sendEmailAgain(\\'' + esc(e.id) + '\\',this)">Send again</button>' : '')
    + '</div>';
}

const sendAgainRunning = Object.create(null);
async function sendEmailAgain(id, btn) {
  const e = logEmailCache[String(id)];
  if (!e || sendAgainRunning[id]) return;
  sendAgainRunning[id] = true;
  setBtnBusy(btn, true, 'Sending…');
  const ask = function(confirmed) {
    return api('/api/emails/' + encodeURIComponent(id) + '/send-again', {
      method: 'POST',
      body: confirmed ? { updated_at: e.updated_at, confirm_uncertain: true } : { updated_at: e.updated_at }
    });
  };
  try {
    let r = await ask(false);
    // The server decides whether the email may already have arrived.
    if (r.code === 'delivery_uncertain') {
      const ok = await showConfirmModal({
        title: 'This email may already have arrived',
        message: 'Unsent cannot tell whether the provider accepted this email. If it did, sending it again can deliver it a second time. '
          + 'Check in your provider account first, and send again only if it is not there.',
        confirmLabel: 'Send again anyway',
        danger: true
      });
      if (!ok) return;
      r = await ask(true);
    }
    if (r.error) toast(failureText(r, 'send', ''), false);
    else toast('Email queued to be sent again');
    // Also after a refusal: then the email has changed since this list was loaded.
    if (document.getElementById('v-logs').classList.contains('active')) await fetchLogs();
    else await fetchDash();
  } catch (err) {
    toast(UNCONFIRMED_TEXT.send, false);
  } finally {
    delete sendAgainRunning[id];
    setBtnBusy(btn, false);
  }
}

// The logs list only carries attachment metadata, so fetch the full email for the bytes.
async function downloadAttachment(emailId, idx, btn) {
  const label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try {
    const r = await api('/api/emails/' + encodeURIComponent(emailId));
    if (r && r.error) {
      toast('Download failed: ' + errText(r), false);
      return;
    }
    const att = r && r.email && Array.isArray(r.email.attachments) ? r.email.attachments[idx] : null;
    if (!att || !att.content) {
      toast('Attachment not available', false);
      return;
    }
    const binaryStr = atob(att.content);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
    const blob = new Blob([bytes], { type: att.mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = att.filename || 'attachment';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } catch (err) {
    console.error('Download failed:', err);
    toast('Download failed', false);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

function switchBodyTab(ev, bid, tab) {
  ev.target.closest('.drawer-body').querySelectorAll('.drawer-tab').forEach(t => t.classList.remove('active'));
  ev.target.classList.add('active');
  document.getElementById(bid + '-preview').style.display = tab === 'preview' ? '' : 'none';
  document.getElementById(bid + '-raw').style.display = tab === 'raw' ? '' : 'none';
  const attEl = document.getElementById(bid + '-attachments');
  if (attEl) attEl.style.display = tab === 'attachments' ? '' : 'none';
  document.getElementById(bid + '-json').style.display = tab === 'json' ? '' : 'none';
}

function toggleDrawerExpand(bid, btn) {
  const ifr = document.getElementById('iframe-' + bid);
  const rawEl = document.querySelector('#' + bid + '-raw .drawer-code');
  const jsonEl = document.querySelector('#' + bid + '-json .drawer-code');

  const isExpanded = btn ? btn.getAttribute('data-expanded') === 'true' : (ifr && ifr.classList.contains('expanded'));
  const nextExpanded = !isExpanded;

  if (btn) {
    btn.setAttribute('data-expanded', nextExpanded ? 'true' : 'false');
    btn.textContent = nextExpanded ? '⤡ Compact' : '⤢ Expand';
    btn.title = nextExpanded ? 'Collapse to standard height' : 'Toggle expanded height';
  }

  if (ifr) {
    if (nextExpanded) {
      ifr.classList.add('expanded');
      ifr.style.height = '900px';
    } else {
      ifr.classList.remove('expanded');
      ifr.style.height = '540px';
    }
  }

  if (rawEl) rawEl.style.maxHeight = nextExpanded ? '900px' : '540px';
  if (jsonEl) jsonEl.style.maxHeight = nextExpanded ? '900px' : '540px';
}

function openDrawerPreview(bid) {
  const ifr = document.getElementById('iframe-' + bid);
  if (!ifr) return;
  const srcdoc = ifr.getAttribute('srcdoc') || '';
  const outerCsp = "default-src 'none'; style-src 'unsafe-inline'; frame-src 'self'";
  const outerHtml = '<!DOCTYPE html><html><head><meta charset="utf-8">'
    + '<meta http-equiv="Content-Security-Policy" content="' + outerCsp + '">'
    + '<title>Email Preview</title>'
    + '<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#fff;}'
    + 'iframe{border:0;width:100%;height:100%;display:block;}</style>'
    + '</head><body>'
    + '<iframe sandbox="' + EMAIL_PREVIEW_SANDBOX + '" referrerpolicy="no-referrer" srcdoc="' + esc(srcdoc) + '"></iframe>'
    + '</body></html>';
  try {
    const blob = new Blob([outerHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) {
    console.error('Failed to open preview window', e);
  }
}

function copyDrawerJson(bid, btn) {
  const container = document.getElementById(bid + '-json');
  if (!container) return;
  const codeEl = container.querySelector('.drawer-code');
  const text = codeEl ? codeEl.textContent : '';
  copyVal(text, btn);
}

function copyDrawerHtml(bid, btn) {
  if (Object.prototype.hasOwnProperty.call(drawerRawHtml, bid)) {
    copyCredValue(drawerRawHtml[bid], btn);
    return;
  }
  const rawEl = document.querySelector('#' + bid + '-raw .drawer-code');
  const html = rawEl ? (rawEl.textContent || '') : '';
  copyCredValue(html, btn);
}

function toggleDetail(id, pfx = '') {
  const bid = pfx + id;
  const dr = document.getElementById('detail-' + bid);
  const cr = document.getElementById('caret-' + bid);
  if (!dr) return;
  const opening = dr.style.display === 'none';
  dr.style.display = opening ? '' : 'none';
  if (cr) setCaret(cr, opening);
  if (opening) loadDrawerEvents(id, bid);
  if (pfx === 'log-') {
    if (opening) {
      activeLogEmailId = String(id);
    } else if (String(activeLogEmailId) === String(id)) {
      let nextOpen = null;
      document.querySelectorAll('#logs-body tr.detail-row').forEach(function(row) {
        if (row.style.display !== 'none') {
          nextOpen = row.id.replace(/^detail-log-/, '');
        }
      });
      activeLogEmailId = nextOpen;
    }
    syncLogsUrl(true);
  }
}

// ── Export CSV & JSONL ─────────────────────────────────────
function sanitizeCsvCell(val) {
  if (val === null || val === undefined) return '""';
  let str = typeof val === 'object' ? JSON.stringify(val) : String(val);
  const dangerous = ['=', '+', '-', '@', String.fromCharCode(9), String.fromCharCode(13)];
  if (str.length > 0 && dangerous.indexOf(str.charAt(0)) !== -1) str = "'" + str;
  return '"' + str.replace(/"/g, '""') + '"';
}

function exportCsv(emails) {
  if (!emails || !emails.length) { toast('No logs available to export', false); return; }
  const headers = ['ID', 'Date', 'Status', 'Recipient', 'Subject', 'Provider', 'From', 'Attempts', 'Error', 'Priority', 'Metadata', 'API Key'];
  const headerRow = headers.map(sanitizeCsvCell).join(',');
  const rows = emails.map(e => {
    const to = Array.isArray(e.to) ? e.to.join(', ') : (e.to || '');
    return [
      sanitizeCsvCell(e.id),
      sanitizeCsvCell(e.created_at ? new Date(e.created_at).toISOString() : ''),
      sanitizeCsvCell(e.status),
      sanitizeCsvCell(to),
      sanitizeCsvCell(e.subject || ''),
      sanitizeCsvCell(e.provider_used || ''),
      sanitizeCsvCell(e.from_email || ''),
      sanitizeCsvCell(e.attempts || 0),
      sanitizeCsvCell(e.error_message || e.error || ''),
      sanitizeCsvCell(e.priority || 'normal'),
      sanitizeCsvCell(e.metadata && Object.keys(e.metadata).length ? e.metadata : ''),
      sanitizeCsvCell(e.api_key_id || '')
    ].join(',');
  });
  const newline = String.fromCharCode(13, 10);
  const bom = String.fromCharCode(0xFEFF);
  const blob = new Blob([bom + [headerRow, ...rows].join(newline)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'unsent_logs_' + (new Date().toISOString().slice(0, 10)) + '.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Logs exported to CSV');
}

function exportJsonl(emails) {
  if (!emails || !emails.length) { toast('No logs available to export', false); return; }
  const nl = String.fromCharCode(10);
  const content = emails.map(e => JSON.stringify(e)).join(nl) + nl;
  const blob = new Blob([content], { type: 'application/x-ndjson;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'unsent_logs_' + (new Date().toISOString().slice(0, 10)) + '.jsonl';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Logs exported to JSONL');
}

// ── Developer Hub & API Docs Logic ─────────────────────────
async function fetchKeys() {
  const sessionToken = sessionStorage.getItem('unsent_session_token');
  if (!sessionToken && !authToken) return;
  try {
    const res = await api('/api/keys');
    if (res && res.api_key) {
      serverApiKey = res.api_key;
      serverApiSecret = res.api_secret || '';
      serverSecurityMode = res.security_mode || 'full';
      serverBaseUrl = res.base_url || window.location.origin || 'https://unsent.example.com';
    }
  } catch (e) {
    console.warn('Could not fetch server keys:', e);
  }
  renderCredentialsCard();
  renderDocCodeSnippets();
}

function renderCredentialsCard() {
  const el = document.getElementById('creds-container');
  if (!el) return;
  const sessionToken = sessionStorage.getItem('unsent_session_token');
  const key = serverApiKey || authToken || '';
  const sec = serverApiSecret || authSecret || '';
  const url = serverBaseUrl || window.location.origin || 'https://unsent.example.com';

  if (!sessionToken && !key) {
    el.innerHTML = '<div class="creds-unauth-box">' +
      '<div style="display:flex;align-items:center;gap:12px;">' +
        '<span style="font-size:24px;">🔒</span>' +
        '<div>' +
          '<div style="font-weight:600;font-size:14px;color:var(--text-primary);margin-bottom:2px;">Developer Credentials Protected</div>' +
          '<div style="font-size:12.5px;color:var(--text-muted);">Sign in with administrator credentials to inspect your environment secrets, reveal API keys, and auto-populate all code templates.</div>' +
        '</div>' +
      '</div>' +
      '<button class="btn-action-primary" style="height:36px;font-size:13px;padding:0 16px;white-space:nowrap;" id="btn-unauth-login">Sign In to Reveal Credentials</button>' +
    '</div><div style="margin-bottom:24px;"></div>';
    const bLog = document.getElementById('btn-unauth-login');
    if (bLog) bLog.onclick = function() { document.getElementById('auth-overlay').style.display = ''; };
    return;
  }

  el.innerHTML = '<div class="creds-card">' +
    '<div class="creds-header">' +
      '<div class="creds-title">' +
        '<span>Active Environment Credentials</span>' +
        '<span class="status-tag tag-dispatched" style="font-size:11px;padding:2px 8px;"><span class="tag-dot">●</span>Authenticated Session</span>' +
      '</div>' +
      '<span style="font-size:12px;color:var(--text-muted);">Security Mode: <strong style="color:var(--text-primary);font-family:var(--font-mono);">' + esc(serverSecurityMode) + '</strong></span>' +
    '</div>' +
    '<div class="creds-grid">' +
      '<div class="creds-item">' +
        '<span class="creds-label">Endpoint Base URL</span>' +
        '<div class="creds-input-row">' +
          '<input type="text" class="creds-input mono" readonly value="' + esc(url) + '" id="cred-url">' +
          '<div class="creds-actions">' +
            '<button class="creds-btn" id="btn-copy-url">Copy</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="creds-item">' +
        '<span class="creds-label">API Key (X-API-Key)</span>' +
        '<div class="creds-input-row">' +
          '<input type="password" class="creds-input mono" readonly value="' + esc(key) + '" id="cred-key">' +
          '<div class="creds-actions">' +
            '<button class="creds-btn" id="btn-toggle-key">Reveal</button>' +
            '<button class="creds-btn" id="btn-copy-key">Copy</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="creds-item">' +
        '<span class="creds-label">HMAC Secret (API_SECRET)</span>' +
        '<div class="creds-input-row">' +
          '<input type="password" class="creds-input mono" readonly value="' + esc(sec || 'Not configured in env') + '" id="cred-sec"' + (sec ? '' : ' disabled') + '>' +
          '<div class="creds-actions">' +
            (sec ? '<button class="creds-btn" id="btn-toggle-sec">Reveal</button><button class="creds-btn" id="btn-copy-sec">Copy</button>' : '<span style="font-size:11px;color:var(--text-muted);display:flex;align-items:center;padding:0 6px;">Optional</span>') +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px;padding-top:12px;border-top:1px solid var(--border-subtle);">' +
      '<label class="creds-toggle-row" style="margin:0;">' +
        '<input type="checkbox" id="chk-inject-keys" ' + (injectKeysInDocs ? 'checked' : '') + ' style="accent-color:var(--border-focus);cursor:pointer;width:15px;height:15px;">' +
        '<span>Auto-populate all code examples below with my active credentials</span>' +
      '</label>' +
    '</div>' +
  '</div>';

  const bUrl = document.getElementById('btn-copy-url');
  if (bUrl) bUrl.onclick = function() { copyCredValue(url, this); };
  const bKey = document.getElementById('btn-copy-key');
  if (bKey) bKey.onclick = function() { copyCredValue(key, this); };
  const bSec = document.getElementById('btn-copy-sec');
  if (bSec) bSec.onclick = function() { copyCredValue(sec, this); };
  const bTogKey = document.getElementById('btn-toggle-key');
  if (bTogKey) bTogKey.onclick = function() { toggleMask('cred-key', 'btn-toggle-key'); };
  const bTogSec = document.getElementById('btn-toggle-sec');
  if (bTogSec) bTogSec.onclick = function() { toggleMask('cred-sec', 'btn-toggle-sec'); };
  const chk = document.getElementById('chk-inject-keys');
  if (chk) chk.onchange = function() { toggleKeyInjection(this.checked); };
}

function toggleMask(inputId, btnId) {
  const inp = document.getElementById(inputId);
  const btn = document.getElementById(btnId);
  if (!inp || !btn) return;
  if (inp.type === 'password') {
    inp.type = 'text';
    btn.textContent = 'Hide';
  } else {
    inp.type = 'password';
    btn.textContent = 'Reveal';
  }
}

function copyCredValue(val, btn) {
  if (!val) return;
  navigator.clipboard.writeText(val).then(() => {
    const orig = btn.textContent;
    btn.textContent = 'Copied! ✓';
    setTimeout(() => { btn.textContent = orig; }, 2000);
  });
}

function toggleKeyInjection(checked) {
  injectKeysInDocs = checked;
  renderDocCodeSnippets();
}

function switchDocsSubTab(tab, updateHistory) {
  if (typeof updateHistory === 'undefined') updateHistory = true;
  activeDocsSubTab = tab;
  try {
    localStorage.setItem('unsent_docs_subtab', tab);
  } catch (e) {}

  ['sdks', 'templates', 'reference'].forEach(function(t) {
    const b = document.getElementById('dtab-' + t);
    const s = document.getElementById('docs-sec-' + t);
    if (b) b.classList.toggle('active', t === tab);
    if (s) s.style.display = t === tab ? '' : 'none';
  });
  if (tab === 'sdks') renderDocCodeSnippets();
  if (tab === 'templates') renderEmailTemplates();
  if (tab === 'reference') renderApiReference();

  const docsEl = document.getElementById('v-docs');
  if (updateHistory && docsEl && docsEl.classList.contains('active')) {
    const targetHash = tab === 'sdks' ? '#docs' : '#docs/' + tab;
    if (window.location.hash !== targetHash) {
      history.pushState({ viewId: 'v-docs', docsSubTab: tab }, '', targetHash);
    }
  }
}

function switchLangTab(lang) {
  activeLangTab = lang;
  try {
    localStorage.setItem('unsent_active_lang', lang);
  } catch (e) {}
  document.querySelectorAll('.lang-tab').forEach(function(b) {
    b.classList.toggle('active', b.id === 'ltab-' + lang);
  });
  renderDocCodeSnippets();
}

// ── Code Snippets & Signing Generators ─────────────────────
let showKeysInSnippets = false;

function toggleSnippetKeys() {
  showKeysInSnippets = !showKeysInSnippets;
  renderDocCodeSnippets();
}

function getCreds(withRealKeys) {
  const hasCreds = injectKeysInDocs && (serverApiKey || authToken);
  const realKey = hasCreds ? (serverApiKey || authToken) : 'YOUR_API_KEY';
  const realSec = (hasCreds && (serverApiSecret || authSecret)) ? (serverApiSecret || authSecret) : 'YOUR_HMAC_SECRET';
  const maskedKey = '••••••••••••••••••••••••••••••••';
  const maskedSec = '••••••••••••••••••••••••••••••••';
  const defaultUrl = (window.location.origin && !window.location.origin.includes('localhost') && !window.location.origin.includes('127.0.0.1'))
    ? window.location.origin
    : 'https://unsent.example.com';
  const url = (serverBaseUrl && !serverBaseUrl.includes('localhost') && !serverBaseUrl.includes('127.0.0.1'))
    ? serverBaseUrl
    : defaultUrl;

  const activeProvs = (Array.isArray(provsCache) ? provsCache : []).filter(p => p && p.is_active);
  const defaultProv = activeProvs.find(p => p.is_default) || activeProvs[0] || (provsCache && provsCache[0]) || null;
  const targetProviderId = defaultProv ? defaultProv.id : 'resend_marketing';
  const targetProviderName = defaultProv ? defaultProv.name : 'Resend Marketing';

  return {
    url: url,
    key: withRealKeys ? realKey : maskedKey,
    sec: withRealKeys ? realSec : maskedSec,
    realKey: realKey,
    realSec: realSec,
    targetProviderId: targetProviderId,
    targetProviderName: targetProviderName,
    providers: provsCache || []
  };
}

const SNIPPET_GENERATORS = {
  'curl-signed': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const SQ = String.fromCharCode(39);
    const BS = String.fromCharCode(92);
    return [
      '#!/usr/bin/env bash',
      'set -e',
      '',
      '# ── 1. Configuration & Credentials ──────────────────────────',
      'UNSENT_URL="' + c.url + '/api/send"',
      'API_KEY="' + c.key + '"',
      'API_SECRET="' + c.sec + '"',
      '',
      '# ── 2. Request Body (Raw JSON) ──────────────────────────────',
      '# Use a unique idempotency_key per logical email (e.g. your order ID). Resending the same key',
      '# within 24 hours returns the original email instead of sending a second one.',
      'BODY=' + SQ + '{',
      '  "to": "customer@example.com",',
      '  "subject": "Production Signed Dispatch",',
      '  "html": "<h2>Order Confirmed</h2><p>Your delivery has been queued at the edge.</p>",',
      '  "idempotency_key": "order-8492-confirmation",',
      '  "from_name": "Unsent System"',
      '}' + SQ,
      '',
      '# ── 3. Timestamp & Replay-Protection Nonce ──────────────────',
      'TIMESTAMP=$(date +%s)',
      'NONCE=$(openssl rand -hex 16)',
      '',
      '# ── 4. Cryptographic Body Hash (SHA-256 Hex) ────────────────',
      'BODY_HASH=$(printf "%s" "$BODY" | openssl dgst -sha256 | awk ' + SQ + '{print $NF}' + SQ + ')',
      '',
      '# ── 5. Canonical Message & HMAC-SHA256 Signature ────────────',
      '# Format: <timestamp>' + BS + 'n<nonce>' + BS + 'n<bodyHash>',
      'CANONICAL_MSG=$(printf "%s' + BS + 'n%s' + BS + 'n%s" "$TIMESTAMP" "$NONCE" "$BODY_HASH")',
      'SIGNATURE="sha256=$(printf "%s" "$CANONICAL_MSG" | openssl dgst -sha256 -hmac "$API_SECRET" | awk ' + SQ + '{print $NF}' + SQ + ')"',
      '',
      '# ── 6. Execute POST Request with All 5 Required Headers ─────',
      'curl -X POST "$UNSENT_URL" ' + BS,
      '  -H "Content-Type: application/json" ' + BS,
      '  -H "X-API-Key: $API_KEY" ' + BS,
      '  -H "X-Timestamp: $TIMESTAMP" ' + BS,
      '  -H "X-Nonce: $NONCE" ' + BS,
      '  -H "X-Signature: $SIGNATURE" ' + BS,
      '  -d "$BODY"'
    ].join(NL);
  },

  'curl-provider': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const SQ = String.fromCharCode(39);
    const BS = String.fromCharCode(92);
    const provId = c.targetProviderId || 'resend_marketing';
    return [
      '#!/usr/bin/env bash',
      'set -e',
      '',
      '# ── 1. Configuration & Credentials ──────────────────────────',
      'UNSENT_URL="' + c.url + '/api/send"',
      'API_KEY="' + c.key + '"',
      'API_SECRET="' + c.sec + '"',
      'TARGET_PROVIDER="' + provId + '"',
      '',
      '# ── 2. Request Body with Targeted Provider Circuit ──────────',
      '# METHOD A (Recommended): Payload Routing via "provider_id"',
      '# The provider is covered by the body hash; uses standard 3-line HMAC signing.',
      'BODY=' + SQ + '{',
      '  "to": "customer@example.com",',
      '  "subject": "Targeted Circuit Dispatch",',
      '  "html": "<h2>Order Confirmed</h2><p>Dispatched via ' + provId + '.</p>",',
      '  "provider_id": "' + provId + '",',
      '  "from_name": "Unsent System"',
      '}' + SQ,
      '',
      '# ── 3. Timestamp & Replay-Protection Nonce ──────────────────',
      'TIMESTAMP=$(date +%s)',
      'NONCE=$(openssl rand -hex 16)',
      '',
      '# ── 4. Cryptographic Body Hash (SHA-256 Hex) ────────────────',
      'BODY_HASH=$(printf "%s" "$BODY" | openssl dgst -sha256 | awk ' + SQ + '{print $NF}' + SQ + ')',
      '',
      '# ── 5. Standard 3-line Canonical Message & HMAC Signature ────',
      '# Format: <timestamp>' + BS + 'n<nonce>' + BS + 'n<bodyHash>',
      'CANONICAL_MSG=$(printf "%s' + BS + 'n%s' + BS + 'n%s" "$TIMESTAMP" "$NONCE" "$BODY_HASH")',
      'SIGNATURE="sha256=$(printf "%s" "$CANONICAL_MSG" | openssl dgst -sha256 -hmac "$API_SECRET" | awk ' + SQ + '{print $NF}' + SQ + ')"',
      '',
      '# ── 6. Execute POST Request ─────────────────────────────────',
      'curl -X POST "$UNSENT_URL" ' + BS,
      '  -H "Content-Type: application/json" ' + BS,
      '  -H "X-API-Key: $API_KEY" ' + BS,
      '  -H "X-Timestamp: $TIMESTAMP" ' + BS,
      '  -H "X-Nonce: $NONCE" ' + BS,
      '  -H "X-Signature: $SIGNATURE" ' + BS,
      '  -d "$BODY"',
      '',
      '# ─────────────────────────────────────────────────────────────',
      '# METHOD B (Alternative): Header-Bound Routing via X-Provider-Id',
      '# If you pass "X-Provider-Id: <id>" header instead of JSON body:',
      '# Unsent strictly requires binding "provider:<id>" in line 3 of the HMAC:',
      '#   CANONICAL_HDR=$(printf "%s' + BS + 'n%s' + BS + 'nprovider:%s' + BS + 'n%s" "$TIMESTAMP" "$NONCE" "$TARGET_PROVIDER" "$BODY_HASH")',
      '#   SIG_HDR="sha256=$(printf "%s" "$CANONICAL_HDR" | openssl dgst -sha256 -hmac "$API_SECRET" | awk ' + SQ + '{print $NF}' + SQ + ')"',
      '#   curl -X POST "$UNSENT_URL" -H "X-Provider-Id: $TARGET_PROVIDER" -H "X-Signature: $SIG_HDR" ...',
      '# ─────────────────────────────────────────────────────────────'
    ].join(NL);
  },

  'curl-status': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const BS = String.fromCharCode(92);
    return [
      '# Check Queue Telemetry & Health Statistics',
      'curl -X GET "' + c.url + '/api/status" ' + BS,
      '  -H "X-API-Key: ' + c.key + '"'
    ].join(NL);
  },

  'ts-signed': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const BS = String.fromCharCode(92);
    return [
      'import crypto from "node:crypto";',
      '',
      '// ── 1. Configuration ─────────────────────────────────────────',
      'const UNSENT_URL = "' + c.url + '/api/send";',
      'const API_KEY = process.env.UNSENT_API_KEY || "' + c.key + '";',
      'const API_SECRET = process.env.UNSENT_API_SECRET || "' + c.sec + '";',
      '',
      '// ── 2. Payload Definition ────────────────────────────────────',
      'const payload = {',
      '  to: "customer@example.com",',
      '  subject: "Welcome to the Platform",',
      '  html: "<h1>Account Activated</h1><p>Your subscription is now live.</p>",',
      '  // Use a unique idempotency_key per logical email (e.g. your order ID).',
      '  // Resending the same key within 24 hours returns the original email instead of sending a second one.',
      '  idempotency_key: "order-8492-confirmation",',
      '  from_name: "Acme Operations"',
      '};',
      '',
      'const rawBody = JSON.stringify(payload);',
      'const timestamp = Math.floor(Date.now() / 1000).toString();',
      'const nonce = crypto.randomUUID();',
      '',
      '// ── 3. Cryptographic Body Hash & Canonical Signature ─────────',
      'const bodyHash = crypto.createHash("sha256").update(rawBody).digest("hex");',
      'const canonical = [timestamp, nonce, bodyHash].join("' + BS + 'n");',
      'const signature = "sha256=" + crypto.createHmac("sha256", API_SECRET).update(canonical).digest("hex");',
      '',
      '// ── 4. Dispatch Request with All 5 Required Headers ──────────',
      'const res = await fetch(UNSENT_URL, {',
      '  method: "POST",',
      '  headers: {',
      '    "Content-Type": "application/json",',
      '    "X-API-Key": API_KEY,',
      '    "X-Timestamp": timestamp,',
      '    "X-Nonce": nonce,',
      '    "X-Signature": signature',
      '  },',
      '  body: rawBody',
      '});',
      '',
      'if (!res.ok) {',
      '  const error = await res.json().catch(() => ({}));',
      '  throw new Error("Unsent dispatch failed (" + res.status + ", " + error.code + "): " + (error.reason || error.error || res.statusText));',
      '}',
      '',
      'const data = await res.json();',
      'console.log("Email queued successfully with ID:", data.id);'
    ].join(NL);
  },

  'ts-provider': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const BS = String.fromCharCode(92);
    const provId = c.targetProviderId || 'resend_marketing';
    return [
      'import crypto from "node:crypto";',
      '',
      '// ── Multi-Provider Circuit Targeting ──────────────────────────',
      '// Method A (Recommended): Set "provider_id" in JSON body (standard 3-line HMAC)',
      '// Method B: Pass "X-Provider-Id" header (requires 4-line canonical string binding)',
      '',
      'const UNSENT_URL = "' + c.url + '/api/send";',
      'const API_KEY = process.env.UNSENT_API_KEY || "' + c.key + '";',
      'const API_SECRET = process.env.UNSENT_API_SECRET || "' + c.sec + '";',
      'const TARGET_PROVIDER = "' + provId + '"; // Active provider circuit ID',
      '',
      'async function sendWithTargetedProvider(useHeaderRouting = false) {',
      '  const payload: Record<string, any> = {',
      '    to: "customer@example.com",',
      '    subject: "Targeted Circuit Dispatch",',
      '    html: "<h2>Circuit Routed Delivery</h2><p>Dispatched via ' + provId + '</p>",',
      '    from_name: "Acme Platform"',
      '  };',
      '',
      '  const headers: Record<string, string> = {',
      '    "Content-Type": "application/json",',
      '    "X-API-Key": API_KEY,',
      '  };',
      '',
      '  const timestamp = Math.floor(Date.now() / 1000).toString();',
      '  const nonce = crypto.randomUUID();',
      '  headers["X-Timestamp"] = timestamp;',
      '  headers["X-Nonce"] = nonce;',
      '',
      '  let canonical = "";',
      '  if (useHeaderRouting) {',
      '    // Method B: Header-Bound Routing (X-Provider-Id)',
      '    // Must bind "provider:<id>" into the 4-line HMAC canonical message',
      '    headers["X-Provider-Id"] = TARGET_PROVIDER;',
      '    const rawBody = JSON.stringify(payload);',
      '    const bodyHash = crypto.createHash("sha256").update(rawBody).digest("hex");',
      '    canonical = [timestamp, nonce, "provider:" + TARGET_PROVIDER, bodyHash].join("' + BS + 'n");',
      '    headers["X-Signature"] = "sha256=" + crypto.createHmac("sha256", API_SECRET).update(canonical).digest("hex");',
      '    return fetch(UNSENT_URL, { method: "POST", headers, body: rawBody });',
      '  } else {',
      '    // Method A: Payload Routing (Recommended)',
      '    // provider_id in JSON body is signed via bodyHash using standard 3-line HMAC',
      '    payload.provider_id = TARGET_PROVIDER;',
      '    const rawBody = JSON.stringify(payload);',
      '    const bodyHash = crypto.createHash("sha256").update(rawBody).digest("hex");',
      '    canonical = [timestamp, nonce, bodyHash].join("' + BS + 'n");',
      '    headers["X-Signature"] = "sha256=" + crypto.createHmac("sha256", API_SECRET).update(canonical).digest("hex");',
      '    return fetch(UNSENT_URL, { method: "POST", headers, body: rawBody });',
      '  }',
      '}',
      '',
      'const res = await sendWithTargetedProvider();',
      'const data = await res.json();',
      'console.log("Transmission Response (202 Accepted):", data);'
    ].join(NL);
  },

  'ts-helper': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const BS = String.fromCharCode(92);
    return [
      'import crypto from "node:crypto";',
      '',
      'export interface EmailOptions {',
      '  to: string | string[];',
      '  subject: string;',
      '  html: string;',
      '  text?: string;',
      '  from_name?: string;',
      '  from_email?: string;',
      '  cc?: string | string[];',
      '  bcc?: string | string[];',
      '  provider_id?: string;',
      '  idempotency_key?: string;',
      '  attachments?: { filename: string; content: string; mimeType?: string }[];',
      '}',
      '',
      'export async function sendEmail(opts: EmailOptions) {',
      '  const baseUrl = process.env.UNSENT_BASE_URL || "' + c.url + '";',
      '  const apiKey = process.env.UNSENT_API_KEY || "' + c.key + '";',
      '  const apiSecret = process.env.UNSENT_API_SECRET || "' + c.sec + '";',
      '',
      '  // Set once, so every retry carries the same key and the server can deduplicate.',
      '  const rawBody = JSON.stringify({ ...opts, idempotency_key: opts.idempotency_key ?? crypto.randomUUID() });',
      '  const bodyHash = crypto.createHash("sha256").update(rawBody).digest("hex");',
      '',
      '  for (let attempt = 1; attempt <= 3; attempt++) {',
      '    // Fresh timestamp, nonce and signature on every attempt; the body stays the same.',
      '    const timestamp = Math.floor(Date.now() / 1000).toString();',
      '    const nonce = crypto.randomUUID();',
      '    const canonical = [timestamp, nonce, bodyHash].join("' + BS + 'n");',
      '    const signature = "sha256=" + crypto.createHmac("sha256", apiSecret).update(canonical).digest("hex");',
      '',
      '    let res: Response;',
      '    try {',
      '      res = await fetch(baseUrl + "/api/send", {',
      '        method: "POST",',
      '        headers: {',
      '          "Content-Type": "application/json",',
      '          "X-API-Key": apiKey,',
      '          "X-Timestamp": timestamp,',
      '          "X-Nonce": nonce,',
      '          "X-Signature": signature',
      '        },',
      '        body: rawBody',
      '      });',
      '    } catch (networkError) {',
      '      if (attempt === 3) throw networkError;',
      '      await new Promise(r => setTimeout(r, attempt * 500));',
      '      continue;',
      '    }',
      '',
      '    if (res.ok) return res.json();',
      '',
      '    const error = await res.json().catch(() => ({}));',
      '    const message = "Unsent dispatch failed (" + res.status + ", " + error.code + "): " + (error.reason || error.error || res.statusText);',
      '    if (res.status < 500 || attempt === 3) throw new Error(message);',
      '    await new Promise(r => setTimeout(r, attempt * 500));',
      '  }',
      '}'
    ].join(NL);
  },

  'python-signed': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const SQ = String.fromCharCode(39);
    const BS = String.fromCharCode(92);
    return [
      'import hashlib',
      'import hmac',
      'import json',
      'import time',
      'import uuid',
      'import requests',
      '',
      '# ── 1. Configuration ─────────────────────────────────────────',
      'UNSENT_URL = "' + c.url + '/api/send"',
      'API_KEY = "' + c.key + '"',
      'API_SECRET = "' + c.sec + '"',
      '',
      '# ── 2. Payload Definition ────────────────────────────────────',
      'payload = {',
      '    "to": "customer@example.com",',
      '    "subject": "Order #8492 Processed",',
      '    "html": "<p>Your transaction has cleared successfully.</p>",',
      '    # Use a unique idempotency_key per logical email (e.g. your order ID).',
      '    # Resending the same key within 24 hours returns the original email instead of sending a second one.',
      '    "idempotency_key": "order-8492-confirmation",',
      '    "from_name": "Billing Service"',
      '}',
      '',
      '# Compact JSON (exact bytes used for body hash and transmission)',
      'raw_body = json.dumps(payload, separators=(",", ":"))',
      'timestamp = str(int(time.time()))',
      'nonce = str(uuid.uuid4())',
      '',
      '# ── 3. Cryptographic Body Hash & Canonical Signature ─────────',
      'body_hash = hashlib.sha256(raw_body.encode("utf-8")).hexdigest()',
      'canonical_message = "' + BS + 'n".join([timestamp, nonce, body_hash])',
      '',
      'signature = "sha256=" + hmac.new(',
      '    API_SECRET.encode("utf-8"),',
      '    canonical_message.encode("utf-8"),',
      '    hashlib.sha256',
      ').hexdigest()',
      '',
      '# ── 4. Dispatch Request with All 5 Required Headers ──────────',
      'headers = {',
      '    "Content-Type": "application/json",',
      '    "X-API-Key": API_KEY,',
      '    "X-Timestamp": timestamp,',
      '    "X-Nonce": nonce,',
      '    "X-Signature": signature',
      '}',
      '',
      'response = requests.post(UNSENT_URL, data=raw_body, headers=headers)',
      'if not response.ok:',
      '    try:',
      '        error = response.json()',
      '    except ValueError:',
      '        error = {}',
      '    raise RuntimeError("Unsent dispatch failed (" + str(response.status_code) + ", " + str(error.get("code")) + "): " + str(error.get("reason") or error.get("error") or response.reason))',
      'print("Dispatched successfully:", response.json())'
    ].join(NL);
  },

  'python-provider': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const BS = String.fromCharCode(92);
    const provId = c.targetProviderId || 'resend_marketing';
    return [
      'import hashlib',
      'import hmac',
      'import json',
      'import time',
      'import uuid',
      'import requests',
      '',
      '# ── Multi-Provider Circuit Targeting in Python ────────────────',
      'UNSENT_URL = "' + c.url + '/api/send"',
      'API_KEY = "' + c.key + '"',
      'API_SECRET = "' + c.sec + '"',
      'TARGET_PROVIDER = "' + provId + '"',
      '',
      'def dispatch_targeted_email(use_header_binding=False):',
      '    payload = {',
      '        "to": "customer@example.com",',
      '        "subject": "Targeted Provider Delivery",',
      '        "html": "<p>Sent via targeted provider circuit: ' + provId + '</p>",',
      '        "from_name": "Alert System"',
      '    }',
      '',
      '    timestamp = str(int(time.time()))',
      '    nonce = str(uuid.uuid4())',
      '    headers = {',
      '        "Content-Type": "application/json",',
      '        "X-API-Key": API_KEY,',
      '        "X-Timestamp": timestamp,',
      '        "X-Nonce": nonce,',
      '    }',
      '',
      '    if use_header_binding:',
      '        # Method B: Header-Bound Routing (X-Provider-Id)',
      '        # Binds provider:<id> into HMAC canonical string (4 lines)',
      '        headers["X-Provider-Id"] = TARGET_PROVIDER',
      '        raw_body = json.dumps(payload, separators=(",", ":"))',
      '        body_hash = hashlib.sha256(raw_body.encode("utf-8")).hexdigest()',
      '        canonical = "' + BS + 'n".join([timestamp, nonce, f"provider:{TARGET_PROVIDER}", body_hash])',
      '    else:',
      '        # Method A (Recommended): Payload Routing via provider_id',
      '        # Signed via body_hash using standard 3-line HMAC',
      '        payload["provider_id"] = TARGET_PROVIDER',
      '        raw_body = json.dumps(payload, separators=(",", ":"))',
      '        body_hash = hashlib.sha256(raw_body.encode("utf-8")).hexdigest()',
      '        canonical = "' + BS + 'n".join([timestamp, nonce, body_hash])',
      '',
      '    signature = "sha256=" + hmac.new(',
      '        API_SECRET.encode("utf-8"),',
      '        canonical.encode("utf-8"),',
      '        hashlib.sha256',
      '    ).hexdigest()',
      '    headers["X-Signature"] = signature',
      '',
      '    resp = requests.post(UNSENT_URL, data=raw_body, headers=headers)',
      '    resp.raise_for_status()',
      '    return resp.json()',
      '',
      '# Dispatch using Method A (Payload Routing)',
      'result = dispatch_targeted_email()',
      'print("Response (202 Accepted):", result)'
    ].join(NL);
  },

  'python-async': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const BS = String.fromCharCode(92);
    return [
      'import asyncio',
      'import hashlib',
      'import hmac',
      'import json',
      'import time',
      'import uuid',
      'import httpx',
      '',
      'async def send_email(to: str, subject: str, html: str):',
      '    unsent_url = "' + c.url + '/api/send"',
      '    api_key = "' + c.key + '"',
      '    api_secret = "' + c.sec + '"',
      '',
      '    raw_body = json.dumps({"to": to, "subject": subject, "html": html}, separators=(",", ":"))',
      '    timestamp = str(int(time.time()))',
      '    nonce = str(uuid.uuid4())',
      '',
      '    body_hash = hashlib.sha256(raw_body.encode("utf-8")).hexdigest()',
      '    canonical = "' + BS + 'n".join([timestamp, nonce, body_hash])',
      '    signature = "sha256=" + hmac.new(',
      '        api_secret.encode("utf-8"),',
      '        canonical.encode("utf-8"),',
      '        hashlib.sha256',
      '    ).hexdigest()',
      '',
      '    async with httpx.AsyncClient() as client:',
      '        resp = await client.post(',
      '            unsent_url,',
      '            content=raw_body,',
      '            headers={',
      '                "Content-Type": "application/json",',
      '                "X-API-Key": api_key,',
      '                "X-Timestamp": timestamp,',
      '                "X-Nonce": nonce,',
      '                "X-Signature": signature',
      '            }',
      '        )',
      '        resp.raise_for_status()',
      '        return resp.json()',
      '',
      'asyncio.run(send_email("user@example.com", "Async Alert", "<p>Delivered via HTTPX</p>"))'
    ].join(NL);
  },

  'go-signed': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const BT = String.fromCharCode(96);
    const BS = String.fromCharCode(92);
    return [
      'package main',
      '',
      'import (',
      '    "bytes"',
      '    "context"',
      '    "crypto/hmac"',
      '    "crypto/rand"',
      '    "crypto/sha256"',
      '    "encoding/hex"',
      '    "encoding/json"',
      '    "fmt"',
      '    "io"',
      '    "net/http"',
      '    "strconv"',
      '    "time"',
      ')',
      '',
      'const (',
      '    unsentURL = "' + c.url + '/api/send"',
      '    apiKey    = "' + c.key + '"',
      '    apiSecret = "' + c.sec + '"',
      ')',
      '',
      'type EmailPayload struct {',
      '    To       string ' + BT + 'json:"to"' + BT,
      '    Subject  string ' + BT + 'json:"subject"' + BT,
      '    HTML     string ' + BT + 'json:"html"' + BT,
      '    // Use a unique key per logical email (e.g. your order ID). Resending it within 24 hours returns the original email.',
      '    IdempotencyKey string ' + BT + 'json:"idempotency_key"' + BT,
      '    FromName string ' + BT + 'json:"from_name"' + BT,
      '}',
      '',
      'func main() {',
      '    payload := EmailPayload{',
      '        To:       "recipient@example.com",',
      '        Subject:  "Go Microservice Alert",',
      '        HTML:     "<h2>Incident Resolved</h2><p>Cluster metrics returned to nominal.</p>",',
      '        // Use a unique key per logical email (e.g. your order ID).',
      '        IdempotencyKey: "order-8492-confirmation",',
      '        FromName: "Go Alert Manager",',
      '    }',
      '',
      '    rawBody, err := json.Marshal(payload)',
      '    if err != nil { panic(err) }',
      '',
      '    timestamp := strconv.FormatInt(time.Now().Unix(), 10)',
      '',
      '    // Generate 16-byte cryptographically secure nonce',
      '    nonceBytes := make([]byte, 16)',
      '    if _, err := rand.Read(nonceBytes); err != nil { panic(err) }',
      '    nonce := hex.EncodeToString(nonceBytes)',
      '    // 1. Compute SHA-256 body hash',
      '    h := sha256.Sum256(rawBody)',
      '    bodyHash := hex.EncodeToString(h[:])',
      '',
      '    // 2. Build canonical message: timestamp' + BS + 'nnonce' + BS + 'nbodyHash',
      '    canonical := fmt.Sprintf("%s' + BS + 'n%s' + BS + 'n%s", timestamp, nonce, bodyHash)',
      '',
      '    // 3. Compute HMAC-SHA256 signature',
      '    mac := hmac.New(sha256.New, []byte(apiSecret))',
      '    mac.Write([]byte(canonical))',
      '    signature := "sha256=" + hex.EncodeToString(mac.Sum(nil))',
      '',
      '    // 4. Send request with all 5 required authentication headers',
      '    ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)',
      '    defer cancel()',
      '',
      '    req, err := http.NewRequestWithContext(ctx, "POST", unsentURL, bytes.NewReader(rawBody))',
      '    if err != nil { panic(err) }',
      '',
      '    req.Header.Set("Content-Type", "application/json")',
      '    req.Header.Set("X-API-Key", apiKey)',
      '    req.Header.Set("X-Timestamp", timestamp)',
      '    req.Header.Set("X-Nonce", nonce)',
      '    req.Header.Set("X-Signature", signature)',
      '',
      '    resp, err := http.DefaultClient.Do(req)',
      '    if err != nil { panic(err) }',
      '    defer resp.Body.Close()',
      '',
      '    body, _ := io.ReadAll(resp.Body)',
      '    fmt.Printf("Status: %d, Response: %s' + BS + 'n", resp.StatusCode, body)',
      '}'
    ].join(NL);
  },

  'go-provider': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const BT = String.fromCharCode(96);
    const BS = String.fromCharCode(92);
    const provId = c.targetProviderId || 'resend_marketing';
    return [
      'package main',
      '',
      'import (',
      '    "bytes"',
      '    "context"',
      '    "crypto/hmac"',
      '    "crypto/rand"',
      '    "crypto/sha256"',
      '    "encoding/hex"',
      '    "encoding/json"',
      '    "fmt"',
      '    "io"',
      '    "net/http"',
      '    "strconv"',
      '    "time"',
      ')',
      '',
      'const (',
      '    unsentURL        = "' + c.url + '/api/send"',
      '    apiKey           = "' + c.key + '"',
      '    apiSecret        = "' + c.sec + '"',
      '    targetProviderID = "' + provId + '"',
      ')',
      '',
      'type TargetedEmail struct {',
      '    To         string ' + BT + 'json:"to"' + BT,
      '    Subject    string ' + BT + 'json:"subject"' + BT,
      '    HTML       string ' + BT + 'json:"html"' + BT,
      '    FromName   string ' + BT + 'json:"from_name"' + BT,
      '    ProviderID string ' + BT + 'json:"provider_id"' + BT,
      '}',
      '',
      'func main() {',
      '    // Target a specific provider circuit explicitly via JSON payload field',
      '    payload := TargetedEmail{',
      '        To:         "recipient@example.com",',
      '        Subject:    "Targeted Delivery via Go",',
      '        HTML:       "<h2>Circuit Dispatched</h2><p>Delivered via ' + provId + '</p>",',
      '        FromName:   "Go Alert Dispatcher",',
      '        ProviderID: targetProviderID,',
      '    }',
      '',
      '    rawBody, err := json.Marshal(payload)',
      '    if err != nil { panic(err) }',
      '',
      '    timestamp := strconv.FormatInt(time.Now().Unix(), 10)',
      '    nonceBytes := make([]byte, 16)',
      '    if _, err := rand.Read(nonceBytes); err != nil { panic(err) }',
      '    nonce := hex.EncodeToString(nonceBytes)',
      '',
      '    // SHA-256 body hash covers ProviderID automatically',
      '    h := sha256.Sum256(rawBody)',
      '    bodyHash := hex.EncodeToString(h[:])',
      '',
      '    // Standard 3-line canonical message: timestamp\\nnonce\\nbodyHash',
      '    canonical := fmt.Sprintf("%s' + BS + 'n%s' + BS + 'n%s", timestamp, nonce, bodyHash)',
      '    mac := hmac.New(sha256.New, []byte(apiSecret))',
      '    mac.Write([]byte(canonical))',
      '    signature := "sha256=" + hex.EncodeToString(mac.Sum(nil))',
      '',
      '    ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)',
      '    defer cancel()',
      '',
      '    req, err := http.NewRequestWithContext(ctx, "POST", unsentURL, bytes.NewReader(rawBody))',
      '    if err != nil { panic(err) }',
      '',
      '    req.Header.Set("Content-Type", "application/json")',
      '    req.Header.Set("X-API-Key", apiKey)',
      '    req.Header.Set("X-Timestamp", timestamp)',
      '    req.Header.Set("X-Nonce", nonce)',
      '    req.Header.Set("X-Signature", signature)',
      '',
      '    resp, err := http.DefaultClient.Do(req)',
      '    if err != nil { panic(err) }',
      '    defer resp.Body.Close()',
      '',
      '    respBody, _ := io.ReadAll(resp.Body)',
      '    fmt.Printf("HTTP %d: %s' + BS + 'n", resp.StatusCode, respBody)',
      '}'
    ].join(NL);
  },

  'nextjs-route': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const BS = String.fromCharCode(92);
    return [
      '// app/api/contact/route.ts',
      'import { NextResponse } from "next/server";',
      'import crypto from "node:crypto";',
      '',
      'export async function POST(req: Request) {',
      '  try {',
      '    const { name, email, message, submissionId } = await req.json();',
      '',
      '    const UNSENT_URL = process.env.UNSENT_BASE_URL || "' + c.url + '/api/send";',
      '    const API_KEY = process.env.UNSENT_API_KEY || "' + c.key + '";',
      '    const API_SECRET = process.env.UNSENT_API_SECRET || "' + c.sec + '";',
      '',
      '    const rawBody = JSON.stringify({',
      '      to: "support@yourdomain.com",',
      '      // submissionId is created once per form submit in the browser (for example crypto.randomUUID()).',
      '      // Retries within 24 hours return the original email instead of sending a second one.',
      '      idempotency_key: submissionId,',
      '      subject: "Inquiry from " + name,',
      '      html: "<p><strong>From:</strong> " + name + " (" + email + ")</p><p>" + message + "</p>",',
      '      from_name: name',
      '    });',
      '',
      '    const timestamp = Math.floor(Date.now() / 1000).toString();',
      '    const nonce = crypto.randomUUID();',
      '    const bodyHash = crypto.createHash("sha256").update(rawBody).digest("hex");',
      '    const canonical = [timestamp, nonce, bodyHash].join("' + BS + 'n");',
      '    const signature = "sha256=" + crypto.createHmac("sha256", API_SECRET).update(canonical).digest("hex");',
      '',
      '    const res = await fetch(UNSENT_URL, {',
      '      method: "POST",',
      '      headers: {',
      '        "Content-Type": "application/json",',
      '        "X-API-Key": API_KEY,',
      '        "X-Timestamp": timestamp,',
      '        "X-Nonce": nonce,',
      '        "X-Signature": signature',
      '      },',
      '      body: rawBody',
      '    });',
      '',
      '    if (!res.ok) {',
      '      const err = await res.json().catch(() => ({}));',
      '      throw new Error("Delivery dispatch failed (" + res.status + ", " + err.code + "): " + (err.reason || err.error));',
      '    }',
      '',
      '    return NextResponse.json({ ok: true, data: await res.json() });',
      '  } catch (err: any) {',
      '    console.error(err);',
      '    return NextResponse.json({ error: "Could not send message" }, { status: 500 });',
      '  }',
      '}'
    ].join(NL);
  },

  'nextjs-action': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const SQ = String.fromCharCode(39);
    const BS = String.fromCharCode(92);
    return [
      '// actions/sendEmail.ts',
      SQ + 'use server' + SQ + ';',
      '',
      'import crypto from "node:crypto";',
      '',
      'export async function sendWelcomeEmail(to: string, userName: string) {',
      '  const UNSENT_URL = process.env.UNSENT_BASE_URL || "' + c.url + '/api/send";',
      '  const API_KEY = process.env.UNSENT_API_KEY || "' + c.key + '";',
      '  const API_SECRET = process.env.UNSENT_API_SECRET || "' + c.sec + '";',
      '',
      '  const rawBody = JSON.stringify({',
      '    to,',
      '    subject: "Welcome to the team, " + userName + "!",',
      '    html: "<p>Hi " + userName + ", we are thrilled to have you onboard.</p>",',
      '    // Use a unique key per logical email. Here it is the recipient, so each address gets one welcome email.',
      '    // Retries within 24 hours return the original email instead of sending a second one.',
      '    idempotency_key: "welcome-" + to',
      '  });',
      '',
      '  const timestamp = Math.floor(Date.now() / 1000).toString();',
      '  const nonce = crypto.randomUUID();',
      '  const bodyHash = crypto.createHash("sha256").update(rawBody).digest("hex");',
      '  const canonical = [timestamp, nonce, bodyHash].join("' + BS + 'n");',
      '  const signature = "sha256=" + crypto.createHmac("sha256", API_SECRET).update(canonical).digest("hex");',
      '',
      '  const res = await fetch(UNSENT_URL, {',
      '    method: "POST",',
      '    headers: {',
      '      "Content-Type": "application/json",',
      '      "X-API-Key": API_KEY,',
      '      "X-Timestamp": timestamp,',
      '      "X-Nonce": nonce,',
      '      "X-Signature": signature',
      '    },',
      '    body: rawBody',
      '  });',
      '',
      '  if (!res.ok) {',
      '    const err = await res.json().catch(() => ({}));',
      '    console.error("Unsent dispatch failed (" + res.status + ", " + err.code + "): " + (err.reason || err.error));',
      '    throw new Error("Could not send welcome email");',
      '  }',
      '',
      '  return res.json();',
      '}'
    ].join(NL);
  },

  'nextjs-provider': function(real) {
    const c = getCreds(real);
    const NL = String.fromCharCode(10);
    const SQ = String.fromCharCode(39);
    const BS = String.fromCharCode(92);
    const provId = c.targetProviderId || 'resend_marketing';
    return [
      '// lib/email-router.ts',
      SQ + 'use server' + SQ + ';',
      '',
      'import crypto from "node:crypto";',
      '',
      'type EmailCategory = "transactional" | "marketing" | "security_otp";',
      '',
      '// Map email category to configured provider circuit IDs',
      'const CIRCUIT_MAP: Record<EmailCategory, string> = {',
      '  security_otp: "' + provId + '",',
      '  transactional: "' + provId + '",',
      '  marketing: "' + provId + '",',
      '};',
      '',
      'export async function dispatchCategorizedEmail(',
      '  category: EmailCategory,',
      '  to: string,',
      '  subject: string,',
      '  html: string',
      ') {',
      '  const UNSENT_URL = process.env.UNSENT_BASE_URL || "' + c.url + '/api/send";',
      '  const API_KEY = process.env.UNSENT_API_KEY || "' + c.key + '";',
      '  const API_SECRET = process.env.UNSENT_API_SECRET || "' + c.sec + '";',
      '',
      '  const targetCircuit = CIRCUIT_MAP[category];',
      '',
      '  // Route via payload parameter (automatic 3-line HMAC signing)',
      '  const rawBody = JSON.stringify({',
      '    to,',
      '    subject,',
      '    html,',
      '    provider_id: targetCircuit',
      '  });',
      '',
      '  const timestamp = Math.floor(Date.now() / 1000).toString();',
      '  const nonce = crypto.randomUUID();',
      '  const bodyHash = crypto.createHash("sha256").update(rawBody).digest("hex");',
      '  const canonical = [timestamp, nonce, bodyHash].join("' + BS + 'n");',
      '  const signature = "sha256=" + crypto.createHmac("sha256", API_SECRET).update(canonical).digest("hex");',
      '',
      '  const res = await fetch(UNSENT_URL, {',
      '    method: "POST",',
      '    headers: {',
      '      "Content-Type": "application/json",',
      '      "X-API-Key": API_KEY,',
      '      "X-Timestamp": timestamp,',
      '      "X-Nonce": nonce,',
      '      "X-Signature": signature',
      '    },',
      '    body: rawBody',
      '  });',
      '',
      '  if (!res.ok) {',
      '    const err = await res.json().catch(() => ({}));',
      '    throw new Error("Unsent " + res.status + " " + (err.code || "error") + ": " + (err.reason || err.error || "Failed to dispatch email"));',
      '  }',
      '',
      '  return res.json(); // { success: true, id: 142, status: "queued", targetProvider: "' + provId + '" }',
      '}'
    ].join(NL);
  }
};

function makeCodePanel(snippetId, title, subtext) {
  const eyeIcon = showKeysInSnippets ? '🔒' : '👁';
  const eyeText = showKeysInSnippets ? 'Hide Keys' : 'Show Keys';
  const code = (typeof SNIPPET_GENERATORS[snippetId] === 'function')
    ? SNIPPET_GENERATORS[snippetId](showKeysInSnippets)
    : '';

  return (subtext ? ('<h3 style="font-size:14px;font-weight:600;color:var(--text-primary);margin:24px 0 4px;">' + title + '</h3><p style="font-size:13px;color:var(--text-muted);margin-bottom:10px;">' + subtext + '</p>') : '') +
    '<div class="code-panel" data-snippet-id="' + snippetId + '">' +
      '<div class="code-panel-header">' +
        '<span>' + title + '</span>' +
        '<div class="code-panel-actions">' +
          '<button class="btn-subtle" style="height:26px;font-size:11px;padding:0 8px;display:flex;align-items:center;gap:4px;" onclick="toggleSnippetKeys()">' +
            '<span>' + eyeIcon + '</span>' +
            '<span>' + eyeText + '</span>' +
          '</button>' +
          '<button class="btn-subtle" style="height:26px;font-size:11px;padding:0 8px;font-weight:500;" onclick="copyFullSnippet(this)">' +
            'Copy Full Request' +
          '</button>' +
        '</div>' +
      '</div>' +
      '<pre><code>' + esc(code) + '</code></pre>' +
    '</div>';
}

// One complete example per language; the rest sit behind "More examples".
const DOC_LANGS = {
  curl:   { file: 'send-email.sh', main: 'curl-signed',   more: [['curl-provider', 'Send through a specific provider'], ['curl-status', 'Check queue status']] },
  ts:     { file: 'send-email.ts', main: 'ts-signed',     more: [['ts-helper', 'Reusable sendEmail() helper'], ['ts-provider', 'Send through a specific provider']] },
  python: { file: 'send_email.py', main: 'python-signed', more: [['python-async', 'Async client (httpx)'], ['python-provider', 'Send through a specific provider']] },
  go:     { file: 'main.go',       main: 'go-signed',     more: [['go-provider', 'Send through a specific provider']] },
  nextjs: { file: 'app/api/contact/route.ts', main: 'nextjs-route', more: [['nextjs-action', 'Server Action'], ['nextjs-provider', 'Pick a provider per email category']] }
};

const DOC_AUTH_MODES = {
  'api-key-only': { headers: ['X-API-Key'], note: 'Only the API key is checked. The examples still sign requests, so they keep working if you switch to a stricter mode.' },
  'signed': { headers: ['X-API-Key', 'X-Timestamp', 'X-Signature'], note: 'Requests must be signed with your HMAC secret and be under 3 minutes old. X-Nonce is optional.' },
  'full': { headers: ['X-API-Key', 'X-Timestamp', 'X-Nonce', 'X-Signature'], note: 'Requests must be signed, under 3 minutes old, and carry a nonce that has never been used.' }
};

let activeDocVariation = 'basic';

function getDocVariations() {
  const provs = (Array.isArray(provsCache) ? provsCache : []).filter(p => p && p.is_active);
  const prov = provs.find(p => p.is_default) || provs[0];
  const provId = prov ? prov.id : 'your_provider_id';
  const sender = prov && prov.from_email ? prov.from_email : 'hello@yourdomain.com';
  return [
    {
      id: 'basic', label: 'Basic',
      note: 'The minimum request: a recipient, a subject and an HTML body. <code>body</code> also works in place of <code>html</code>.',
      body: { to: 'user@example.com', subject: 'Welcome aboard', html: '<p>Thanks for signing up.</p>' }
    },
    {
      id: 'recipients', label: 'Several recipients',
      note: '<code>to</code>, <code>cc</code> and <code>bcc</code> each take one address, a comma-separated string, or an array. Up to 100 addresses per field.',
      body: { to: ['alice@example.com', 'bob@example.com'], cc: 'manager@example.com', bcc: ['audit@example.com'], subject: 'Weekly report', html: '<p>Report attached below.</p>' }
    },
    {
      id: 'text', label: 'Plain-text version',
      note: 'Add <code>text</code> and both versions are sent together. Mail clients that don’t render HTML show the text.',
      body: { to: 'user@example.com', subject: 'Your receipt', html: '<p>Total: <b>$42.00</b></p>', text: 'Total: $42.00' }
    },
    {
      id: 'attachments', label: 'Attachments',
      note: 'Up to 20 files. <code>content</code> is the file encoded as base64. <code>mimeType</code> is optional. Files and body together must stay under about 1.4 MB.',
      extra: '<div class="docs-var-extra">Encode a file: '
        + '<code>base64 -w0 invoice.pdf</code> · '
        + '<code>fs.readFileSync(path).toString("base64")</code> · '
        + '<code>base64.b64encode(open(path, "rb").read()).decode()</code></div>',
      body: {
        to: 'user@example.com', subject: 'Your invoice', html: '<p>Invoice attached.</p>',
        attachments: [{ filename: 'hello.txt', mimeType: 'text/plain', content: 'SGVsbG8gZnJvbSBVbnNlbnQ=' }]
      }
    },
    {
      id: 'sender', label: 'Custom sender',
      note: '<code>from_email</code> must be the address of an active provider, or the request is rejected. Send <code>from_name</code> on its own to change only the display name. <code>"from": { "email", "name" }</code> also works.',
      body: { to: 'user@example.com', subject: 'Payment received', html: '<p>Thanks!</p>', from_email: sender, from_name: 'Acme Billing' }
    },
    {
      id: 'provider', label: 'Choose a provider',
      note: 'With <code>provider_id</code> the email goes through that provider only. It does not fail over to others. Leave it out to use automatic priority routing.',
      extra: provs.length
        ? '<div class="docs-var-extra">Your provider IDs (click to copy): ' + provs.map(p =>
            '<code class="docs-chip-id" title="' + esc(p.name) + '" data-circuit-id="' + esc(p.id) + '" onclick="copyCredValue(this.dataset.circuitId, this)">' + esc(p.id) + '</code>'
          ).join(' ') + '</div>'
        : '<div class="docs-var-extra">No active providers yet. Add one in the <a href="javascript:void(0)" data-view="v-prov" onclick="switchView(this.dataset.view)">Circuits</a> tab.</div>',
      body: { to: 'user@example.com', subject: 'Your login code', html: '<p>Code: 492018</p>', provider_id: provId }
    }
  ];
}

function setDocVariation(id) {
  activeDocVariation = id;
  renderDocVariations();
}

function renderDocVariations() {
  const el = document.getElementById('docs-variations');
  if (!el) return;
  const vars = getDocVariations();
  const v = vars.find(x => x.id === activeDocVariation) || vars[0];
  const json = JSON.stringify(v.body, null, 2);
  el.innerHTML =
    '<div class="docs-h">Request body variations</div>' +
    '<p class="docs-sub">Every request uses the same headers and signing. Only the JSON body changes. Paste any of these into the example above.</p>' +
    '<div class="docs-chips">' + vars.map(x =>
      '<button type="button" class="docs-chip' + (x.id === v.id ? ' active' : '') + '" data-var="' + x.id + '" onclick="setDocVariation(this.dataset.var)">' + esc(x.label) + '</button>'
    ).join('') + '</div>' +
    '<p class="docs-var-note">' + v.note + '</p>' +
    (v.extra || '') +
    '<div class="code-panel" style="margin-top:10px;">' +
      '<div class="code-panel-header"><span>body.json</span>' +
        '<div class="code-panel-actions"><button class="btn-subtle" style="height:26px;font-size:11px;padding:0 8px;" onclick="copySnippet(this)">Copy</button></div>' +
      '</div>' +
      '<pre><code>' + esc(json) + '</code></pre>' +
    '</div>';
}

function renderDocSteps() {
  const el = document.getElementById('docs-send-steps');
  if (!el) return;
  const c = getCreds(false);
  const mode = DOC_AUTH_MODES[serverSecurityMode] ? serverSecurityMode : 'full';
  const info = DOC_AUTH_MODES[mode];
  el.innerHTML =
    '<div class="docs-steps">' +
      '<div class="docs-step"><span class="docs-step-n">1</span><div><div class="docs-step-t">POST JSON to</div><code class="docs-step-code">' + escWrap(c.url + '/api/send') + '</code></div></div>' +
      '<div class="docs-step"><span class="docs-step-n">2</span><div><div class="docs-step-t">Add auth headers</div><div class="docs-step-d">' + info.headers.map(h => '<code>' + h + '</code>').join(' ') + '</div></div></div>' +
      '<div class="docs-step"><span class="docs-step-n">3</span><div><div class="docs-step-t">Get back 202 and an id</div><div class="docs-step-d">The email is queued and sent within about a minute.</div></div></div>' +
    '</div>' +
    '<p class="docs-sub" style="margin-top:12px;">Security mode <code>' + esc(mode) + '</code>: ' + info.note + '</p>' +
    '<details class="docs-details">' +
      '<summary>How the signature is computed</summary>' +
      '<ol class="docs-ol">' +
        '<li>Serialize the JSON body once. Sign and send those exact bytes.</li>' +
        '<li><code>bodyHash = sha256_hex(body)</code></li>' +
        '<li><code>message = timestamp + "&#92;n" + nonce + "&#92;n" + bodyHash</code> (use an empty nonce if you don’t send one)</li>' +
        '<li><code>X-Signature: sha256=</code> + <code>hmac_sha256_hex(API_SECRET, message)</code></li>' +
      '</ol>' +
    '</details>';
}

function renderDocCodeSnippets() {
  renderDocSteps();
  const container = document.getElementById('lang-pane-content');
  if (container) {
    const lang = DOC_LANGS[activeLangTab] || DOC_LANGS.curl;
    container.innerHTML = makeCodePanel(lang.main, lang.file, '') +
      (lang.more.length
        ? '<details class="docs-details"><summary>More examples</summary>' +
            lang.more.map(m => makeCodePanel(m[0], m[1], '')).join('') +
          '</details>'
        : '');
  }
  renderDocVariations();
}

// ── HTML Email Templates ───────────────────────────────────
const EMAIL_TEMPLATES = [
  {
    id: 'welcome',
    title: 'Minimalist Welcome & Onboarding',
    desc: 'Clean onboarding email with modern brand badge, value highlights, and primary CTA button.',
    subject: 'Welcome to the platform — Your account is ready',
    html: [
      '<!DOCTYPE html>',
      '<html>',
      '<head>',
      '  <meta charset="utf-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
      '  <title>Welcome</title>',
      '</head>',
      '<body style="margin:0;padding:0;background-color:#F4F4F6;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#0F172A;">',
      '  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F4F4F6;padding:40px 16px;">',
      '    <tr>',
      '      <td align="center">',
      '        <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border-radius:12px;border:1px solid #E1E2E7;overflow:hidden;">',
      '          <tr>',
      '            <td style="padding:32px 36px 20px;border-bottom:1px solid #F1F3F5;">',
      '              <span style="font-family:monospace;font-weight:700;font-size:16px;letter-spacing:-0.02em;color:#0F172A;">UN<span style="color:#64748B;">●</span>SENT</span>',
      '            </td>',
      '          </tr>',
      '          <tr>',
      '            <td style="padding:32px 36px;">',
      '              <h1 style="margin:0 0 16px;font-size:22px;font-weight:600;color:#0F172A;">Welcome aboard</h1>',
      '              <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#475569;">Your account is ready. Unsent gives you high-throughput, edge-accelerated transactional email dispatch with automatic multi-provider failover.</p>',
      '              <table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin:28px 0;">',
      '                <tr>',
      '                  <td align="center" style="border-radius:6px;background-color:#0F172A;">',
      '                    <a href="https://example.com" target="_blank" style="display:inline-block;padding:12px 28px;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:6px;">Open Developer Console</a>',
      '                  </td>',
      '                </tr>',
      '              </table>',
      '              <p style="margin:0;font-size:13px;line-height:1.5;color:#94A3B8;">If you did not request this account, you can safely disregard this message.</p>',
      '            </td>',
      '          </tr>',
      '          <tr>',
      '            <td style="padding:18px 36px;background-color:#F8F9FA;border-top:1px solid #E1E2E7;text-align:center;">',
      '              <p style="margin:0;font-size:12px;color:#94A3B8;">© 2026 Unsent Infrastructure. All rights reserved.</p>',
      '            </td>',
      '          </tr>',
      '        </table>',
      '      </td>',
      '    </tr>',
      '  </table>',
      '</body>',
      '</html>'
    ].join(String.fromCharCode(10))
  },
  {
    id: 'otp',
    title: 'One-Time Passcode (OTP) Verification',
    desc: 'High-security 6-digit authentication token with prominent spacing and 10-minute expiry notice.',
    subject: 'Your authentication passcode: 492018',
    html: [
      '<!DOCTYPE html>',
      '<html>',
      '<head>',
      '  <meta charset="utf-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
      '  <title>Security Code</title>',
      '</head>',
      '<body style="margin:0;padding:0;background-color:#F4F4F6;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#0F172A;">',
      '  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F4F4F6;padding:40px 16px;">',
      '    <tr>',
      '      <td align="center">',
      '        <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:500px;background-color:#FFFFFF;border-radius:12px;border:1px solid #E1E2E7;overflow:hidden;">',
      '          <tr>',
      '            <td style="padding:32px 36px;text-align:center;">',
      '              <div style="font-family:monospace;font-weight:700;font-size:15px;color:#0F172A;margin-bottom:18px;">UN<span style="color:#64748B;">●</span>SENT</div>',
      '              <h2 style="margin:0 0 10px;font-size:20px;font-weight:600;color:#0F172A;">Verification Code</h2>',
      '              <p style="margin:0 0 24px;font-size:14px;color:#64748B;line-height:1.5;">Enter the security code below to complete sign in. This code expires in 10 minutes.</p>',
      '              <div style="background-color:#F8FAFC;border:1px dashed #CBD5E1;border-radius:8px;padding:16px 24px;margin:0 auto 24px;display:inline-block;">',
      '                <span style="font-family:monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#0F172A;">492018</span>',
      '              </div>',
      '              <p style="margin:0;font-size:12.5px;color:#94A3B8;line-height:1.5;">Never share this passcode with anyone. Support representatives will never ask for your verification code.</p>',
      '            </td>',
      '          </tr>',
      '        </table>',
      '      </td>',
      '    </tr>',
      '  </table>',
      '</body>',
      '</html>'
    ].join(String.fromCharCode(10))
  },
  {
    id: 'reset',
    title: 'Password Reset & Security Alert',
    desc: 'Critical action notice with high-contrast alert styling, timestamp context, and safety advice.',
    subject: 'Password reset request for your account',
    html: [
      '<!DOCTYPE html>',
      '<html>',
      '<head>',
      '  <meta charset="utf-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
      '  <title>Password Reset</title>',
      '</head>',
      '<body style="margin:0;padding:0;background-color:#F4F4F6;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#0F172A;">',
      '  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F4F4F6;padding:40px 16px;">',
      '    <tr>',
      '      <td align="center">',
      '        <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:540px;background-color:#FFFFFF;border-radius:12px;border:1px solid #E1E2E7;overflow:hidden;">',
      '          <tr>',
      '            <td style="padding:28px 32px 0;">',
      '              <span style="font-family:monospace;font-weight:700;font-size:15px;color:#0F172A;">UN<span style="color:#64748B;">●</span>SENT</span>',
      '            </td>',
      '          </tr>',
      '          <tr>',
      '            <td style="padding:24px 32px 32px;">',
      '              <h2 style="margin:0 0 12px;font-size:20px;font-weight:600;color:#0F172A;">Password Reset Request</h2>',
      '              <p style="margin:0 0 20px;font-size:14.5px;line-height:1.6;color:#475569;">A request was received to reset your password. Click below to establish a new password.</p>',
      '              <table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin:24px 0;">',
      '                <tr>',
      '                  <td align="center" style="border-radius:6px;background-color:#DC2626;">',
      '                    <a href="https://example.com/reset" target="_blank" style="display:inline-block;padding:12px 28px;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:6px;">Reset Password</a>',
      '                  </td>',
      '                </tr>',
      '              </table>',
      '              <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F8F9FA;border-radius:6px;padding:12px 16px;margin:16px 0;font-size:12.5px;color:#64748B;">',
      '                <tr><td style="padding:3px 0;"><strong>Timestamp:</strong> Sep 9, 2026 — 10:14 UTC</td></tr>',
      '                <tr><td style="padding:3px 0;"><strong>Location:</strong> Singapore (Edge Node)</td></tr>',
      '              </table>',
      '              <p style="margin:0;font-size:12.5px;line-height:1.5;color:#94A3B8;">If you did not initiate this change, your credentials may be compromised. Please sign in and update your security settings immediately.</p>',
      '            </td>',
      '          </tr>',
      '        </table>',
      '      </td>',
      '    </tr>',
      '  </table>',
      '</body>',
      '</html>'
    ].join(String.fromCharCode(10))
  },
  {
    id: 'receipt',
    title: 'Order Confirmation & Payment Receipt',
    desc: 'Itemized transaction receipt with line items, tax breakdown, and clear reference numbering.',
    subject: 'Receipt for Order #ORD-9041',
    html: [
      '<!DOCTYPE html>',
      '<html>',
      '<head>',
      '  <meta charset="utf-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
      '  <title>Payment Receipt</title>',
      '</head>',
      '<body style="margin:0;padding:0;background-color:#F4F4F6;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;color:#0F172A;">',
      '  <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color:#F4F4F6;padding:40px 16px;">',
      '    <tr>',
      '      <td align="center">',
      '        <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width:580px;background-color:#FFFFFF;border-radius:12px;border:1px solid #E1E2E7;overflow:hidden;">',
      '          <tr>',
      '            <td style="padding:28px 32px;border-bottom:1px solid #E1E2E7;display:flex;justify-content:space-between;align-items:center;">',
      '              <span style="font-family:monospace;font-weight:700;font-size:15px;color:#0F172A;">UN<span style="color:#64748B;">●</span>SENT</span>',
      '              <span style="font-family:monospace;font-size:12px;color:#64748B;">#REC-2026-9041</span>',
      '            </td>',
      '          </tr>',
      '          <tr>',
      '            <td style="padding:28px 32px;">',
      '              <h2 style="margin:0 0 6px;font-size:20px;font-weight:600;color:#0F172A;">Payment Confirmed</h2>',
      '              <p style="margin:0 0 24px;font-size:14px;color:#64748B;">Thank you for your business. Here is your transaction summary.</p>',
      '              <table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="8" style="font-size:13.5px;border-collapse:collapse;margin-bottom:20px;">',
      '                <tr style="border-bottom:1px solid #E1E2E7;color:#64748B;font-size:12px;text-transform:uppercase;">',
      '                  <th align="left" style="padding:8px 0;">Description</th>',
      '                  <th align="center" style="padding:8px 0;">Qty</th>',
      '                  <th align="right" style="padding:8px 0;">Amount</th>',
      '                </tr>',
      '                <tr style="border-bottom:1px solid #F1F3F5;">',
      '                  <td style="padding:12px 0;">Developer Pro (Monthly)</td>',
      '                  <td align="center" style="padding:12px 0;">1</td>',
      '                  <td align="right" style="padding:12px 0;">$29.00</td>',
      '                </tr>',
      '                <tr style="border-bottom:1px solid #F1F3F5;">',
      '                  <td style="padding:12px 0;">Dedicated IP Relay</td>',
      '                  <td align="center" style="padding:12px 0;">1</td>',
      '                  <td align="right" style="padding:12px 0;">$15.00</td>',
      '                </tr>',
      '                <tr>',
      '                  <td colspan="2" style="padding:14px 0 4px;font-weight:600;color:#0F172A;">Total Paid</td>',
      '                  <td align="right" style="padding:14px 0 4px;font-weight:700;font-size:16px;color:#059669;">$44.00</td>',
      '                </tr>',
      '              </table>',
      '              <p style="margin:0;font-size:12.5px;color:#94A3B8;">Charged to card ending in •••• 4242 · Sep 9, 2026</p>',
      '            </td>',
      '          </tr>',
      '        </table>',
      '      </td>',
      '    </tr>',
      '  </table>',
      '</body>',
      '</html>'
    ].join(String.fromCharCode(10))
  }
];

function renderEmailTemplates() {
  const container = document.getElementById('tpl-grid-container');
  if (!container) return;

  container.innerHTML = EMAIL_TEMPLATES.map(t => {
    return '<div class="tpl-card" id="tpl-card-' + t.id + '">' +
      '<div class="tpl-card-header">' +
        '<div class="tpl-info">' +
          '<h4>' + esc(t.title) + '</h4>' +
          '<p>' + esc(t.desc) + '</p>' +
        '</div>' +
        '<div class="tpl-header-controls">' +
          '<div class="tpl-view-switcher" role="tablist">' +
            '<button class="tpl-view-btn active" data-view="preview" onclick="switchTplView(\\'' + t.id + '\\', \\'preview\\')">' +
              '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg> ' +
              'Preview' +
            '</button>' +
            '<button class="tpl-view-btn" data-view="code" onclick="switchTplView(\\'' + t.id + '\\', \\'code\\')">' +
              '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg> ' +
              'HTML Code' +
            '</button>' +
            '<button class="tpl-view-btn" data-view="split" onclick="switchTplView(\\'' + t.id + '\\', \\'split\\')">' +
              '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg> ' +
              'Split' +
            '</button>' +
          '</div>' +
          '<div class="tpl-actions">' +
            '<button class="btn-subtle" onclick="openTemplatePreview(\\'' + t.id + '\\')" style="height:30px;font-size:12px;padding:0 10px;" title="Open in new tab">↗ Full</button>' +
            '<button class="btn-subtle btn-copy-tpl" data-tpl-id="' + t.id + '" style="height:30px;font-size:12px;padding:0 12px;">Copy HTML</button>' +
            '<button class="btn-action-primary btn-load-tpl" data-tpl-id="' + t.id + '" style="height:30px;font-size:12px;padding:0 12px;">Load in Dispatcher ↗</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="tpl-body tpl-mode-preview" id="tpl-body-' + t.id + '">' +
        '<div class="tpl-preview-pane">' +
          '<iframe class="tpl-preview-frame" id="iframe-' + t.id + '" sandbox="allow-same-origin" title="' + esc(t.title) + '" onload="fitTemplateIframe(this)"></iframe>' +
        '</div>' +
        '<div class="tpl-code-pane">' +
          '<pre><code>' + esc(t.html) + '</code></pre>' +
        '</div>' +
      '</div>' +
    '</div>';
  }).join('');

  container.querySelectorAll('.btn-copy-tpl').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-tpl-id');
      copyTemplateHtml(id, btn);
    });
  });

  container.querySelectorAll('.btn-load-tpl').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-tpl-id');
      loadTemplateInDispatcher(id);
    });
  });

  // Hydrate iframes safely
  setTimeout(() => {
    EMAIL_TEMPLATES.forEach(t => {
      const ifr = document.getElementById('iframe-' + t.id);
      if (ifr) {
        ifr.srcdoc = t.html;
        ifr.onload = function() { fitTemplateIframe(ifr); };
      }
    });
  }, 40);
}

function switchTplView(tplId, mode) {
  const card = document.getElementById('tpl-card-' + tplId);
  const body = document.getElementById('tpl-body-' + tplId);
  if (!card || !body) return;
  card.querySelectorAll('.tpl-view-btn').forEach(btn => {
    btn.classList.toggle('active', btn.getAttribute('data-view') === mode);
  });
  body.classList.remove('tpl-mode-preview', 'tpl-mode-code', 'tpl-mode-split');
  body.classList.add('tpl-mode-' + mode);

  if (mode === 'preview' || mode === 'split') {
    const ifr = document.getElementById('iframe-' + tplId);
    if (ifr) fitTemplateIframe(ifr);
  }
}

function fitTemplateIframe(ifr) {
  if (!ifr) return;
  try {
    const doc = ifr.contentDocument || ifr.contentWindow?.document;
    if (doc && doc.body) {
      const h = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight);
      if (h > 100) {
        ifr.style.height = Math.min(Math.max(h + 40, 520), 1000) + 'px';
        return;
      }
    }
  } catch (err) {}
  ifr.style.height = '520px';
}

function openTemplatePreview(tplId) {
  const t = EMAIL_TEMPLATES.find(x => x.id === tplId);
  if (!t) return;
  const blob = new Blob([t.html], { type: 'text/html;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  window.open(blobUrl, '_blank');
}

function copyTemplateHtml(tplId, btn) {
  const t = EMAIL_TEMPLATES.find(x => x.id === tplId);
  if (!t) return;
  copyCredValue(t.html, btn);
}

function loadTemplateInDispatcher(tplId) {
  const t = EMAIL_TEMPLATES.find(x => x.id === tplId);
  if (!t) return;
  const s = document.getElementById('te-subj');
  const b = document.getElementById('te-body');
  if (s) s.value = t.subject;
  if (b) b.value = t.html;
  switchView('v-dash');
  toast('Loaded "' + t.title + '" into Quick Dispatch!', true);
}

// ── REST API Reference & Schemas ───────────────────────────
function docTable(head, rows) {
  // Named cells: on a phone each row becomes a block, see .stack-table.
  return '<div class="table-container docs-table"><table class="stack-table" role="table">' +
    '<thead role="rowgroup"><tr role="row">' + head.map(h => '<th role="columnheader">' + h + '</th>').join('') + '</tr></thead>' +
    '<tbody role="rowgroup">' + rows.map(r => '<tr role="row">' + r.map((c, i) => '<td role="cell"' + (head[i] ? ' data-label="' + esc(head[i]) + '"' : '') + (i === 0 ? ' class="mono"' : '') + '><div>' + c + '</div></td>').join('') + '</tr>').join('') + '</tbody>' +
  '</table></div>';
}

function docEndpoint(method, path, desc) {
  return '<div class="docs-endpoint">' +
    '<span class="method-badge method-' + method.toLowerCase() + '">' + method + '</span>' +
    '<code class="docs-endpoint-path">' + path + '</code>' +
    '<span class="docs-endpoint-desc">' + desc + '</span>' +
  '</div>';
}

function renderApiReference() {
  const container = document.getElementById('docs-ref-container');
  if (!container) return;
  const req = '<span class="param-pill-req">Required</span>';
  const opt = '<span class="param-pill-opt">Optional</span>';
  const NL = String.fromCharCode(10);

  container.innerHTML =
    '<section class="docs-ref-section">' +
      docEndpoint('POST', '/api/send', 'Queue an email') +
      '<div class="docs-h">Body fields</div>' +
      docTable(['Field', 'Type', '', 'Notes'], [
        ['to', 'string | string[]', req, 'Up to 100 addresses. A comma-separated string also works.'],
        ['subject', 'string', req, 'Up to 1000 characters.'],
        ['html', 'string', req, 'HTML body. <code>body</code> is accepted as an alias.'],
        ['text', 'string', opt, 'Plain-text version, sent together with the HTML.'],
        ['cc, bcc', 'string | string[]', opt, 'Same format as <code>to</code>.'],
        ['from_email', 'string', opt, 'Must match the address of an active provider.'],
        ['from_name', 'string', opt, 'Sender display name.'],
        ['from', 'string | {email, name}', opt, 'Shorthand for the two fields above.'],
        ['provider_id', 'string', opt, 'Send through this provider only (no failover). Alias: <code>provider</code>.'],
        ['attachments', 'object[]', opt, 'Up to 20 items of <code>{ filename, content, mimeType? }</code>. <code>content</code> is base64.'],
        ['idempotency_key', 'string', opt, '1-255 printable ASCII characters, no spaces. Retry-safe: the same key with the same email within 24 hours (the default; the server operator can change it) returns the original email. In signed and full mode, send it in the body, not in a header.'],
        ['reply_to', 'string', opt, 'One bare address for the Reply-To header.'],
        ['headers', 'object', opt, 'Extra headers. Allowed names: <code>List-Unsubscribe</code> (one or more <code>&lt;https:…&gt;</code> / <code>&lt;mailto:…&gt;</code>), <code>List-Unsubscribe-Post</code> (exactly <code>List-Unsubscribe=One-Click</code>, needs an https List-Unsubscribe) and <code>List-Id</code> (ends in <code>&lt;list-id&gt;</code>). Other names return <code>header_not_allowed</code>.'],
        ['priority', 'string', opt, '<code>high</code>, <code>normal</code> (default) or <code>bulk</code>. The queue always sends high first, then normal, then bulk.'],
        ['metadata', 'object', opt, 'Up to 20 string values, keys <code>A-Z a-z 0-9 _ . -</code> (max 40 chars), values max 256 chars. Returned on the email and in webhooks, and filterable in <code>GET /api/emails</code>.'],
        ['expires_in_seconds', 'integer', opt, '60 to 86400. No new try starts after this time: the email becomes <code>failed</code> with "Time limit reached". For mail that is useless when late, such as sign-in codes.']
      ]) +
      '<div class="code-panel"><div class="code-panel-header"><span>Example body with the optional fields</span></div><pre><code>' + esc([
        '{',
        '  "to": "user@example.org",',
        '  "subject": "Confirm your subscription",',
        '  "html": "<p>Click to confirm</p>",',
        '  "reply_to": "support@example.com",',
        '  "headers": {',
        '    "List-Unsubscribe": "<https://example.com/u/abc>, <mailto:unsub@example.com>",',
        '    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"',
        '  },',
        '  "priority": "high",',
        '  "metadata": { "project": "acme", "category": "confirm" },',
        '  "idempotency_key": "acme:confirm:42"',
        '}'
      ].join(NL)) + '</code></pre></div>' +

      '<div class="docs-h">Headers</div>' +
      docTable(['Header', 'api-key-only', 'signed', 'full'], [
        ['X-API-Key', req, req, req],
        ['X-Timestamp', '—', req, req],
        ['X-Nonce', '—', opt, req],
        ['X-Signature', '—', req, req],
        ['X-Provider-Id', opt, opt, opt],
        ['X-Sender-Email', opt, opt, opt],
        ['Idempotency-Key', opt, '—', '—']
      ]) +
      '<p class="docs-sub">X-Timestamp is Unix seconds (±3 min). X-Nonce is 8–128 characters of <code>A-Z a-z 0-9 _ -</code>. ' +
        'In signed and full mode, put the key in the body field, because the signature does not cover the Idempotency-Key header. ' +
        'If you send X-Provider-Id or X-Sender-Email, they become an extra line in the signed message:</p>' +
      docTable(['Routing headers sent', 'Signed message lines (joined by newlines)'], [
        ['none', '<code>timestamp</code> · <code>nonce</code> · <code>bodyHash</code>'],
        ['X-Provider-Id', '<code>timestamp</code> · <code>nonce</code> · <code>provider:&lt;id&gt;</code> · <code>bodyHash</code>'],
        ['X-Sender-Email', '<code>timestamp</code> · <code>nonce</code> · <code>email:&lt;addr&gt;</code> · <code>bodyHash</code>'],
        ['both', '<code>timestamp</code> · <code>nonce</code> · <code>provider:&lt;id&gt;&amp;email:&lt;addr&gt;</code> · <code>bodyHash</code>']
      ]) +

      '<div class="docs-h">Responses</div>' +
      '<p class="docs-sub">Error bodies have the shape <code>{ "error", "code", "reason" }</code>. <code>reason</code> is optional. Branch on <code>code</code>.</p>' +
      docTable(['Status', 'Meaning'], [
        ['200', 'Idempotent replay: same key and same email within 24 hours (default). Returns the original <code>id</code> with <code>"idempotent_replay": true</code> and header <code>Idempotent-Replayed: true</code>. No second email is queued.'],
        ['202', 'Queued. Body: <code>{ "success": true, "id": 142, "status": "queued", "idempotency_key": "order-142-receipt", "idempotent_replay": false, "targetProvider": "..." }</code>'],
        ['400', '<code>validation_error</code>, <code>invalid_json</code>, <code>invalid_idempotency_key</code> (empty or malformed key, or a header-only key in signed or full mode), <code>unauthorized_sender</code>, <code>invalid_reply_to</code>, <code>invalid_headers</code>, <code>header_not_allowed</code>, <code>invalid_header_value</code>, <code>invalid_priority</code>, <code>invalid_metadata</code>, <code>invalid_expires_in_seconds</code>, or <code>bad_request</code>. <code>field</code> names the offending field where useful.'],
        ['403', '<code>sender_not_allowed</code>: the API key is limited to other sender addresses. <code>reason</code> names the address.'],
        ['401', 'Authentication failed. Codes include <code>invalid_api_key</code>, <code>timestamp_skew</code>, <code>invalid_nonce</code>, <code>missing_signature</code>, <code>invalid_signature</code> and <code>nonce_reused</code>. See <code>reason</code>.'],
        ['409', '<code>idempotency_key_conflict</code>: this key was already used with a different email. Use a new key for the new email.'],
        ['413', '<code>payload_too_large</code>. <code>html</code> and <code>text</code> max 900,000 characters each, and the stored email (body + base64 attachments) max about 1.9 MB.'],
        ['500', '<code>internal_error</code> or <code>server_misconfigured</code>. No details are returned; they are written to the Worker log. Retry with the same idempotency key.']
      ]) +

      '<div class="docs-h">Retries</div>' +
      '<p class="docs-sub">Retry on network errors and on <code>5xx</code> responses. Each retry uses the same <code>idempotency_key</code> and a new <code>X-Timestamp</code>, <code>X-Nonce</code> and signature. Do not retry other <code>4xx</code> responses; fix the request instead. Exception: on <code>401 timestamp_skew</code>, fix the client clock and then retry.</p>' +
      docTable(['Status', 'Code', 'Meaning'], [
        ['400', '<code>validation_error</code>', 'A field is missing or has an invalid value.'],
        ['400', '<code>invalid_json</code>', 'The body is not valid JSON.'],
        ['400', '<code>invalid_idempotency_key</code>', 'The key is empty or malformed, or it was sent in a header in signed or full mode.'],
        ['400', '<code>unauthorized_sender</code>', 'The sender address or provider is not configured.'],
        ['400', '<code>bad_request</code>', 'The request is malformed in another way.'],
        ['401', '<code>invalid_api_key</code>', 'The X-API-Key value is unknown or wrong.'],
        ['401', '<code>invalid_header</code>', 'X-Provider-Id or X-Sender-Email has an invalid format.'],
        ['401', '<code>timestamp_skew</code>', 'X-Timestamp is missing, not Unix seconds, or more than 3 minutes from server time. Fix the client clock.'],
        ['401', '<code>invalid_nonce</code>', 'X-Nonce is missing or has an invalid format.'],
        ['401', '<code>missing_signature</code>', 'X-Signature is missing (signed and full modes).'],
        ['401', '<code>invalid_signature</code>', 'The signature does not match the request.'],
        ['401', '<code>nonce_reused</code>', 'X-Nonce was already used. Generate a new one.'],
        ['401', '<code>unauthorized</code>', 'Authentication failed for another reason.'],
        ['400', '<code>invalid_reply_to</code>, <code>invalid_headers</code>, <code>header_not_allowed</code>, <code>invalid_header_value</code>', 'Bad <code>reply_to</code> or <code>headers</code>. See <code>field</code>.'],
        ['400', '<code>invalid_priority</code>, <code>invalid_metadata</code>, <code>invalid_expires_in_seconds</code>', 'Bad <code>priority</code>, <code>metadata</code> or <code>expires_in_seconds</code>.'],
        ['403', '<code>sender_not_allowed</code>', 'This API key may not send from that address or provider.'],
        ['403', '<code>forbidden</code>', 'Requires an admin dashboard session.'],
        ['404', '<code>not_found</code>', 'Unknown route or email.'],
        ['409', '<code>idempotency_key_conflict</code>', 'The key was already used with a different email.'],
        ['409', '<code>not_failed</code>, <code>email_changed</code>, <code>email_expired</code>, <code>delivery_uncertain</code>', '<code>send-again</code> only: see that endpoint.'],
        ['413', '<code>payload_too_large</code>', 'The body or attachments exceed the size limits.'],
        ['500', '<code>internal_error</code>', 'Unexpected server failure. Details are in the Worker log only. Retry.'],
        ['500', '<code>server_misconfigured</code>', 'Server settings are invalid. Details are in the Worker log only. Retry once the operator fixes the settings.'],
        ['502', '<code>provider_error</code>', 'Dashboard provider test only: the provider rejected the test.']
      ]) +

      '<div class="docs-h">Which provider sends it</div>' +
      '<ol class="docs-ol">' +
        '<li><b>provider_id</b> (or X-Provider-Id): that provider only.</li>' +
        '<li><b>from_email</b>: active providers with that address, by priority.</li>' +
        '<li>Otherwise: all active providers by priority, failing over on errors. <i>Last resort</i> providers go last and <i>direct only</i> providers are skipped.</li>' +
      '</ol>' +

      '<div class="docs-h">When sending fails</div>' +
      '<ul class="docs-ol" style="list-style:disc">' +
        '<li><b>Refused for now</b> (rate limit, server error, daily limit, no connection): up to 10 tries in about 23 hours, with gaps of 30 s, 1 min, 2 min, 10 min, 30 min, 1 h, 3 h, 6 h and 12 h. Meanwhile the status is <code>queued</code>, and <code>next_try_at</code> has the time.</li>' +
        '<li><b>Refused for good</b> by every provider: 3 tries, then <code>failed</code>.</li>' +
        '<li><b>No answer</b>, so that the provider may have the email: it is not given to another provider. Resend is asked again with the same key, which does not send twice; the status stays <code>sending</code> for up to 23 hours. With other providers the email ends as <code>failed</code> with <code>"delivery_uncertain": true</code>.</li>' +
        '<li>A failed email can be sent again from the logs or with <code>POST /api/emails/:id/send-again</code>.</li>' +
      '</ul>' +
    '</section>' +

    '<section class="docs-ref-section">' +
      '<div class="docs-h" style="margin-top:0;">Other endpoints</div>' +
      '<p class="docs-sub">The GET endpoints need only the <code>X-API-Key</code> header. No signing. <code>DELETE</code> requires an admin dashboard session, so an API key alone returns <code>403 forbidden</code>.</p>' +
      docEndpoint('GET', '/api/emails/:id', 'One email, including attachment content and <code>idempotency_key</code>') +
      docEndpoint('DELETE', '/api/emails/:id', 'Delete an email record. Requires an admin dashboard session.') +
      docEndpoint('POST', '/api/emails/:id/send-again', 'Queue a finally failed email once more. Signed like <code>POST /api/send</code>.') +
      '<p class="docs-sub">Body: <code>updated_at</code> (required, the value from the email you looked at) and <code>confirm_uncertain</code>. Answers <code>202</code>, or <code>409</code> with <code>not_failed</code>, <code>email_changed</code>, <code>email_expired</code> (its time limit is over) or <code>delivery_uncertain</code>. The last one means that the email may already have been delivered: check at the provider, then repeat the request with <code>"confirm_uncertain": true</code> if it was not.</p>' +
      docEndpoint('GET', '/api/status', 'Counts by status, plus the queue by priority. Always global, for every key.') +
      '<div class="code-panel"><pre><code>' + ['{ "queued": 120, "sending": 1, "sent": 284, "failed": 2,', '  "queued_by_priority": { "high": 0, "normal": 20, "bulk": 100 } }'].join(NL) + '</code></pre></div>' +
      docEndpoint('GET', '/api/senders', 'The from addresses this key may send from right now, grouped by address, with their providers and <code>default_sender</code>. Never includes credentials.') +
      '<div class="code-panel"><pre><code>' + esc([
        '{ "senders": [ { "email": "news@example.com", "name": "Example News", "requires_provider_id": false,',
        '                 "providers": [ { "id": "prov_abc123", "name": "Resend main", "type": "resend", ... } ] } ],',
        '  "default_sender": "news@example.com",',
        '  "api_key": { "id": "key_1a2b3c4d", "label": "Shop production", "restricted": true } }'
      ].join(NL)) + '</code></pre></div>' +
      docEndpoint('GET', '/api/logs', 'List emails. Each item includes <code>idempotency_key</code>. Attachments are listed as <code>{ filename, mimeType, size }</code> without content.') +
      docTable(['Query', 'Default', 'Notes'], [
        ['limit', '100', '1–200'],
        ['offset', '0', ''],
        ['status', '—', '<code>queued</code>, <code>sending</code>, <code>sent</code>, <code>failed</code>'],
        ['q', '—', 'Search in subject, recipients, sender, provider, body and error. Alias: <code>search</code>.'],
        ['from, to', '—', 'Date range, <code>YYYY-MM-DD</code>'],
        ['sort', 'updated_at_desc', '<code>updated_at_asc</code>, <code>created_at_desc</code>, <code>created_at_asc</code>, <code>attempts_desc</code>'],
        ['priority', '—', '<code>high</code>, <code>normal</code>, <code>bulk</code>'],
        ['metadata.&lt;key&gt;', '—', 'Exact, case-sensitive match, e.g. <code>metadata.project=acme</code>. Up to 5, all must match.']
      ]) +
      '<p class="docs-sub">A managed API key only sees the emails it sent. Each email has <code>priority</code>, <code>metadata</code>, <code>reply_to</code>, <code>headers</code>, <code>api_key_id</code> and, on newer servers, <code>provider_message_id</code>, <code>delivery_uncertain</code> and <code>next_try_at</code>; the detail adds <code>events</code> (bounces, complaints, deliveries reported by the provider).</p>' +
    '</section>' +

    '<section class="docs-ref-section">' +
      '<div class="docs-h" style="margin-top:0;">Status webhooks</div>' +
      '<p class="docs-sub">Add endpoints under <a href="javascript:void(0)" data-view="v-int" onclick="switchView(this.dataset.view)">Keys &amp; Webhooks</a>. Unsent POSTs JSON events to them, retrying failures for about a day (1 min, 5 min, 30 min, 2 h, 6 h, 12 h). Any 2xx counts as delivered; redirects are not followed. Order is not guaranteed, so use <code>created_at</code> and <code>data.status</code>.</p>' +
      docTable(['Event', 'When'], [
        ['email.sent', 'A provider accepted the email.'],
        ['email.failed', 'Unsent has stopped trying. <code>data.error</code> says why. <code>data.delivery_uncertain</code> is <code>true</code> if the provider may have accepted the email all the same. After "Send again" the event can come a second time, with a new <code>id</code>.'],
        ['email.bounced', 'The provider reported a bounce. <code>data.event</code> has <code>kind</code> (hard, soft, unknown), <code>recipient</code> and <code>reason</code>.'],
        ['email.complained', 'The recipient marked it as spam.'],
        ['email.delivered', 'The provider reported delivery (where available).'],
${receivedMail ? `        ['email.received', 'A notice that a mail arrived for one of your listed addresses. Set it up under Received Mail on the Keys &amp; Webhooks page; endpoints cannot subscribe to it. Its <code>data</code> differs from the payload below, see the README.'],
` : ''}        ['webhook.test', 'Sent by the dashboard "Send test" button.']
      ]) +
      '<div class="code-panel"><div class="code-panel-header"><span>Payload</span></div><pre><code>' + esc([
        '{ "id": "evt_9f2c…", "type": "email.bounced", "created_at": 1765700000000,',
        '  "data": { "email_id": 123, "status": "sent", "idempotency_key": "acme:confirm:42",',
        '            "metadata": { "project": "acme" }, "api_key_id": "key_1a2b3c4d",',
        '            "to": ["user@example.org"], "from": "news@example.com", "subject": "…",',
        '            "priority": "high", "attempts": 1, "provider": { "id": "…", "name": "…", "type": "resend" },',
        '            "provider_message_id": "4ef9…", "error": null,',
        '            "event": { "kind": "hard", "recipient": "user@example.org", "reason": "…", "provider_event": "email.bounced", "occurred_at": 1765700000000 } } }'
      ].join(NL)) + '</code></pre></div>' +
      '<p class="docs-sub">Headers: <code>Unsent-Webhook-Id</code> (same on every retry), <code>Unsent-Webhook-Timestamp</code> (Unix seconds) and <code>Unsent-Signature: v1=&lt;hex&gt;</code>, the HMAC-SHA256 of <code>id + "." + timestamp + "." + rawBody</code> with the full secret as key. During a rotation two signatures are sent, separated by a space; accept any match. Reject timestamps more than 300 s off and de-duplicate on the id.</p>' +
      '<div class="code-panel"><div class="code-panel-header"><span>verify.js (Node.js)</span><div class="code-panel-actions"><button class="btn-subtle" style="height:24px;font-size:11px;padding:0 8px;" onclick="copySnippet(this)">Copy</button></div></div><pre><code>' + esc(WEBHOOK_VERIFY_SNIPPET) + '</code></pre></div>' +
      '<p class="docs-sub">Provider events: point the event webhook of each provider at <code>' + esc(window.location.origin) + '/api/provider-events/&lt;provider_id&gt;</code> and store its verification secret in the provider settings. Unsent then records bounces, complaints and deliveries on the email and forwards them to your endpoints. Resend providers of one account can share a webhook: set <b>Also accept events from</b> on the others.</p>' +
    '</section>';
}

// ── Priority, metadata & email extras ─────────────────────
let logsMetaFilters = [];
const logEmailCache = Object.create(null);
const META_KEY_RE = /^[A-Za-z0-9_.-]{1,40}$/;

function pbadge(p, showNormal) {
  const v = p || 'normal';
  if (v === 'normal' && !showNormal) return '';
  const arrow = v === 'high' ? '▲ ' : v === 'bulk' ? '▼ ' : '';
  return '<span class="prio-badge prio-' + esc(v) + '" title="Priority: ' + esc(v) + '">' + arrow + esc(v) + '</span>';
}

function metaChips(meta, max, clickable) {
  if (!meta || typeof meta !== 'object') return '';
  const entries = Object.keys(meta).map(k => [k, String(meta[k])]);
  if (!entries.length) return '';
  const shown = max ? entries.slice(0, max) : entries;
  const chips = shown.map(function(kv) {
    const inner = '<span class="mk">' + esc(kv[0]) + '=</span>' + esc(kv[1]);
    if (!clickable) return '<span class="meta-chip" title="' + esc(kv[0] + '=' + kv[1]) + '">' + inner + '</span>';
    return '<button type="button" class="meta-chip" title="Filter logs by ' + esc(kv[0] + '=' + kv[1]) + '" data-k="' + esc(kv[0]) + '" data-v="' + esc(kv[1]) + '" onclick="event.stopPropagation();addMetaFilter(this.dataset.k, this.dataset.v)">' + inner + '</button>';
  }).join('');
  const more = entries.length > shown.length ? '<span class="meta-chip-more">+' + (entries.length - shown.length) + '</span>' : '';
  return '<div class="meta-chips">' + chips + more + '</div>';
}

function keyLabel(id) {
  if (id === 'root') return 'Environment key (root)';
  const k = apiKeysCache.find(x => x.id === id);
  return k ? k.label : id;
}

function drawerExtraCards(e) {
  let out = '<div class="meta-card"><div class="meta-k">Priority</div><div class="meta-v">' + pbadge(e.priority, true) + '</div></div>';
  if (e.api_key_id !== undefined) {
    const kid = e.api_key_id;
    out += '<div class="meta-card"><div class="meta-k">API Key</div><div class="meta-v">'
      + (kid ? escWrap(keyLabel(kid)) + (kid !== 'root' ? ' <span style="color:var(--text-muted)">' + escWrap(kid) + '</span>' : '') : '<span style="color:var(--text-muted)">Dashboard / legacy</span>')
      + '</div></div>';
  }
  if (e.reply_to) {
    out += '<div class="meta-card"><div class="meta-k">Reply-To</div><div class="meta-v">' + escWrap(e.reply_to) + '</div></div>';
  }
  if (e.provider_message_id) {
    out += '<div class="meta-card"><div class="meta-k">Provider Message ID</div>'
      + '<div class="meta-v" style="display:flex;align-items:center;justify-content:space-between;gap:6px;"><span>' + escWrap(e.provider_message_id) + '</span>'
      + '<button class="btn-subtle" style="height:22px;padding:0 6px;font-size:11px;flex-shrink:0;" data-v="' + esc(e.provider_message_id) + '" onclick="copyVal(this.dataset.v, this)">Copy</button></div></div>';
  }
  return out;
}

function drawerExtraSections(e, bid) {
  let out = '';
  const meta = e.metadata && typeof e.metadata === 'object' ? e.metadata : {};
  const headers = e.headers && typeof e.headers === 'object' ? e.headers : {};
  const hasMeta = Object.keys(meta).length > 0;
  const hasHeaders = Object.keys(headers).length > 0;
  if (hasMeta || hasHeaders) {
    out += '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;">';
    if (hasMeta) {
      out += '<div><div class="drawer-section-title">Metadata</div>' + metaChips(meta, 0, true).replace('class="meta-chips"', 'class="meta-chips" style="margin-top:0"') + '</div>';
    }
    if (hasHeaders) {
      out += '<div><div class="drawer-section-title">Custom headers</div><div class="kv-list">'
        + Object.keys(headers).map(k => '<div class="kv-row"><span class="k">' + escWrap(k) + '</span><span class="v">' + escWrap(headers[k]) + '</span></div>').join('')
        + '</div></div>';
    }
    out += '</div>';
  }
  // Provider events: shown when the server reports them (U4). Older servers have no provider_message_id field.
  if (Array.isArray(e.events) || Object.prototype.hasOwnProperty.call(e, 'provider_message_id')) {
    out += '<div><div class="drawer-section-title">Provider events</div><div id="ev-' + bid + '"'
      + (Array.isArray(e.events) ? ' data-loaded="1">' + renderEventTimeline(e.events) : '><div class="muted-note">Loading events…</div>')
      + '</div></div>';
  }
  return out;
}

function renderEventTimeline(events) {
  if (!events || !events.length) {
    return '<div class="muted-note">No provider events yet. Bounces, complaints and deliveries show up here once the provider reports them.</div>';
  }
  const sorted = events.slice().sort((a, b) => (a.occurred_at || a.received_at || 0) - (b.occurred_at || b.received_at || 0));
  return '<ul class="event-timeline">' + sorted.map(function(ev) {
    const type = String(ev.type || 'event').replace(/^email[.]/, '');
    const cls = type === 'delivered' ? 'ev-delivered' : type === 'bounced' ? 'ev-bounced' : type === 'complained' ? 'ev-complained' : 'ev-other';
    const kind = ev.kind ? ' · ' + esc(ev.kind) : '';
    const sub = [ev.recipient, ev.reason, ev.provider_event ? 'provider: ' + ev.provider_event : ''].filter(Boolean).map(escWrap).join(' · ');
    return '<li class="event-item"><span class="event-dot ' + cls + '">●</span>'
      + '<div class="event-main"><span class="event-type ' + cls + '">' + esc(type.charAt(0).toUpperCase() + type.slice(1)) + '</span>' + kind
      + (sub ? '<div class="event-sub">' + sub + '</div>' : '') + '</div>'
      + '<span class="event-time" title="Received ' + esc(fmt(ev.received_at)) + '">' + fmt(ev.occurred_at || ev.received_at) + '</span></li>';
  }).join('') + '</ul>';
}

async function loadDrawerEvents(id, bid) {
  const el = document.getElementById('ev-' + bid);
  if (!el || el.dataset.loaded) return;
  el.dataset.loaded = '1';
  try {
    const r = await api('/api/emails/' + encodeURIComponent(id));
    if (!r || r.error || !r.email) {
      el.dataset.loaded = '';
      el.innerHTML = '<div class="muted-note">Could not load provider events.</div>';
      return;
    }
    const events = Array.isArray(r.email.events) ? r.email.events : [];
    el.innerHTML = renderEventTimeline(events);
  } catch (err) {
    el.dataset.loaded = '';
    el.innerHTML = '<div class="muted-note">Could not load provider events.</div>';
  }
}

function renderQueuedByPriority(q) {
  const box = document.getElementById('staged-prio');
  const cap = document.getElementById('staged-caption');
  if (!box || !cap) return;
  if (!q || typeof q !== 'object') { box.style.display = 'none'; cap.style.display = ''; return; }
  const h = Number(q.high) || 0, n = Number(q.normal) || 0, b = Number(q.bulk) || 0, tot = h + n + b;
  const seg = (cls, v) => v ? '<span class="' + cls + '" style="width:' + (v / tot * 100).toFixed(2) + '%"></span>' : '';
  const item = (color, label, v) => '<span><i style="background:' + color + '"></i>' + label + ' <b>' + v + '</b></span>';
  box.innerHTML = '<div class="prio-split-bar">' + seg('s-high', h) + seg('s-normal', n) + seg('s-bulk', b) + '</div>'
    + '<div class="prio-split-legend">' + item('var(--status-failed)', 'high', h) + item('var(--text-muted)', 'normal', n) + item('var(--status-staged)', 'bulk', b) + '</div>';
  box.style.display = '';
  cap.style.display = 'none';
}

// ── Logs: metadata filters ────────────────────────────────
function pushMetaFilter(key, value) {
  if (!META_KEY_RE.test(key)) { toast('Metadata keys are 1-40 letters, digits, _ . or -', false); return false; }
  const idx = logsMetaFilters.findIndex(f => f.key === key);
  if (idx !== -1) {
    logsMetaFilters[idx].value = value;
  } else {
    if (logsMetaFilters.length >= 5) { toast('Up to 5 metadata filters', false); return false; }
    logsMetaFilters.push({ key: key, value: value });
  }
  renderMetaFilterChips();
  return true;
}

function consumeMetaFilterInput() {
  const inp = document.getElementById('lf-meta');
  if (!inp) return true;
  const raw = inp.value.trim();
  if (!raw) return true;
  const i = raw.indexOf('=');
  if (i < 1) { toast('Use key=value, e.g. project=acme', false); return false; }
  if (!pushMetaFilter(raw.slice(0, i).trim(), raw.slice(i + 1).trim())) return false;
  inp.value = '';
  return true;
}

function addMetaFilterFromInput() {
  if (!consumeMetaFilterInput()) return;
  applyLogsFilter();
}

function addMetaFilter(key, value) {
  if (!pushMetaFilter(key, value)) return false;
  logsPage = 0;
  logsShownPage = 0;
  activeLogEmailId = null;
  if (document.getElementById('v-logs').classList.contains('active')) {
    syncLogsUrl(true);
    fetchLogs();
  } else {
    switchView('v-logs');
  }
  return true;
}

function removeMetaFilter(i) {
  logsMetaFilters.splice(i, 1);
  renderMetaFilterChips();
  applyLogsFilter();
}

function renderMetaFilterChips() {
  const el = document.getElementById('lf-meta-chips');
  if (!el) return;
  el.innerHTML = logsMetaFilters.map((f, i) =>
    '<span class="filter-chip" title="metadata.' + esc(f.key) + ' = ' + esc(f.value) + '"><span><span style="color:var(--text-muted)">' + esc(f.key) + '=</span>' + esc(f.value) + '</span>'
    + '<button type="button" aria-label="Remove filter" onclick="removeMetaFilter(' + i + ')">✕</button></span>'
  ).join('');
}

// ── Generic modal helpers ─────────────────────────────────
function openModal(id) {
  const el = document.getElementById(id);
  el.classList.add('show');
  if (el.tagName === 'DIALOG' && !el.open) { el.showModal(); el.scrollTop = 0; }
}

function closeModal(id) {
  closeAllCustomSelects();
  const el = document.getElementById(id);
  el.classList.remove('show');
  if (el.tagName === 'DIALOG' && el.open) el.close();
}

function topDialog() {
  const open = document.querySelectorAll('dialog[open]');
  return openDialogs.filter(function(d) { return d.open; }).pop() || open[open.length - 1] || null;
}

// Newest last. data-close names the function that Esc and a click beside the dialog call. Empty: they do nothing.
const openDialogs = [];
const heldDialogs = [];
document.querySelectorAll('dialog').forEach(function(d) {
  const leave = function() { window[d.dataset.close || 'closeModal'](d.id); };
  new MutationObserver(function() {
    const at = openDialogs.indexOf(d);
    if (at !== -1) openDialogs.splice(at, 1);
    if (d.open) openDialogs.push(d);
    else { const t = document.getElementById('toast'); if (d.contains(t)) document.body.appendChild(t); }
  }).observe(d, { attributes: true, attributeFilter: ['open'] });
  d.addEventListener('cancel', function(ev) {
    if (ev.target !== d) return;
    ev.preventDefault();
    if (d.querySelector('.c-select-wrapper.open')) closeAllCustomSelects();
    else if (d.dataset.close !== '') leave();
  });
  // Only a press that also started beside the dialog closes it, not the end of selecting text in a field.
  let pressed = false;
  d.addEventListener('mousedown', function(ev) { pressed = ev.target === d; });
  d.addEventListener('click', function(ev) { if (ev.target === d && pressed && d.dataset.close !== '') leave(); });
});

// Signed out: only the sign-in screen shows. A form that was open comes back after signing in.
function onSignedInChange() {
  const signedIn = document.getElementById('auth-overlay').style.display === 'none';
  if (signedIn) {
    const user = sessionStorage.getItem('unsent_admin_user') || 'admin';
    document.querySelectorAll('[data-user]').forEach(function(el) { el.textContent = (el.dataset.user || '') + user; });
    heldDialogs.splice(0).forEach(function(d) { openModal(d.id); });
  } else {
    openDialogs.slice().forEach(function(d) { heldDialogs.push(d); d.close(); });
  }
}
new MutationObserver(onSignedInChange).observe(document.getElementById('auth-overlay'), { attributes: true, attributeFilter: ['style'] });

function closeMenus(except) {
  document.querySelectorAll('details.menu[open]').forEach(function(m) { if (m !== except) m.open = false; });
}
document.addEventListener('click', function(ev) {
  const menu = ev.target.closest ? ev.target.closest('details.menu') : null;
  closeMenus(menu && ev.target.closest('summary') ? menu : null);
});
document.addEventListener('keydown', function(ev) {
  if (ev.key !== 'Escape') return;
  const m = document.querySelector('details.menu[open]');
  if (!m) return;
  ev.preventDefault();
  m.open = false;
  m.querySelector('summary').focus();
});

let confirmResolver = null;
function showConfirmModal(opts) {
  return new Promise(function(resolve) {
    if (confirmResolver) confirmResolver(false);
    confirmResolver = resolve;
    document.getElementById('confirm-title').textContent = (opts && opts.title) || 'Confirm Action';
    document.getElementById('confirm-message').innerHTML = escWrap(opts && opts.message);
    const okBtn = document.getElementById('confirm-ok-btn');
    okBtn.textContent = (opts && opts.confirmLabel) || 'Confirm';
    okBtn.className = (opts && opts.danger !== false) ? 'btn-subtle btn-danger-solid' : 'btn-action-primary';
    okBtn.style.width = (opts && opts.danger === false) ? 'auto' : '';
    openModal('confirm-modal');
    setTimeout(function() {
      const cancelBtn = document.getElementById('confirm-cancel-btn');
      if (cancelBtn) cancelBtn.focus();
    }, 30);
  });
}
function resolveConfirm(result) {
  closeModal('confirm-modal');
  if (confirmResolver) {
    const fn = confirmResolver;
    confirmResolver = null;
    fn(Boolean(result));
  }
}

function setBtnBusy(btn, busy, label) {
  if (!btn) return;
  if (busy) { btn.dataset.label = btn.textContent; btn.textContent = label || 'Loading…'; btn.disabled = true; }
  else { btn.textContent = btn.dataset.label || btn.textContent; btn.disabled = false; }
}

function errText(r) {
  if (!r) return 'Unknown error';
  return (r.error || 'Request failed') + (r.reason ? ' (' + r.reason + ')' : '');
}

const UNCONFIRMED_TEXT = {
  change: 'Not confirmed: no clear answer from Unsent. The change may have been made. Refresh and check.',
  create_key: 'Not confirmed: no clear answer from Unsent. It may have been created without its secret being shown. Refresh and look before pressing again. If it is there, revoke it.',
  create_webhook: 'Not confirmed: no clear answer from Unsent. It may have been created without its secret being shown. Refresh and look before pressing again. If it is there, delete it.',
  rotate_secret: 'Not confirmed: no clear answer from Unsent. The secret may have been rotated without the new one being shown; the old one then works for 24 more hours. To get a secret, rotate again and enter the new one at the receiver at once.',
  send: 'Not confirmed: no clear answer from Unsent. It is unclear whether it was sent or queued. Check Logs before pressing again.',
  provider_test: 'Not confirmed: no clear answer from Unsent. It is unclear whether the test email was sent. Check the inbox of the test address before pressing again.',
  webhook_test: 'Not confirmed: no clear answer from Unsent. It is unclear whether the test was sent. Check Deliveries before pressing again.',
};

function failureText(r, kind, prefix) {
  if (r && r._unconfirmed) return UNCONFIRMED_TEXT[kind] || UNCONFIRMED_TEXT.change;
  return (prefix === undefined ? 'Error: ' : prefix) + errText(r);
}

// Show-once secrets: values live only in this array and the modal DOM, both cleared on close.
let revealValues = [];
function showReveal(title, warning, fields) {
  revealValues = fields.map(f => f.value);
  document.getElementById('reveal-title').textContent = title;
  document.getElementById('reveal-warning-text').textContent = warning;
  document.getElementById('reveal-fields').innerHTML = fields.map((f, i) =>
    '<div class="reveal-field"><span class="creds-label">' + esc(f.label) + '</span>'
    + '<div class="reveal-value"><code>' + esc(f.value) + '</code>'
    + '<button type="button" class="creds-btn" onclick="copyCredValue(revealValues[' + i + '], this)">Copy</button></div>'
    + (f.hint ? '<div class="field-hint">' + f.hint + '</div>' : '') + '</div>'
  ).join('');
  const all = document.getElementById('reveal-copy-all');
  all.onclick = function() {
    const nl = String.fromCharCode(10);
    copyCredValue(fields.map(f => (f.env || f.label) + '=' + f.value).join(nl), this);
  };
  openModal('reveal-modal');
}
function closeReveal() {
  revealValues = [];
  document.getElementById('reveal-fields').innerHTML = '';
  closeModal('reveal-modal');
}

function fmtTimeCell(ms, empty) {
  return ms ? '<span class="cell-time">' + fmt(ms) + '</span>' : '<span class="cell-time">' + (empty || '—') + '</span>';
}

function activeTag(on) {
  return on
    ? '<span class="status-tag tag-dispatched"><span class="tag-dot">●</span>Active</span>'
    : '<span class="status-tag" style="color:var(--text-muted)"><span class="tag-dot">○</span>Disabled</span>';
}

// ── Keys & Webhooks view ──────────────────────────────────
let apiKeysCache = [];
let apiKeysLoaded = false;
let webhooksCache = [];
let webhooksLoaded = false;
const RECEIVED_MAIL = ${receivedMail};
let inboundCache = null; // null until the first successful load
let inboundEditing = null; // the row as it was when the form was opened
let sendersCache = null;
const WEBHOOK_EVENTS = ['email.sent', 'email.failed', 'email.bounced', 'email.complained', 'email.delivered'];

function fetchIntegrations() {
  fetchApiKeys();
  fetchWebhooks();
  fetchInbound();
}

async function fetchApiKeys(btn, quiet) {
  setBtnBusy(btn, true);
  try {
    const r = await api('/api/api-keys');
    if (r._status === 404) {
      apiKeysCache = [];
      renderApiKeys(false);
      return;
    }
    if (!Array.isArray(r.api_keys)) { apiKeysLoadFailed(errText(r), quiet); return; }
    apiKeysCache = r.api_keys;
    apiKeysLoaded = true;
    renderApiKeys(true);
  } catch (e) {
    apiKeysLoadFailed(e.message, quiet);
  } finally {
    setBtnBusy(btn, false);
  }
}

function apiKeysLoadFailed(message, quiet) {
  if (!quiet) loadErrorToast('Error loading API keys: ' + message);
  if (apiKeysLoaded) return;
  const tb = document.getElementById('keys-body');
  if (tb) tb.innerHTML = '<tr role="row"><td role="cell" colspan="7"><div class="empty-state" style="padding:32px 20px"><div style="font-size:12.5px;overflow-wrap:anywhere;">Could not load the API keys: ' + escWrap(message) + '</div></div></td></tr>';
}

function addrChipsCell(list) {
  if (!list) return '<span class="muted-note">Any sender</span>';
  const shown = list.slice(0, 3).map(a => '<span class="meta-chip" title="' + esc(a) + '">' + esc(a) + '</span>').join('');
  const more = list.length > 3 ? '<span class="meta-chip-more" title="' + esc(list.slice(3).join(', ')) + '">+' + (list.length - 3) + '</span>' : '';
  return '<div class="meta-chips sender-list" style="margin-top:0">' + shown + more + '</div>';
}

function renderApiKeys(supported) {
  const tb = document.getElementById('keys-body');
  if (!tb) return;
  const newBtn = document.getElementById('btn-new-key');
  if (newBtn) newBtn.disabled = !supported;
  const rootPrefix = serverApiKey ? esc(serverApiKey.slice(0, 8)) + '…' : 'API_KEY';
  let html = '<tr role="row" class="root-row">'
    + '<td role="cell" data-label="Label"><div><b>Environment key (root)</b><div class="cell-sub">root · API_KEY / API_SECRET</div></div></td>'
    + '<td role="cell" data-label="Key" class="mono" style="font-size:12.5px"><div>' + rootPrefix + '</div></td>'
    + '<td role="cell" data-label="Allowed Senders"><div>' + addrChipsCell(null) + '</div></td>'
    + '<td role="cell" data-label="Status"><div>' + activeTag(true) + '</div></td>'
    + '<td role="cell" data-label="Created"><div><span class="cell-time">—</span></div></td>'
    + '<td role="cell" data-label="Last Used"><div><span class="cell-time">—</span></div></td>'
    + '<td role="cell"><span class="muted-note">Read-only (set in the environment)</span></td>'
  + '</tr>';
  if (!supported) {
    html += '<tr role="row"><td role="cell" colspan="7"><div class="muted-note" style="padding:6px 0">Managed API keys need a newer server.</div></td></tr>';
  } else if (!apiKeysCache.length) {
    html += '<tr role="row"><td role="cell" colspan="7"><div class="empty-state" style="padding:32px 20px"><div style="font-weight:600;font-size:14px;color:var(--text-primary);margin-bottom:4px;">No managed keys yet</div><div style="font-size:12.5px;">Create one key per app or instance, optionally limited to its sender addresses.</div></div></td></tr>';
  } else {
    html += apiKeysCache.map(k => '<tr role="row">'
      + '<td role="cell" class="may-wrap" data-label="Label"><div><b>' + esc(k.label) + '</b><div class="cell-sub">' + esc(k.id) + '</div></div></td>'
      + '<td role="cell" data-label="Key" class="mono" style="font-size:12.5px"><div>' + esc(k.key_prefix) + '…</div></td>'
      + '<td role="cell" data-label="Allowed Senders"><div>' + addrChipsCell(k.allowed_from) + '</div></td>'
      + '<td role="cell" data-label="Status"><div>' + activeTag(k.is_active) + '</div></td>'
      + '<td role="cell" data-label="Created"><div>' + fmtTimeCell(k.created_at) + '</div></td>'
      + '<td role="cell" data-label="Last Used"><div>' + fmtTimeCell(k.last_used_at, 'Never') + '</div></td>'
      + '<td role="cell"><div class="row-actions">'
        + '<button class="btn-subtle btn-xs" data-id="' + esc(k.id) + '" onclick="openKeyModal(this.dataset.id)">Edit</button>'
        + '<button class="btn-subtle btn-xs" data-id="' + esc(k.id) + '" onclick="toggleApiKey(this.dataset.id, this)">' + (k.is_active ? 'Disable' : 'Enable') + '</button>'
        + '<button class="btn-subtle btn-subtle-danger btn-xs" data-id="' + esc(k.id) + '" onclick="revokeApiKey(this.dataset.id)">Revoke</button>'
      + '</div></td>'
    + '</tr>').join('');
  }
  tb.innerHTML = html;
  if (webhooksCache.length) renderWebhooks();
}

let kfAddrs = [];

async function loadSenders() {
  try {
    const r = await api('/api/senders');
    if (r && Array.isArray(r.senders)) sendersCache = r.senders;
  } catch (e) {}
  renderAddrSuggestions();
}

function openKeyModal(id) {
  const k = id ? apiKeysCache.find(x => x.id === id) : null;
  if (id && !k) return;
  document.getElementById('kf-id').value = k ? k.id : '';
  document.getElementById('kf-label').value = k ? k.label : '';
  document.getElementById('key-modal-title').textContent = k ? 'Edit API Key' : 'New API Key';
  document.getElementById('kf-save-btn').textContent = k ? 'Save Changes' : 'Create Key';
  kfAddrs = k && k.allowed_from ? k.allowed_from.slice() : [];
  document.querySelectorAll('input[name="kf-scope"]').forEach(r => { r.checked = r.value === (kfAddrs.length ? 'list' : 'any'); });
  document.getElementById('kf-addr-input').value = '';
  onKeyScopeChange();
  renderAddrChips();
  openModal('key-modal');
  loadSenders();
  setTimeout(() => document.getElementById('kf-label').focus(), 30);
}

function keyScope() {
  const el = document.querySelector('input[name="kf-scope"]:checked');
  return el ? el.value : 'any';
}

function onKeyScopeChange() {
  document.getElementById('kf-addr-wrap').style.display = keyScope() === 'list' ? '' : 'none';
}

function onAddrKey(ev) {
  const inp = ev.target;
  if (ev.key === 'Enter' || ev.key === ',' || ev.key === ' ') {
    ev.preventDefault();
    addAddrFromInput(false);
  } else if (ev.key === 'Backspace' && !inp.value && kfAddrs.length) {
    kfAddrs.pop();
    renderAddrChips();
  }
}

function addAddrFromInput(fromBlur) {
  const inp = document.getElementById('kf-addr-input');
  const parts = inp.value.split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
  if (!parts.length) return true;
  const bad = parts.filter(a => !/^[^@ <>",]+@[^@ <>",]+[.][^@ <>",]+$/.test(a));
  if (bad.length) {
    if (!fromBlur) toast('Not a valid address: ' + bad[0], false);
    return false;
  }
  parts.forEach(a => { if (kfAddrs.indexOf(a) === -1) kfAddrs.push(a); });
  inp.value = '';
  renderAddrChips();
  return true;
}

function addAddr(a) {
  if (kfAddrs.indexOf(a) === -1) kfAddrs.push(a);
  renderAddrChips();
}

function removeAddr(i) {
  kfAddrs.splice(i, 1);
  renderAddrChips();
}

function renderAddrChips() {
  const box = document.getElementById('kf-addr-chips');
  const inp = document.getElementById('kf-addr-input');
  box.querySelectorAll('.filter-chip').forEach(c => c.remove());
  kfAddrs.forEach(function(a, i) {
    const chip = document.createElement('span');
    chip.className = 'filter-chip';
    chip.innerHTML = '<span>' + esc(a) + '</span><button type="button" aria-label="Remove" onclick="event.stopPropagation();removeAddr(' + i + ')">✕</button>';
    box.insertBefore(chip, inp);
  });
  inp.placeholder = kfAddrs.length ? 'Add another…' : 'news@example.com';
  renderAddrSuggestions();
}

function renderAddrSuggestions() {
  const box = document.getElementById('kf-addr-suggest');
  const dl = document.getElementById('kf-addr-datalist');
  if (!box || !dl) return;
  const list = (sendersCache || []).map(s => String(s.email || '').toLowerCase()).filter(Boolean);
  dl.innerHTML = list.map(a => '<option value="' + esc(a) + '"></option>').join('');
  const rest = list.filter(a => kfAddrs.indexOf(a) === -1);
  if (!sendersCache) { box.innerHTML = ''; return; }
  if (!list.length) { box.innerHTML = '<span class="muted-note">No active sender addresses yet. Add a provider first, or type an address.</span>'; return; }
  box.innerHTML = rest.length
    ? '<span class="muted-note">Active senders:</span>' + rest.map(a => '<button type="button" class="addr-suggest-btn" data-a="' + esc(a) + '" onclick="addAddr(this.dataset.a)">+ ' + esc(a) + '</button>').join('')
    : '<span class="muted-note">All active senders added.</span>';
}

async function saveApiKey(ev) {
  ev.preventDefault();
  const id = document.getElementById('kf-id').value;
  const label = document.getElementById('kf-label').value.trim();
  const scope = keyScope();
  if (!label) { toast('Label is required', false); return; }
  if (scope === 'list') {
    if (!addAddrFromInput(false)) return;
    if (!kfAddrs.length) { toast('Add at least one sender address, or choose Any sender', false); return; }
  }
  const body = { label: label, allowed_from: scope === 'list' ? kfAddrs.slice() : null };
  const btn = document.getElementById('kf-save-btn');
  setBtnBusy(btn, true, 'Saving…');
  const kind = id ? 'change' : 'create_key';
  try {
    const r = id
      ? await api('/api/api-keys/' + encodeURIComponent(id), { method: 'PATCH', body: body })
      : await api('/api/api-keys', { method: 'POST', body: body });
    if (r.error) { toast(failureText(r, kind), false); return; }
    if (!id && (typeof r.key !== 'string' || !r.key.trim() || typeof r.secret !== 'string' || !r.secret.trim())) {
      toast(UNCONFIRMED_TEXT.create_key, false);
      return;
    }
    closeModal('key-modal');
    await fetchApiKeys();
    if (id) {
      toast('API key updated');
    } else {
      showReveal('API key created: ' + (r.api_key ? r.api_key.label : label),
        'This is the only time the key and secret are shown. Store them now: Unsent keeps a hash of the key and an encrypted copy of the secret, and cannot show either again.',
        [
          { label: 'API key (X-API-Key)', env: 'UNSENT_API_KEY', value: r.key },
          { label: 'Signing secret', env: 'UNSENT_API_SECRET', value: r.secret, hint: 'Signs requests in signed/full mode, the same way as the environment secret.' }
        ]);
    }
  } catch (e) {
    toast(UNCONFIRMED_TEXT[kind], false);
  } finally {
    setBtnBusy(btn, false);
  }
}

async function toggleApiKey(id, btn) {
  const k = apiKeysCache.find(x => x.id === id);
  if (!k) return;
  if (k.is_active && !confirm('Disable "' + k.label + '"? Requests with this key get 401 until you enable it again.')) return;
  setBtnBusy(btn, true, '…');
  try {
    const r = await api('/api/api-keys/' + encodeURIComponent(id), { method: 'PATCH', body: { is_active: !k.is_active } });
    if (r.error) toast(failureText(r, 'change'), false);
    else { toast(k.is_active ? 'Key disabled' : 'Key enabled'); fetchApiKeys(); }
  } catch (e) {
    toast(UNCONFIRMED_TEXT.change, false);
  } finally {
    setBtnBusy(btn, false);
  }
}

async function revokeApiKey(id) {
  const k = apiKeysCache.find(x => x.id === id);
  if (!k) return;
  const ok = await showConfirmModal({
    title: 'Revoke API Key',
    message: 'Revoke "' + k.label + '" (' + k.key_prefix + '…)? Apps using it get 401 immediately. This cannot be undone; its emails stay in the logs.',
    confirmLabel: 'Revoke Key',
    danger: true
  });
  if (!ok) return;
  try {
    const r = await api('/api/api-keys/' + encodeURIComponent(id), { method: 'DELETE' });
    if (r.error) toast(failureText(r, 'change'), false);
    else { toast('API key revoked'); fetchApiKeys(); }
  } catch (e) {
    toast(UNCONFIRMED_TEXT.change, false);
  }
}

// ── Webhooks ──────────────────────────────────────────────
function setWebhooksSupported(ok) {
  document.getElementById('wh-unsupported').style.display = ok ? 'none' : '';
  document.getElementById('wh-table-wrap').style.display = ok ? '' : 'none';
  document.getElementById('btn-new-wh').disabled = !ok;
}

async function fetchWebhooks(btn) {
  setBtnBusy(btn, true);
  try {
    const r = await api('/api/webhooks');
    if (r._status === 404) { setWebhooksSupported(false); return; }
    setWebhooksSupported(true);
    if (!Array.isArray(r.webhooks)) { webhooksLoadFailed(errText(r)); return; }
    webhooksCache = r.webhooks || [];
    webhooksLoaded = true;
    renderWebhooks();
    renderInbound();
  } catch (e) {
    webhooksLoadFailed(e.message);
  } finally {
    setBtnBusy(btn, false);
  }
}

function webhooksLoadFailed(message) {
  loadErrorToast('Error loading webhooks: ' + message);
  if (webhooksLoaded) return;
  document.getElementById('wh-body').innerHTML = '<tr role="row"><td role="cell" colspan="6"><div class="empty-state" style="padding:40px 20px"><div style="font-size:12.5px;overflow-wrap:anywhere;">Could not load the webhooks: ' + escWrap(message) + '</div></div></td></tr>';
}

function whScopeLabel(id) {
  if (!id) return '<span class="muted-note">All emails</span>';
  return esc(keyLabel(id)) + (id !== 'root' ? '<div class="cell-sub">' + esc(id) + '</div>' : '');
}

function whEventsCell(events) {
  const list = Array.isArray(events) ? events : [];
  if (!list.length || WEBHOOK_EVENTS.every(e => list.indexOf(e) !== -1)) return '<span class="muted-note">All events</span>';
  return '<div class="meta-chips" style="margin-top:0">' + list.map(e => '<span class="meta-chip">' + esc(String(e).replace(/^email[.]/, '')) + '</span>').join('') + '</div>';
}

function whLastCell(w) {
  const s = w.last_success_at || 0, f = w.last_failure_at || 0;
  if (!s && !f) return '<span class="cell-time">Never</span>';
  if (s >= f) return '<span class="status-tag tag-dispatched" style="font-size:12px"><span class="tag-dot">●</span>' + fmt(s) + '</span>';
  return '<span class="status-tag tag-failed" style="font-size:12px" title="Last attempt failed"><span class="tag-dot">✕</span>' + fmt(f) + '</span>';
}

function renderWebhooks() {
  const tb = document.getElementById('wh-body');
  if (!webhooksCache.length) {
    tb.innerHTML = '<tr role="row"><td role="cell" colspan="6"><div class="empty-state" style="padding:40px 20px"><div style="font-weight:600;font-size:14px;color:var(--text-primary);margin-bottom:4px;">No webhook endpoints</div><div style="font-size:12.5px;">Add an endpoint to receive email.sent, email.failed, bounces and complaints.</div></div></td></tr>';
    return;
  }
  tb.innerHTML = webhooksCache.map(w => '<tr role="row">'
    + '<td role="cell" class="may-wrap" data-label="Endpoint"><div><div class="url-cell">' + escWrap(w.url) + '</div><div class="cell-sub">' + (w.description ? '<span style="overflow-wrap:anywhere">' + escWrap(w.description) + '</span> · ' : '') + esc(w.id) + '</div></div></td>'
    + '<td role="cell" data-label="Events"><div>' + whEventsCell(w.events) + '</div></td>'
    + '<td role="cell" class="may-wrap" data-label="Scope"><div>' + whScopeLabel(w.api_key_id) + '</div></td>'
    + '<td role="cell" data-label="Status"><div>' + activeTag(w.is_active) + '</div></td>'
    + '<td role="cell" data-label="Last Delivery"><div>' + whLastCell(w) + '</div></td>'
    + '<td role="cell"><div class="row-actions">'
      + '<button class="btn-subtle btn-xs" data-id="' + esc(w.id) + '" onclick="testWebhook(this.dataset.id)">Send test</button>'
      + '<button class="btn-subtle btn-xs" data-id="' + esc(w.id) + '" onclick="openDeliveries(this.dataset.id)">Deliveries</button>'
      + '<button class="btn-subtle btn-xs" data-id="' + esc(w.id) + '" onclick="openWebhookModal(this.dataset.id)">Edit</button>'
      + '<button class="btn-subtle btn-xs" data-id="' + esc(w.id) + '" onclick="toggleWebhook(this.dataset.id, this)">' + (w.is_active ? 'Disable' : 'Enable') + '</button>'
      + '<button class="btn-subtle btn-xs" data-id="' + esc(w.id) + '" onclick="rotateWebhookSecret(this.dataset.id)">Rotate secret</button>'
      + '<button class="btn-subtle btn-subtle-danger btn-xs" data-id="' + esc(w.id) + '" onclick="deleteWebhook(this.dataset.id)">Delete</button>'
    + '</div></td>'
  + '</tr>').join('');
}

function openWebhookModal(id) {
  const w = id ? webhooksCache.find(x => x.id === id) : null;
  if (id && !w) return;
  document.getElementById('wf-id').value = w ? w.id : '';
  document.getElementById('wf-url').value = w ? w.url : '';
  document.getElementById('wf-desc').value = w && w.description ? w.description : '';
  document.getElementById('wh-modal-title').textContent = w ? 'Edit Webhook Endpoint' : 'Add Webhook Endpoint';
  document.getElementById('wf-save-btn').textContent = w ? 'Save Changes' : 'Add Endpoint';
  const evs = w && Array.isArray(w.events) && w.events.length ? w.events : WEBHOOK_EVENTS;
  document.getElementById('wf-events').innerHTML = WEBHOOK_EVENTS.map(e =>
    '<label class="check-opt"><input type="checkbox" value="' + esc(e) + '"' + (evs.indexOf(e) !== -1 ? ' checked' : '') + '>' + esc(e) + '</label>'
  ).join('');
  const sel = document.getElementById('wf-scope');
  const cur = w && w.api_key_id ? w.api_key_id : '';
  const opts = [['', 'All emails'], ['root', 'Environment key (root)']].concat(apiKeysCache.map(k => [k.id, k.label + ' (' + k.key_prefix + '…)']));
  if (cur && !opts.some(o => o[0] === cur)) opts.push([cur, cur + ' (revoked)']);
  sel.innerHTML = opts.map(o => '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>').join('');
  sel.value = cur;
  initCustomSelect('wf-scope');
  syncCustomSelect('wf-scope');
  openModal('wh-modal');
  setTimeout(() => document.getElementById('wf-url').focus(), 30);
}

async function saveWebhook(ev) {
  ev.preventDefault();
  const id = document.getElementById('wf-id').value;
  const url = document.getElementById('wf-url').value.trim();
  const events = Array.from(document.querySelectorAll('#wf-events input:checked')).map(x => x.value);
  if (!events.length) { toast('Pick at least one event', false); return; }
  const desc = document.getElementById('wf-desc').value.trim();
  const scopeVal = document.getElementById('wf-scope').value;
  const existing = id ? webhooksCache.find(x => x.id === id) : null;
  const body = { url: url, events: events, description: desc || null };
  if (!existing || scopeVal !== (existing.api_key_id || '')) {
    body.api_key_id = scopeVal || null;
  }
  const btn = document.getElementById('wf-save-btn');
  setBtnBusy(btn, true, 'Saving…');
  const kind = id ? 'change' : 'create_webhook';
  try {
    const r = id
      ? await api('/api/webhooks/' + encodeURIComponent(id), { method: 'PATCH', body: body })
      : await api('/api/webhooks', { method: 'POST', body: body });
    if (r._status === 404 && !id) { setWebhooksSupported(false); closeModal('wh-modal'); return; }
    if (r.error) { toast(failureText(r, kind), false); return; }
    if (!id && (typeof r.secret !== 'string' || !r.secret.trim())) {
      toast(UNCONFIRMED_TEXT.create_webhook, false);
      return;
    }
    closeModal('wh-modal');
    await fetchWebhooks();
    if (id) toast('Webhook updated');
    else revealWebhookSecret('Webhook endpoint added', r.secret);
  } catch (e) {
    toast(UNCONFIRMED_TEXT[kind], false);
  } finally {
    setBtnBusy(btn, false);
  }
}

function revealWebhookSecret(title, secret) {
  showReveal(title,
    'This is the only time the signing secret is shown. Store it in your receiver now; Unsent keeps only an encrypted copy.',
    [{ label: 'Signing secret', env: 'UNSENT_WEBHOOK_SECRET', value: secret, hint: 'Verify the <code class="mono">Unsent-Signature</code> header with it. See "How to verify a delivery" below the webhooks table.' }]);
}

async function toggleWebhook(id, btn) {
  const w = webhooksCache.find(x => x.id === id);
  if (!w) return;
  setBtnBusy(btn, true, '…');
  try {
    const r = await api('/api/webhooks/' + encodeURIComponent(id), { method: 'PATCH', body: { is_active: !w.is_active } });
    if (r.error) toast(failureText(r, 'change'), false);
    else { toast(w.is_active ? 'Webhook disabled' : 'Webhook enabled'); fetchWebhooks(); }
  } catch (e) {
    toast(UNCONFIRMED_TEXT.change, false);
  } finally {
    setBtnBusy(btn, false);
  }
}

async function rotateWebhookSecret(id) {
  const w = webhooksCache.find(x => x.id === id);
  if (!w) return;
  if (!confirm('Rotate the signing secret for ' + w.url + '? For 24 hours deliveries are signed with both the new and the old secret.')) return;
  try {
    const r = await api('/api/webhooks/' + encodeURIComponent(id) + '/rotate-secret', { method: 'POST', body: {} });
    if (r.error) { toast(failureText(r, 'rotate_secret'), false); return; }
    if (typeof r.secret !== 'string' || !r.secret.trim()) {
      toast(UNCONFIRMED_TEXT.rotate_secret, false);
      return;
    }
    fetchWebhooks();
    revealWebhookSecret('New signing secret', r.secret);
  } catch (e) {
    toast(UNCONFIRMED_TEXT.rotate_secret, false);
  }
}

async function deleteWebhook(id) {
  const w = webhooksCache.find(x => x.id === id);
  if (!w) return;
  const ok = await showConfirmModal({
    title: 'Delete Webhook Endpoint',
    message: 'Delete the webhook endpoint ' + w.url + '? Pending deliveries to it are dropped' + (RECEIVED_MAIL ? ', and its addresses under Received Mail are removed.' : '.'),
    confirmLabel: 'Delete Webhook',
    danger: true
  });
  if (!ok) return;
  try {
    const r = await api('/api/webhooks/' + encodeURIComponent(id), { method: 'DELETE' });
    if (r.error) toast(failureText(r, 'change'), false);
    else { toast('Webhook deleted'); fetchWebhooks(); fetchInbound(); }
  } catch (e) {
    toast(UNCONFIRMED_TEXT.change, false);
  }
}

// ── Received mail ─────────────────────────────────────────
async function fetchInbound(btn) {
  if (!RECEIVED_MAIL) return;
  setBtnBusy(btn, true);
  // The Refresh button also reloads what the section needs from the other lists.
  if (btn) { fetchProviders(); fetchWebhooks(); }
  try {
    const r = await api('/api/inbound-addresses');
    if (!Array.isArray(r.inbound_addresses)) { inboundLoadFailed(errText(r)); return; }
    inboundCache = r.inbound_addresses;
    renderInbound();
  } catch (e) {
    inboundLoadFailed(e.message);
  } finally {
    setBtnBusy(btn, false);
  }
}

function inboundLoadFailed(message) {
  loadErrorToast('Error loading received-mail addresses: ' + message);
  if (inboundCache) return;
  document.getElementById('inbound-body').innerHTML = '<tr role="row"><td role="cell" colspan="5"><div class="empty-state" style="padding:40px 20px"><div style="font-size:12.5px;overflow-wrap:anywhere;">Could not load the addresses: ' + escWrap(message) + '</div></div></td></tr>';
}

// A linked provider gets its events through the main one, so an address listed under it would never raise a notice.
function resendProviders(keepId) {
  return provsCache.filter(p => p.type === 'resend' && (!p.events_from_provider_id || p.id === keepId));
}

function renderInbound() {
  if (!RECEIVED_MAIL) return;
  const noProvider = provsLoaded && !resendProviders().length;
  const noWebhook = webhooksLoaded && !webhooksCache.length;
  document.getElementById('btn-new-inbound').disabled = !inboundCache || !resendProviders().length || !webhooksCache.length;
  const missing = document.getElementById('inbound-missing');
  const first = [];
  if (noProvider) first.push('a Resend provider under <a href="javascript:void(0)" style="color:var(--text-primary)" data-view="v-prov" onclick="switchView(this.dataset.view)">Providers</a>');
  if (noWebhook) first.push('a webhook endpoint under Status Webhooks above');
  missing.innerHTML = first.length ? '<div><b>Add this first:</b> ' + first.join(' and ') + '.</div>' : '';
  missing.style.display = first.length ? '' : 'none';
  if (!inboundCache) return;

  const tb = document.getElementById('inbound-body');
  if (!inboundCache.length) {
    tb.innerHTML = '<tr role="row"><td role="cell" colspan="5"><div class="empty-state" style="padding:40px 20px"><div style="font-weight:600;font-size:14px;color:var(--text-primary);margin-bottom:4px;">No addresses listed</div><div style="font-size:12.5px;">Mail that Resend receives raises no notice until you add its address here.</div></div></td></tr>';
    return;
  }
  tb.innerHTML = inboundCache.map(a => {
    const p = provsCache.find(x => x.id === a.provider_id);
    const w = webhooksCache.find(x => x.id === a.webhook_id);
    const button = (label, call, cls) => '<button class="btn-subtle btn-xs' + (cls || '') + '" data-id="' + esc(a.id) + '" aria-label="' + esc(label + ' ' + a.address) + '" onclick="' + call + '">' + label + '</button>';
    return '<tr role="row">'
      + '<td role="cell" class="may-wrap" data-label="Address"><div><div class="url-cell">' + escWrap(a.address) + '</div>' + (a.forward_subject ? '<div class="muted-note">Subject included</div>' : '') + '</div></td>'
      + '<td role="cell" class="may-wrap" data-label="Provider"><div>' + esc(p ? p.name : a.provider_id) + '<div class="cell-sub" style="overflow-wrap:anywhere">' + escWrap(a.provider_id) + '</div>' + (p && !p.is_active ? '<div class="muted-note">Provider is disabled: no notices</div>' : '') + '</div></td>'
      + '<td role="cell" class="may-wrap" data-label="Webhook"><div><div class="url-cell">' + escWrap(w ? w.url : a.webhook_id) + '</div>' + (w && !w.is_active ? '<div class="muted-note">Webhook is disabled: no notices</div>' : '') + '</div></td>'
      + '<td role="cell" data-label="Status"><div>' + activeTag(a.is_active) + '</div></td>'
      + '<td role="cell"><div class="row-actions">'
        + button('Edit', 'openInboundModal(this.dataset.id)')
        + button(a.is_active ? 'Disable' : 'Enable', 'toggleInbound(this.dataset.id, this)')
        + button('Delete', 'deleteInbound(this.dataset.id)', ' btn-subtle-danger')
      + '</div></td>'
    + '</tr>';
  }).join('');
}

function findInbound(id) { return (inboundCache || []).find(x => String(x.id) === String(id)); }

function fillInboundSelect(id, options, current) {
  const sel = document.getElementById(id);
  if (current && !options.some(o => o[0] === current)) options.push([current, current]);
  sel.innerHTML = options.map(o => '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>').join('');
  sel.value = current || (options.length ? options[0][0] : '');
  initCustomSelect(id);
  syncCustomSelect(id);
}

function openInboundModal(id) {
  const a = id ? findInbound(id) : null;
  if (id && !a) return;
  inboundEditing = a;
  document.getElementById('inbound-modal-title').textContent = a ? 'Edit Address' : 'Add Address';
  document.getElementById('if-save-btn').textContent = a ? 'Save Changes' : 'Add Address';
  document.getElementById('if-address').value = a ? a.address : '';
  document.getElementById('if-subject').checked = Boolean(a && a.forward_subject);
  const off = x => x.is_active ? '' : ' [Disabled]';
  // Entries that can work come first, so the preselected one is not a disabled entry.
  const activeFirst = list => list.filter(x => x.is_active).concat(list.filter(x => !x.is_active));
  fillInboundSelect('if-provider', activeFirst(resendProviders(a && a.provider_id)).map(p => [p.id, p.name + ' (' + p.id + ')' + off(p)]), a && a.provider_id);
  fillInboundSelect('if-webhook', activeFirst(webhooksCache).map(w => [w.id, w.url + (w.description ? ' (' + w.description + ')' : '') + off(w)]), a && a.webhook_id);
  openModal('inbound-modal');
  setTimeout(() => document.getElementById('if-address').focus(), 30);
}

async function saveInbound(ev) {
  ev.preventDefault();
  const old = inboundEditing;
  const body = {
    address: document.getElementById('if-address').value.trim().toLowerCase(),
    provider_id: document.getElementById('if-provider').value,
    webhook_id: document.getElementById('if-webhook').value,
    forward_subject: document.getElementById('if-subject').checked
  };
  if (old) {
    Object.keys(body).forEach(k => { if (body[k] === old[k]) delete body[k]; });
    if (!Object.keys(body).length) { closeModal('inbound-modal'); return; }
  }
  const btn = document.getElementById('if-save-btn');
  setBtnBusy(btn, true, 'Saving…');
  try {
    const r = old
      ? await api('/api/inbound-addresses/' + encodeURIComponent(old.id), { method: 'PATCH', body: body })
      : await api('/api/inbound-addresses', { method: 'POST', body: body });
    if (!r.inbound_address) { toast(failureText(r, 'change'), false); return; }
    closeModal('inbound-modal');
    toast(old ? 'Address updated' : 'Address added');
    fetchInbound();
  } catch (e) {
    toast(UNCONFIRMED_TEXT.change, false);
  } finally {
    setBtnBusy(btn, false);
  }
}

async function toggleInbound(id, btn) {
  const a = findInbound(id);
  if (!a) return;
  setBtnBusy(btn, true, '…');
  try {
    const r = await api('/api/inbound-addresses/' + encodeURIComponent(id), { method: 'PATCH', body: { is_active: !a.is_active } });
    if (!r.inbound_address) toast(failureText(r, 'change'), false);
    else { toast(a.is_active ? 'Address disabled' : 'Address enabled'); fetchInbound(); }
  } catch (e) {
    toast(UNCONFIRMED_TEXT.change, false);
  } finally {
    setBtnBusy(btn, false);
  }
}

async function deleteInbound(id) {
  const a = findInbound(id);
  if (!a) return;
  const ok = await showConfirmModal({
    title: 'Delete Address',
    message: 'Delete ' + a.address + ' from the list? Mail to it no longer raises a notice.',
    confirmLabel: 'Delete Address',
    danger: true
  });
  if (!ok) return;
  try {
    const r = await api('/api/inbound-addresses/' + encodeURIComponent(id), { method: 'DELETE' });
    if (!r.success) toast(failureText(r, 'change'), false);
    else { toast('Address deleted'); fetchInbound(); }
  } catch (e) {
    toast(UNCONFIRMED_TEXT.change, false);
  }
}

let deliveriesWebhookId = '';

function openDeliveries(id, keepResult) {
  const w = webhooksCache.find(x => x.id === id);
  deliveriesWebhookId = id;
  document.getElementById('whd-url').innerHTML = escWrap(w ? w.url : id);
  if (!keepResult) document.getElementById('whd-result').innerHTML = '';
  document.getElementById('whd-body').innerHTML = '<div class="muted-note">Loading…</div>';
  openModal('whd-modal');
  loadDeliveries();
}

async function testWebhook(id) {
  openDeliveries(id, true);
  const res = document.getElementById('whd-result');
  res.innerHTML = '<div class="result-banner"><span class="muted-note">Sending a webhook.test event…</span></div>';
  try {
    const r = await api('/api/webhooks/' + encodeURIComponent(id) + '/test', { method: 'POST', body: {} });
    if (r.error && r.delivered === undefined) {
      res.innerHTML = '<div class="result-banner bad"><span class="rb-mark">✕</span><div>' + escWrap(failureText(r, 'webhook_test', '')) + '</div></div>';
    } else if (r.delivered) {
      res.innerHTML = '<div class="result-banner ok"><span class="rb-mark">✓</span><div><b>Test event delivered.</b> The endpoint answered HTTP ' + esc(r.status) + '.</div></div>';
    } else {
      res.innerHTML = '<div class="result-banner bad"><span class="rb-mark">✕</span><div><b>Test event not delivered.</b> '
        + (r.status ? 'The endpoint answered HTTP ' + esc(r.status) + '. ' : '')
        + (r.error ? '<span class="mono" style="font-size:12px">' + escWrap(r.error) + '</span>' : '') + '</div></div>';
    }
  } catch (e) {
    res.innerHTML = '<div class="result-banner bad"><span class="rb-mark">✕</span><div>' + escWrap(UNCONFIRMED_TEXT.webhook_test) + '</div></div>';
  }
  loadDeliveries();
  fetchWebhooks();
}

function deliveryStatusTag(d) {
  const st = String(d.status || (d.delivered === true ? 'delivered' : d.delivered === false ? 'failed' : 'pending'));
  if (st === 'delivered' || st === 'success' || st === 'sent') return '<span class="status-tag tag-dispatched" style="font-size:12px"><span class="tag-dot">●</span>Delivered</span>';
  if (st === 'failed') return '<span class="status-tag tag-failed" style="font-size:12px"><span class="tag-dot">✕</span>Failed</span>';
  return '<span class="status-tag tag-staged" style="font-size:12px"><span class="tag-dot">○</span>' + esc(st.charAt(0).toUpperCase() + st.slice(1)) + '</span>';
}

async function loadDeliveries() {
  const id = deliveriesWebhookId;
  const box = document.getElementById('whd-body');
  if (!id || !box) return;
  try {
    const r = await api('/api/webhooks/' + encodeURIComponent(id) + '/deliveries?limit=50');
    if (r.error) { box.innerHTML = '<div class="muted-note" style="overflow-wrap:anywhere">' + escWrap(errText(r)) + '</div>'; return; }
    const list = r.deliveries || [];
    if (!list.length) { box.innerHTML = '<div class="empty-state" style="padding:32px 12px"><div style="font-size:12.5px;">No deliveries yet. Send a test event or an email to see attempts here.</div></div>'; return; }
    box.innerHTML = '<div class="table-container docs-table"><table class="int-table stack-table" role="table"><thead role="rowgroup"><tr role="row"><th role="columnheader">Time</th><th role="columnheader">Event</th><th role="columnheader">Result</th><th role="columnheader">HTTP</th><th role="columnheader">Attempts</th><th role="columnheader">Error / next retry</th></tr></thead><tbody role="rowgroup">'
      + list.map(function(d) {
          const t = d.attempted_at || d.last_attempt_at || d.updated_at || d.created_at;
          const evType = d.event_type || d.type || (d.event && d.event.type) || '—';
          const http = d.last_status !== undefined ? d.last_status : d.response_status !== undefined ? d.response_status : d.http_status !== undefined ? d.http_status : d.status_code;
          const attempts = d.attempts !== undefined ? d.attempts : d.attempt;
          const err = d.error || d.last_error || '';
          const next = (d.status === 'pending' && d.next_attempt_at) ? 'retry ' + fmt(d.next_attempt_at) : '';
          return '<tr role="row">'
            + '<td role="cell" data-label="Time"><div>' + fmtTimeCell(t) + '</div></td>'
            + '<td role="cell" data-label="Event" class="mono" style="font-size:12px"><div>' + esc(evType) + (d.event_id ? '<div class="cell-sub">' + esc(d.event_id) + '</div>' : '') + '</div></td>'
            + '<td role="cell" data-label="Result"><div>' + deliveryStatusTag(d) + '</div></td>'
            + '<td role="cell" data-label="HTTP" class="mono" style="font-size:12px"><div>' + (http === null || http === undefined ? '—' : esc(String(http))) + '</div></td>'
            + '<td role="cell" data-label="Attempts" class="mono" style="font-size:12px"><div>' + (attempts === undefined || attempts === null ? '—' : esc(String(attempts))) + '</div></td>'
            + '<td role="cell" data-label="Error / next retry" class="mono" style="font-size:11.5px;color:var(--text-muted);overflow-wrap:anywhere"><div>' + escWrap([err, next].filter(Boolean).join(' · ') || '—') + '</div></td>'
          + '</tr>';
        }).join('')
      + '</tbody></table></div>';
  } catch (e) {
    box.innerHTML = '<div class="muted-note" style="overflow-wrap:anywhere">Could not load deliveries: ' + escWrap(e.message) + '</div>';
  }
}

const WEBHOOK_VERIFY_SNIPPET = [
  "import crypto from 'node:crypto';",
  "",
  "// rawBody: the request body exactly as received, before JSON parsing",
  "export function verifyUnsent(headers, rawBody, secret) {",
  "  const id = headers['unsent-webhook-id'];",
  "  const ts = headers['unsent-webhook-timestamp'];",
  "  const sigHeader = headers['unsent-signature'] || '';",
  "  if (!id || !ts) return false;",
  "  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;",
  "  const expected = crypto.createHmac('sha256', secret) // full secret, incl. whsec_",
  "    .update(id + '.' + ts + '.' + rawBody)",
  "    .digest('hex');",
  "  // During a rotation the header holds two signatures: 'v1=<new> v1=<old>'",
  "  return sigHeader.split(' ').some((part) => {",
  "    const sig = part.startsWith('v1=') ? part.slice(3) : '';",
  "    return sig.length === expected.length &&",
  "      crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));",
  "  });",
  "}",
  "// Then de-duplicate on headers['unsent-webhook-id'] and respond 2xx quickly."
].join(String.fromCharCode(10));

(function initWebhookSnippet() {
  const el = document.getElementById('wh-verify-snippet');
  if (el) el.textContent = WEBHOOK_VERIFY_SNIPPET;
})();

// ── Provider inbound-event verification fields ────────────
const PROVIDER_EVENT_FIELDS = {
  resend: ['webhook_secret'],
  sendgrid: ['webhook_public_key'],
  mailgun: ['webhook_signing_key'],
  postmark: ['webhook_username', 'webhook_password']
};
const ALL_EVENT_FIELDS = ['webhook_secret', 'webhook_public_key', 'webhook_signing_key', 'webhook_username', 'webhook_password'];
const PROVIDER_EVENT_HINTS = {
  resend: 'In Resend, open Webhooks, add the inbound URL below for email.bounced, email.complained and email.delivered, and paste the signing secret here.',
  sendgrid: 'In SendGrid, open Mail Settings → Event Webhook, set the inbound URL below, turn on the Signed Event Webhook and paste its verification key here.',
  mailgun: 'In Mailgun, open Sending → Webhooks, add the inbound URL below for bounces, complaints and deliveries, and paste the HTTP webhook signing key here.',
  postmark: 'In Postmark, add a webhook with the inbound URL below and Basic auth credentials, then enter the same username and password here.'
};

function resetProviderEventFields(creds, providerId) {
  const c = creds || {};
  ALL_EVENT_FIELDS.forEach(function(f) {
    const inp = document.getElementById('pf-ev-' + f);
    const pill = document.getElementById('pf-ev-set-' + f);
    const isSet = c[f] !== undefined && c[f] !== null && c[f] !== '';
    if (inp) {
      if (!inp.dataset.ph) inp.dataset.ph = inp.placeholder;
      const plainUser = f === 'webhook_username' && isSet && String(c[f]).indexOf('•') === -1;
      inp.value = plainUser ? String(c[f]) : '';
      inp.placeholder = isSet && !plainUser ? '•••••••• (leave blank to keep)' : inp.dataset.ph;
    }
    if (pill) pill.textContent = isSet ? '● Set' : '';
  });
  const linked = (provsCache.find(p => p.id === providerId && p.type === 'resend') || {}).events_from_provider_id;
  const from = document.getElementById('pf-ev-from');
  from.innerHTML = '<option value="">No other provider (own webhook only)</option>'
    + provsCache.filter(p => p.type === 'resend' && p.id !== providerId).map(p =>
        '<option value="' + esc(p.id) + '">' + esc(p.name) + ' (' + esc(p.id) + ')' + (p.is_active ? '' : ' [Disabled]') + '</option>'
      ).join('');
  from.value = linked || '';
  from.dataset.initial = from.value;
  initCustomSelect('pf-ev-from');
  syncCustomSelect('pf-ev-from');
  const urlGroup = document.getElementById('pf-ev-url-group');
  const pending = document.getElementById('pf-ev-url-pending');
  if (providerId) {
    document.getElementById('pf-ev-url').value = window.location.origin + '/api/provider-events/' + encodeURIComponent(providerId);
    urlGroup.style.display = '';
    pending.style.display = 'none';
  } else {
    urlGroup.style.display = 'none';
    pending.style.display = '';
  }
}

function syncProviderEventFields(type) {
  const fields = PROVIDER_EVENT_FIELDS[type];
  document.getElementById('cfg-events').style.display = fields ? '' : 'none';
  document.querySelectorAll('#cfg-events [data-ev]').forEach(el => { el.style.display = el.getAttribute('data-ev') === type ? '' : 'none'; });
  const hint = document.getElementById('pf-ev-hint');
  if (hint && PROVIDER_EVENT_HINTS[type]) hint.textContent = PROVIDER_EVENT_HINTS[type];
}

// Only send fields the admin typed; a blank field keeps the stored value.
function collectProviderEventFields(type, creds) {
  (PROVIDER_EVENT_FIELDS[type] || []).forEach(function(f) {
    const inp = document.getElementById('pf-ev-' + f);
    const v = inp ? inp.value.trim() : '';
    if (v) creds[f] = v;
  });
  return creds;
}

['pf-type', 'pf-routing-policy', 'te-prov', 'lf-status', 'lf-prio'].forEach(id => {
  initCustomSelect(id);
});

function applyRoute(route, isInitial) {
  if (route.docsSubTab && route.docsSubTab !== activeDocsSubTab) {
    switchDocsSubTab(route.docsSubTab, false);
  }
  if (route.viewId === 'v-logs') {
    const filtersChanged = applyLogFiltersFromRoute(route.logFilters);
    const prevId = activeLogEmailId;
    activeLogEmailId = route.logEmailId || null;
    const alreadyOnLogs = !isInitial && document.getElementById('v-logs').classList.contains('active');
    if (alreadyOnLogs && !filtersChanged) {
      if (activeLogEmailId !== prevId) collapseAllLogRows();
      if (activeLogEmailId) {
        ensureLogEmailExpanded(activeLogEmailId);
      }
      syncLogsUrl(true);
      return;
    }
    if (filtersChanged) { logsPage = 0; logsShownPage = 0; }
  }
  switchView(route.viewId, false);
}

window.addEventListener('popstate', function() {
  applyRoute(resolveCurrentRoute(), false);
});

window.addEventListener('hashchange', function() {
  applyRoute(resolveCurrentRoute(), false);
});

const initialRoute = resolveCurrentRoute();
applyRoute(initialRoute, true);

const savedSession = sessionStorage.getItem('unsent_session_token');
const savedUser = sessionStorage.getItem('unsent_admin_user');

if (savedSession) {
  document.getElementById('auth-overlay').style.display = 'none';
  onSignedInChange();
  document.getElementById('qr-base').innerHTML = escWrap(window.location.origin);
  if (initialRoute.viewId !== 'v-dash') fetchDash();
  if (initialRoute.viewId !== 'v-prov') fetchProviders();
  fetchKeys();
  fetchApiKeys(null, true);
  if (initialRoute.viewId !== 'v-logs') fetchLogs();
} else {
  if (initialRoute.viewId === 'v-docs') {
    renderCredentialsCard();
    renderDocCodeSnippets();
    renderEmailTemplates();
    renderApiReference();
  }
}
</script>
</body>
</html>`;
}
