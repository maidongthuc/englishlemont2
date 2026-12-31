// Reading the first sheet of an Excel file (.xlsx) in the browser, without a library
/* ---------- Đọc file Excel ---------- */
// File .xlsx là một file zip chứa các file XML. Trả về hàm đọc một file bên trong thành XML (null nếu không có)
function openZip(buffer) {
  const view = new DataView(buffer), files = new Map();
  let end = buffer.byteLength - 22; // mục lục của file zip nằm ở cuối file
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("Not a zip file");
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const nameLength = view.getUint16(at + 28, true);
    files.set(new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLength)),
      { method: view.getUint16(at + 10, true), size: view.getUint32(at + 20, true), offset: view.getUint32(at + 42, true) });
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return async (name) => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.offset + 30 + view.getUint16(f.offset + 26, true) + view.getUint16(f.offset + 28, true);
    let body = new Blob([new Uint8Array(buffer, start, f.size)]).stream();
    if (f.method === 8) body = body.pipeThrough(new DecompressionStream("deflate-raw"));
    return new DOMParser().parseFromString(await new Response(body).text(), "application/xml");
  };
}

const xmlTags = (node, name) => [...node.getElementsByTagNameNS("*", name)];
// Chữ trong một ô: có thể chia thành nhiều phần do định dạng; bỏ phần phiên âm (rPh) của Excel
const xmlText = (node) => xmlTags(node, "t").filter(t => t.parentNode.localName !== "rPh").map(t => t.textContent).join("")
  .replace(/_x000D_/g, "").replace(/\r\n?/g, "\n");

// Các dòng của trang tính đầu tiên, giống kết quả của parseCSV
async function parseXLSX(buffer) {
  const read = openZip(buffer);
  const sheet = xmlTags(await read("xl/workbook.xml"), "sheet")[0];
  const id = [...sheet.attributes].find(a => a.localName === "id" && a.prefix).value;
  const target = xmlTags(await read("xl/_rels/workbook.xml.rels"), "Relationship").find(r => r.getAttribute("Id") === id).getAttribute("Target");
  const data = await read(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  const strings = await read("xl/sharedStrings.xml");
  const shared = strings ? xmlTags(strings, "si").map(xmlText) : [];
  return xmlTags(data, "row").map(row => {
    const cells = [];
    for (const c of xmlTags(row, "c")) {
      // "C5" -> cột 2; ô trống không có trong file nên phải đặt theo tên cột
      const letters = (c.getAttribute("r") || "").match(/^[A-Z]+/)?.[0];
      const column = letters ? [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cells.length;
      const type = c.getAttribute("t"), value = xmlTags(c, "v")[0]?.textContent ?? "";
      cells[column] = type === "s" ? shared[Number(value)] ?? "" : type === "inlineStr" ? xmlText(c) : value;
    }
    return Array.from(cells, x => x ?? "");
  });
}
