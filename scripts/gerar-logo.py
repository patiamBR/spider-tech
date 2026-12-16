import math
def catmull(pts, n=14):
    out=[]
    P=[pts[0]]+pts+[pts[-1]]
    for i in range(1,len(P)-2):
        p0,p1,p2,p3=P[i-1],P[i],P[i+1],P[i+2]
        for k in range(n):
            t=k/n; t2=t*t; t3=t2*t
            out.append(tuple(0.5*((2*p1[j])+(-p0[j]+p2[j])*t+(2*p0[j]-5*p1[j]+4*p2[j]-p3[j])*t2+(-p0[j]+3*p1[j]-3*p2[j]+p3[j])*t3) for j in range(2)))
    out.append(pts[-1]); return out
def perna(pts,w0):
    c=catmull(pts); L=[];R=[]; N=len(c)
    for i,(x,y) in enumerate(c):
        a=c[min(i+1,N-1)]; b=c[max(i-1,0)]
        dx,dy=a[0]-b[0],a[1]-b[1]; d=math.hypot(dx,dy) or 1
        nx,ny=-dy/d,dx/d
        f=i/(N-1); w=w0*(1-f)**0.85*(1+0.35*math.sin(f*math.pi*2)**2)/2
        L.append((x+nx*w,y+ny*w)); R.append((x-nx*w,y-ny*w))
    poly=L+R[::-1]
    return 'M'+' L'.join(f'{x:.2f} {y:.2f}' for x,y in poly)+'Z'
pernas=[
 ([(53,42),(60,32),(64,20),(61,9),(55,1)],5.2),
 ([(55,46),(67,40),(77,28),(80,16),(77,5)],5),
 ([(56,55),(71,51),(83,59),(88,73),(85,87)],5),
 ([(55,61),(66,71),(73,86),(71,101),(63,114)],5.4),
]
d=' '.join(perna(p,w) for p,w in pernas)
def svg(ink):
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 116">
<defs><linearGradient id="r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff6a85"/><stop offset=".55" stop-color="#f0294f"/><stop offset="1" stop-color="#b80f34"/></linearGradient>
<path id="p" d="{d}"/></defs>
<g fill="{ink}">
<use href="#p"/><use href="#p" transform="translate(100 0) scale(-1 1)"/>
<path d="M46.5 36 C 45 33, 45.5 31, 47 30.5 L 48.5 33.5 Z M53.5 36 C 55 33, 54.5 31, 53 30.5 L 51.5 33.5 Z"/>
<ellipse cx="50" cy="39" rx="5" ry="4.6"/>
<path d="M50 43 C 57 43, 59 48, 58 53 C 57 57, 54 59, 50 59 C 46 59, 43 57, 42 53 C 41 48, 43 43, 50 43 Z"/>
<path d="M50 58 C 62 58, 66 68, 64.5 78 C 63 88, 57 96, 50 98 C 43 96, 37 88, 35.5 78 C 34 68, 38 58, 50 58 Z"/>
</g>
<path d="M50 64 C 50.5 69, 55 71, 56.5 77 C 58 83, 55 89, 50 92 C 45 89, 42 83, 43.5 77 C 45 71, 49.5 69, 50 64 Z" fill="url(#r)"/>
<path d="M50 72 C 51.5 76, 53 79, 52 83 C 51.5 85, 50.6 86.5, 50 87 C 49.4 86.5, 48.5 85, 48 83 C 47 79, 48.5 76, 50 72 Z" fill="#ffd0da" opacity=".55"/>
</svg>'''
open('web/img/spider-logo.svg','w').write(svg('#0e0f14'))
