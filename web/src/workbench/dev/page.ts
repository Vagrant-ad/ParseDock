import {
  fixture,
  FORMULA_CAPTION,
  FORMULA_TEXT,
  PAGE_HEIGHT,
  PAGE_WIDTH,
  tablePage1Lines,
  tablePage2Lines,
  TABLE_CAPTION,
} from "./fixture";
import type { Block } from "../types";

// 仅供开发入口与回归测试模拟 Java 返回的合成 PNG；所有绘制区域都直接取自 fixture 的 PAGE bbox
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const char of text) {
    if (ctx.measureText(current + char).width > maxWidth && current) {
      lines.push(current);
      current = char;
    } else {
      current += char;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function drawCalibrationChart(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();
  ctx.fillStyle = "#fbfdff";
  ctx.fillRect(x, y, width, height);
  ctx.strokeStyle = "#94afe0";
  ctx.lineWidth = 2;
  ctx.strokeRect(x + 1, y + 1, width - 2, height - 2);

  const pad = Math.max(12, height * 0.07);
  ctx.fillStyle = "#235bca";
  ctx.font = `bold ${Math.max(15, Math.round(height * 0.085))}px Microsoft YaHei`;
  ctx.textBaseline = "top";
  ctx.fillText("仪器校准曲线（合成图）", x + pad * 1.6, y + pad);

  const plotX = x + pad * 4.2;
  const plotY = y + pad + Math.max(30, height * 0.2);
  const plotW = width - pad * 6.2;
  const plotH = height - (plotY - y) - pad * 2.3;
  if (plotW <= 0 || plotH <= 0) {
    ctx.restore();
    return;
  }

  ctx.strokeStyle = "#dbe3ed";
  ctx.lineWidth = 1;
  for (let index = 0; index <= 3; index += 1) {
    const gridY = plotY + (plotH * index) / 3;
    ctx.beginPath();
    ctx.moveTo(plotX, gridY);
    ctx.lineTo(plotX + plotW, gridY);
    ctx.stroke();
  }
  ctx.strokeStyle = "#5c6e86";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(plotX, plotY);
  ctx.lineTo(plotX, plotY + plotH);
  ctx.lineTo(plotX + plotW, plotY + plotH);
  ctx.stroke();

  const values = [0.76, 0.66, 0.58, 0.5, 0.42, 0.34, 0.28];
  ctx.strokeStyle = "#235bca";
  ctx.lineWidth = Math.max(2, height * 0.012);
  ctx.beginPath();
  values.forEach((value, index) => {
    const pointX = plotX + (plotW * index) / (values.length - 1);
    const pointY = plotY + plotH * (1 - value);
    if (index === 0) ctx.moveTo(pointX, pointY);
    else ctx.lineTo(pointX, pointY);
  });
  ctx.stroke();
  values.forEach((value, index) => {
    const pointX = plotX + (plotW * index) / (values.length - 1);
    const pointY = plotY + plotH * (1 - value);
    ctx.beginPath();
    ctx.fillStyle = "#ffffff";
    ctx.strokeStyle = "#235bca";
    ctx.lineWidth = 2;
    ctx.arc(pointX, pointY, Math.max(3, height * 0.018), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  });

  ctx.fillStyle = "#5c6e86";
  ctx.font = `${Math.max(11, Math.round(height * 0.062))}px Microsoft YaHei`;
  ctx.fillText("电流 I (A) →", plotX + plotW * 0.62, y + height - pad * 1.5);
  ctx.save();
  ctx.translate(x + pad * 1.8, plotY + plotH * 0.55);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText("端电压 U (V) →", 0, 0);
  ctx.restore();
  ctx.fillStyle = "#995106";
  ctx.font = `bold ${Math.max(12, Math.round(height * 0.068))}px Consolas, monospace`;
  ctx.fillText("R = U / I · 合成校准示意", plotX + pad, y + height - pad * 1.5);
  ctx.restore();
}

export function calibrationChartBlob(): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 300;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.textBaseline = "top";
  drawCalibrationChart(ctx, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("合成图片资产生成失败"));
    }, "image/png");
  });
}

