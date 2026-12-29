"""Builds share/: the no-login version as one page any web host can serve, plus the files that let a phone install it."""
import re, pathlib, shutil
here = pathlib.Path(__file__).parent
page = (here / 'index.html').read_text()
code = {n: (here / n).read_text().replace('</script', '<\\/script') for n in ('edge.js', 'live.js', 'app.js')}
about = 'Live scores, win chances and scouting reports for prediction markets: injuries, stats, weather, playoff stakes and a fair price for football, basketball, MMA and more. No login.'
icon = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%232b7443'/%3E%3Cellipse cx='16' cy='16' rx='11' ry='7' fill='%237b3d1c'/%3E%3Cpath d='M10 16h12' stroke='%23fff' stroke-width='2' stroke-dasharray='3 2'/%3E%3C/svg%3E"
csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src data: 'self'; manifest-src 'self'; worker-src 'self'; connect-src 'self' https://site.api.espn.com https://gamma-api.polymarket.com https://clob.polymarket.com https://api.weather.gov; base-uri 'none'; form-action 'none'"
head = f'''<meta http-equiv="Content-Security-Policy" content="{csp}">
<meta name="description" content="{about}"><meta property="og:title" content="Matchup Edge"><meta property="og:description" content="{about}"><meta property="og:type" content="website">
<meta name="theme-color" content="#0b6b39"><link rel="icon" href="{icon}">
<link rel="manifest" href="manifest.webmanifest"><link rel="apple-touch-icon" href="icon-180.png"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Matchup Edge">
<link rel="preconnect" href="https://site.api.espn.com" crossorigin><link rel="preconnect" href="https://gamma-api.polymarket.com" crossorigin><link rel="preconnect" href="https://clob.polymarket.com" crossorigin>'''
page = re.sub(r'<meta name="claude:search"[^>]*>', lambda _: head, page, count=1)
page = page.replace('<claude-header>', '<header class="top-bar">').replace('</claude-header>', '</header>').replace('claude-header', '.top-bar')
for name in ('edge.js', 'app.js'):
    tag = f'<script src="{name}"></script>'; assert page.count(tag) == 1, name
    body = 'const PLAYED = ' + (here / 'played.json').read_text() + ';\n' + code['edge.js'] + '\n' + code['live.js'] if name == 'edge.js' else code['app.js']
    page = page.replace(tag, f'<script>\n{body}\n</script>')
out = here / 'share'; out.mkdir(exist_ok=True); (out / 'index.html').write_text(page)
shutil.copytree(here / 'data', out / 'data', dirs_exist_ok=True) # last night's reports, which the best picks start from
for f in (here / 'phone').iterdir():
    if f.suffix != '.svg': shutil.copy(f, out / f.name)
print('share/index.html', len(page.encode()) // 1024, 'KB')
