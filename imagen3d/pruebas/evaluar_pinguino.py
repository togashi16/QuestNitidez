"""Error real del pingüino reconstruido frente a su geometría exacta.

Requiere numpy, scipy y trimesh. Ejecutar después de prueba_nucleo.js:
    python3 imagen3d/pruebas/evaluar_pinguino.py
"""
import json, sys, numpy as np
from pathlib import Path
AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI.parent / 'herramientas'))
import generar_ejemplo as G
from scipy.spatial import cKDTree
import trimesh

# verdad: muestreo denso
paso = 0.05
xs = np.arange(-7, 7, paso) + paso/2; ys = np.arange(-6, 6, paso) + paso/2; zs = np.arange(-0.5, 18.5, paso) + paso/2
dentro = 0; sup = []
mn = np.array([1e9]*3); mx = -mn
for z in zs:
    X, Y = np.meshgrid(xs, ys, indexing='ij')
    P = np.stack([X, Y, np.full_like(X, z)], -1)
    d = G.sdf(P)
    m = d < 0
    dentro += m.sum()
    if m.any():
        pts = P[m]; mn = np.minimum(mn, pts.min(0)); mx = np.maximum(mx, pts.max(0))
    s = np.abs(d) < 0.02
    if s.any(): sup.append(P[s])
volGT = dentro * paso**3
sup = np.concatenate(sup)
centro = (mn + mx) / 2
print(f"GT: caja {(mx-mn+paso).round(2)} cm, volumen {volGT:.1f} cm3, centro {centro.round(3)}")
for exp in ['2', 'caja']:
    D = json.load(open(AQUI / 'salida' / f'pinguino_{exp}.json'))
    H = D['H']
    pos = np.array(D['pos']).reshape(-1, 3)
    ind = np.array(D['ind']).reshape(-1, 3)
    P = pos * H
    P[:, 2] -= D['base'] * H
    cm = (P.min(0) + P.max(0)) / 2
    P[:, 0] += centro[0] - cm[0]; P[:, 1] += centro[1] - cm[1]; P[:, 2] += (mn[2] - paso/2) - P[:, 2].min()
    malla = trimesh.Trimesh(P, ind, process=False)
    d1 = np.abs(G.sdf(P))
    arbol = cKDTree(P)
    d2, _ = arbol.query(sup)
    print(f"exponente {exp}: volumen {malla.volume:.1f} cm3 (error {100*(malla.volume-volGT)/volGT:+.1f}%), "
          f"malla->real media {d1.mean()*10:.2f} mm p95 {np.percentile(d1,95)*10:.2f} mm; real->malla media {d2.mean()*10:.2f} mm p95 {np.percentile(d2,95)*10:.2f} mm; "
          f"estanca={malla.is_watertight}")
