const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

const MAX_ENTRIES = 2000;
const MAX_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 60 * 1024 * 1024;

export interface XmlNode {
  tag: string;
  localName: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

/** 轻量 UTF-8 / GB18030 解码，与后端 _read_text 编码回退顺序保持一致 */
export function decodeTextBytes(bytes: Uint8Array): string {
  if (!bytes.length) return "";
  const hasUtf8Bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const slice = hasUtf8Bom ? bytes.subarray(3) : bytes;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(slice);
  } catch {
    try {
      return new TextDecoder("gb18030", { fatal: false }).decode(slice);
    } catch {
      return new TextDecoder("utf-8", { fatal: false }).decode(slice);
    }
  }
}

async function inflateRaw(compressed: Uint8Array, limitBytes: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("当前运行环境不支持 ZIP 解压");
  }
  const stream = new Blob([compressed as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > limitBytes) {
        await reader.cancel();
        throw new Error("原件解压体积超出安全限制");
      }
      chunks.push(value);
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * 零依赖 OOXML ZIP 解析器：读取 Central Directory，支持 STORE(0) 与 DEFLATE(8)，
 * 并限制条目数与解压体积以防范 ZIP 炸弹。
 */
export async function unzipEntries(input: ArrayBuffer | Uint8Array): Promise<Map<string, Uint8Array>> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 22) {
    throw new Error("不是有效的 ZIP 文档");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const minEocd = Math.max(0, bytes.byteLength - 22 - 65535);
  let eocdOffset = -1;
  for (let offset = bytes.byteLength - 22; offset >= minEocd; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIG) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("未找到 ZIP 目录索引");
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (entryCount > MAX_ENTRIES || cdOffset + cdSize > bytes.byteLength) {
    throw new Error("ZIP 目录超出安全限制或已损坏");
  }

  const utf8 = new TextDecoder("utf-8", { fatal: false });
  const result = new Map<string, Uint8Array>();
  let cursor = cdOffset;
  let totalDecompressed = 0;

  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== CD_SIG) {
      throw new Error("ZIP 目录条目损坏");
    }
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    const name = utf8.decode(nameBytes).replace(/\\/g, "/").replace(/^\/+/, "");
    cursor += 46 + nameLength + extraLength + commentLength;

    if (!name || name.endsWith("/")) continue;
    if (uncompressedSize > MAX_ENTRY_BYTES) {
      throw new Error(`ZIP 条目 ${name} 体积超出限制`);
    }

    if (localHeaderOffset + 30 > bytes.byteLength || view.getUint32(localHeaderOffset, true) !== LFH_SIG) {
      throw new Error(`ZIP 条目 ${name} 头信息损坏`);
    }
    const lfhNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lfhExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) {
      throw new Error(`ZIP 条目 ${name} 数据越界`);
    }

    const slice = bytes.subarray(dataStart, dataEnd);
    let data: Uint8Array;
    if (method === 0) {
      data = new Uint8Array(slice);
    } else if (method === 8) {
      data = await inflateRaw(slice, Math.min(MAX_ENTRY_BYTES, MAX_TOTAL_BYTES - totalDecompressed));
    } else {
      continue;
    }

    totalDecompressed += data.byteLength;
    if (totalDecompressed > MAX_TOTAL_BYTES) {
      throw new Error("ZIP 总解压体积超出安全限制");
    }
    result.set(name, data);
  }

  return result;
}

function decodeXmlEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|amp|quot|apos);/g, (_, token: string) => {
    switch (token) {
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "amp":
        return "&";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default: {
        const code = token.startsWith("#x") ? Number.parseInt(token.slice(2), 16) : Number.parseInt(token.slice(1), 10);
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return "";
        try {
          return String.fromCodePoint(code);
        } catch {
          return "";
        }
      }
    }
  });
}

function localTagName(tag: string): string {
  const colon = tag.indexOf(":");
  return colon >= 0 ? tag.slice(colon + 1) : tag;
}

