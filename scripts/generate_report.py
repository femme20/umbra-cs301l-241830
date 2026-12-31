from __future__ import annotations

import html
import re
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle,
)

ROOT = Path(__file__).resolve().parents[1]
PDF = ROOT / "241830_CS301L_Umbra_Student_Report_Ready.pdf"
FONT_DIR = Path(r"C:\Windows\Fonts")
pdfmetrics.registerFont(TTFont("TNR", str(FONT_DIR / "times.ttf")))
pdfmetrics.registerFont(TTFont("TNR-Bold", str(FONT_DIR / "timesbd.ttf")))
pdfmetrics.registerFont(TTFont("TNR-Italic", str(FONT_DIR / "timesi.ttf")))
pdfmetrics.registerFontFamily("TNR", normal="TNR", bold="TNR-Bold", italic="TNR-Italic", boldItalic="TNR-Bold")
INK = colors.HexColor("#29232A")
ROSE = colors.HexColor("#B76883")
PALE = colors.HexColor("#F8E9EF")
PALE2 = colors.HexColor("#FCF7F9")
GRAY = colors.HexColor("#6B6468")
styles = getSampleStyleSheet()
styles.add(ParagraphStyle(name="CoverTitle", fontName="TNR-Bold", fontSize=25, leading=30, alignment=TA_CENTER, textColor=INK, spaceAfter=12))
styles.add(ParagraphStyle(name="CoverSub", fontName="TNR", fontSize=13, leading=18, alignment=TA_CENTER, textColor=ROSE, spaceAfter=6))
styles.add(ParagraphStyle(name="H1x", fontName="TNR-Bold", fontSize=17, leading=21, textColor=ROSE, spaceBefore=14, spaceAfter=7, keepWithNext=True))
styles.add(ParagraphStyle(name="H2x", fontName="TNR-Bold", fontSize=13, leading=16, textColor=INK, spaceBefore=10, spaceAfter=5, keepWithNext=True))
styles.add(ParagraphStyle(name="Bodyx", fontName="TNR", fontSize=11, leading=15, textColor=INK, spaceAfter=7))
styles.add(ParagraphStyle(name="Smallx", fontName="TNR", fontSize=9, leading=12, textColor=INK))
styles.add(ParagraphStyle(name="Calloutx", fontName="TNR-Bold", fontSize=10.5, leading=14, textColor=INK))

def markup(text: str) -> str:
    text = html.escape(text, quote=False)
    text = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", text)
    text = re.sub(r"`(.+?)`", r"<font name='TNR'>\1</font>", text)
    text = re.sub(r"\*(.+?)\*", r"<i>\1</i>", text)
    return text

def page_frame(canvas, doc):
    canvas.saveState()
    w, h = letter
    canvas.setStrokeColor(ROSE)
    canvas.setLineWidth(1.2)
    canvas.roundRect(0.38*inch, 0.38*inch, w-0.76*inch, h-0.76*inch, 9, stroke=1, fill=0)
    canvas.setStrokeColor(colors.HexColor("#E3B8C6"))
    canvas.setLineWidth(0.45)
    canvas.roundRect(0.48*inch, 0.48*inch, w-0.96*inch, h-0.96*inch, 7, stroke=1, fill=0)
    canvas.setFillColor(ROSE)
    canvas.setFont("TNR", 8.5)
    canvas.drawString(0.72*inch, 0.62*inch, "AIR UNIVERSITY  |  CS 301 L  |  UMBRA")
    canvas.drawRightString(w-0.72*inch, 0.62*inch, f"{doc.page}")
    canvas.restoreState()

def table_from(lines, width):
    rows = []
    for line in lines:
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if all(re.fullmatch(r":?-{3,}:?", c) for c in cells):
            continue
        rows.append([Paragraph(markup(c), styles["Smallx"]) for c in cells])
    if not rows:
        return Spacer(1, 1)
    n = len(rows[0])
    t = Table(rows, colWidths=[width/n]*n, repeatRows=1, hAlign="LEFT")
    t.setStyle(TableStyle([
        ("BACKGROUND", (0,0), (-1,0), PALE),
        ("TEXTCOLOR", (0,0), (-1,-1), INK),
        ("GRID", (0,0), (-1,-1), 0.7, ROSE),
        ("BOX", (0,0), (-1,-1), 1.0, ROSE),
        ("VALIGN", (0,0), (-1,-1), "TOP"),
        ("LEFTPADDING", (0,0), (-1,-1), 8),
        ("RIGHTPADDING", (0,0), (-1,-1), 8),
        ("TOPPADDING", (0,0), (-1,-1), 7),
        ("BOTTOMPADDING", (0,0), (-1,-1), 7),
    ]))
    return t

