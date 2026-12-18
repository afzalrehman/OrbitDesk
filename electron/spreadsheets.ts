const formats: Record<string,string> = {
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12",
  xlsb: "application/vnd.ms-excel.sheet.binary.macroEnabled.12",
  csv: "text/csv",
};
export const workbookLimit = 25 * 1024 * 1024;
export function spreadsheetMime(name:string) {
  const ext = /\.(xlsx|xls|xlsm|xlsb|csv)$/i.exec(name)?.[1].toLowerCase();
  return ext ? formats[ext] : "";
}
export const isSpreadsheet = (mime:string) => Object.values(formats).includes(mime);