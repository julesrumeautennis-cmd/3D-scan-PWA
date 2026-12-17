"""Regenerate the Letter calibration sheet with Python 3 + ReportLab."""
from pathlib import Path
import xml.etree.ElementTree as ET
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import mm
from reportlab.lib.colors import HexColor

PUBLIC = Path(__file__).resolve().parents[1] / "public"
SVG = ET.parse(PUBLIC / "capture-card.svg").getroot()
dots = SVG.findall(".//{*}circle")
assert SVG.attrib["viewBox"] == "0 0 82 102" and len(dots) == 4
assert abs(float(dots[0].get("cx")) - float(dots[1].get("cx"))) == 28
assert abs(float(dots[0].get("cy")) - float(dots[3].get("cy"))) == 28
_, H = letter
c = canvas.Canvas(str(PUBLIC / "capture-card.pdf"), pagesize=letter, invariant=True)
c.setTitle("Artefax | Orbit card for jewelry scans")
c.setAuthor("Artefax")
c.setViewerPreference("PrintScaling", "None")
ink, quiet, line, blue = "#142638", "#475D6C", "#BAC6CE", "#3079CC"

def text(x, y, label, size, font="Helvetica", color=ink, align="left", tracking=0):
    width = c.stringWidth(label, font, size) + max(0, len(label)-1)*tracking
    if align == "center":
        x -= width/2
    elif align == "right":
        x -= width
    c.setFillColor(HexColor(color))
    o = c.beginText(x, H-y)
    o.setFont(font, size)
    o.setCharSpace(tracking)
    o.textOut(label)
    c.drawText(o)

def stroke(x, y, u, v, width=.6, color=line):
    c.setLineWidth(width)
    c.setStrokeColor(HexColor(color))
    c.line(x, H-y, u, H-v)

def poly(points, width=.85, color=ink):
    for a, b in zip(points, points[1:]):
        stroke(*a, *b, width, color)

def ellipse(x, y, rx, ry, color=ink, width=.85):
    c.setStrokeColor(HexColor(color))
    c.setLineWidth(width)
    c.ellipse(x-rx, H-y-ry, x+rx, H-y+ry, stroke=1, fill=0)

# Page furniture and mark are outside the crop area.
for shape in [[(0,-10),(9,0),(0,10),(-9,0),(0,-10)],
              [(0,-10),(4,0),(0,10),(-4,0),(0,-10)],
              [(-9,0),(9,0)],[(-4.5,-5),(4.5,-5)]]:
    poly([(59+x,51+y) for x,y in shape])
text(79,55,"ARTEFAX",14,"Times-Bold",tracking=2.1)
text(562,54,"JEWELRY STUDIO    /    01",8.5,"Helvetica-Bold",quiet,"right",1)
stroke(50,75,562,75)
text(49,134,"Orbit card",48,"Times-Roman")
text(51,162,"Use the four colored dots to give your scan a real-world scale.",12,color=quiet)

# Match the 82 x 102 mm SVG in physical units, including its internal margins.
x, y = 53, 211
w, h = 82*mm, 102*mm
for x0,dx in [(x,-1),(x+w,1)]:
    for y0,dy in [(y,-1),(y+h,1)]:
        stroke(x0+dx*2,y0,x0+dx*10,y0,.55,quiet)
        stroke(x0,y0+dy*2,x0,y0+dy*10,.55,quiet)
text(x+6*mm,y+6.4*mm,"ARTEFAX",3.4*mm,"Helvetica-Bold",tracking=.7*mm)
text(x+76*mm,y+6.4*mm,"ORBIT CARD  ·  01",2.6*mm,align="right")
field = SVG.find("./{*}g/{*}rect")
fx,fy,fw,fh = (float(field.get(k))*mm for k in ["x","y","width","height"])
c.setFillColor(HexColor(field.get("fill")))
c.rect(x+fx,H-y-fy-fh,fw,fh,stroke=0,fill=1)
for dot in dots:
    cx,cy,r=(float(dot.get(k))*mm for k in ["cx","cy","r"])
    c.setFillColor(HexColor(dot.get("fill")))
    c.circle(x+cx,H-y-cy,r,stroke=0,fill=1)
text(x+6*mm,y+86*mm,"Print at 100% on matte paper. Check the scale.",2.6*mm)
text(x+6*mm,y+90*mm,"Center your piece and keep all four dots visible.",2.6*mm)
for a in [6,34]:
    stroke(x+a*mm,y+94*mm,x+a*mm,y+98*mm,.25*mm,ink)
stroke(x+6*mm,y+96*mm,x+34*mm,y+96*mm,.25*mm,ink)
text(x+36*mm,y+97*mm,"28 mm",2.6*mm)

def instruction(top, n, title, lines):
    text(331,top,f"0{n}",9,"Helvetica-Bold",blue,tracking=.4)
    text(357,top,title,13,"Helvetica-Bold")
    for i,label in enumerate(lines):
        text(357,top+21+15*i,label,10.5,color=quiet)
instruction(228,1,"Print at actual size",[
    "Use color and matte US Letter paper.",
    "Choose 100% scale and turn off",
    "Fit to page in your print settings."])
stroke(331,301,562,301)
instruction(325,2,"Measure the scale",[
    "Check the line on the card with a ruler.",
    "The two end ticks must be 28 mm apart.",
    "Reprint if the measurement differs."])
stroke(331,398,562,398)
instruction(422,3,"Center the jewelry",[
    "Trim at the corner marks if you like.",
    "Lay one piece up to 26 mm wide flat",
    "between the dots. Use soft, even light",
    "and keep all four dots in view."])

stroke(50,548,562,548)
text(50,590,"Move the phone, keep the piece still.",23,"Times-Roman")
text(50,616,"Open New scan and choose Use camera. Make one slow circle from a low angle,",11,color=quiet)
text(50,632,"then a second circle from higher up. Follow the guide until both rings fill.",11,color=quiet)
# Side view of the two orbits, entirely outside the physical target.
for ox,dy,angle,title in [(50,0,"33°","LOW PASS"),(317,0,"62°","HIGH PASS")]:
    cx=ox+43
    ellipse(cx,688,36,7,line)
    ellipse(cx,688,10,3)
    ellipse(cx,686,10,3)
    high=ox>100
    px,py=(cx+17,654) if high else (cx+31,666)
    c.setDash(2,2)
    stroke(cx,686,px,py,.7,blue)
    c.setDash()
    c.saveState()
    c.translate(px,H-py)
    c.rotate(-28 if high else -54)
    c.setLineWidth(.9)
    c.setStrokeColor(HexColor(ink))
    c.setFillColor(HexColor("#FFFFFF"))
    c.roundRect(-9,-4.5,18,9,1.5,stroke=1,fill=1)
    c.setFillColor(HexColor(ink))
    c.circle(-6,1.5,1,stroke=0,fill=1)
    c.restoreState()
    text(ox+98,674,title,8.5,"Helvetica-Bold",quiet,tracking=1)
    text(ox+98,694,"About "+angle,14,"Times-Roman")
stroke(50,722,562,722)
text(50,743,"ARTEFAX",8.5,"Helvetica-Bold",tracking=1)
text(562,743,"82 × 102 mm card     /     28 mm dot spacing",9,color=quiet,align="right")
c.showPage()
c.save()