/** 面向 OOXML 的轻量 XML 解析器，在浏览器与 Node/Vitest 下行为一致 */
export function parseXml(source: string): XmlNode {
  const root: XmlNode = { tag: "#root", localName: "#root", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [root];
  const len = source.length;
  let pos = 0;

  while (pos < len) {
    const lt = source.indexOf("<", pos);
    if (lt < 0) {
      const tail = decodeXmlEntities(source.slice(pos));
      if (tail) stack[stack.length - 1].text += tail;
      break;
    }
    if (lt > pos) {
      const text = decodeXmlEntities(source.slice(pos, lt));
      if (text) {
        const parent = stack[stack.length - 1];
        parent.text += text;
      }
    }

    if (source.startsWith("<!--", lt)) {
      const end = source.indexOf("-->", lt + 4);
      pos = end < 0 ? len : end + 3;
      continue;
    }
    if (source.startsWith("<![CDATA[", lt)) {
      const end = source.indexOf("]]>", lt + 9);
      const cdata = end < 0 ? source.slice(lt + 9) : source.slice(lt + 9, end);
      stack[stack.length - 1].text += cdata;
      pos = end < 0 ? len : end + 3;
      continue;
    }
    if (source.startsWith("<?", lt)) {
      const end = source.indexOf("?>", lt + 2);
      pos = end < 0 ? len : end + 2;
      continue;
    }
    if (source.startsWith("<!", lt)) {
      const end = source.indexOf(">", lt + 2);
      pos = end < 0 ? len : end + 1;
      continue;
    }

    if (source[lt + 1] === "/") {
      const end = source.indexOf(">", lt + 2);
      if (end < 0) break;
      const closeTag = source.slice(lt + 2, end).trim();
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i].tag === closeTag) {
          stack.length = i;
          break;
        }
      }
      pos = end + 1;
      continue;
    }

    let i = lt + 1;
    while (i < len && !/[\s/>]/.test(source[i])) i += 1;
    const tag = source.slice(lt + 1, i);
    const attrs: Record<string, string> = {};
    let selfClosing = false;

    while (i < len) {
      while (i < len && /\s/.test(source[i])) i += 1;
      if (i >= len) break;
      if (source[i] === ">") {
        i += 1;
        break;
      }
      if (source[i] === "/" && source[i + 1] === ">") {
        selfClosing = true;
        i += 2;
        break;
      }
      const nameStart = i;
      while (i < len && !/[\s=/>]/.test(source[i])) i += 1;
      const attrName = source.slice(nameStart, i);
      while (i < len && /\s/.test(source[i])) i += 1;
      let attrVal = "";
      if (source[i] === "=") {
        i += 1;
        while (i < len && /\s/.test(source[i])) i += 1;
        const quote = source[i];
        if (quote === '"' || quote === "'") {
          i += 1;
          const valStart = i;
          const valEnd = source.indexOf(quote, valStart);
          if (valEnd < 0) {
            attrVal = decodeXmlEntities(source.slice(valStart));
            i = len;
          } else {
            attrVal = decodeXmlEntities(source.slice(valStart, valEnd));
            i = valEnd + 1;
          }
        } else {
          const valStart = i;
          while (i < len && !/[\s/>]/.test(source[i])) i += 1;
          attrVal = decodeXmlEntities(source.slice(valStart, i));
        }
      }
      if (attrName) attrs[attrName] = attrVal;
    }

    if (tag) {
      const node: XmlNode = {
        tag,
        localName: localTagName(tag),
        attrs,
        children: [],
        text: "",
      };
      stack[stack.length - 1].children.push(node);
      if (!selfClosing) {
        stack.push(node);
      }
    }
    pos = i;
  }

  return root.children[0] ?? root;
}

export function childByLocal(node: XmlNode | undefined, localName: string): XmlNode | undefined {
  return node?.children.find((child) => child.localName === localName);
}

export function childrenByLocal(node: XmlNode | undefined, localName: string): XmlNode[] {
  if (!node) return [];
  return node.children.filter((child) => child.localName === localName);
}

export function descendantsByLocal(node: XmlNode | undefined, localName: string): XmlNode[] {
  const out: XmlNode[] = [];
  if (!node) return out;
  const stack: XmlNode[] = [...node.children].reverse();
  while (stack.length) {
    const current = stack.pop()!;
    if (current.localName === localName) out.push(current);
    for (let i = current.children.length - 1; i >= 0; i -= 1) {
      stack.push(current.children[i]);
    }
  }
  return out;
}

export function attrByLocal(node: XmlNode | undefined, localName: string): string | undefined {
  if (!node) return undefined;
  if (localName in node.attrs) return node.attrs[localName];
  for (const [key, value] of Object.entries(node.attrs)) {
    if (localTagName(key) === localName) return value;
  }
  return undefined;
}

export function collectXmlText(node: XmlNode | undefined): string {
  if (!node) return "";
  let out = node.text;
  for (const child of node.children) {
    out += collectXmlText(child);
  }
  return out;
}