page_w, _ = letter
margin = 0.82*inch
doc = SimpleDocTemplate(str(PDF), pagesize=letter, leftMargin=margin, rightMargin=margin, topMargin=0.78*inch, bottomMargin=0.9*inch, title="My Umbra CS 301 L Final Project Report", author="Student ID 241830")
width = page_w - 2*margin
story = []
# Simple student cover, not a conference-paper layout.
story.append(Spacer(1, 0.45*inch))
cover = [
    [Paragraph("MY UMBRA PROJECT", styles["CoverTitle"])],
    [Paragraph("A student report for the CS 301 L final lab", styles["CoverSub"])],
    [Paragraph("Air University · Fall 2026", styles["CoverSub"])],
    [Paragraph("Student ID 241830  |  Student name: [ACTION REQUIRED: add full name]", styles["Bodyx"])],
    [Paragraph("BSCS-5A · Group 1 · Section 5A · Semester 5th", styles["Bodyx"])],
    [Paragraph("Faculty: Mr. Obaid Ullah Khan · December 31, 2026", styles["Bodyx"])],
]
ct = Table(cover, colWidths=[width-0.32*inch], hAlign="CENTER")
ct.setStyle(TableStyle([("BOX",(0,0),(-1,-1),1.6,ROSE),("INNERGRID",(0,0),(-1,-1),0.45,colors.HexColor("#E3B8C6")),("BACKGROUND",(0,0),(-1,-1),PALE2),("LEFTPADDING",(0,0),(-1,-1),18),("RIGHTPADDING",(0,0),(-1,-1),18),("TOPPADDING",(0,0),(-1,-1),12),("BOTTOMPADDING",(0,0),(-1,-1),12),("ALIGN",(0,0),(-1,-1),"CENTER")]))
story.append(ct)
story.append(Spacer(1, 18))
story.append(Paragraph("My short summary", styles["H2x"]))
story.append(Paragraph("I fixed and checked a telescope-planning simulation. I ran the build, automated tests, a complete local campaign, and live API checks. This report uses plain language and separates what I tested from tasks that still need a real Docker setup, a human tester, or my practical defence.", styles["Bodyx"]))
story.append(Spacer(1, 7))
story.append(Paragraph("All station and weather information is synthetic. The results are only about this classroom simulation.", styles["Calloutx"]))
story.append(PageBreak())

lines = (ROOT / "REPORT.md").read_text(encoding="utf-8").splitlines()
# Omit Markdown cover metadata and use the contents after the first narrative section.
start = next((i for i, line in enumerate(lines) if line.startswith("## A quick introduction")), 0)
i = start
while i < len(lines):
    line = lines[i].strip()
    if not line:
        i += 1; continue
    if line.startswith("## Screenshots from my local run"):
        story.append(Paragraph("Screenshots from my local run", styles["H1x"]))
        story.append(Paragraph("The saved desktop and phone-size screenshots below show the planner screen. They are interface snapshots, not proof of a usability study.", styles["Bodyx"]))
        for fname, caption in [("console_desktop.png", "Figure 1. Umbra planner at desktop size."), ("console_mobile.png", "Figure 2. Umbra planner at phone size.")]:
            path = ROOT / "evidence" / fname
            if path.exists():
                image = Image(str(path))
                image._restrictSize(width-0.15*inch, 4.1*inch)
                story.extend([image, Paragraph(caption, styles["Smallx"]), Spacer(1, 9)])
        i += 1
        while i < len(lines) and not lines[i].startswith("## "): i += 1
        continue
    if line.startswith("|"):
        block=[]
        while i < len(lines) and lines[i].strip().startswith("|"):
            block.append(lines[i].strip()); i += 1
        story.extend([table_from(block, width), Spacer(1, 8)])
        continue
    if line.startswith(">"):
        quote=[]
        while i < len(lines) and lines[i].strip().startswith(">"): quote.append(lines[i].strip().lstrip("> ")); i += 1
        box=Table([[Paragraph(markup(" ".join(quote)), styles["Calloutx"])]], colWidths=[width])
        box.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,-1),PALE),("BOX",(0,0),(-1,-1),1.0,ROSE),("LEFTPADDING",(0,0),(-1,-1),11),("RIGHTPADDING",(0,0),(-1,-1),11),("TOPPADDING",(0,0),(-1,-1),9),("BOTTOMPADDING",(0,0),(-1,-1),9)]))
        story.extend([box, Spacer(1, 8)])
        continue
    if line.startswith("### "):
        story.append(Paragraph(markup(line[4:]), styles["H2x"]))
        i += 1; continue
    if line.startswith("## "):
        story.append(Paragraph(markup(line[3:]), styles["H1x"]))
        i += 1; continue
    if line.startswith("# ") or line.startswith("---"):
        i += 1; continue
    story.append(Paragraph(markup(line), styles["Bodyx"]))
    i += 1

doc.build(story, onFirstPage=page_frame, onLaterPages=page_frame)
print(f"Generated {PDF} ({PDF.stat().st_size} bytes)")
