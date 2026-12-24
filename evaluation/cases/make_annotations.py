#!/usr/bin/env python3
"""根据 generate_dataset.py 的原文导出参考标注（合成样本基线标注）。

用法（仓库根目录）：
    python evaluation/cases/make_annotations.py
输出：
    evaluation/annotations/<case_code>.json（共 19 个；以 _ 开头的模板除外）

说明：这些标注与 evaluate.py / metrics.md 的约定完全一致（expected_blocks 按阅读顺序，
parent 为父标题在 expected_blocks 中的 1 起下标，资产占位块文本 [[asset:N]]，N 为该块下标）。
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "evaluation" / "annotations"


def blk(type_: str, text: str, heading_level=None, parent=None) -> dict:
    return {"type": type_, "heading_level": heading_level, "text": text, "parent": parent}


def write(code: str, fmt: str, route: str, pages, blocks: list, low_quality: list | None = None,
          extra: dict | None = None) -> None:
    # 自检：parent 必须是先于本块的 heading 下标（1 起）
    for i, b in enumerate(blocks, start=1):
        assert b["type"] in {"heading", "paragraph", "list", "code", "image", "table", "formula"}, b
        if b["type"] == "heading":
            assert isinstance(b["heading_level"], int) and b["heading_level"] >= 1, (code, i)
        else:
            assert b["heading_level"] is None, (code, i)
        if b["parent"] is not None:
            assert 1 <= b["parent"] < i, (code, i, b["parent"])
            assert blocks[b["parent"] - 1]["type"] == "heading", (code, i, b["parent"])
    doc = {
        "case_code": code,
        "format": fmt,
        "route": route,
        "pages": pages,
        "expected_blocks": blocks,
        "low_quality_pages": low_quality or [],
    }
    if extra:
        doc.update(extra)
    (OUT / f"{code}.json").write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


def ann_txt() -> None:
    blocks = [
        blk("paragraph", "实训室设备巡检记录"),
        blk("paragraph", "一、巡检概况"),
        blk("paragraph", "本次巡检覆盖第一实训楼三层的六间机房，重点检查了交换机、投影设备、学生终端与空调的运行状态。巡检时间为上午八点三十分至十一点，共检查终端设备一百二十台，网络交换机十二台。"),
        blk("paragraph", "二、发现的问题"),
        blk("paragraph", "三号机房有五台终端无法开机，初步判断为电源模块故障。四号机房的投影仪亮度明显偏低，建议联系维修人员更换灯泡。其余机房设备运行正常，网络连通性测试全部通过。"),
        blk("paragraph", "三、处理建议"),
        blk("paragraph", "对故障终端登记报修，并在一周内完成复核。每次巡检后及时更新设备台账，保留纸质与电子记录各一份。"),
        blk("paragraph", "四、结论"),
        blk("paragraph", "整体运行状况良好，个别设备故障已登记，不影响正常教学安排。"),
    ]
    write("TXT-TXT-001", "txt", "NATIVE", None, blocks)


def ann_md() -> None:
    blocks = [
        blk("heading", "ParseDock 评测说明", 1, None),                                    # 1
        blk("paragraph", "本文件用于说明评测脚本的基本用法。评测前需要准备样本清单与人工标注。", None, 1),  # 2
        blk("heading", "一、准备数据", 2, 1),                                              # 3
        blk("list", "样本清单：evaluation/cases/cases.json", None, 3),                     # 4
        blk("list", "人工标注：evaluation/annotations/<case_code>.json", None, 3),        # 5
        blk("list", "运行结果：evaluation/results/<case_code>.json", None, 3),            # 6
        blk("heading", "1.1 字段约定", 3, 3),                                              # 7
        blk("paragraph", "人工标注中 expected_blocks 按阅读顺序排列。", None, 7),          # 8
        blk("heading", "二、运行命令", 2, 1),                                              # 9
        blk("code", 'from evaluation.scripts import evaluate\n\ndef run():\n    return "demo"', None, 9),  # 10
        blk("heading", "三、注意事项", 2, 1),                                              # 11
        blk("paragraph", "评测结果以 PASS、FAIL、ERROR 三种判定统计。", None, 11),         # 12
    ]
    write("MD-MD-001", "md", "NATIVE", None, blocks)


def ann_csv() -> None:
    write("CSV-CSV-001", "csv", "NATIVE", None, [blk("table", "[[asset:1]]")])


def ann_html() -> None:
    blocks = [
        blk("heading", "校园网络使用指南", 1, None),                                      # 1
        blk("paragraph", "本页面介绍校园网接入方式与常见问题处理方法。", None, 1),        # 2
        blk("heading", "一、接入步骤", 2, 1),                                              # 3
        blk("list", "打开无线网络列表，选择 campus-edu。", None, 3),                      # 4
        blk("list", "输入学号与统一身份认证密码。", None, 3),                             # 5
        blk("list", "认证成功后等待自动获取地址。", None, 3),                             # 6
        blk("heading", "二、配置示例", 2, 1),                                              # 7
        blk("code", "ipconfig /release\nipconfig /renew\nping 10.0.0.1", None, 7),        # 8
        blk("heading", "三、常见问题", 2, 1),                                              # 9
        blk("table", "[[asset:10]]", None, 9),                                             # 10
    ]
    write("HTM-HTML-001", "html", "NATIVE", None, blocks)


def ann_img() -> None:
    blocks = [
        blk("heading", "图书馆开放时间通知", 1, None),                                                     # 1
        blk("paragraph", "各位同学：根据学校安排，本周起主馆开放时间调整为每日七点三十分至二十二点。", None, 1),  # 2
        blk("paragraph", "阅览室中午不闭馆，周末开放时间与工作日一致。", None, 1),                           # 3
        blk("paragraph", "请自觉保持安静，离开时带走个人物品。", None, 1),                                 # 4
        blk("paragraph", "图书馆", None, 1),                                                               # 5
        blk("paragraph", "2026年12月", None, 1),                                                           # 6
    ]
    write("IMG-IMG-001", "image", "OCR", 1, blocks)


def ann_scan_001() -> None:
    blocks = [
        blk("heading", "实训室设备巡检记录", 1, None),                                             # 1
        blk("paragraph", "第一页：本页记录第一实训楼三层机房的设备总体情况。", None, 1),             # 2
        blk("paragraph", "共检查终端设备一百二十台，网络交换机十二台，投影设备六台。", None, 1),     # 3
        blk("paragraph", "所有设备均已编号登记，现场环境整洁，供电与照明正常。", None, 1),           # 4
        blk("heading", "设备巡检明细表（第二页）", 1, None),                                        # 5
        blk("paragraph", "下表为本次巡检的部分设备明细。", None, 5),                                # 6
        blk("table", "[[asset:7]]", None, 5),                                                      # 7
        blk("heading", "第三页：处理建议与结论", 1, None),                                          # 8
        blk("paragraph", "三号机房有五台终端无法开机，初步判断为电源模块故障，已登记报修。", None, 8),  # 9
        blk("paragraph", "四号机房投影仪亮度偏低，建议联系维修人员更换灯泡。", None, 8),             # 10
        blk("paragraph", "其余设备运行正常，网络连通性测试全部通过。", None, 8),                     # 11
        blk("paragraph", "每次巡检后及时更新设备台账，保留记录备查。", None, 8),                     # 12
    ]
    write("PDF-SCAN-001", "pdf_scan", "OCR", 3, blocks)


def ann_scan_002() -> None:
    blocks = [
        blk("heading", "低清扫描页一：课程通知", 1, None),                                                   # 1
        blk("paragraph", "关于调整本周课程安排的通知：因设备检修，周二下午的课程调整至周四上午。", None, 1),    # 2
        blk("paragraph", "请各位同学注意课表变化，按时到课。", None, 1),                                     # 3
        blk("paragraph", "如遇特殊情况请及时与任课教师联系。", None, 1),                                     # 4
        blk("heading", "低清扫描页二：复习要点", 1, None),                                                   # 5
        blk("paragraph", "第一章重点掌握进程与线程的区别。", None, 5),                                       # 6
        blk("paragraph", "第二章重点掌握页表结构与地址变换过程。", None, 5),                                 # 7
        blk("paragraph", "第三章重点掌握文件系统的目录结构。", None, 5),                                     # 8
    ]
    write("PDF-SCAN-002", "pdf_scan", "OCR", 2, blocks, low_quality=[1, 2])


def ann_mix() -> None:
    blocks = [
        blk("heading", "混合 PDF 测试文档（第 1 页 数字页）", 1, None),                                      # 1
        blk("paragraph", "本文件由数字页与扫描页交替组成。第 1 页与第 3 页为带文字层的数字页，第 2 页与第 4 页为纯图像扫描页。", None, 1),  # 2
        blk("paragraph", "解析时应当按页选择文本直抽或光学字符识别路线，并保持原页码连续，不能丢页。", None, 1),  # 3
        blk("heading", "扫描页：会议通知", 1, None),                                                     # 4
        blk("paragraph", "本周五下午三点在办公楼二层会议室召开项目例会。", None, 4),                      # 5
        blk("paragraph", "请各模块负责人提前准备进度说明与风险清单。", None, 4),                          # 6
        blk("paragraph", "会议时间约一小时，请准时参加。", None, 4),                                      # 7
        blk("heading", "第 3 页 数字页：处理要求", 1, None),                                               # 8
        blk("paragraph", "混合文档需要标注每一页的路线：含文字层的页走文本抽取，纯图像页走光学字符识别。", None, 8),  # 9
        blk("paragraph", "低质量页需要给出预警，召回率要求不低于百分之九十。", None, 8),                  # 10
        blk("heading", "扫描页：考勤说明", 1, None),                                                     # 11
        blk("paragraph", "项目例会实行签到制，请假需提前向组长报备。", None, 11),                          # 12
        blk("paragraph", "连续两次无故缺席的，需在组会上说明情况。", None, 11),                           # 13
        blk("paragraph", "考勤记录由文档组统一保存。", None, 11),                                         # 14
    ]
    write("PDF-MIX-001", "pdf_mixed", "MIXED", 4, blocks)


def ann_dig_001() -> None:
    paras = [
        "一、巡检概况",
        "本次巡检覆盖第一实训楼三层的六间机房，重点检查了交换机、投影设备、学生终端与空调的运行状态。巡检时间为上午八点三十分至十一点，共检查终端设备一百二十台，网络交换机十二台。",
        "二、巡检方法",
        "巡检采用现场查看与工具测试相结合的方式，对每台设备的电源、网络与显示状态逐项登记。",
        "三、设备检查清单",
        "1. 学生终端：逐台开机检查，登记无法开机设备五台。",
        "2. 教师终端：全部运行正常，系统版本一致。",
        "3. 网络交换机：端口指示灯正常，连通性测试通过。",
        "4. 投影设备：四号机房投影仪亮度偏低。",
        "5. 空调设备：运行正常，温度设置合理。",
        "四、发现的问题",
        "三号机房有五台终端无法开机，初步判断为电源模块故障。",
        "四号机房的投影仪亮度明显偏低，建议联系维修人员更换灯泡。",
        "部分机房的网线标签脱落，需要重新粘贴标识。",
        "五、处理建议",
        "对故障终端登记报修，并在一周内完成复核。",
        "联系维修人员检查四号机房投影仪，必要时更换灯泡。",
        "补全网线标签，统一采用机房编号加端口号的命名规则。",
        "每次巡检后及时更新设备台账，保留纸质与电子记录各一份。",
        "六、结论",
        "整体运行状况良好，个别设备故障已登记，不影响正常教学安排。",
        "建议每月开展一次例行巡检，并将结果汇总归档。",
        "巡检人：实训中心值班组",
        "日期：2026 年 12 月 22 日",
    ]
    blocks = [blk("heading", "实训室设备巡检报告", 1, None)] + [blk("paragraph", p, None, 1) for p in paras]
    write("PDF-DIG-001", "pdf_digital", "TEXT", 4, blocks)


def ann_dig_002() -> None:
    p = [
        "双栏排版常见于学术论文与课程报告。左栏与右栏应当分别按从上到下的顺序阅读，阅读顺序的还原是版面分析的重要评测内容之一。",
        "本页用于测试双栏文本的阅读顺序。每个自然段独立成块，段落之间保留适当间距，便于标注与对齐。",
        "在双栏文档中，图片通常嵌入某一栏内，与正文形成图文混排。图片应外置为资产，并在正文中以占位符回链。",
        "数字版 PDF 的特点是包含可选择的文字层，抽取时无需进行光学字符识别，字符准确率要求达到百分之九十九以上。",
        "阅读顺序正确率要求不低于百分之九十，标题树还原准确率要求不低于百分之八十五。",
        "页面中的段落、标题与图片块都需要带有合法的来源锚点，锚点坐标以页面左上角为原点并归一化到零到一之间。",
    ]
    blocks = [blk("heading", "双栏图文混排测试文档", 1, None)]                 # 1
    blocks += [blk("paragraph", p[0], None, 1), blk("paragraph", p[1], None, 1), blk("paragraph", p[2], None, 1)]
    blocks += [blk("paragraph", p[3], None, 1), blk("image", "[[asset:6]]", None, 1), blk("paragraph", p[4], None, 1)]
    # 第 2~5 页：每页 1 个二级标题 + 左栏 2 段 + 右栏 2 段
    pages = {2: (2, 3, 5, 0), 3: (4, 5, 1, 2), 4: (0, 1, 3, 4), 5: (2, 3, 5, 0)}
    for page, (a, b, c, d) in pages.items():
        hidx = len(blocks) + 1
        blocks.append(blk("heading", f"第 {page} 页 正文", 2, None))
        for k in (a, b, c, d):
            blocks.append(blk("paragraph", p[k], None, hidx))
    write("PDF-DIG-002", "pdf_digital", "TEXT", 5, blocks)


def ann_dig_003() -> None:
    blocks = [
        blk("heading", "设备巡检明细表（跨页）", 1, None),
        blk("paragraph", "下表列出本次巡检的全部设备记录，表格较长并跨越到下一页，第二页表头为续表。", None, 1),
        blk("table", "[[asset:3]]", None, 1),
        # 源 PDF 在表格末尾有一行独立说明，原标注漏记；补为第 4 块，保留源文件中文引号
        blk("paragraph", "说明：巡检结果记录为“需维修”的设备已登记报修。", None, 1),
    ]
    write("PDF-DIG-003", "pdf_digital", "TEXT", 2, blocks)


def ann_dig_100() -> None:
    blocks = []
    for i in range(1, 101):
        hidx = len(blocks) + 1
        blocks.append(blk("heading", f"第 {i} 页 巡检记录章节 {((i - 1) // 4) + 1}", 1, None))
        blocks.append(blk("paragraph", f"本页是百页性能测试件的第 {i} 页。页面内容由若干段落组成，用于检验解析器在长文档上的吞吐能力与稳定性。", None, hidx))
        blocks.append(blk("paragraph", "巡检记录应当包含时间、地点、设备编号、检查项目与结论等要素。记录人员需要逐项核对，确保台账信息与现场一致。", None, hidx))
        blocks.append(blk("paragraph", "对于发现的问题应分类登记：能够现场处理的立即处理，需要报修的填写报修单并跟踪处理结果。", None, hidx))
    # 百页件标题文本较长，构建后再做 parent/heading 自检（write 内完成）
    write("PDF-DIG-100", "pdf_digital", "TEXT", 100, blocks)


def _docx_blocks() -> list:
    return [
        blk("heading", "校园网络质量调查报告", 1, None),                                               # 1
        blk("paragraph", "本报告对第一实训楼六间机房的网络运行情况进行了调查与统计。", None, 1),        # 2
        blk("heading", "一、调查背景", 2, 1),                                                           # 3
        blk("paragraph", "为掌握教学区网络使用状况，对上网高峰时段的设备在线数量进行了抽样统计。", None, 3),  # 4
        blk("paragraph", "调查方法包括：", None, 3),                                                    # 5
        blk("list", "现场查看交换机端口状态", None, 3),                                                # 6
        blk("list", "统计各机房在线终端数量", None, 3),                                                # 7
        blk("list", "记录高峰时段网络时延", None, 3),                                                  # 8
        blk("heading", "二、数据汇总", 2, 1),                                                           # 9
        blk("paragraph", "各机房在线终端数如下图所示：", None, 9),                                      # 10
        blk("image", "[[asset:11]]", None, 9),                                                          # 11
        blk("paragraph", "主要结论包括：", None, 9),                                                    # 12
        blk("list", "四号机房在线终端最多", None, 9),                                                  # 13
        blk("list", "三号机房在线终端最少", None, 9),                                                  # 14
        blk("list", "整体网络时延处于正常范围", None, 9),                                              # 15
        blk("table", "[[asset:16]]", None, 9),                                                          # 16
        blk("heading", "三、结论", 2, 1),                                                               # 17
        blk("paragraph", "整体运行状况良好，建议在高峰时段关注四号机房的带宽占用。", None, 17),          # 18
    ]


def ann_docx() -> None:
    write("DOC-DOCX-001", "docx", "NATIVE", None, _docx_blocks())


def ann_formula() -> None:
    blocks = [
        blk("heading", "公式样例：一元二次方程", 1, None),
        blk("paragraph", "下面给出求根公式：", None, 1),
        blk("formula", "[[asset:3]]", None, 1),
        blk("paragraph", "其中 a ≠ 0。", None, 1),
    ]
    write("DOC-FORMULA-001", "docx", "NATIVE", None, blocks)


def ann_doc() -> None:
    write("DOC-DOC-001", "docx", "NATIVE", None, _docx_blocks())


def ann_pptx() -> None:
    blocks = [
        blk("heading", "ParseDock 项目汇报", 1, None),                                                 # 1
        blk("paragraph", "第 3 组  2026 年 12 月", None, 1),                                           # 2
        blk("heading", "目录", 1, None),                                                               # 3
        blk("paragraph", "一、项目背景\n二、总体架构\n三、进度安排\n四、下一步计划", None, 3),          # 4
    ]
    for n in (1, 2, 3):
        hidx = len(blocks) + 1
        blocks.append(blk("heading", f"内容页 {n}：模块说明", 1, None))
        blocks.append(blk("paragraph", f"这是第 {n} 张内容页的正文。\n说明模块的职责与接口边界。\n列出主要输入、输出与约束条件。", None, hidx))
        blocks.append(blk("image", f"[[asset:{len(blocks) + 1}]]", None, hidx))
    blocks.append(blk("heading", "谢谢观看", 1, None))
    blocks.append(blk("paragraph", "欢迎提出意见与建议", None, len(blocks)))
    write("PPT-PPTX-001", "pptx", "NATIVE", 6, blocks)


def ann_xlsx() -> None:
    blocks = [
        blk("table", "[[asset:1]]", None, None),
        blk("table", "[[asset:2]]", None, None),
    ]
    write("XLS-XLSX-001", "xlsx", "NATIVE", None, blocks)


def ann_errors() -> None:
    write("ERR-CORRUPT-001", "corrupt", "AUTO", None, [], extra={"expected_outcome": "reject_or_failed"})
    write("ERR-FAKE-001", "corrupt", "AUTO", None, [], extra={"expected_outcome": "reject_415"})
    write("EDGE-EMPTY-001", "corrupt", "AUTO", None, [], extra={"expected_outcome": "reject_400_or_415"})


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    ann_txt()
    ann_md()
    ann_csv()
    ann_html()
    ann_img()
    ann_scan_001()
    ann_scan_002()
    ann_mix()
    ann_dig_001()
    ann_dig_002()
    ann_dig_003()
    ann_dig_100()
    ann_docx()
    ann_formula()
    ann_doc()
    ann_pptx()
    ann_xlsx()
    ann_errors()
    files = sorted(p.name for p in OUT.glob("*.json") if not p.name.startswith("_"))
    print(f"annotations written: {len(files)}")
    for f in files:
        print(" ", f)


if __name__ == "__main__":
    main()