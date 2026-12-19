# Gera vendor/fa/css/icons.min.css e as fontes reduzidas só com os ícones citados no código.
# Rodar depois de usar ícone novo:  python3 scripts/icones.py   (precisa de: pip install fonttools brotli)
import re, glob, subprocess, os, sys
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web'))
css = open('vendor/fa/css/all.min.css').read()
m = {}
for sel, cp in re.findall(r'([^{}]+)\{content:"\\([0-9a-f]+)"\}', css):
    for n in re.findall(r'\.fa-([a-z0-9-]+):before', sel): m[n] = cp
txt = ''.join(open(f, errors='ignore').read() for f in glob.glob('js/**/*.js', recursive=True) + glob.glob('*.html'))
tokens = set(re.findall(r'[a-z0-9]+(?:-[a-z0-9]+)*', txt))
tokens |= {t[3:] for t in tokens if t.startswith('fa-')}
usados = {n: cp for n, cp in m.items() if n in tokens}
base = re.sub(r'[^{}]+\{content:"\\[0-9a-f]+"\}', '', css)
base = re.sub(r',url\(\.\./webfonts/[a-z0-9-]+\.ttf\) format\("truetype"\)', '', base)
# o nome do arquivo leva um resumo do conteúdo: celular nunca fica com fonte velha guardada
import hashlib
sub = os.environ.get('PYFTSUBSET', 'pyftsubset')
for velho in glob.glob('vendor/fa/webfonts/sub-*.woff2'): os.remove(velho)
for f in ['fa-solid-900', 'fa-regular-400', 'fa-brands-400']:
    tmp = f'vendor/fa/webfonts/sub-{f}.woff2'
    subprocess.run([sub, f'vendor/fa/webfonts/{f}.woff2', '--unicodes=' + ','.join(sorted(set(usados.values()))), '--flavor=woff2', f'--output-file={tmp}'], check=True)
    h = hashlib.sha1(open(tmp, 'rb').read()).hexdigest()[:8]
    os.rename(tmp, f'vendor/fa/webfonts/sub-{f}.{h}.woff2')
    base = base.replace(f'../webfonts/{f}.woff2', f'../webfonts/sub-{f}.{h}.woff2')
open('vendor/fa/css/icons.min.css', 'w').write(base + ''.join(f'.fa-{n}:before{{content:"\\{cp}"}}' for n, cp in sorted(usados.items())))
print(len(usados), 'ícones')
