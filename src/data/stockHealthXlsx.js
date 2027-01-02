// Stock Health Excel export: sorted by stockout date, colour-scaled, real numbers and dates.
// ExcelJS is imported on demand so it stays out of the dashboard's first load.

const HEADERS = [
  ["SKU Name", 34], ["ASIN", 16], ["W.Demand/Day", 16], ["Stock", 9], ["FBA", 9],
  ["FC", 9], ["FC Transfer", 13], ["DOI (days)", 12], ["Stockout Date", 16],
];

// rows: [{name, asin, demand, stock, fba, fc, transfer, doi, stockout: Date}]
export async function buildStockHealthWorkbook(rows) {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Stock Health", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = HEADERS.map(([header, width]) => ({ header, width }));

  [...rows]
    .sort((a, b) => a.stockout - b.stockout || a.doi - b.doi)
    .forEach(r => {
      const d = r.stockout;
      const row = ws.addRow([
        r.name, r.asin, +r.demand.toFixed(2), r.stock, r.fba, r.fc, r.transfer, +r.doi.toFixed(1),
        // Excel dates have no time zone: keep the local calendar day
        new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())),
      ]);
      row.getCell(9).numFmt = "d-mmm-yy";
    });

  ws.getRow(1).eachCell(c => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF000000" } };
  });

  const last = ws.rowCount;
  ws.autoFilter = `A1:I${last}`;
  if (last > 1) {
    // Colour by days of cover, not by rank: yellow at 100 days, green from about 130, full green at 220+.
    // The cells hold dates, so turn those day counts into Excel date numbers, counted from the data date.
    const first = rows[0];
    const d = first.stockout;
    const dataDay = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000 + 25569 - Math.floor(first.doi);
    ws.addConditionalFormatting({
      ref: `I2:I${last}`,
      rules: [{
        type: "colorScale", priority: 1,
        cfvo: [{ type: "min" }, { type: "num", value: dataDay + 100 }, { type: "num", value: dataDay + 220 }],
        color: [{ argb: "FFF8696B" }, { argb: "FFFFEB84" }, { argb: "FF63BE7B" }],
      }],
    });
  }
  return wb;
}

export async function downloadStockHealthXlsx(filename, rows) {
  const wb = await buildStockHealthWorkbook(rows);
  const blob = new Blob([await wb.xlsx.writeBuffer()], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
