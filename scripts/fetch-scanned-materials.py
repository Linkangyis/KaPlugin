"""Explicit build-time acquisition from the official CC0 API; never used by the app."""

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlparse
import hashlib, json, struct, time, urllib.request

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "tmp/scanned-materials"
DEST = ROOT / "public/materials/polyhaven"
AGENT = "KaPluginEditor-AssetBundler/0.1 (offline CC0 material library)"
SELECTION = json.loads((ROOT / "scripts/scanned-material-selection.json").read_text(encoding="utf-8"))
CACHE.mkdir(parents=True, exist_ok=True)
DEST.mkdir(parents=True, exist_ok=True)


def get(url):
    if urlparse(url).scheme != "https" or urlparse(url).hostname not in [
        "api.polyhaven.com",
        "dl.polyhaven.org",
    ]:
        raise ValueError("Unexpected asset origin: " + url)
    for attempt in range(3):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": AGENT})
            with urllib.request.urlopen(request, timeout=90) as response:
                if urlparse(response.url).hostname not in ["api.polyhaven.com", "dl.polyhaven.org"]:
                    raise ValueError("Unexpected redirect")
                data = response.read(64 * 1024 * 1024 + 1)
                if len(data) > 64 * 1024 * 1024:
                    raise ValueError("Asset exceeds 64 MiB")
                return data
        except Exception:
            if attempt == 2:
                raise
            time.sleep(1 + attempt)


def json_cached(name, url):
    target = CACHE / name
    if not target.exists():
        target.write_bytes(get(url))
    return json.loads(target.read_text(encoding="utf-8"))


def jpeg_size(data):
    if data[:2] != b"\xff\xd8":
        raise ValueError("Not JPEG")
    pos = 2
    while pos < len(data):
        if data[pos] != 255:
            raise ValueError("Invalid JPEG marker")
        while data[pos] == 255:
            pos += 1
        marker = data[pos]
        pos += 1
        if marker in [0xD8, 0xD9] or 0xD0 <= marker <= 0xD7:
            continue
        length = int.from_bytes(data[pos : pos + 2], "big")
        if marker in [0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF]:
            height, width = struct.unpack(">HH", data[pos + 3 : pos + 7])
            return width, height
        if length < 2:
            raise ValueError("Invalid JPEG segment")
        pos += length
    raise ValueError("JPEG dimensions missing")


catalog = json_cached("polyhaven-textures.json", "https://api.polyhaven.com/assets?t=textures")


def download(item):
    asset = item["assetId"]
    if asset not in catalog:
        raise ValueError("Unknown selected asset: " + asset)
    files = json_cached(asset + "-files.json", "https://api.polyhaven.com/files/" + asset)
    bundle = {}
    records = []
    for role, key_candidates, res in [
        ("color", ["Diffuse", "diff", "color"], "4k"),
        ("preview", ["Diffuse", "diff", "color"], "1k"),
        ("normal", ["nor_gl"], "1k"),
        ("roughness", ["Rough", "rough"], "1k"),
    ]:
        key = next((key for key in key_candidates if key in files), None)
        if not key:
            raise ValueError(asset + " is missing " + role)
        info = files[key][res]["jpg"]
        url = info["url"]
        target = DEST / asset / Path(urlparse(url).path).name
        target.parent.mkdir(parents=True, exist_ok=True)
        data = target.read_bytes() if target.exists() else get(url)
        if len(data) != info["size"] or hashlib.md5(data).hexdigest() != info["md5"].lower().zfill(32):
            raise ValueError(asset + " " + role + " source checksum mismatch")
        width, height = jpeg_size(data)
        if max(width, height) > (4096 if role == "color" else 1024):
            raise ValueError("Unexpected map resolution")
        if not target.exists():
            target.write_bytes(data)
        relative = "/" + target.relative_to(ROOT / "public").as_posix()
        record = {
            "path": relative,
            "width": width,
            "height": height,
            "sha256": hashlib.sha256(data).hexdigest(),
        }
        bundle[role] = record
        records.append({**record, "role": role, "url": url, "bytes": len(data), "md5": info["md5"]})
    info = catalog[asset]
    preset = {
        "id": "ph-" + asset.replace("_", "-"),
        "label": item["label"],
        "category": item["category"],
        "type": item.get("type", "image"),
        "pattern": "scan",
        "color": item["color"],
        "backColor": item["color"],
        "edgeColor": "#655d4e",
        "roughness": item.get("roughness", 1),
        "metalness": item.get("metalness", 0),
        "tileSizeMm": item["period"],
        "colors": ["#31332f", item["color"], "#d6cfbb"],
        "seed": 0,
        "description": item["description"],
        "tags": ["真实贴图", "实景", "PBR", "Poly Haven", "二战", "做旧", *item["tags"]],
        "scan": bundle,
        "source": {
            "provider": "Poly Haven",
            "assetId": asset,
            "url": "https://polyhaven.com/a/" + asset,
            "license": "CC0-1.0",
            "licenseUrl": "https://polyhaven.com/license",
            "authors": list(info.get("authors", {})),
        },
    }
    manifest = {
        **preset["source"],
        "presetId": preset["id"],
        "label": preset["label"],
        "sourceDimensionsMm": info.get("dimensions"),
        "files": records,
    }
    print(asset + ": " + str(round(sum(r["bytes"] for r in records) / 1048576, 2)) + " MiB", flush=True)
    return preset, manifest


with ThreadPoolExecutor(max_workers=3) as pool:
    results = list(pool.map(download, SELECTION))
presets = [r[0] for r in results]
manifest = {
    "provider": "Poly Haven",
    "license": "CC0-1.0",
    "licenseUrl": "https://polyhaven.com/license",
    "apiTermsUrl": "https://github.com/Poly-Haven/Public-API/blob/master/ToS.md",
    "acquiredAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    "unmodifiedOriginalMaps": True,
    "materials": [r[1] for r in results],
}
(DEST / "sources.json").write_text(
    json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
)
(ROOT / "src/materials/scanned-presets.ts").write_text(
    "import type {MaterialPreset} from './presets';\n\n/** Original CC0 maps bundled offline. Generated by scripts/fetch-scanned-materials.py. */\nexport const SCANNED_MATERIAL_PRESETS:ReadonlyArray<MaterialPreset> = "
    + json.dumps(presets, ensure_ascii=False, indent=2)
    + ";\n",
    encoding="utf-8",
)
(DEST / "LICENSE.txt").write_text(
    "Poly Haven texture assets - CC0 1.0 Universal\n\nThese downloaded texture maps may be used, modified and redistributed, including within commercial products.\nSource license: https://polyhaven.com/license\nFull CC0 legal code: https://creativecommons.org/publicdomain/zero/1.0/legalcode\n\nOnly original asset maps are bundled; website logos, preview renders and promotional images are not included.\nSee sources.json for exact source pages, authors, original URLs and file checksums.\nKaPlugin Editor is not made by or endorsed by Poly Haven.\n",
    encoding="utf-8",
)
print(
    "Ready: "
    + str(len(presets))
    + " CC0 materials, "
    + str(round(sum(r["bytes"] for item in manifest["materials"] for r in item["files"]) / 1048576, 2))
    + " MiB",
    flush=True,
)
