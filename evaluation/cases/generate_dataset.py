#!/usr/bin/env python3
"""ParseDock E 数据集生成脚本（合成样本，可复现）。

用法（仓库根目录）：
    python evaluation/cases/generate_dataset.py
输出：
    evaluation/datasets/<case_code>.<ext>  （覆盖同名文件，不删除其它文件）

说明：本脚本生成的是结构化的合成样本（内容为自造，无版权与隐私问题），
文件格式真实：文本类 UTF-8；docx/xlsx/pptx 为 Office Open XML；数字版 PDF 含文字层；
扫描版 PDF 为纯图像页；损坏/伪装/空文件为刻意构造的错误输入。
DOC-DOC-001.doc 为旧版二进制 Word，由 Word/WPS 另存生成（见 README 说明或 PowerShell 转换步骤）。
"""
from __future__ import annotations

import random
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "evaluation" / "datasets"
FONT = r"C:\Windows\Fonts\simhei.ttf"

random.seed(20261222)


# --------------------------------------------------------------------------- #
# 文本类
# --------------------------------------------------------------------------- #
def make_txt() -> None:
    text = (
        "实训室设备巡检记录\n\n"
        "一、巡检概况\n"
        "本次巡检覆盖第一实训楼三层的六间机房，重点检查了交换机、投影设备、\n"
        "学生终端与空调的运行状态。巡检时间为上午八点三十分至十一点，\n"
        "共检查终端设备一百二十台，网络交换机十二台。\n\n"
        "二、发现的问题\n"
        "三号机房有五台终端无法开机，初步判断为电源模块故障。\n"
        "四号机房的投影仪亮度明显偏低，建议联系维修人员更换灯泡。\n"
        "其余机房设备运行正常，网络连通性测试全部通过。\n\n"
        "三、处理建议\n"
        "对故障终端登记报修，并在一周内完成复核。\n"
        "每次巡检后及时更新设备台账，保留纸质与电子记录各一份。\n\n"
        "四、结论\n"
        "整体运行状况良好，个别设备故障已登记，不影响正常教学安排。\n"
    )
    (OUT / "TXT-TXT-001.txt").write_text(text, encoding="utf-8", newline="\n")


def make_md() -> None:
    text = """# ParseDock 评测说明

本文件用于说明评测脚本的基本用法。评测前需要准备样本清单与人工标注。

## 一、准备数据

- 样本清单：`evaluation/cases/cases.json`
- 人工标注：`evaluation/annotations/<case_code>.json`
- 运行结果：`evaluation/results/<case_code>.json`

### 1.1 字段约定

人工标注中 `expected_blocks` 按阅读顺序排列。

## 二、运行命令

```python
from evaluation.scripts import evaluate

def run():
    return "demo"
```

## 三、注意事项

评测结果以 PASS、FAIL、ERROR 三种判定统计。
"""
    (OUT / "MD-MD-001.md").write_text(text, encoding="utf-8", newline="\n")


def make_csv() -> None:
    lines = [
        "编号,课程名称,学分,成绩,备注",
        "1001,高等数学,4.0,92,正常",
        "1002,大学英语,3.0,85,正常",
        "1003,数据结构,3.5,88,\"含逗号,的备注\"",
        "1004,操作系统,3.5,79,正常",
        "1005,计算机网络,3.0,91,正常",
        "1006,数据库原理,3.0,84,正常",
        "1007,编译原理,3.0,76,正常",
        "1008,软件工程,2.5,89,正常",
    ]
    (OUT / "CSV-CSV-001.csv").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")


def make_html() -> None:
    html = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>校园网络使用指南</title>
</head>
<body>
  <h1>校园网络使用指南</h1>
  <p>本页面介绍校园网接入方式与常见问题处理方法。</p>
  <h2>一、接入步骤</h2>
  <ul>
    <li>打开无线网络列表，选择 campus-edu。</li>
    <li>输入学号与统一身份认证密码。</li>
    <li>认证成功后等待自动获取地址。</li>
  </ul>
  <h2>二、配置示例</h2>
  <pre><code>ipconfig /release
