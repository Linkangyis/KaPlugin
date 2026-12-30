"""Independent Pillow/pypdf audit of the actual browser-produced pixels/pages."""

from pathlib import Path
import hashlib, json, sys
from PIL import Image, ImageChops
from pypdf import PdfReader

directory = Path(sys.argv[1])
evidence = json.loads((directory / "print-evidence.json").read_text(encoding="utf-8"))
report = {"kind": evidence["kind"], "tiffs": [], "pdfs": []}
for side in ["front", "back"]:
    pdfkey = "frontPDF" if side == "front" else "backPDF"
    for relative in set(entry[pdfkey] for entry in evidence["manifest"]):
        filename = directory / relative
        pdf = PdfReader(filename)
        assert len(pdf.pages) == sum(entry[pdfkey] == relative for entry in evidence["manifest"])
        for page in pdf.pages:
            box = page.mediabox
            assert abs(float(box.width) * 25.4 / 72 - 600) < 0.01
            assert abs(float(box.height) * 25.4 / 72 - 450) < 0.01
        report["pdfs"].append(
            {
                "side": side,
                "pages": len(pdf.pages),
                "sha256": hashlib.sha256(filename.read_bytes()).hexdigest(),
            }
        )
    for entry in evidence["manifest"]:
        filename = directory / entry["directory"] / f"print-{side}.tif"
        with Image.open(filename) as image:
            image.load()
            assert image.mode == "RGB"
            assert image.size == (3544, 2658)
            tags = image.tag_v2
            assert tags[296] == 2
            dpi = [float(tags[282]), float(tags[283])]
            assert abs(dpi[0] - 3544 / 600 * 25.4) < 1e-6
            assert abs(dpi[1] - 2658 / 450 * 25.4) < 1e-6
            ink = ImageChops.difference(image, Image.new("RGB", image.size, "white"))
            assert ink.getbbox() is not None
            report["tiffs"].append(
                {
                    "side": side,
                    "sheet": entry["sheet"],
                    "size": image.size,
                    "dpi": dpi,
                    "sha256": hashlib.sha256(filename.read_bytes()).hexdigest(),
                }
            )
(directory / "independent-print-audit.json").write_text(
    json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
)
print(
    json.dumps(
        {"kind": report["kind"], "decodedTiffs": len(report["tiffs"]), "decodedPdfs": len(report["pdfs"])}
    )
)
