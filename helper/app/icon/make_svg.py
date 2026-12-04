import math
W = 1024
cx, cy, R = 492, 548, 250          # knob centre / track radius
start, sweep, value = 135, 270, 0.62
def pt(a, r, x=None, y=None):
    x = cx if x is None else x; y = cy if y is None else y
    return x + r * math.cos(math.radians(a)), y + r * math.sin(math.radians(a))
def arc(a0, a1, r):
    x0, y0 = pt(a0, r); x1, y1 = pt(a1, r)
    large = 1 if (a1 - a0) % 360 > 180 else 0
    return f"M {x0:.1f} {y0:.1f} A {r} {r} 0 {large} 1 {x1:.1f} {y1:.1f}"
va = start + sweep * value
ticks = []
for i in range(11):
    a = start + sweep * i / 10
    x0, y0 = pt(a, R + 46); x1, y1 = pt(a, R + 70)
    on = i / 10 <= value + 1e-9
    ticks.append(f'<line x1="{x0:.1f}" y1="{y0:.1f}" x2="{x1:.1f}" y2="{y1:.1f}" stroke="{"#F2B544" if on else "#5A5E66"}" stroke-width="16" stroke-linecap="round"/>')
px0, py0 = pt(va, 70); px1, py1 = pt(va, 172)
# mouse pointer: classic arrow, tip resting on the knob's upper right
tipx, tipy = 610, 470
s = 1.55
arrow = [(0,0),(0,250),(58,196),(96,284),(138,266),(100,180),(176,180)]
apts = " ".join(f"{tipx + x*s*0.62:.1f},{tipy + y*s*0.62:.1f}" for x, y in arrow)
svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{W}" viewBox="0 0 {W} {W}">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#34373D"/><stop offset="1" stop-color="#15161A"/>
  </linearGradient>
  <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.22"/><stop offset="0.5" stop-color="#FFFFFF" stop-opacity="0"/>
  </linearGradient>
  <radialGradient id="knob" cx="0.38" cy="0.32" r="0.85">
    <stop offset="0" stop-color="#6A6E77"/><stop offset="0.55" stop-color="#3A3D44"/><stop offset="1" stop-color="#1E2024"/>
  </radialGradient>
  <linearGradient id="val" x1="0" y1="1" x2="1" y2="0">
    <stop offset="0" stop-color="#E0902A"/><stop offset="1" stop-color="#FFD27A"/>
  </linearGradient>
  <filter id="sh" x="-30%" y="-30%" width="160%" height="160%">
    <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#000" flood-opacity="0.55"/>
  </filter>
  <filter id="sh2" x="-30%" y="-30%" width="160%" height="160%">
    <feDropShadow dx="6" dy="12" stdDeviation="10" flood-color="#000" flood-opacity="0.5"/>
  </filter>
</defs>
<rect x="100" y="100" width="824" height="824" rx="186" fill="url(#bg)"/>
<rect x="100" y="100" width="824" height="824" rx="186" fill="url(#rim)"/>
<rect x="101.5" y="101.5" width="821" height="821" rx="184.5" fill="none" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="3"/>
{''.join(ticks)}
<path d="{arc(start, start + sweep, R)}" fill="none" stroke="#3B3E45" stroke-width="34" stroke-linecap="round"/>
<path d="{arc(start, va, R)}" fill="none" stroke="url(#val)" stroke-width="34" stroke-linecap="round"/>
<circle cx="{cx}" cy="{cy}" r="186" fill="url(#knob)" filter="url(#sh)"/>
<circle cx="{cx}" cy="{cy}" r="184" fill="none" stroke="#FFFFFF" stroke-opacity="0.10" stroke-width="4"/>
<line x1="{px0:.1f}" y1="{py0:.1f}" x2="{px1:.1f}" y2="{py1:.1f}" stroke="#FFD27A" stroke-width="26" stroke-linecap="round"/>
<polygon points="{apts}" fill="#FFFFFF" stroke="#111214" stroke-width="16" stroke-linejoin="round" filter="url(#sh2)"/>
</svg>'''
open('AppIcon.svg', 'w').write(svg)