ipconfig /renew
ping 10.0.0.1</code></pre>
  <h2>三、常见问题</h2>
  <table>
    <thead><tr><th>现象</th><th>可能原因</th><th>处理方式</th></tr></thead>
    <tbody>
      <tr><td>无法获取地址</td><td>无线信号弱</td><td>更换位置后重试</td></tr>
      <tr><td>认证页面打不开</td><td>浏览器拦截</td><td>更换浏览器或关闭拦截</td></tr>
      <tr><td>网速很慢</td><td>高峰期拥塞</td><td>错峰使用</td></tr>
    </tbody>
  </table>
</body>
</html>
"""
    (OUT / "HTM-HTML-001.html").write_text(html, encoding="utf-8", newline="\n")


# --------------------------------------------------------------------------- #
# 图片 / 扫描页（PIL）
# --------------------------------------------------------------------------- #
def _font(size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT, size)


def _wrap(draw: ImageDraw.ImageDraw, text: str, fnt: ImageFont.FreeTypeFont, max_w: int) -> list[str]:
    lines: list[str] = []
    for raw in text.split("\n"):
        if not raw:
            lines.append("")
            continue
        cur = ""
        for ch in raw:
            if draw.textlength(cur + ch, font=fnt) <= max_w:
                cur += ch
            else:
                lines.append(cur)
                cur = ch
        if cur:
            lines.append(cur)
    return lines


def render_text_page(path: Path, title: str, paragraphs: list[str], seed: int = 0,
                     table: tuple[list[str], list[list[str]]] | None = None) -> None:
    """把一页“纸质文档”画成 1240×1754 的图片（模拟扫描/拍照原稿）。"""
    w, h = 1240, 1754
    img = Image.new("RGB", (w, h), "white")
    d = ImageDraw.Draw(img)
    x, y = 100, 110
    tf, bf = _font(56), _font(38)
    d.text((x, y), title, font=tf, fill=(15, 15, 15))
    y += 110
    for p in paragraphs:
        for line in _wrap(d, p, bf, w - 2 * x):
            d.text((x, y), line, font=bf, fill=(20, 20, 20))
            y += 62
        y += 26
    if table:
        header, rows = table
        cols = [200, 380, 200, 260]
        row_h = 72
        tx, ty = x, y + 10
        d.rectangle([tx, ty, tx + sum(cols), ty + row_h], outline=(20, 20, 20), width=3)
        cx = tx
        for i, cell in enumerate(header):
            d.rectangle([cx, ty, cx + cols[i], ty + row_h], outline=(20, 20, 20), width=3)
            d.text((cx + 16, ty + 18), cell, font=bf, fill=(20, 20, 20))
            cx += cols[i]
        cy = ty + row_h
        for row in rows:
            cx = tx
            for i, cell in enumerate(row):
                d.rectangle([cx, cy, cx + cols[i], cy + row_h], outline=(20, 20, 20), width=3)
                d.text((cx + 16, cy + 18), cell, font=bf, fill=(20, 20, 20))
                cx += cols[i]
            cy += row_h
    img.save(path, "PNG")


def images_to_pdf(images: list[Image.Image], out_path: Path, quality: int = 88) -> None:
    rgb = [im.convert("RGB") for im in images]
    rgb[0].save(out_path, "PDF", resolution=150.0, save_all=True, append_images=rgb[1:], quality=quality)


def make_img() -> None:
    tmp = Path(tempfile.mkdtemp(prefix="pd_img_"))
    p = tmp / "page.png"
    render_text_page(p, "图书馆开放时间通知", [
        "各位同学：根据学校安排，本周起主馆开放时间调整为每日七点三十分至二十二点。",
        "阅览室中午不闭馆，周末开放时间与工作日一致。",
        "请自觉保持安静，离开时带走个人物品。",
        "图书馆\n2026年12月",
    ])
    Image.open(p).convert("RGB").save(OUT / "IMG-IMG-001.jpg", "JPEG", quality=90)


def make_scan_001() -> None:
    tmp = Path(tempfile.mkdtemp(prefix="pd_scan1_"))
    pages = [
        ("实训室设备巡检记录", [
            "第一页：本页记录第一实训楼三层机房的设备总体情况。",
            "共检查终端设备一百二十台，网络交换机十二台，投影设备六台。",
            "所有设备均已编号登记，现场环境整洁，供电与照明正常。",
        ], None),
        ("设备巡检明细表（第二页）", ["下表为本次巡检的部分设备明细。"], (
            ["序号", "设备名称", "数量", "巡检结果"],
            [["1", "学生终端", "60", "正常"], ["2", "教师终端", "6", "正常"],
             ["3", "交换机", "12", "正常"], ["4", "投影仪", "6", "亮度偏低"],
             ["5", "空调", "8", "正常"]],
        )),
        ("第三页：处理建议与结论", [
            "三号机房有五台终端无法开机，初步判断为电源模块故障，已登记报修。",
            "四号机房投影仪亮度偏低，建议联系维修人员更换灯泡。",
            "其余设备运行正常，网络连通性测试全部通过。",
            "每次巡检后及时更新设备台账，保留记录备查。",
        ], None),
    ]
    imgs = []
    for i, (title, paras, table) in enumerate(pages):
        p = tmp / f"p{i+1}.png"
        render_text_page(p, title, paras, table=table)
        imgs.append(Image.open(p).copy())
    images_to_pdf(imgs, OUT / "PDF-SCAN-001.pdf")


def _degrade(img: Image.Image, angle: float, blur: float, brightness: float) -> Image.Image:
    rot = img.rotate(angle, resample=Image.BICUBIC, expand=True, fillcolor=(250, 250, 250))
    rot = rot.filter(ImageFilter.GaussianBlur(blur))
    rot = ImageEnhance.Brightness(rot).enhance(brightness)
    noise = Image.effect_noise(rot.size, 28).convert("RGB")
    rot = ImageChops.add(rot, noise, scale=1.15, offset=-28)
    return rot.convert("RGB")


def make_scan_002() -> None:
    tmp = Path(tempfile.mkdtemp(prefix="pd_scan2_"))
    specs = [
        ("低清扫描页一：课程通知", [
            "关于调整本周课程安排的通知：因设备检修，周二下午的课程调整至周四上午。",
            "请各位同学注意课表变化，按时到课。",
            "如遇特殊情况请及时与任课教师联系。",
        ], 4.0, 2.4, 0.72),
        ("低清扫描页二：复习要点", [
            "第一章重点掌握进程与线程的区别。",
            "第二章重点掌握页表结构与地址变换过程。",
            "第三章重点掌握文件系统的目录结构。",
        ], -3.5, 2.2, 0.68),
    ]
    imgs = []
    for i, (title, paras, ang, bl, br) in enumerate(specs):
        p = tmp / f"p{i+1}.png"
        render_text_page(p, title, paras)
        imgs.append(_degrade(Image.open(p).convert("RGB"), ang, bl, br))
    images_to_pdf(imgs, OUT / "PDF-SCAN-002.pdf", quality=80)


# --------------------------------------------------------------------------- #
# Office
# --------------------------------------------------------------------------- #
def make_chart_png(path: Path) -> None:
    w, h = 900, 480
    img = Image.new("RGB", (w, h), "white")
    d = ImageDraw.Draw(img)
    f = _font(28)
    fb = _font(24)
    d.text((40, 20), "各机房在线终端数统计", font=f, fill=(20, 40, 80))
    base_y, left, bar_w = 400, 90, 90
    d.line([(left - 20, base_y), (w - 30, base_y)], fill=(60, 60, 60), width=3)
    data = [("一号", 32), ("二号", 45), ("三号", 28), ("四号", 50), ("五号", 38), ("六号", 41)]
    for i, (name, val) in enumerate(data):
        x = left + i * 125
        bh = int(val * 5.2)
        d.rectangle([x, base_y - bh, x + bar_w, base_y], fill=(35, 91, 202))
        d.text((x + 16, base_y - bh - 34), str(val), font=fb, fill=(30, 30, 30))
        d.text((x + 6, base_y + 10), name, font=fb, fill=(30, 30, 30))
    img.save(path, "PNG")


def make_docx(tmp: Path) -> None:
    from docx import Document
    from docx.shared import Inches

    chart = tmp / "chart.png"
    make_chart_png(chart)
    doc = Document()
    doc.add_heading("校园网络质量调查报告", level=1)
    doc.add_paragraph("本报告对第一实训楼六间机房的网络运行情况进行了调查与统计。")
    doc.add_heading("一、调查背景", level=2)
    doc.add_paragraph("为掌握教学区网络使用状况，对上网高峰时段的设备在线数量进行了抽样统计。")
    doc.add_paragraph("调查方法包括：")
    for item in ["现场查看交换机端口状态", "统计各机房在线终端数量", "记录高峰时段网络时延"]:
        doc.add_paragraph(item, style="List Number")
    doc.add_heading("二、数据汇总", level=2)
    doc.add_paragraph("各机房在线终端数如下图所示：")
    doc.add_picture(str(chart), width=Inches(4.6))
    doc.add_paragraph("主要结论包括：")
    for item in ["四号机房在线终端最多", "三号机房在线终端最少", "整体网络时延处于正常范围"]:
        doc.add_paragraph(item, style="List Bullet")
    table = doc.add_table(rows=1, cols=4)
    table.style = "Table Grid"
    hdr = table.rows[0].cells
    for i, t in enumerate(["机房", "在线终端数", "时延(ms)", "状态"]):
        hdr[i].text = t
    for row in [["一号", "32", "12", "正常"], ["二号", "45", "15", "正常"], ["四号", "50", "18", "正常"]]:
        cells = table.add_row().cells
        for i, t in enumerate(row):
            cells[i].text = t
    doc.add_heading("三、结论", level=2)
    doc.add_paragraph("整体运行状况良好，建议在高峰时段关注四号机房的带宽占用。")
    doc.save(str(OUT / "DOC-DOCX-001.docx"))


def make_formula_docx() -> None:
    """生成含 Word 原生 OMML 公式的 DOCX 样本，用于验证 ASSET_FORMULA 指标。"""
    from docx import Document
    from docx.oxml import parse_xml

    doc = Document()
    doc.add_heading("公式样例：一元二次方程", level=1)
    doc.add_paragraph("下面给出求根公式：")
    formula_paragraph = doc.add_paragraph()
    omml = (
        '<m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">'
        '<m:oMath>'
        '<m:r><m:t>x = (-b &#177; &#8730;(b^2 - 4ac)) / (2a)</m:t></m:r>'
        '</m:oMath>'
        '</m:oMathPara>'
    )
    formula_paragraph._p.append(parse_xml(omml))
    doc.add_paragraph("其中 a ≠ 0。")
    doc.save(str(OUT / "DOC-FORMULA-001.docx"))


def make_pptx(tmp: Path) -> None:
    from pptx import Presentation
    from pptx.util import Inches, Pt

    chart = tmp / "chart.png"
    make_chart_png(chart)
    prs = Presentation()
    blank = prs.slide_layouts[6]

    def add_text(slide, left, top, w, h, text, size=24):
        tb = slide.shapes.add_textbox(Inches(left), Inches(top), Inches(w), Inches(h))
        tf = tb.text_frame
        tf.word_wrap = True
        tf.text = text
        for p in tf.paragraphs:
            for r in p.runs:
                r.font.size = Pt(size)

    s = prs.slides.add_slide(blank)
    add_text(s, 1.2, 2.0, 7.5, 1.4, "ParseDock 项目汇报", 40)
    add_text(s, 1.2, 3.6, 7.5, 0.8, "第 3 组  2026 年 12 月", 20)

    s = prs.slides.add_slide(blank)
    add_text(s, 0.8, 0.5, 8.0, 0.9, "目录", 32)
    add_text(s, 1.0, 1.8, 8.0, 4.5, "一、项目背景\n二、总体架构\n三、进度安排\n四、下一步计划", 24)

    for idx in (1, 2, 3):
        s = prs.slides.add_slide(blank)
        add_text(s, 0.8, 0.5, 8.0, 0.8, f"内容页 {idx}：模块说明", 30)
        add_text(s, 0.8, 1.6, 4.4, 3.6,
                 f"这是第 {idx} 张内容页的正文。\n说明模块的职责与接口边界。\n列出主要输入、输出与约束条件。", 20)
        s.shapes.add_picture(str(chart), Inches(5.4), Inches(1.7), width=Inches(4.2))

    s = prs.slides.add_slide(blank)
    add_text(s, 1.2, 2.2, 7.5, 1.2, "谢谢观看", 40)
    add_text(s, 1.2, 3.6, 7.5, 0.8, "欢迎提出意见与建议", 20)
    prs.save(str(OUT / "PPT-PPTX-001.pptx"))


def make_xlsx() -> None:
    from openpyxl import Workbook

    wb = Workbook()
    ws = wb.active
    ws.title = "成绩表"
    ws.merge_cells("A1:E1")
    ws["A1"] = "2026 秋季学期课程成绩表"
    headers = ["学号", "姓名", "课程", "成绩", "备注"]
    for i, h in enumerate(headers, start=1):
        ws.cell(row=2, column=i, value=h)
    data = [
        ("2026001", "学生甲", "高等数学", 92, "正常"),
        ("2026002", "学生乙", "大学英语", 85, "正常"),
        ("2026003", "学生丙", "数据结构", 88, "正常"),
        ("2026004", "学生丁", "操作系统", 79, "正常"),
        ("2026005", "学生戊", "计算机网络", 91, "正常"),
        ("2026006", "学生己", "数据库原理", 84, "正常"),
        ("2026007", "学生庚", "编译原理", 76, "正常"),
        ("2026008", "学生辛", "软件工程", 89, "正常"),
    ]
    for r, row in enumerate(data, start=3):
        for c, val in enumerate(row, start=1):
            ws.cell(row=r, column=c, value=val)
    ws2 = wb.create_sheet("汇总")
    ws2["A1"] = "课程"
    ws2["B1"] = "平均分"
    for i, (course, score) in enumerate([("高等数学", 92), ("大学英语", 85), ("数据结构", 88)], start=2):
        ws2.cell(row=i, column=1, value=course)
        ws2.cell(row=i, column=2, value=score)
    wb.save(str(OUT / "XLS-XLSX-001.xlsx"))


# --------------------------------------------------------------------------- #
# PDF（fpdf2，真文字层）
# --------------------------------------------------------------------------- #
def new_pdf():
    from fpdf import FPDF

    pdf = FPDF(unit="mm", format="A4")
    pdf.add_font("SimHei", "", FONT)
    pdf.set_margins(15, 15, 15)
    pdf.set_auto_page_break(auto=True, margin=15)
    return pdf


def make_pdf_dig_001() -> None:
    pdf = new_pdf()
    pdf.add_page()
    pdf.set_font("SimHei", "", 20)
    pdf.multi_cell(0, 11, "实训室设备巡检报告", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)
    pdf.set_font("SimHei", "", 12)
    for p in [
        "一、巡检概况",
        "本次巡检覆盖第一实训楼三层的六间机房，重点检查了交换机、投影设备、学生终端与空调的运行状态。巡检时间为上午八点三十分至十一点，共检查终端设备一百二十台，网络交换机十二台。",
        "二、巡检方法",
        "巡检采用现场查看与工具测试相结合的方式，对每台设备的电源、网络与显示状态逐项登记。",
    ]:
        pdf.multi_cell(0, 7, p, new_x="LMARGIN", new_y="NEXT")
        pdf.ln(1)
    pdf.add_page()
    pdf.set_font("SimHei", "", 16)
    pdf.multi_cell(0, 9, "三、设备检查清单", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(1)
    pdf.set_font("SimHei", "", 12)
    for item in [
        "1. 学生终端：逐台开机检查，登记无法开机设备五台。",
        "2. 教师终端：全部运行正常，系统版本一致。",
        "3. 网络交换机：端口指示灯正常，连通性测试通过。",
        "4. 投影设备：四号机房投影仪亮度偏低。",
        "5. 空调设备：运行正常，温度设置合理。",
    ]:
        pdf.multi_cell(0, 7, item, new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2)
    pdf.multi_cell(0, 7, "四、发现的问题", new_x="LMARGIN", new_y="NEXT")
    for p in [
        "三号机房有五台终端无法开机，初步判断为电源模块故障。",
        "四号机房的投影仪亮度明显偏低，建议联系维修人员更换灯泡。",
        "部分机房的网线标签脱落，需要重新粘贴标识。",
    ]:
        pdf.multi_cell(0, 7, p, new_x="LMARGIN", new_y="NEXT")
    pdf.add_page()
    pdf.set_font("SimHei", "", 16)
    pdf.multi_cell(0, 9, "五、处理建议", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(1)
    pdf.set_font("SimHei", "", 12)
    for p in [
        "对故障终端登记报修，并在一周内完成复核。",
        "联系维修人员检查四号机房投影仪，必要时更换灯泡。",
        "补全网线标签，统一采用机房编号加端口号的命名规则。",
        "每次巡检后及时更新设备台账，保留纸质与电子记录各一份。",
    ]:
        pdf.multi_cell(0, 7, p, new_x="LMARGIN", new_y="NEXT")
        pdf.ln(1)
    pdf.add_page()
    pdf.set_font("SimHei", "", 16)
    pdf.multi_cell(0, 9, "六、结论", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(1)
    pdf.set_font("SimHei", "", 12)
    for p in [
        "整体运行状况良好，个别设备故障已登记，不影响正常教学安排。",
        "建议每月开展一次例行巡检，并将结果汇总归档。",
        "巡检人：实训中心值班组",
        "日期：2026 年 12 月 22 日",
    ]:
        pdf.multi_cell(0, 7, p, new_x="LMARGIN", new_y="NEXT")
        pdf.ln(1)
    pdf.output(str(OUT / "PDF-DIG-001.pdf"))


def make_pdf_dig_002(tmp: Path) -> None:
    from fpdf.enums import XPos, YPos

    chart = tmp / "col_chart.png"
    make_chart_png(chart)
    pdf = new_pdf()
    pdf.set_auto_page_break(False)
    from fpdf import FPDF  # noqa: F401

    def col(x: float, y: float, w: float, blocks: list) -> float:
        for kind, val in blocks:
            if kind == "h":
                pdf.set_font("SimHei", "", 13)
                pdf.set_xy(x, y)
                pdf.multi_cell(w, 7, val, new_x=XPos.LEFT, new_y=YPos.NEXT)
                y = pdf.get_y() + 1.5
            elif kind == "p":
                pdf.set_font("SimHei", "", 9.5)
                pdf.set_xy(x, y)
                pdf.multi_cell(w, 5.6, val, new_x=XPos.LEFT, new_y=YPos.NEXT)
                y = pdf.get_y() + 2.0
            elif kind == "img":
                pdf.image(str(chart), x=x, y=y, w=w)
                y += w * 480 / 900 + 2.5
            pdf.set_xy(x, y)
        return y

    paras = [
        "双栏排版常见于学术论文与课程报告。左栏与右栏应当分别按从上到下的顺序阅读，阅读顺序的还原是版面分析的重要评测内容之一。",
        "本页用于测试双栏文本的阅读顺序。每个自然段独立成块，段落之间保留适当间距，便于标注与对齐。",
        "在双栏文档中，图片通常嵌入某一栏内，与正文形成图文混排。图片应外置为资产，并在正文中以占位符回链。",
        "数字版 PDF 的特点是包含可选择的文字层，抽取时无需进行光学字符识别，字符准确率要求达到百分之九十九以上。",
        "阅读顺序正确率要求不低于百分之九十，标题树还原准确率要求不低于百分之八十五。",
        "页面中的段落、标题与图片块都需要带有合法的来源锚点，锚点坐标以页面左上角为原点并归一化到零到一之间。",
    ]
    for page in range(5):
        pdf.add_page()
        x1, x2, w = 15.0, 110.0, 85.0
        if page == 0:
            left = [("h", "双栏图文混排测试文档"), ("p", paras[0]), ("p", paras[1]), ("p", paras[2])]
            right = [("p", paras[3]), ("img", None), ("p", paras[4])]
        else:
            a = paras[(page * 2) % len(paras)]
            b = paras[(page * 2 + 1) % len(paras)]
            c = paras[(page * 2 + 3) % len(paras)]
            d = paras[(page * 2 + 4) % len(paras)]
            left = [("h", f"第 {page + 1} 页 正文"), ("p", a), ("p", b)]
            right = [("p", c), ("p", d)]
        y1 = col(x1, 22, w, left)
        y2 = col(x2, 22, w, right)
        pdf.set_font("SimHei", "", 8)
        pdf.set_xy(15, 285)
        pdf.cell(0, 5, f"第 {page + 1} 页")
    pdf.output(str(OUT / "PDF-DIG-002.pdf"))


def make_pdf_dig_003() -> None:
    pdf = new_pdf()
    pdf.set_auto_page_break(False)
    pdf.add_page()
    pdf.set_font("SimHei", "", 18)
    pdf.set_xy(15, 18)
    pdf.cell(0, 10, "设备巡检明细表（跨页）")
    pdf.set_font("SimHei", "", 11)
    pdf.set_xy(15, 32)
    pdf.multi_cell(180, 6.5, "下表列出本次巡检的全部设备记录，表格较长并跨越到下一页，第二页表头为续表。")
    widths = [22, 52, 30, 76]
    headers = ["序号", "设备名称", "数量", "巡检结果"]
    row_h = 8.0
    y = 52.0

    def header_row() -> None:
        nonlocal y
        pdf.set_xy(15, y)
        pdf.set_font("SimHei", "", 10.5)
        for i, h in enumerate(headers):
            pdf.cell(widths[i], row_h, h, border=1)
        pdf.set_xy(15, y + row_h)
        y += row_h

    header_row()
    for i in range(1, 31):
        if y + row_h > 272:
            pdf.add_page()
            pdf.set_font("SimHei", "", 12)
            pdf.set_xy(15, 18)
            pdf.cell(0, 8, "设备巡检明细表（续表）")
            y = 30.0
            header_row()
        pdf.set_xy(15, y)
        pdf.set_font("SimHei", "", 10)
        row = [str(i), f"机房终端设备-{i:02d}", str((i % 5) + 1), "正常" if i % 7 else "需维修"]
        for j, val in enumerate(row):
            pdf.cell(widths[j], row_h, val, border=1)
        y += row_h
    pdf.set_xy(15, y + 6)
    pdf.set_font("SimHei", "", 11)
    pdf.cell(0, 7, "说明：巡检结果记录为“需维修”的设备已登记报修。")
    pdf.output(str(OUT / "PDF-DIG-003.pdf"))


def make_pdf_dig_100() -> None:
    pdf = new_pdf()
    pdf.set_auto_page_break(False)
    for i in range(1, 101):
        pdf.add_page()
        pdf.set_xy(15, 20)
        pdf.set_font("SimHei", "", 15)
        pdf.cell(0, 9, f"第 {i} 页 巡检记录章节 {((i - 1) // 4) + 1}")
        pdf.set_xy(15, 36)
        pdf.set_font("SimHei", "", 10.5)
        pdf.multi_cell(180, 6.2,
                       f"本页是百页性能测试件的第 {i} 页。页面内容由若干段落组成，用于检验解析器在长文档上的吞吐能力与稳定性。")
        pdf.set_xy(15, 56)
        pdf.multi_cell(180, 6.2,
                       "巡检记录应当包含时间、地点、设备编号、检查项目与结论等要素。记录人员需要逐项核对，确保台账信息与现场一致。")
        pdf.set_xy(15, 76)
        pdf.multi_cell(180, 6.2,
                       "对于发现的问题应分类登记：能够现场处理的立即处理，需要报修的填写报修单并跟踪处理结果。")
        pdf.set_xy(15, 285)
        pdf.set_font("SimHei", "", 8)
        pdf.cell(0, 5, f"ParseDock 百页样本 · 第 {i} / 100 页")
    pdf.output(str(OUT / "PDF-DIG-100.pdf"))


def make_pdf_mix(tmp: Path) -> None:
    pdf = new_pdf()
    pdf.set_auto_page_break(False)
    scan1 = tmp / "mix_scan1.png"
    scan2 = tmp / "mix_scan2.png"
    render_text_page(scan1, "扫描页：会议通知", [
        "本周五下午三点在办公楼二层会议室召开项目例会。",
        "请各模块负责人提前准备进度说明与风险清单。",
        "会议时间约一小时，请准时参加。",
    ])
    render_text_page(scan2, "扫描页：考勤说明", [
        "项目例会实行签到制，请假需提前向组长报备。",
        "连续两次无故缺席的，需在组会上说明情况。",
        "考勤记录由文档组统一保存。",
    ])
    pdf.add_page()
    pdf.set_xy(15, 20)
    pdf.set_font("SimHei", "", 16)
    pdf.cell(0, 9, "混合 PDF 测试文档（第 1 页 数字页）")
    pdf.set_xy(15, 36)
    pdf.set_font("SimHei", "", 11.5)
    pdf.multi_cell(180, 7, "本文件由数字页与扫描页交替组成。第 1 页与第 3 页为带文字层的数字页，第 2 页与第 4 页为纯图像扫描页。")
    pdf.set_xy(15, 60)
    pdf.multi_cell(180, 7, "解析时应当按页选择文本直抽或光学字符识别路线，并保持原页码连续，不能丢页。")

    pdf.add_page()
    pdf.image(str(scan1), x=15, y=20, w=180)

    pdf.add_page()
    pdf.set_xy(15, 20)
    pdf.set_font("SimHei", "", 16)
    pdf.cell(0, 9, "第 3 页 数字页：处理要求")
    pdf.set_xy(15, 36)
    pdf.set_font("SimHei", "", 11.5)
    pdf.multi_cell(180, 7, "混合文档需要标注每一页的路线：含文字层的页走文本抽取，纯图像页走光学字符识别。")
    pdf.set_xy(15, 60)
    pdf.multi_cell(180, 7, "低质量页需要给出预警，召回率要求不低于百分之九十。")

    pdf.add_page()
    pdf.image(str(scan2), x=15, y=20, w=180)
    pdf.output(str(OUT / "PDF-MIX-001.pdf"))


# --------------------------------------------------------------------------- #
# 错误与边界
# --------------------------------------------------------------------------- #
def make_errors() -> None:
    src = (OUT / "PDF-DIG-001.pdf").read_bytes()
    (OUT / "ERR-CORRUPT-001.pdf").write_bytes(src[: int(len(src) * 0.55)])
    (OUT / "ERR-FAKE-001.pdf").write_text(
        "这其实是一个文本文件，只是扩展名被改成了 pdf。\n" * 20, encoding="utf-8", newline="\n"
    )
    (OUT / "EDGE-EMPTY-001").write_bytes(b"")


# --------------------------------------------------------------------------- #
def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    make_txt()
    make_md()
    make_csv()
    make_html()
    make_img()
    make_scan_001()
    make_scan_002()
    with tempfile.TemporaryDirectory(prefix="pd_gen_") as td:
        tmp = Path(td)
        make_docx(tmp)
        make_formula_docx()
        make_pptx(tmp)
        make_pdf_dig_002(tmp)
        make_pdf_mix(tmp)
    make_xlsx()
    make_pdf_dig_001()
    make_pdf_dig_003()
    make_pdf_dig_100()
    make_errors()
    print("generated files:")
    for p in sorted(OUT.iterdir()):
        print(f"  {p.name:22s} {p.stat().st_size:>9d} bytes")


if __name__ == "__main__":
    main()