function drawPersonBlock(
  ctx: CanvasRenderingContext2D,
  block: Block,
  partNo: number,
  width: number,
  height: number,
) {
  if (block.type === "heading") {
    ctx.fillStyle = "#17263d";
    ctx.font = block.heading_level === 1 ? "bold 46px Microsoft YaHei" : "bold 34px Microsoft YaHei";
    ctx.fillText(block.text, 2, 3);
    ctx.fillRect(0, height - 12, width, 2);
  } else if (block.type === "paragraph") {
    ctx.fillStyle = "#17263d";
    ctx.font = "25px Microsoft YaHei";
    const lines = wrapText(ctx, block.text, width - 28);
    lines.forEach((line, index) => ctx.fillText(line, 2, 12 + index * 39));
  } else if (block.type === "table") {
    const lines = partNo === 1 ? tablePage1Lines : tablePage2Lines;
    ctx.fillStyle = "#17263d";
    ctx.font = "bold 24px Microsoft YaHei";
    ctx.fillText(partNo === 1 ? TABLE_CAPTION : `${TABLE_CAPTION}（续表）`, 2, 8);
    const tableX = 0;
    const tableY = 46;
    const tableW = width;
    const rowH = Math.min(52, Math.floor((height - 56) / lines.length));
    const colX = [tableX, tableX + 340, tableX + 560, tableX + tableW];
    lines.forEach((row, rowIndex) => {
      const y = tableY + rowIndex * rowH;
      ctx.fillStyle = rowIndex === 0 ? "#f5f7fa" : rowIndex % 2 === 1 ? "#edf1f7" : "#f8fbff";
      ctx.fillRect(tableX, y, tableW, rowH - 2);
      ctx.strokeStyle = "#c9d7e8";
      ctx.lineWidth = 1;
      ctx.strokeRect(tableX + 0.5, y + 0.5, tableW - 1, rowH - 3);
      for (let column = 0; column < 3; column += 1) {
        ctx.beginPath();
        ctx.moveTo(colX[column + 1] - 0.5, y);
        ctx.lineTo(colX[column + 1] - 0.5, y + rowH - 2);
        ctx.stroke();
      }
      ctx.fillStyle = "#17263d";
      ctx.font = rowIndex === 0 ? "bold 23px Microsoft YaHei" : "23px Microsoft YaHei";
      row.forEach((cell, column) => ctx.fillText(cell, colX[column] + 12, y + 10));
    });
  } else if (block.type === "image" && block.block_no === 11) {
    drawCalibrationChart(ctx, 0, 0, width, height);
  } else if (block.type === "formula" && block.block_no === 12) {
    ctx.fillStyle = "#f5f8ff";
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#c9d7e8";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, width - 2, height - 2);
    ctx.fillStyle = "#5c6e86";
    ctx.font = "22px Microsoft YaHei";
    ctx.fillText(FORMULA_CAPTION, 28, 20);
    ctx.fillStyle = "#17263d";
    ctx.font = "bold 46px Consolas, monospace";
    const formulaWidth = ctx.measureText(FORMULA_TEXT).width;
    ctx.fillText(FORMULA_TEXT, (width - formulaWidth) / 2, 74);
  }
}

export function samplePage(pageNo = 1): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = PAGE_WIDTH;
  canvas.height = PAGE_HEIGHT;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
  ctx.textBaseline = "top";
  ctx.fillStyle = "#8da0ba";
  ctx.font = "20px Microsoft YaHei";
  ctx.fillText(`合成测试原文 · 第 ${pageNo} 页（非真实文档；区域与结果 bbox 对应）`, 96, 16);
  for (const block of fixture.blocks) {
    for (const anchor of block.anchors) {
      if (anchor.kind !== "PAGE" || anchor.page_no !== pageNo) continue;
      const x = anchor.bbox[0] * PAGE_WIDTH;
      const y = anchor.bbox[1] * PAGE_HEIGHT;
      const width = (anchor.bbox[2] - anchor.bbox[0]) * PAGE_WIDTH;
      const height = (anchor.bbox[3] - anchor.bbox[1]) * PAGE_HEIGHT;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, width, height);
      ctx.clip();
      ctx.translate(x, y);
      drawPersonBlock(ctx, block, anchor.part_no, width, height);
      ctx.restore();
    }
  }
  ctx.fillStyle = "#8da0ba";
  ctx.font = "18px Microsoft YaHei";
  ctx.fillText("合成数据 · 仅用于前端交互与来源关系验证，不代表真实解析产物", 96, 1628);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("合成页面生成失败"));
    }, "image/png");
  });
}
