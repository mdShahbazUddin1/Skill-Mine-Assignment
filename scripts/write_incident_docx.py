from zipfile import ZipFile, ZIP_DEFLATED
from pathlib import Path

out = Path(__file__).resolve().parents[1] / "data" / "sample-docs" / "incident-response.docx"

content_types = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>"""

rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""

doc_rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>"""


def p(style, text):
    st = f'<w:pPr><w:pStyle w:val="{style}"/></w:pPr>' if style else ""
    return f'<w:p>{st}<w:r><w:t xml:space="preserve">{text}</w:t></w:r></w:p>'


body = "".join(
    [
        p("Heading1", "Acme Incident Response Standard (SEC-IR-04)"),
        p("", "Document ID: SEC-IR-04 | Owner: Security Operations | Effective: 4 January 2025"),
        p("Heading2", "P1 notification"),
        p("", "For a P1 incident, the on-call engineer must notify the Security team within 1 hour of detection."),
        p("Heading2", "Customer notice"),
        p("", "Affected customers must be informed within 72 hours when personal data is involved, unless Legal directs a lawful delay."),
        p("Heading2", "Severity"),
        p("", "P1 is a production outage or confirmed data breach. P2 is a major degradation. P3 is a contained defect."),
    ]
)
document = f"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>{body}</w:body>
</w:document>"""

out.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(out, "w", ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", content_types)
    z.writestr("_rels/.rels", rels)
    z.writestr("word/_rels/document.xml.rels", doc_rels)
    z.writestr("word/document.xml", document)
print("wrote", out, out.stat().st_size)
