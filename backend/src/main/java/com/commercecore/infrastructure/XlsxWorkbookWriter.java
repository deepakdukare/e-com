package com.commercecore.infrastructure;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * Dependency-free OOXML (.xlsx) workbook generator producing Excel-compatible binary spreadsheets.
 */
public final class XlsxWorkbookWriter {

    private XlsxWorkbookWriter() {}

    public static byte[] writeSingleSheet(String sheetName, List<String> headers, List<List<Object>> rows) {
        try (ByteArrayOutputStream baos = new ByteArrayOutputStream();
             ZipOutputStream zos = new ZipOutputStream(baos, StandardCharsets.UTF_8)) {

            String safeSheet = escapeXml(sheetName == null || sheetName.isBlank() ? "Report" : sheetName);

            putEntry(zos, "[Content_Types].xml",
                    """
                    <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
                    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
                      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
                      <Default Extension="xml" ContentType="application/xml"/>
                      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
                      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
                    </Types>
                    """);

            putEntry(zos, "_rels/.rels",
                    """
                    <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
                    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
                      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
                    </Relationships>
                    """);

            putEntry(zos, "xl/workbook.xml",
                    """
                    <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
                    <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
                              xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
                      <sheets>
                        <sheet name="%s" sheetId="1" r:id="rId1"/>
                      </sheets>
                    </workbook>
                    """.formatted(safeSheet));

            putEntry(zos, "xl/_rels/workbook.xml.rels",
                    """
                    <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
                    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
                      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
                    </Relationships>
                    """);

            putEntry(zos, "xl/worksheets/sheet1.xml", buildWorksheetXml(headers, rows));
            zos.finish();
            return baos.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException("Failed to build XLSX workbook", e);
        }
    }

    private static String buildWorksheetXml(List<String> headers, List<List<Object>> rows) {
        StringBuilder sb = new StringBuilder();
        sb.append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
        sb.append("<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData>");

        int rowNum = 1;
        if (headers != null && !headers.isEmpty()) {
            appendRow(sb, rowNum++, headers.stream().map(h -> (Object) h).toList());
        }
        if (rows != null) {
            for (List<Object> row : rows) {
                appendRow(sb, rowNum++, row);
            }
        }
        sb.append("</sheetData></worksheet>");
        return sb.toString();
    }

    private static void appendRow(StringBuilder sb, int rowIndex, List<Object> cells) {
        sb.append("<row r=\"").append(rowIndex).append("\">");
        for (int c = 0; c < cells.size(); c++) {
            String ref = colName(c) + rowIndex;
            Object val = cells.get(c);
            if (val instanceof Number) {
                sb.append("<c r=\"").append(ref).append("\"><v>").append(val).append("</v></c>");
            } else {
                String str = val == null ? "" : escapeXml(String.valueOf(val));
                sb.append("<c r=\"").append(ref).append("\" t=\"inlineStr\"><is><t>")
                  .append(str).append("</t></is></c>");
            }
        }
        sb.append("</row>");
    }

    private static String colName(int idx) {
        StringBuilder sb = new StringBuilder();
        int n = idx;
        do {
            sb.insert(0, (char) ('A' + (n % 26)));
            n = (n / 26) - 1;
        } while (n >= 0);
        return sb.toString();
    }

    private static void putEntry(ZipOutputStream zos, String name, String content) throws IOException {
        zos.putNextEntry(new ZipEntry(name));
        zos.write(content.getBytes(StandardCharsets.UTF_8));
        zos.closeEntry();
    }

    private static String escapeXml(String s) {
        return s.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&apos;");
    }
}
